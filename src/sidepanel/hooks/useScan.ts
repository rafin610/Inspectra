import { useCallback, useEffect, useRef, useState } from 'react';
import { AgentCore, type AgentProgress } from '../../agent/agent-core';
import { AuditError, CancelledError, ConfigError, getAdapter } from '../../ai/adapters';
import { runContextualAIAnalysis } from '../../ai/analyzer';
import { LOCAL_AUDIT_MODEL, LOCAL_AUDIT_PROVIDER, runLocalAudit } from '../../ai/local-analyzer';
import { generateFixPrompt } from '../../ai/prompt-generator';
import { captureScreenshot } from '../../content/screenshot-manager';
import { isAllowedCrawlUrl, normalizeCrawlUrl, sanitizeReportedUrl } from '../../crawl/url-utils';
import { getActiveProvider, loadAIStore, scanBlockers, setActiveProvider } from '../../settings/storage';
import { AI_STORE_KEY } from '../../shared/constants';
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
  AIInsightsResult,
  AIProviderConfig,
  AuditIssue,
  AuditMode,
  AuditResult,
  CrawlSummary,
  ExplorationStep,
  IssueCategory,
  PageEvidence,
  ScanResponse,
  ScanTelemetry,
  StateRecord,
  WebsiteAnalysis,
} from '../../shared/types';

export type ScanStage =
  | 'idle'
  | 'scanning'
  | 'analyzing'
  | 'exploring'
  | 'crawling'
  | 'done'
  | 'error';

export const STAGE_LABELS: { stage: ScanStage; label: string }[] = [
  { stage: 'scanning', label: 'Inspecting rendered page evidence' },
  { stage: 'analyzing', label: 'Building the audit report' },
];

export type AIAnalysisStatus = 'idle' | 'loading' | 'done' | 'error';

export interface ScanOutcome {
  audit: AuditResult;
  fixPrompt: string;
  page: WebsiteAnalysis['page'];
  providerName: string;
  model: string;
  hadScreenshot: boolean;
  auditMode: AuditMode;
  fallbackNotice?: string;
  rawAnalysis?: WebsiteAnalysis;
  aiInsights?: AIInsightsResult;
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

function aggregateTelemetry(pages: WebsiteAnalysis[]): ScanTelemetry | undefined {
  const list = pages.map((p) => p.telemetry).filter((t): t is ScanTelemetry => Boolean(t));
  if (list.length === 0) return undefined;
  return {
    domNodeCount: list.reduce((max, t) => Math.max(max, t.domNodeCount), 0),
    maxDomDepth: list.reduce((max, t) => Math.max(max, t.maxDomDepth), 0),
    blockingHeadScripts: list.reduce((sum, t) => sum + t.blockingHeadScripts, 0),
    imagesCount: list.reduce((sum, t) => sum + t.imagesCount, 0),
    imagesMissingDimensions: list.reduce((sum, t) => sum + t.imagesMissingDimensions, 0),
    imagesMissingLazyLoad: list.reduce((sum, t) => sum + t.imagesMissingLazyLoad, 0),
    oversizedImagesCount: list.reduce((sum, t) => sum + t.oversizedImagesCount, 0),
    expensiveEffectsCount: list.reduce((sum, t) => sum + t.expensiveEffectsCount, 0),
    unreadableStylesheets: list.reduce((max, t) => Math.max(max, t.unreadableStylesheets), 0),
    responsiveMediaRules: list.reduce((max, t) => Math.max(max, t.responsiveMediaRules), 0),
    whitespaceAnomalies: list.reduce((sum, t) => sum + t.whitespaceAnomalies, 0),
  };
}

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
    const expected = normalizeCrawlUrl(url, url);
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
      if (tab.status === 'complete' && tab.url && normalizeCrawlUrl(tab.url, url) === expected) {
        finish();
      }
    }).catch((error: unknown) => {
      finish(error instanceof Error ? error : new Error('Could not navigate the temporary scan tab.'));
    });
  });
}

function consolidateIssues(audit: AuditResult, scannedUrls: string[]): AuditResult {
  const grouped = new Map<string, AuditResult['issues'][number]>();
  const severityRank: Record<AuditIssue['severity'], number> = {
    critical: 0,
    major: 1,
    important: 1,
    minor: 2,
    suggestion: 3,
    improvement: 3,
    'potential-cleanup': 3,
  };
  for (const issue of audit.issues) {
    const key = `${issue.category}|${issue.selector ?? ''}|${issue.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()}`;
    const existing = grouped.get(key);
    const urls = [...new Set((issue.affectedUrls ?? []).filter((url) => scannedUrls.includes(url)))];
    if (!existing) {
      grouped.set(key, {
        ...issue,
        affectedUrls: urls.length ? urls : (scannedUrls[0] ? [scannedUrls[0]] : undefined),
        occurrenceCount: Math.max(issue.occurrenceCount ?? 1, urls.length || 1),
      });
      continue;
    }
    const mergedUrls = [...new Set([...(existing.affectedUrls ?? []), ...urls])];
    existing.affectedUrls = mergedUrls.length ? mergedUrls : undefined;
    existing.occurrenceCount = mergedUrls.length || Math.max(existing.occurrenceCount ?? 1, issue.occurrenceCount ?? 1);
    if (issue.confidence > existing.confidence) {
      existing.evidence = issue.evidence;
      existing.confidence = issue.confidence;
    }
    existing.severity = severityRank[issue.severity] < severityRank[existing.severity]
      ? issue.severity
      : existing.severity;
    if (issue.suggestedFix.length > existing.suggestedFix.length) {
      existing.suggestedFix = issue.suggestedFix;
    }
    existing.recommendedFix = existing.recommendedFix.length >= issue.recommendedFix.length
      ? existing.recommendedFix
      : issue.recommendedFix;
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
  const [aiAnalysisStatus, setAiAnalysisStatus] = useState<AIAnalysisStatus>('idle');
  const [aiAnalysisError, setAiAnalysisError] = useState<ScanError | null>(null);

  // Autonomous Agent State
  const [agentProgress, setAgentProgress] = useState<AgentProgress | null>(null);
  const agentRef = useRef<AgentCore | null>(null);
  const scanTabRef = useRef<number | null>(null);
  const markerTabRef = useRef<number | null>(null);
  const stopCrawlRef = useRef(false);
  const pausedCrawlRef = useRef(false);
  const pausePromiseRef = useRef<Promise<void> | null>(null);
  const resumeCrawlRef = useRef<(() => void) | null>(null);
  const quickGlowTabRef = useRef<number | null>(null);
  const retryRef = useRef<() => void>(() => undefined);
  const busyRef = useRef(false);
  const aiBusyRef = useRef(false);
  const runIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const aiAbortRef = useRef<AbortController | null>(null);

  useEffect(() => () => {
    runIdRef.current += 1;
    busyRef.current = false;
    aiBusyRef.current = false;
    abortRef.current?.abort();
    abortRef.current = null;
    aiAbortRef.current?.abort();
    aiAbortRef.current = null;
    stopCrawlRef.current = true;
    resumeCrawlRef.current?.();
    agentRef.current?.stop();
    agentRef.current = null;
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
      // Markers belong to the page that was audited; never draw them on a
      // different document after a navigation.
      if (tabId === markerTabRef.current && (changeInfo.url || changeInfo.status === 'loading')) {
        markerTabRef.current = -1;
      }
    };
    chrome.tabs.onUpdated.addListener(onUpdated);
    return () => chrome.tabs.onUpdated.removeListener(onUpdated);
  }, []);

  const sendMarkerMessage = useCallback(async (type: string, payload: Record<string, unknown> = {}) => {
    try {
      const known = markerTabRef.current;
      if (known === -1) return;
      let tabId = known;
      if (tabId === null) {
        const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        tabId = tab?.id ?? null;
      }
      if (tabId !== null) await sendToTab(tabId, type, 3000, payload);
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

  useEffect(() => {
    if (!chrome?.storage?.onChanged) return;
    const listener = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string,
    ) => {
      if (areaName === 'local' && changes[AI_STORE_KEY]) {
        void refreshTab();
      }
    };
    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
  }, [refreshTab]);

  const switchActive = useCallback(
    async (id: string) => {
      await setActiveProvider(id);
      await refreshTab();
    },
    [refreshTab],
  );

  /**
   * Primary: Autonomous AI Agent Exploration and Frontend Audit (Section 2, 18, 19).
   */
  const startAgentAudit = useCallback(async () => {
    if (busyRef.current) return;
    const runId = ++runIdRef.current;
    busyRef.current = true;
    retryRef.current = () => { void startAgentAudit(); };
    setError(null);
    setOutcome(null);
    setAgentProgress(null);
    setCrawlProgress(null);
    await clearIssueMarkers();

    let tabId: number | null = null;
    try {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      tabId = tab?.id ?? null;
      if (tabId === null) {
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
      if (!active || blockers.length > 0) {
        setStage('error');
        await refreshTab();
        setError({
          kind: 'blockers',
          blockers: active ? blockers : ['No AI provider is configured.'],
          hasProviders: store.providers.length > 0,
        });
        return;
      }

      setStage('exploring');
      markerTabRef.current = tabId;
      quickGlowTabRef.current = tabId;
      await setScanIndicator(tabId, `Inspectra agent is exploring ${sanitizeReportedUrl(tab.url ?? '')}`);
      await ensureScanner(tabId);

      const agent = new AgentCore(
        tabId,
        active,
        { maxSteps: 30, maxClicks: 15, maxScrolls: 15, maxDurationSec: 180 },
        {
          onProgress: (p) => {
            if (runId === runIdRef.current) setAgentProgress(p);
          },
          onIssueFound: () => {},
        },
        store.includeScreenshot,
      );
      agentRef.current = agent;

      const res = await agent.start();
      if (runId !== runIdRef.current) return;

      setOutcome({
        audit: res.audit,
        fixPrompt: res.fixPrompt,
        page: res.page,
        providerName: res.providerName,
        model: res.model,
        hadScreenshot: res.hadScreenshot,
        auditMode: res.auditMode,
        fallbackNotice: res.fallbackNotice,
        statesVisited: res.statesVisited,
        timeline: res.timeline,
      });

      setStage('done');
    } catch (e) {
      if (runId !== runIdRef.current || e instanceof CancelledError) return;
      setStage('error');
      setError(toScanError(e, true));
    } finally {
      agentRef.current = null;
      if (runId === runIdRef.current) {
        quickGlowTabRef.current = null;
        if (tabId !== null) await clearScanIndicator(tabId);
        busyRef.current = false;
      }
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
   * Fast Single-Viewport Standard Scan (Always local — never contacts external AI automatically).
   */
  const runQuickScan = useCallback(async () => {
    if (busyRef.current) return;
    const runId = ++runIdRef.current;
    const controller = new AbortController();
    abortRef.current = controller;
    aiAbortRef.current?.abort();
    aiAbortRef.current = null;
    aiBusyRef.current = false;
    busyRef.current = true;
    retryRef.current = () => { void runQuickScan(); };
    setError(null);
    setOutcome(null);
    setAgentProgress(null);
    setCrawlProgress(null);
    setAiAnalysisStatus('idle');
    setAiAnalysisError(null);
    await clearIssueMarkers();

    let tabId: number | null = null;
    try {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      tabId = tab?.id ?? null;
      if (tabId === null) {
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

      markerTabRef.current = tabId;
      quickGlowTabRef.current = tabId;
      setStage('scanning');
      await setScanIndicator(tabId, `Inspectra is scanning ${sanitizeReportedUrl(tab.url ?? '')}`);
      const res = await sendToTab<ScanResponse>(tabId, MSG_SCAN_FRONTEND, 60000);
      if (!res?.ok || !res.analysis) {
        throw new Error(res?.error || 'The page did not return scan data. Reload the page and retry.');
      }
      if (runId !== runIdRef.current) return;
      const analysis = res.analysis;
      setStage('analyzing');

      const audit = runLocalAudit(analysis);
      if (runId !== runIdRef.current) return;

      setOutcome({
        audit,
        fixPrompt: generateFixPrompt(audit, analysis.page),
        page: analysis.page,
        providerName: LOCAL_AUDIT_PROVIDER,
        model: LOCAL_AUDIT_MODEL,
        hadScreenshot: false,
        auditMode: 'local',
        rawAnalysis: analysis,
      });
      setStage('done');
    } catch (e) {
      if (runId !== runIdRef.current || e instanceof CancelledError) return;
      setStage('error');
      setError(toScanError(e, aiStatus.kind !== 'none'));
    } finally {
      if (runId === runIdRef.current && tabId !== null) {
        if (quickGlowTabRef.current === tabId) quickGlowTabRef.current = null;
        await clearScanIndicator(tabId);
      }
      if (runId === runIdRef.current) {
        busyRef.current = false;
        if (abortRef.current === controller) abortRef.current = null;
      }
    }
  }, [aiStatus.kind, clearIssueMarkers]);

  const startSiteScan = useCallback(async (options: SiteScanOptions) => {
    if (busyRef.current) return;
    const runId = ++runIdRef.current;
    const controller = new AbortController();
    abortRef.current = controller;
    aiAbortRef.current?.abort();
    aiAbortRef.current = null;
    aiBusyRef.current = false;
    busyRef.current = true;
    retryRef.current = () => { void startSiteScan(options); };
    setError(null);
    setOutcome(null);
    setAgentProgress(null);
    setCrawlProgress(null);
    setAiAnalysisStatus('idle');
    setAiAnalysisError(null);
    stopCrawlRef.current = false;
    pausedCrawlRef.current = false;
    resumeCrawlRef.current = null;
    await clearIssueMarkers();

    const startUrl = normalizeCrawlUrl(options.startUrl, options.startUrl);
    let scanTabId: number | null = null;
    let activeTabId: number | null = null;
    try {
      const [activeTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      activeTabId = activeTab?.id ?? null;
      if (activeTabId === null || !isScannableUrl(activeTab.url) || !startUrl) {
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

      const maxPages = Math.max(1, Math.min(10, Math.floor(options.maxPages) || 5));
      const maxDepth = Math.max(0, Math.min(5, Math.floor(options.maxDepth) || 0));
      const includePatterns = options.includePatterns ?? [];
      const excludePatterns = options.excludePatterns ?? [];
      const auditCategories = options.categories ?? [];
      const queue: Array<{ url: string; depth: number }> = [{ url: startUrl, depth: 0 }];
      const queued = new Set([startUrl]);
      const discoveredUrls = new Set([startUrl]);
      const scanned: WebsiteAnalysis[] = [];
      const scannedUrlSet = new Set<string>();
      const failedUrls: string[] = [];
      const skippedUrls = new Set<string>();
      let firstFailureMessage = '';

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
          const landingUrl = normalizeCrawlUrl(currentTab.url ?? '', startUrl);
          if (!landingUrl || !isScannableUrl(currentTab.url) || new URL(landingUrl).origin !== new URL(startUrl).origin) {
            throw new Error('A redirect left the starting website. The redirected page was not inspected.');
          }
          if (scannedUrlSet.has(landingUrl)) {
            skippedUrls.add(landingUrl);
            continue;
          }
          await new Promise((resolve) => window.setTimeout(resolve, 600));
          await setScanIndicator(tab.id, `Inspectra is scanning ${sanitizeReportedUrl(current.url)}`);
          const response = await sendToTab<ScanResponse>(tab.id, MSG_SCAN_FRONTEND, 45000);
          if (!response?.ok || !response.analysis) {
            throw new Error(response?.error || 'Page did not return inspection evidence.');
          }
          const analysis = response.analysis;
          const pageUrlKey = normalizeCrawlUrl(analysis.page.url, analysis.page.url) ?? analysis.page.url;
          if (scannedUrlSet.has(pageUrlKey)) {
            skippedUrls.add(pageUrlKey);
            continue;
          }
          if (new URL(analysis.page.url).origin !== new URL(startUrl).origin) {
            throw new Error('A redirect left the starting website. The redirected page was not inspected.');
          }
          scannedUrlSet.add(pageUrlKey);
          scanned.push(analysis);
          discoveredUrls.add(pageUrlKey);
          setCrawlProgress((previous) => previous ? {
            ...previous,
            pagesScanned: scanned.length,
            pagesDiscovered: discoveredUrls.size,
            pagesFailed: failedUrls.length,
          } : previous);

          for (const link of response.discoveredLinks ?? []) {
            const normalized = normalizeCrawlUrl(link, analysis.page.url);
            if (!normalized) continue;
            if (!isAllowedCrawlUrl(normalized, startUrl, includePatterns, excludePatterns)) {
              skippedUrls.add(normalized);
              continue;
            }
            discoveredUrls.add(normalized);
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

      if (queue.length) queue.forEach((item) => skippedUrls.add(item.url));
      if (scanned.length === 0) {
        throw new Error(stopCrawlRef.current
          ? 'No pages were inspected before the scan was stopped.'
          : `No pages could be inspected. ${firstFailureMessage || 'Check the URL and try again.'}`);
      }
      if (runId !== runIdRef.current) return;

      const first = scanned[0];
      const crawledPages: PageEvidence[] = scanned.map((analysis) => ({
        page: analysis.page,
        elements: analysis.elements.slice(0, 60),
        layoutSignals: analysis.layoutSignals.slice(0, 80),
        responsive: analysis.responsive,
        performance: analysis.performance,
        clutter: analysis.clutter,
        telemetry: analysis.telemetry,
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
        skippedUrls: [...skippedUrls].map(sanitizeReportedUrl).filter(Boolean).slice(0, 50),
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
        telemetry: aggregateTelemetry(scanned),
      };
      if (scannedUrlSet.size > 0) {
        const activeUrlKey = activeTabId !== null
          ? normalizeCrawlUrl((await chrome.tabs.get(activeTabId).catch(() => null))?.url ?? '', startUrl)
          : null;
        const firstUrlKey = normalizeCrawlUrl(first.page.url, startUrl);
        markerTabRef.current = activeUrlKey && firstUrlKey && activeUrlKey === firstUrlKey ? activeTabId : -1;
      }

      setStage('analyzing');
      const localAudit = runLocalAudit(aggregate);
      if (runId !== runIdRef.current) return;

      const audit = consolidateIssues(localAudit, crawlSummary.scannedUrls);
      setOutcome({
        audit,
        fixPrompt: generateFixPrompt(audit, first.page),
        page: first.page,
        providerName: LOCAL_AUDIT_PROVIDER,
        model: LOCAL_AUDIT_MODEL,
        hadScreenshot: false,
        auditMode: 'local',
        rawAnalysis: aggregate,
        crawlSummary,
      });
      setStage('done');
    } catch (e) {
      if (runId !== runIdRef.current || e instanceof CancelledError) return;
      setStage('error');
      setError(toScanError(e, aiStatus.kind !== 'none'));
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
      if (runId === runIdRef.current) {
        busyRef.current = false;
        if (abortRef.current === controller) abortRef.current = null;
      }
    }
  }, [aiStatus.kind, clearIssueMarkers]);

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
  }, [resumeSiteScan]);

  const runAIAnalysis = useCallback(async () => {
    if (aiBusyRef.current || !outcome?.rawAnalysis) return;
    const scanRunId = runIdRef.current;
    const rawAnalysis = outcome.rawAnalysis;
    const localAudit = outcome.audit;
    const controller = new AbortController();
    aiAbortRef.current?.abort();
    aiAbortRef.current = controller;
    aiBusyRef.current = true;
    setAiAnalysisStatus('loading');
    setAiAnalysisError(null);

    try {
      const store = await loadAIStore();
      const active = getActiveProvider(store);
      const blockers = scanBlockers(active);
      const adapterGaps = active ? getAdapter(active.format).validate(active) : [];
      const gaps = blockers.length > 0 ? blockers : adapterGaps.filter((g) => !g.startsWith('Provider name'));
      if (!active || gaps.length > 0) {
        throw new ConfigError(active ? gaps : ['No AI provider is configured.']);
      }

      let screenshot: string | null = null;
      if (store.includeScreenshot && !outcome.crawlSummary) {
        try {
          const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
          const currentUrl = sanitizeReportedUrl(tab?.url ?? '');
          if (tab?.id !== undefined && currentUrl && currentUrl === outcome.page.url) {
            screenshot = await captureScreenshot(tab.id);
          }
        } catch {
          screenshot = null;
        }
      }

      const aiInsights = await runContextualAIAnalysis(active, rawAnalysis, localAudit, {
        screenshot,
        signal: controller.signal,
      });
      if (scanRunId !== runIdRef.current) return;

      const updatedPrompt = getAdapter(active.format).buildFixPrompt(
        active,
        localAudit,
        outcome.page,
        outcome.timeline,
        outcome.statesVisited,
        aiInsights,
      );

      setOutcome((prev) =>
        prev
          ? {
              ...prev,
              aiInsights,
              fixPrompt: updatedPrompt,
            }
          : prev,
      );
      setAiAnalysisStatus('done');
    } catch (e) {
      if (scanRunId !== runIdRef.current || e instanceof CancelledError) return;
      setAiAnalysisStatus('error');
      setAiAnalysisError(toScanError(e, aiStatus.kind !== 'none'));
    } finally {
      if (aiAbortRef.current === controller) aiAbortRef.current = null;
      aiBusyRef.current = false;
    }
  }, [aiStatus.kind, outcome]);

  const cancelAIAnalysis = useCallback(() => {
    aiAbortRef.current?.abort();
    aiAbortRef.current = null;
    aiBusyRef.current = false;
    setAiAnalysisStatus((prev) => (prev === 'loading' ? 'idle' : prev));
  }, []);

  const reset = useCallback(() => {
    runIdRef.current += 1;
    busyRef.current = false;
    aiBusyRef.current = false;
    abortRef.current?.abort();
    abortRef.current = null;
    aiAbortRef.current?.abort();
    aiAbortRef.current = null;
    agentRef.current?.stop();
    agentRef.current = null;
    stopCrawlRef.current = true;
    resumeSiteScan();
    const tabId = scanTabRef.current;
    scanTabRef.current = null;
    if (tabId !== null) void chrome.tabs.remove(tabId).catch(() => undefined);
    const quickTabId = quickGlowTabRef.current;
    quickGlowTabRef.current = null;
    if (quickTabId !== null) void clearScanIndicator(quickTabId);
    markerTabRef.current = null;
    void clearIssueMarkers();
    setStage('idle');
    setAgentProgress(null);
    setCrawlProgress(null);
    setAiAnalysisStatus('idle');
    setAiAnalysisError(null);
    setError(null);
    setOutcome(null);
  }, [clearIssueMarkers, resumeSiteScan]);

  const retryLastScan = useCallback(() => retryRef.current(), []);

  return {
    stage,
    domain,
    pageUrl,
    scannable,
    aiStatus,
    aiAnalysisStatus,
    aiAnalysisError,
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
    runAIAnalysis,
    cancelAIAnalysis,
    retryLastScan,
    reset,
    refreshTab,
    switchActive,
    setIssueMarkers,
    clearIssueMarkers,
    focusIssue,
  };
}
