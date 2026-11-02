import { useCallback, useEffect, useRef, useState } from 'react';
import { AgentCore, type AgentProgress } from '../../agent/agent-core';
import { AuditError, ConfigError, getAdapter } from '../../ai/adapters';
import { runAudit } from '../../ai/analyzer';
import { captureScreenshot } from '../../content/screenshot-manager';
import { isAllowedCrawlUrl, normalizeCrawlUrl, sanitizeReportedUrl } from '../../crawl/url-utils';
import { getActiveProvider, loadAIStore, scanBlockers, setActiveProvider } from '../../settings/storage';
import {
  MSG_CLEAR_ISSUE_MARKERS,
  MSG_FOCUS_ISSUE,
  MSG_PING,
  MSG_SCAN_FRONTEND,
  MSG_SET_SCAN_INDICATOR,
  MSG_CLEAR_SCAN_INDICATOR,
  MSG_SET_ISSUE_MARKERS,
  isScannableUrl,
} from '../../shared/messages';
import type {
  AIProviderConfig,
  AuditIssue,
  AuditResult,
  CrawlSummary,
  ExplorationStep,
  IssueCategory,
  PageEvidence,
  ScanResponse,
  StateRecord,
  WebsiteAnalysis,
} from '../../shared/types';

export type ScanStage =
  | 'idle'
  | 'reading'
  | 'inspecting'
  | 'layout'
  | 'responsive'
  | 'visual'
  | 'analyzing'
  | 'exploring'
  | 'crawling'
  | 'done'
  | 'error';

export const STAGE_LABELS: { stage: ScanStage; label: string }[] = [
  { stage: 'reading', label: 'Reading page structure' },
  { stage: 'inspecting', label: 'Inspecting visible elements' },
  { stage: 'layout', label: 'Analyzing layout' },
  { stage: 'responsive', label: 'Checking responsive behavior' },
  { stage: 'visual', label: 'Analyzing visual design' },
  { stage: 'analyzing', label: 'Preparing AI analysis' },
];

export interface ScanOutcome {
  audit: AuditResult;
  fixPrompt: string;
  page: WebsiteAnalysis['page'];
  providerName: string;
  model: string;
  hadScreenshot: boolean;
  statesVisited?: StateRecord[];
  timeline?: ExplorationStep[];
  crawlSummary?: CrawlSummary;
}

export interface SiteScanOptions {
  mode: 'deep' | 'custom';
  startUrl: string;
  maxPages: number;
  maxDepth: number;
  includePatterns?: string[];
  excludePatterns?: string[];
  categories?: IssueCategory[];
}

export interface CrawlProgress {
  mode: 'deep' | 'custom';
  currentUrl: string;
  pagesDiscovered: number;
  pagesScanned: number;
  pagesFailed: number;
  pagesSkipped: number;
  maxPages: number;
  status: 'running' | 'paused';
}

export interface AIErrorInfo {
  providerName: string;
  model: string;
  endpoint: string;
  reason: string;
  solutions: string[];
}

export type ScanError =
  | { kind: 'message'; message: string }
  | { kind: 'blockers'; blockers: string[]; hasProviders: boolean }
  | { kind: 'ai'; info: AIErrorInfo };

export type AIStatus =
  | { kind: 'ready'; active: AIProviderConfig; all: AIProviderConfig[] }
  | { kind: 'incomplete'; blockers: string[]; hasProviders: boolean; all: AIProviderConfig[] }
  | { kind: 'none'; all: AIProviderConfig[] };

function sendToTab<T>(tabId: number, type: string, timeoutMs = 45000, payload: Record<string, unknown> = {}): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(
      () => reject(new Error('Scan timed out — the page may be too heavy or still loading.')),
      timeoutMs,
    );
    chrome.tabs.sendMessage(tabId, { ...payload, type }, (response: T) => {
      window.clearTimeout(timer);
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message || 'Could not reach the page.'));
        return;
      }
      resolve(response);
    });
  });
}

async function ensureScanner(tabId: number): Promise<void> {
  try {
    await sendToTab<{ ok: boolean }>(tabId, MSG_PING, 4000);
    return;
  } catch {
    /* fall through to injection */
  }
  await chrome.scripting.executeScript({ target: { tabId }, files: ['content/scanner.js'] });
  await new Promise((r) => setTimeout(r, 600));
  await sendToTab<{ ok: boolean }>(tabId, MSG_PING, 6000);
}

async function setScanIndicator(tabId: number, label: string): Promise<void> {
  await ensureScanner(tabId);
  const response = await sendToTab<{ ok?: boolean; error?: string }>(
    tabId,
    MSG_SET_SCAN_INDICATOR,
    6000,
    { label },
  );
  if (!response?.ok) throw new Error(response?.error || 'Could not show the scan indicator on this page.');
}

async function clearScanIndicator(tabId: number): Promise<void> {
  try {
    await sendToTab<{ ok?: boolean }>(tabId, MSG_CLEAR_SCAN_INDICATOR, 2000);
  } catch {
    // The tab may have navigated or closed, which removes its page indicator.
  }
}

function toScanError(e: unknown, hasProviders: boolean): ScanError {
  if (e instanceof ConfigError) return { kind: 'blockers', blockers: e.blockers, hasProviders };
  if (e instanceof AuditError) {
    return {
      kind: 'ai',
      info: {
        providerName: e.details.providerName,
        model: e.details.model,
        endpoint: e.details.endpoint,
        reason: e.details.reason,
        solutions: e.details.solutions,
      },
    };
  }
  return { kind: 'message', message: e instanceof Error ? e.message : 'Scan failed unexpectedly.' };
}

function navigateTabAndWait(tabId: number, url: string, timeoutMs = 18000): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let sawLoading = false;
    const timer = window.setTimeout(() => finish(new Error('Page load timed out.')), timeoutMs);
    const onUpdated = (updatedId: number, changeInfo: chrome.tabs.TabChangeInfo) => {
      if (updatedId !== tabId) return;
      if (changeInfo.status === 'loading') sawLoading = true;
      if (changeInfo.status === 'complete' && sawLoading) finish();
    };
    const onRemoved = (removedId: number) => {
      if (removedId === tabId) finish(new Error('The temporary scan tab was closed.'));
    };
    const cleanup = () => {
      window.clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
    };
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (error) reject(error);
      else resolve();
    };
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);
    void chrome.tabs.update(tabId, { url }).then((tab) => {
      if (tab.status === 'loading') sawLoading = true;
      if (tab.status === 'complete' && tab.url && normalizeCrawlUrl(tab.url, url) === normalizeCrawlUrl(url, url)) {
        finish();
      }
    }).catch((error: unknown) => {
      finish(error instanceof Error ? error : new Error('Could not navigate the temporary scan tab.'));
    });
  });
}

function consolidateIssues(audit: AuditResult, scannedUrls: string[]): AuditResult {
  const grouped = new Map<string, AuditResult['issues'][number]>();
  for (const issue of audit.issues) {
    const key = `${issue.category}|${issue.selector ?? ''}|${issue.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()}`;
    const existing = grouped.get(key);
    const urls = [...new Set((issue.affectedUrls ?? []).filter((url) => scannedUrls.includes(url)))];
    if (!existing) {
      grouped.set(key, {
        ...issue,
        affectedUrls: urls.length ? urls : [scannedUrls[0]],
        occurrenceCount: Math.max(issue.occurrenceCount ?? 1, urls.length || 1),
      });
      continue;
    }
    const mergedUrls = [...new Set([...(existing.affectedUrls ?? []), ...urls])];
    existing.affectedUrls = mergedUrls;
    existing.occurrenceCount = mergedUrls.length || Math.max(existing.occurrenceCount ?? 1, issue.occurrenceCount ?? 1);
    if (issue.confidence > existing.confidence) {
      existing.evidence = issue.evidence;
      existing.confidence = issue.confidence;
    }
  }
  return { ...audit, issues: [...grouped.values()] };
}

export function useScan() {
  const [stage, setStage] = useState<ScanStage>('idle');
  const [domain, setDomain] = useState('');
  const [pageUrl, setPageUrl] = useState('');
  const [scannable, setScannable] = useState(true);
  const [aiStatus, setAiStatus] = useState<AIStatus>({ kind: 'none', all: [] });
  const [outcome, setOutcome] = useState<ScanOutcome | null>(null);
  const [error, setError] = useState<ScanError | null>(null);
  const [crawlProgress, setCrawlProgress] = useState<CrawlProgress | null>(null);

  // Autonomous Agent State
  const [agentProgress, setAgentProgress] = useState<AgentProgress | null>(null);
  const agentRef = useRef<AgentCore | null>(null);
  const timerRef = useRef<number | null>(null);
  const scanTabRef = useRef<number | null>(null);
  const stopCrawlRef = useRef(false);
  const pausedCrawlRef = useRef(false);
  const pausePromiseRef = useRef<Promise<void> | null>(null);
  const resumeCrawlRef = useRef<(() => void) | null>(null);
  const quickGlowTabRef = useRef<number | null>(null);
  const retryRef = useRef<() => void>(() => undefined);

    useEffect(() => () => {
      stopCrawlRef.current = true;
      resumeCrawlRef.current?.();
      const quickTabId = quickGlowTabRef.current;
      quickGlowTabRef.current = null;
      if (quickTabId !== null) void clearScanIndicator(quickTabId);
      const tabId = scanTabRef.current;
      scanTabRef.current = null;
      if (tabId !== null) void chrome.tabs.remove(tabId).catch(() => undefined);
    }, []);

    useEffect(() => {
      const onUpdated = (tabId: number, changeInfo: chrome.tabs.TabChangeInfo) => {
        if (tabId === quickGlowTabRef.current && (changeInfo.url || changeInfo.status === 'loading')) {
          quickGlowTabRef.current = null;
          void clearScanIndicator(tabId);
        }
      };
      chrome.tabs.onUpdated.addListener(onUpdated);
      return () => chrome.tabs.onUpdated.removeListener(onUpdated);
    }, []);

  const sendMarkerMessage = useCallback(async (type: string, payload: Record<string, unknown> = {}) => {
    try {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      if (tab?.id !== undefined) await sendToTab(tab.id, type, 3000, payload);
    } catch {
      /* The page may have navigated or overlay closed */
    }
  }, []);

  const setIssueMarkers = useCallback(
    (issues: AuditIssue[]) => {
      const mapped = issues
        .filter((issue) => issue.selector)
        .map((issue) => ({
          id: issue.id,
          selector: issue.selector,
          severity: issue.severity,
          title: issue.title || issue.problem,
        }));
      return sendMarkerMessage(MSG_SET_ISSUE_MARKERS, { issues: mapped });
    },
    [sendMarkerMessage],
  );

  const clearIssueMarkers = useCallback(() => sendMarkerMessage(MSG_CLEAR_ISSUE_MARKERS), [sendMarkerMessage]);

  const focusIssue = useCallback(
    (issue: AuditIssue) => {
      if (issue.selector) return sendMarkerMessage(MSG_FOCUS_ISSUE, { selector: issue.selector });
      return Promise.resolve();
    },
    [sendMarkerMessage],
  );

  const refreshTab = useCallback(async () => {
    try {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      const url = tab?.url ?? '';
      setPageUrl(url);
      setScannable(isScannableUrl(url));
      try {
        setDomain(url ? new URL(url).hostname : '');
      } catch {
        setDomain(url);
      }
      const store = await loadAIStore();
      const active = getActiveProvider(store);
      if (!active) {
        setAiStatus({ kind: 'none', all: store.providers });
      } else {
        const blockers = scanBlockers(active);
        const adapterGaps = getAdapter(active.format).validate(active);
        const all = blockers.length > 0 ? blockers : adapterGaps.filter((g) => !g.startsWith('Provider name'));
        if (all.length > 0) {
          setAiStatus({ kind: 'incomplete', blockers: all, hasProviders: true, all: store.providers });
        } else {
          setAiStatus({ kind: 'ready', active, all: store.providers });
        }
      }
    } catch {
      /* ignore */
    }
  }, []);

  const switchActive = useCallback(
    async (id: string) => {
      await setActiveProvider(id);
      await refreshTab();
    },
    [refreshTab],
  );

  const advanceStages = useCallback(() => {
    const order: ScanStage[] = ['reading', 'inspecting', 'layout', 'responsive', 'visual'];
    let i = 0;
    setStage(order[0]);
    timerRef.current = window.setInterval(() => {
      i += 1;
      if (i < order.length) setStage(order[i]);
    }, 1400);
  }, []);

  const stopStages = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  /**
   * Primary: Autonomous AI Agent Exploration and Frontend Audit (Section 2, 18, 19).
   */
  const startAgentAudit = useCallback(async () => {
    retryRef.current = () => { void startAgentAudit(); };
    setError(null);
    setOutcome(null);
    setAgentProgress(null);
    await clearIssueMarkers();

    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (tab?.id === undefined) {
      setStage('error');
      setError({ kind: 'message', message: 'No active tab found. Open a website and try again.' });
      return;
    }
    if (!isScannableUrl(tab.url)) {
      setStage('error');
      setScannable(false);
      setError({ kind: 'message', message: 'This page cannot be scanned by Chrome extensions.' });
      return;
    }

    const store = await loadAIStore();
    const active = getActiveProvider(store);
    const blockers = scanBlockers(active);
    if (blockers.length > 0) {
      setStage('error');
      await refreshTab();
      setError({ kind: 'blockers', blockers, hasProviders: store.providers.length > 0 });
      return;
    }
    const config = active as AIProviderConfig;

    setStage('exploring');

    try {
      await ensureScanner(tab.id);

      const agent = new AgentCore(
        tab.id,
        config,
        { maxSteps: 30, maxClicks: 15, maxScrolls: 15, maxDurationSec: 180 },
        {
          onProgress: (p) => setAgentProgress(p),
          onIssueFound: () => {},
        },
        store.includeScreenshot,
      );
      agentRef.current = agent;

      const res = await agent.start();

      setOutcome({
        audit: res.audit,
        fixPrompt: res.fixPrompt,
        page: res.page,
        providerName: res.providerName,
        model: res.model,
        hadScreenshot: res.hadScreenshot,
        statesVisited: res.statesVisited,
        timeline: res.timeline,
      });

      setStage('done');
    } catch (e) {
      setStage('error');
      setError(toScanError(e, store.providers.length > 0));
    } finally {
      agentRef.current = null;
    }
  }, [clearIssueMarkers, refreshTab]);

  const pauseAgent = useCallback(() => {
    agentRef.current?.pause();
  }, []);

  const resumeAgent = useCallback(() => {
    agentRef.current?.resume();
  }, []);

  const stopAgent = useCallback(() => {
    agentRef.current?.stop();
  }, []);

  /**
   * Fast Single-Viewport Snapshot Scan (Preserved original feature).
   */
  const runQuickScan = useCallback(async () => {
    retryRef.current = () => { void runQuickScan(); };
    setError(null);
    setOutcome(null);
    setAgentProgress(null);
    await clearIssueMarkers();

    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (tab?.id === undefined) {
      setStage('error');
      setError({ kind: 'message', message: 'No active tab found. Open a website and try again.' });
      return;
    }
    if (!isScannableUrl(tab.url)) {
      setStage('error');
      setScannable(false);
      setError({ kind: 'message', message: 'This page cannot be scanned by Chrome extensions.' });
      return;
    }

    const store = await loadAIStore();
    const active = getActiveProvider(store);
    const blockers = scanBlockers(active);
    if (blockers.length > 0) {
      setStage('error');
      await refreshTab();
      setError({ kind: 'blockers', blockers, hasProviders: store.providers.length > 0 });
      return;
    }
    const config = active as AIProviderConfig;

    try {
      quickGlowTabRef.current = tab.id;
      await setScanIndicator(tab.id, `Inspectra is scanning ${sanitizeReportedUrl(tab.url ?? '')}`);
      advanceStages();
      await ensureScanner(tab.id);
      const res = await sendToTab<ScanResponse>(tab.id, MSG_SCAN_FRONTEND, 60000);
      if (!res?.ok || !res.analysis) {
        throw new Error(res?.error || 'The page did not return scan data. Reload the page and retry.');
      }
      const analysis = res.analysis;
      setStage('analyzing');

      let screenshot: string | null = null;
      if (store.includeScreenshot) {
        try {
          screenshot = await captureScreenshot(tab.id);
        } catch {
          screenshot = null;
        }
      }

      const audit = await runAudit(config, analysis, { screenshot });
      const adapter = getAdapter(config.format);

      setOutcome({
        audit,
        fixPrompt: adapter.buildFixPrompt(config, audit, analysis.page),
        page: analysis.page,
        providerName: config.name,
        model: config.model,
        hadScreenshot: !!screenshot,
      });
      setStage('done');
    } catch (e) {
      setStage('error');
      setError(toScanError(e, store.providers.length > 0));
    } finally {
      stopStages();
      if (quickGlowTabRef.current === tab.id) quickGlowTabRef.current = null;
      await clearScanIndicator(tab.id);
    }
  }, [advanceStages, stopStages, refreshTab, clearIssueMarkers]);

  const startSiteScan = useCallback(async (options: SiteScanOptions) => {
    retryRef.current = () => { void startSiteScan(options); };
    setError(null);
    setOutcome(null);
    setAgentProgress(null);
    setCrawlProgress(null);
    stopCrawlRef.current = false;
    pausedCrawlRef.current = false;
    resumeCrawlRef.current = null;
    await clearIssueMarkers();

    const [activeTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    const startUrl = normalizeCrawlUrl(options.startUrl, options.startUrl);
    if (activeTab?.id === undefined || !isScannableUrl(activeTab.url) || !startUrl) {
      setStage('error');
      setError({ kind: 'message', message: 'Enter a valid HTTP(S) starting URL on the active website.' });
      return;
    }
    if (options.mode === 'custom' && !options.categories?.length) {
      setStage('error');
      setError({ kind: 'message', message: 'Select at least one inspection category for a Custom Scan.' });
      return;
    }
    try {
      if (new URL(startUrl).origin !== new URL(activeTab.url ?? '').origin) {
        throw new Error('Custom scans must stay on the active website’s origin.');
      }
    } catch (e) {
      setStage('error');
      setError({ kind: 'message', message: e instanceof Error ? e.message : 'Invalid starting URL.' });
      return;
    }

    const store = await loadAIStore();
    const active = getActiveProvider(store);
    const blockers = scanBlockers(active);
    if (blockers.length > 0) {
      setStage('error');
      await refreshTab();
      setError({ kind: 'blockers', blockers, hasProviders: store.providers.length > 0 });
      return;
    }
    const config = active as AIProviderConfig;
    const maxPages = Math.max(1, Math.min(10, Math.floor(options.maxPages) || 5));
    const maxDepth = Math.max(0, Math.min(5, Math.floor(options.maxDepth) || 0));
    const includePatterns = options.includePatterns ?? [];
    const excludePatterns = options.excludePatterns ?? [];
    const auditCategories = options.categories ?? [];
    const queue: Array<{ url: string; depth: number }> = [{ url: startUrl, depth: 0 }];
    const queued = new Set([startUrl]);
    const discoveredUrls = new Set([startUrl]);
    const scanned: WebsiteAnalysis[] = [];
    const failedUrls: string[] = [];
    const skippedUrls = new Set<string>();
    let firstFailureMessage = '';
    let scanTabId: number | null = null;
    setStage('crawling');
    setCrawlProgress({
      mode: options.mode,
      currentUrl: startUrl,
      pagesDiscovered: discoveredUrls.size,
      pagesScanned: 0,
      pagesFailed: 0,
      pagesSkipped: 0,
      maxPages,
      status: 'running',
    });

    const waitWhilePaused = async () => {
      while (pausedCrawlRef.current && !stopCrawlRef.current) {
        setCrawlProgress((previous) => previous ? { ...previous, status: 'paused' } : previous);
        await pausePromiseRef.current;
      }
      setCrawlProgress((previous) => previous ? { ...previous, status: 'running' } : previous);
    };

    try {
      const tab = await chrome.tabs.create({ url: 'about:blank', active: false });
      if (tab.id === undefined) throw new Error('Could not create a temporary tab for safe background scanning.');
      scanTabId = tab.id;
      scanTabRef.current = tab.id;
      await navigateTabAndWait(tab.id, startUrl);

      while (queue.length > 0 && scanned.length < maxPages && !stopCrawlRef.current) {
        await waitWhilePaused();
        if (stopCrawlRef.current) break;
        const current = queue.shift();
        if (!current) break;
        setCrawlProgress((previous) => previous ? { ...previous, currentUrl: sanitizeReportedUrl(current.url) } : previous);
        try {
          if (current.url !== startUrl) {
            await navigateTabAndWait(tab.id, current.url);
          }
          const currentTab = await chrome.tabs.get(tab.id);
          if (!isScannableUrl(currentTab.url) || new URL(currentTab.url ?? '').origin !== new URL(startUrl).origin) {
            throw new Error('A redirect left the starting website. The redirected page was not inspected.');
          }
          await new Promise((resolve) => window.setTimeout(resolve, 600));
          await setScanIndicator(tab.id, `Inspectra is scanning ${sanitizeReportedUrl(current.url)}`);
          const response = await sendToTab<ScanResponse>(tab.id, MSG_SCAN_FRONTEND, 45000);
          if (!response?.ok || !response.analysis) {
            throw new Error(response?.error || 'Page did not return inspection evidence.');
          }
          if (new URL(response.analysis.page.url).origin !== new URL(startUrl).origin) {
            throw new Error('A redirect left the starting website. The redirected page was not inspected.');
          }
          scanned.push(response.analysis);
          setCrawlProgress((previous) => previous ? {
            ...previous,
            pagesScanned: scanned.length,
            pagesDiscovered: discoveredUrls.size,
            pagesFailed: failedUrls.length,
          } : previous);

          for (const link of response.discoveredLinks ?? []) {
            const normalized = normalizeCrawlUrl(link, current.url);
            if (!normalized) continue;
            discoveredUrls.add(normalized);
            if (!isAllowedCrawlUrl(normalized, startUrl, includePatterns, excludePatterns)) {
              skippedUrls.add(normalized);
              continue;
            }
            if (queued.has(normalized)) continue;
            queued.add(normalized);
            if (current.depth < maxDepth) queue.push({ url: normalized, depth: current.depth + 1 });
            else skippedUrls.add(normalized);
          }
          setCrawlProgress((previous) => previous ? {
            ...previous,
            pagesDiscovered: discoveredUrls.size,
            pagesSkipped: skippedUrls.size,
          } : previous);
        } catch (e) {
          if (stopCrawlRef.current) break;
          failedUrls.push(current.url);
          if (!firstFailureMessage) {
            firstFailureMessage = e instanceof Error ? e.message : 'Page inspection failed.';
          }
          setCrawlProgress((previous) => previous ? { ...previous, pagesFailed: failedUrls.length } : previous);
        }
      }

      const unscannedUrls = queue.map((item) => item.url);
      unscannedUrls.forEach((url) => skippedUrls.add(url));
      if (scanned.length === 0) {
        throw new Error(stopCrawlRef.current
          ? 'No pages were inspected before the scan was stopped.'
          : `No pages could be inspected. ${firstFailureMessage || 'Check the URL and try again.'}`);
      }

      const first = scanned[0];
      const crawledPages: PageEvidence[] = scanned.map((analysis) => ({
        page: analysis.page,
        elements: analysis.elements.slice(0, 60),
        layoutSignals: analysis.layoutSignals.slice(0, 32),
        responsive: analysis.responsive,
        performance: analysis.performance,
      }));
      const crawlSummary: CrawlSummary = {
        mode: options.mode,
        startUrl: sanitizeReportedUrl(startUrl),
        pagesDiscovered: discoveredUrls.size,
        pagesScanned: scanned.length,
        pagesSkipped: skippedUrls.size,
        pagesFailed: failedUrls.length,
        scannedUrls: scanned.map((analysis) => analysis.page.url),
        failedUrls: failedUrls.map(sanitizeReportedUrl),
        viewport: { width: first.page.viewportWidth, height: first.page.viewportHeight },
      };
      const aggregate: WebsiteAnalysis = {
        ...first,
        elementCount: crawledPages.reduce((count, page) => count + page.elements.length, 0),
        elements: [],
        layoutSignals: [],
        crawledPages,
        crawlSummary,
        auditCategories: auditCategories.length ? auditCategories : undefined,
      };
      setStage('analyzing');
      const audit = consolidateIssues(await runAudit(config, aggregate), crawlSummary.scannedUrls);
      const adapter = getAdapter(config.format);
      setOutcome({
        audit,
        fixPrompt: adapter.buildFixPrompt(config, audit, first.page),
        page: first.page,
        providerName: config.name,
        model: config.model,
        hadScreenshot: false,
        crawlSummary,
      });
      setStage('done');
    } catch (e) {
      setStage('error');
      setError(toScanError(e, store.providers.length > 0));
    } finally {
      scanTabRef.current = null;
      if (scanTabId !== null) {
        await clearScanIndicator(scanTabId);
        try {
          await chrome.tabs.remove(scanTabId);
        } catch {
          // The user may have closed the temporary tab.
        }
      }
    }
  }, [clearIssueMarkers, refreshTab]);

  const pauseSiteScan = useCallback(() => {
    if (stage !== 'crawling' || pausedCrawlRef.current) return;
    pausedCrawlRef.current = true;
    pausePromiseRef.current = new Promise((resolve) => {
      resumeCrawlRef.current = resolve;
    });
    setCrawlProgress((previous) => previous ? { ...previous, status: 'paused' } : previous);
  }, [stage]);

  const resumeSiteScan = useCallback(() => {
    pausedCrawlRef.current = false;
    resumeCrawlRef.current?.();
    resumeCrawlRef.current = null;
    pausePromiseRef.current = null;
  }, []);

  const stopSiteScan = useCallback(() => {
    stopCrawlRef.current = true;
    resumeSiteScan();
    const tabId = scanTabRef.current;
    if (tabId !== null) {
      void clearScanIndicator(tabId);
      void chrome.tabs.remove(tabId).catch(() => undefined);
    }
    const quickTabId = quickGlowTabRef.current;
    if (quickTabId !== null) {
      quickGlowTabRef.current = null;
      void clearScanIndicator(quickTabId);
    }
  }, [resumeSiteScan]);

  const reset = useCallback(() => {
    stopStages();
    agentRef.current?.stop();
    agentRef.current = null;
    stopSiteScan();
    setStage('idle');
    setAgentProgress(null);
    setCrawlProgress(null);
    setError(null);
    setOutcome(null);
  }, [stopStages, stopSiteScan]);

  const retryLastScan = useCallback(() => retryRef.current(), []);

  return {
    stage,
    domain,
    pageUrl,
    scannable,
    aiStatus,
    outcome,
    error,
    agentProgress,
    crawlProgress,
    startAgentAudit,
    pauseAgent,
    resumeAgent,
    stopAgent,
    runQuickScan,
    startSiteScan,
    pauseSiteScan,
    resumeSiteScan,
    stopSiteScan,
    retryLastScan,
    reset,
    refreshTab,
    switchActive,
    setIssueMarkers,
    clearIssueMarkers,
    focusIssue,
  };
}
