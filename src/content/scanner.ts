// Orchestrates the full non-destructive scan. Runs inside the page as a
// content script. Listens for INSPECTRA_SCAN_FRONTEND / INSPECTRA_PING.

// NOTE: this file must stay free of runtime imports from src/shared —
// the built content script runs as a classic (non-module) script, so the
// bundler must inline everything. Message names are duplicated here and
// must match src/shared/messages.ts.
const MSG_SCAN_FRONTEND = 'INSPECTRA_SCAN_FRONTEND';
const MSG_PING = 'INSPECTRA_PING';
const MSG_SET_ISSUE_MARKERS = 'INSPECTRA_SET_ISSUE_MARKERS';
const MSG_CLEAR_ISSUE_MARKERS = 'INSPECTRA_CLEAR_ISSUE_MARKERS';
const MSG_FOCUS_ISSUE = 'INSPECTRA_FOCUS_ISSUE';
const MSG_SET_SCAN_INDICATOR = 'INSPECTRA_SET_SCAN_INDICATOR';
const MSG_CLEAR_SCAN_INDICATOR = 'INSPECTRA_CLEAR_SCAN_INDICATOR';
const MSG_ISSUE_MARKER_CLICK = 'INSPECTRA_ISSUE_MARKER_CLICK';
const MSG_EXECUTE_BROWSER_ACTION = 'INSPECTRA_EXECUTE_BROWSER_ACTION';
const MSG_GET_PAGE_OBSERVATION = 'INSPECTRA_GET_PAGE_OBSERVATION';
const MSG_RESOLVE_TARGET = 'INSPECTRA_RESOLVE_TARGET';
import type { ActionTarget, BrowserAction, LayoutSignal, PageInfo, PerformanceSummary, ScanResponse, WebsiteAnalysis } from '../shared/types';
import { sanitizeReportedUrl } from '../crawl/url-utils';
import { executeBrowserAction, getCompactPageObservation, resolveTarget } from './browser-executor';
import { collectDomMetrics, collectElements, detectFramework } from './dom-scanner';
import { resetSelectorCache } from './element-scanner';
import { analyzeLayout } from './layout-scanner';
import { analyzeResponsive, analyzeResponsiveSignals } from './responsive-scanner';
import {
  analyzeVisibilitySignals,
  detectClutter,
  summarizeTypography,
  summarizeVisuals,
} from './visibility-scanner';

const winScanner = window as unknown as { __INSPECTRA_SCANNER_LOADED?: boolean };
if (!winScanner.__INSPECTRA_SCANNER_LOADED) {
  winScanner.__INSPECTRA_SCANNER_LOADED = true;

function waitForStable(timeoutMs = 2500): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (!settled) {
        settled = true;
        resolve();
      }
    };
    if (document.readyState === 'complete') {
      // SPAs keep mutating after load — observe briefly for stability.
      let mutations = 0;
      const observer = new MutationObserver(() => {
        mutations += 1;
      });
      try {
        observer.observe(document.body, { childList: true, subtree: true });
      } catch {
        done();
        return;
      }
      const start = Date.now();
      const quiet: number[] = [];
      const timer = window.setInterval(() => {
        quiet.push(mutations);
        mutations = 0;
        if (quiet.length >= 3) {
          const recent = quiet.slice(-3).reduce((a, b) => a + b, 0);
          if (recent === 0 || Date.now() - start > timeoutMs) {
            window.clearInterval(timer);
            observer.disconnect();
            done();
          }
        }
      }, 350);
      window.setTimeout(() => {
        window.clearInterval(timer);
        observer.disconnect();
        done();
      }, timeoutMs + 500);
    } else {
      window.addEventListener('load', () => done(), { once: true });
      window.setTimeout(done, timeoutMs + 1500);
    }
  });
}

function collectPageInfo(): PageInfo {
  const fw = detectFramework();
  let scrollWidth = 0;
  let scrollHeight = 0;
  let bodyScrollWidth = 0;
  try {
    scrollWidth = document.documentElement.scrollWidth;
    scrollHeight = document.documentElement.scrollHeight;
    bodyScrollWidth = document.body?.scrollWidth ?? 0;
  } catch {
    /* ignore */
  }
  const overflowPx = Math.max(0, scrollWidth - window.innerWidth);
  let hasHorizontalOverflow = overflowPx > 2;
  try {
    const rootOverflow = window.getComputedStyle(document.documentElement).overflowX;
    const bodyOverflow = document.body ? window.getComputedStyle(document.body).overflowX : 'visible';
    if ([rootOverflow, bodyOverflow].some((value) => value === 'hidden' || value === 'clip')) {
      hasHorizontalOverflow = false;
    }
  } catch {
    /* keep the measured value */
  }
  return {
    url: sanitizeReportedUrl(location.href),
    title: document.title.slice(0, 200),
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
    devicePixelRatio: window.devicePixelRatio || 1,
    scrollWidth,
    scrollHeight,
    bodyScrollWidth,
    hasHorizontalOverflow,
    framework: fw.name,
    frameworkConfidence: fw.confidence,
  };
}

function discoverLinks(): string[] {
  const links = new Set<string>();
  for (const anchor of Array.from(document.querySelectorAll('a[href]'))) {
    if (links.size >= 300) break;
    try {
      if (anchor.hasAttribute('download')) continue;
      const rawHref = anchor.getAttribute('href')?.trim() ?? '';
      if (!rawHref || rawHref.startsWith('#')) continue;
      const url = new URL((anchor as HTMLAnchorElement).href, location.href);
      if (!['http:', 'https:'].includes(url.protocol)) continue;
      url.hash = '';
      links.add(url.href);
    } catch {
      continue;
    }
  }
  return [...links];
}

function collectPerformanceSummary(): PerformanceSummary {
  try {
    const resources = performance.getEntriesByType('resource').slice(0, 300) as PerformanceResourceTiming[];
    return resources.reduce<PerformanceSummary>((summary, resource) => {
      summary.sampledResources += 1;
      if (resource.transferSize > 0) summary.knownTransferBytes += resource.transferSize;
      else summary.resourcesWithoutTransferSize += 1;
      if (resource.duration > 1000) summary.resourcesOverOneSecond += 1;
      return summary;
    }, {
      sampledResources: 0,
      knownTransferBytes: 0,
      resourcesOverOneSecond: 0,
      resourcesWithoutTransferSize: 0,
    });
  } catch {
    return {
      sampledResources: 0,
      knownTransferBytes: 0,
      resourcesOverOneSecond: 0,
      resourcesWithoutTransferSize: 0,
    };
  }
}

let scanInProgress = false;

function balanceSignals(lists: LayoutSignal[][], maxPerKind = 8, maxTotal = 160): LayoutSignal[] {
  const out: LayoutSignal[] = [];
  const seen = new Set<string>();
  const kindCounts = new Map<string, number>();
  for (const list of lists) {
    for (const signal of list) {
      const key = `${signal.kind}|${signal.selector}`;
      if (seen.has(key)) continue;
      const count = kindCounts.get(signal.kind) ?? 0;
      if (count >= maxPerKind) continue;
      seen.add(key);
      kindCounts.set(signal.kind, count + 1);
      out.push(signal);
      if (out.length >= maxTotal) return out;
    }
  }
  return out;
}

async function runScan(): Promise<WebsiteAnalysis> {
  if (scanInProgress) throw new Error('A scan is already running on this page.');
  scanInProgress = true;
  try {
    await waitForStable();
    // Selector cache is invalidated by DOM changes between scans.
    resetSelectorCache();
    const elements = collectElements();
    const domMetrics = collectDomMetrics();
    const layoutResult = analyzeLayout(elements);
    const responsiveFull = analyzeResponsive(elements);
    const responsiveSignals = analyzeResponsiveSignals(elements, responsiveFull);
    const visibilityResult = analyzeVisibilitySignals(elements, domMetrics);

    const { unreadableStylesheets, responsiveMediaRules, ...responsive } = responsiveFull;

    return {
      page: collectPageInfo(),
      elementCount: elements.length,
      elements,
      layoutSignals: balanceSignals([layoutResult.signals, responsiveSignals, visibilityResult.signals]),
      responsive,
      typography: summarizeTypography(elements),
      visual: summarizeVisuals(elements),
      clutter: detectClutter(elements),
      collectedAt: new Date().toISOString(),
      performance: collectPerformanceSummary(),
      telemetry: {
        domNodeCount: domMetrics.domNodeCount,
        maxDomDepth: domMetrics.maxDomDepth,
        blockingHeadScripts: domMetrics.blockingHeadScripts,
        imagesCount: visibilityResult.metrics.imagesCount,
        imagesMissingDimensions: visibilityResult.metrics.imagesMissingDimensions,
        imagesMissingLazyLoad: visibilityResult.metrics.imagesMissingLazyLoad,
        oversizedImagesCount: visibilityResult.metrics.oversizedImagesCount,
        expensiveEffectsCount: visibilityResult.metrics.expensiveEffectsCount,
        unreadableStylesheets,
        responsiveMediaRules,
        whitespaceAnomalies: layoutResult.whitespaceAnomalies,
      },
    };
  } finally {
    scanInProgress = false;
  }
}

interface MarkerIssue {
  id: string;
  selector: string;
  severity: string;
  title: string;
}

interface MarkerEntry {
  issue: MarkerIssue;
  target: Element;
  frame: HTMLDivElement;
  badge: HTMLButtonElement;
  outline: HTMLDivElement;
}

const MARKER_HOST_ID = 'inspectra-issue-marker-layer';
const SCAN_INDICATOR_ID = 'inspectra-scan-indicator';
let markerHost: HTMLElement | null = null;
let markerEntries: MarkerEntry[] = [];
let markerResizeObserver: ResizeObserver | null = null;
let markerMutationObserver: MutationObserver | null = null;
let markerFrame = 0;
let markerTimer = 0;
let lastMarkerPaint = 0;

function showScanIndicator(label: string): void {
  let indicator = document.getElementById(SCAN_INDICATOR_ID);
  if (!indicator) {
    indicator = document.createElement('div');
    indicator.id = SCAN_INDICATOR_ID;
    indicator.setAttribute('aria-hidden', 'true');
    indicator.dataset.inspectraScanIndicator = 'true';
    Object.assign(indicator.style, {
      all: 'initial',
      position: 'fixed',
      inset: '4px',
      zIndex: '2147483646',
      border: '2px solid rgba(239, 68, 82, 0.82)',
      borderRadius: '8px',
      boxShadow: '0 0 0 2px rgba(239, 68, 82, 0.12), inset 0 0 22px rgba(239, 68, 82, 0.08)',
      boxSizing: 'border-box',
      pointerEvents: 'none',
      userSelect: 'none',
    });
    document.documentElement.appendChild(indicator);
  }
  indicator.setAttribute('title', label.slice(0, 300));
}

function clearScanIndicator(): void {
  document.getElementById(SCAN_INDICATOR_ID)?.remove();
}

function clearMarkers(): void {
  if (markerFrame) cancelAnimationFrame(markerFrame);
  markerFrame = 0;
  if (markerTimer) window.clearTimeout(markerTimer);
  markerTimer = 0;
  lastMarkerPaint = 0;
  markerResizeObserver?.disconnect();
  markerMutationObserver?.disconnect();
  markerResizeObserver = null;
  markerMutationObserver = null;
  window.removeEventListener('scroll', scheduleMarkerUpdate, true);
  window.removeEventListener('resize', scheduleMarkerUpdate);
  window.visualViewport?.removeEventListener('scroll', scheduleMarkerUpdate);
  window.visualViewport?.removeEventListener('resize', scheduleMarkerUpdate);
  window.removeEventListener('inspectra-clear-markers', clearMarkers);
  markerHost?.remove();
  markerHost = null;
  markerEntries = [];
}

function scheduleMarkerUpdate(): void {
  if (markerFrame || markerTimer) return;
  // Mutation-heavy SPAs can fire many times per second. Coalesce layout reads
  // to at most once every ~80ms so markers cannot cause a read loop.
  const elapsed = performance.now() - lastMarkerPaint;
  if (elapsed < 80) {
    markerTimer = window.setTimeout(() => {
      markerTimer = 0;
      scheduleMarkerUpdate();
    }, 80 - elapsed);
    return;
  }
  markerFrame = requestAnimationFrame(() => {
    markerFrame = 0;
    lastMarkerPaint = performance.now();
    if (!document.getElementById('inspectra-floating-overlay-host')) {
      clearMarkers();
      return;
    }
    for (const entry of markerEntries) {
      if (!entry.target.isConnected) {
        entry.frame.hidden = true;
        continue;
      }
      const rect = entry.target.getBoundingClientRect();
      entry.frame.hidden = rect.width <= 0 || rect.height <= 0;
      entry.frame.style.left = `${rect.left}px`;
      entry.frame.style.top = `${rect.top}px`;
      entry.frame.style.width = `${rect.width}px`;
      entry.frame.style.height = `${rect.height}px`;
    }
  });
}

function focusMarker(entry: MarkerEntry): void {
  entry.target.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
  for (const item of markerEntries) item.outline.classList.remove('selected');
  entry.outline.classList.add('selected');
  scheduleMarkerUpdate();
}

function showMarkers(rawIssues: MarkerIssue[]): void {
  clearMarkers();
  const issues = rawIssues.filter((issue) => typeof issue.selector === 'string' && issue.selector.length > 0);
  if (issues.length === 0) return;

  const host = document.createElement('div');
  host.id = MARKER_HOST_ID;
  Object.assign(host.style, {
    position: 'fixed',
    inset: '0',
    zIndex: '2147483646',
    pointerEvents: 'none',
  });
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = `
    :host { all: initial; }
    .layer { position: fixed; inset: 0; pointer-events: none; font: 12px/1.3 system-ui, sans-serif; }
    .marker { position: fixed; pointer-events: none; box-sizing: border-box; }
    .outline { position: absolute; inset: 0; border: 2px solid #f59e0b; border-radius: 4px; background: rgba(245, 158, 11, .06); box-shadow: 0 0 0 1px rgba(15, 23, 42, .65); }
    .outline[data-severity="critical"] { border-color: #dc2626; background: rgba(220, 38, 38, .08); }
    .outline[data-severity="major"], .outline[data-severity="important"] { border-color: #ea580c; background: rgba(234, 88, 12, .07); }
    .outline[data-severity="minor"] { border-color: #d97706; background: rgba(217, 119, 6, .06); }
    .outline[data-severity="suggestion"], .outline[data-severity="improvement"], .outline[data-severity="potential-cleanup"] { border-color: #64748b; background: rgba(100, 116, 139, .06); }
    .outline.selected { outline: 3px solid rgba(99, 102, 241, .45); outline-offset: 2px; }
    .badge { position: absolute; top: -13px; left: -9px; min-width: 25px; height: 25px; padding: 0 6px; border: 2px solid #fff; border-radius: 999px; color: #fff; background: #d97706; box-shadow: 0 2px 8px rgba(15, 23, 42, .4); font: 700 11px/1 system-ui, sans-serif; cursor: pointer; pointer-events: auto; }
    .badge[data-severity="critical"] { background: #b91c1c; }
    .badge[data-severity="major"], .badge[data-severity="important"] { background: #c2410c; }
    .badge[data-severity="minor"] { background: #d97706; }
    .badge[data-severity="suggestion"], .badge[data-severity="improvement"], .badge[data-severity="potential-cleanup"] { background: #475569; }
    .badge:focus-visible { outline: 3px solid #6366f1; outline-offset: 2px; }
  `;
  const layer = document.createElement('div');
  layer.className = 'layer';
  shadow.append(style, layer);
  document.documentElement.appendChild(host);
  markerHost = host;
  markerEntries = [];

  const selectorCounts = new Map<string, number>();
  for (const issue of issues) {
    let target: Element | null = null;
    try {
      const matches = document.querySelectorAll(issue.selector);
      if (matches.length !== 1) continue;
      target = matches[0];
    } catch {
      continue;
    }
    if (!target || target === document.body || target === document.documentElement) continue;
    const rect = target.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;

    const frame = document.createElement('div');
    frame.className = 'marker';
    const outline = document.createElement('div');
    outline.className = 'outline';
    outline.dataset.severity = issue.severity;
    const badge = document.createElement('button');
    badge.className = 'badge';
    badge.dataset.severity = issue.severity;
    badge.textContent = String(markerEntries.length + 1);
    badge.title = `${issue.severity}: ${issue.title}`;
    badge.setAttribute('aria-label', `Issue ${markerEntries.length + 1}: ${issue.severity}, ${issue.title}`);
    frame.append(outline, badge);
    layer.appendChild(frame);

    const entry = { issue, target, frame, badge, outline };
    markerEntries.push(entry);
    const duplicateCount = selectorCounts.get(issue.selector) ?? 0;
    selectorCounts.set(issue.selector, duplicateCount + 1);
    badge.style.top = `${-13 + duplicateCount * 23}px`;
    badge.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      focusMarker(entry);
      try {
        chrome.runtime.sendMessage({ type: MSG_ISSUE_MARKER_CLICK, issueId: issue.id });
      } catch {
        /* Extension UI may have been closed. */
      }
    });
    markerResizeObserver ??= new ResizeObserver(scheduleMarkerUpdate);
    markerResizeObserver.observe(target);
  }

  if (markerEntries.length === 0) {
    clearMarkers();
    return;
  }
  window.addEventListener('scroll', scheduleMarkerUpdate, true);
  window.addEventListener('resize', scheduleMarkerUpdate);
  window.visualViewport?.addEventListener('scroll', scheduleMarkerUpdate);
  window.visualViewport?.addEventListener('resize', scheduleMarkerUpdate);
  window.addEventListener('inspectra-clear-markers', clearMarkers);
  markerMutationObserver = new MutationObserver(scheduleMarkerUpdate);
  markerMutationObserver.observe(document.documentElement, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['class', 'style', 'hidden'],
  });
  scheduleMarkerUpdate();
}

function focusIssue(selector: string): void {
  const entry = markerEntries.find((item) => item.issue.selector === selector);
  if (entry) focusMarker(entry);
}

chrome.runtime.onMessage.addListener(
  (msg: { type?: string; issues?: unknown; selector?: unknown; label?: unknown }, _sender, sendResponse) => {
  if (msg?.type === MSG_PING) {
    sendResponse({ ok: true, ready: true });
    return true;
  }
  if (msg?.type === MSG_SCAN_FRONTEND) {
    runScan()
      .then((analysis) => {
        const res: ScanResponse = { ok: true, analysis, discoveredLinks: discoverLinks() };
        sendResponse(res);
      })
      .catch((err) => {
        const res: ScanResponse = {
          ok: false,
          error: err instanceof Error ? err.message : 'Scan failed unexpectedly.',
        };
        sendResponse(res);
      });
    return true; // async response
  }
  if (msg?.type === MSG_SET_ISSUE_MARKERS) {
    showMarkers(Array.isArray(msg.issues) ? msg.issues as MarkerIssue[] : []);
    sendResponse({ ok: true, count: markerEntries.length });
    return true;
  }
  if (msg?.type === MSG_CLEAR_ISSUE_MARKERS) {
    clearMarkers();
    sendResponse({ ok: true });
    return true;
  }
  if (msg?.type === MSG_SET_SCAN_INDICATOR) {
    showScanIndicator(typeof msg.label === 'string' ? msg.label : 'Inspectra is scanning this page');
    sendResponse({ ok: true });
    return true;
  }
  if (msg?.type === MSG_CLEAR_SCAN_INDICATOR) {
    clearScanIndicator();
    sendResponse({ ok: true });
    return true;
  }
  if (msg?.type === MSG_FOCUS_ISSUE) {
    if (typeof msg.selector === 'string') focusIssue(msg.selector);
    sendResponse({ ok: true });
    return true;
  }
  if (msg?.type === MSG_EXECUTE_BROWSER_ACTION) {
    const rawAction = (msg as { action: BrowserAction }).action;
    executeBrowserAction(rawAction)
      .then((result) => sendResponse({ ok: true, result }))
      .catch((err) =>
        sendResponse({ ok: false, error: err instanceof Error ? err.message : 'Action failed.' }),
      );
    return true;
  }
  if (msg?.type === MSG_GET_PAGE_OBSERVATION) {
    try {
      const observation = getCompactPageObservation();
      sendResponse({ ok: true, observation });
    } catch (err) {
      sendResponse({ ok: false, error: err instanceof Error ? err.message : 'Observation failed.' });
    }
    return true;
  }
  if (msg?.type === MSG_RESOLVE_TARGET) {
    try {
      const target = (msg as { target: ActionTarget }).target;
      const el = resolveTarget(target);
      sendResponse({ ok: true, found: Boolean(el) });
    } catch {
      sendResponse({ ok: false, found: false });
    }
    return true;
  }
    return false;
  },
);

// Beacon for readiness checks.
try {
  (window as unknown as { __INSPECTRA_READY?: boolean }).__INSPECTRA_READY = true;
} catch {
  /* ignore */
}
}

export {};
