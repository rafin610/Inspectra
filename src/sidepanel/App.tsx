import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Settings from '../settings/Settings';
import type { AuditIssue, ExplorationStep, IssueCategory, IssueSeverity, StateRecord } from '../shared/types';
import AgentExploringView from './components/AgentExploringView';
import IssueCard from './components/IssueCard';
import ProgressSteps from './components/ProgressSteps';
import PromptView from './components/PromptView';
import { SEVERITY_DOT, SEVERITY_STYLE, severityLabel } from './components/severity';
import { useScan, type AIStatus, type CrawlProgress, type ScanError, type SiteScanOptions } from './hooks/useScan';
import type { CrawlSummary } from '../shared/types';
import { MSG_CLOSE_OVERLAY, MSG_MINIMIZE_OVERLAY } from '../shared/messages';
import { sanitizeReportedUrl } from '../crawl/url-utils';

type View = 'main' | 'settings';

/**
 * Close asks the page's content script to remove the overlay host.
 *
 * The Inspectra UI runs inside a cross-origin iframe, so it cannot remove
 * its own overlay DOM directly. The content script owns the overlay and
 * is the only context that can detach it cleanly. We send it a message and
 * it removes #inspectra-floating-overlay-host.
 */
function sendOverlayMessage(type: string): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage({ type }, (response?: { ok?: boolean; removed?: boolean }) => {
        if (chrome.runtime.lastError) {
          resolve(false);
          return;
        }
        resolve(response?.ok ?? false);
      });
    } catch {
      resolve(false);
    }
  });
}

function closeOverlay(): Promise<boolean> {
  return sendOverlayMessage(MSG_CLOSE_OVERLAY);
}

function minimizeOverlay(): Promise<boolean> {
  return sendOverlayMessage(MSG_MINIMIZE_OVERLAY);
}

const FILTERS: ('all' | IssueSeverity)[] = [
  'all',
  'critical',
  'major',
  'minor',
  'suggestion',
];

const CATEGORY_FILTERS: ('all' | IssueCategory)[] = [
  'all',
  'layout',
  'spacing',
  'typography',
  'color',
  'contrast',
  'responsive',
  'accessibility',
  'interaction',
  'components',
  'visual',
  'ux',
  'content',
  'cleanup',
];

const CUSTOM_CATEGORY_GROUPS: Array<{ label: string; categories: IssueCategory[] }> = [
  { label: 'Layout', categories: ['layout', 'spacing'] },
  { label: 'Responsive', categories: ['responsive'] },
  { label: 'Accessibility', categories: ['accessibility', 'contrast'] },
  { label: 'Typography', categories: ['typography'] },
  { label: 'Visual consistency', categories: ['visual', 'color'] },
  { label: 'UI/UX', categories: ['ux', 'components', 'content', 'cleanup'] },
  { label: 'Functionality', categories: ['interaction'] },
  { label: 'Performance indicators', categories: ['performance'] },
];
const ALL_AUDIT_CATEGORIES = CUSTOM_CATEGORY_GROUPS.flatMap((group) => group.categories);

export default function App() {
  const [view, setView] = useState<View>('main');
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('all');
  const [selectedIssueId, setSelectedIssueId] = useState<string | null>(null);
  const [showResults, setShowResults] = useState(false);
  const resultsHistoryEntry = useRef(false);

  const {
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
    focusIssue,
  } = useScan();

  useEffect(() => {
    refreshTab();
  }, [refreshTab]);

  const clearResultView = useCallback(() => {
    setShowResults(false);
    setFilter('all');
    setSelectedIssueId(null);
  }, []);

  const startNewScan = useCallback(() => {
    resultsHistoryEntry.current = false;
    window.history.replaceState(null, '', window.location.href);
    clearResultView();
    reset();
  }, [clearResultView, reset]);

  const returnToHome = useCallback(() => {
    if (resultsHistoryEntry.current) {
      window.history.back();
      return;
    }
    clearResultView();
  }, [clearResultView]);

  useEffect(() => {
    if (stage === 'done' && !resultsHistoryEntry.current) {
      window.history.pushState({ inspectraResults: true }, '', window.location.href);
      resultsHistoryEntry.current = true;
      setShowResults(true);
    }
  }, [stage]);

  useEffect(() => {
    const handlePopState = (event: PopStateEvent) => {
      if (event.state?.inspectraResults === true) {
        resultsHistoryEntry.current = true;
        setShowResults(true);
        return;
      }
      if (resultsHistoryEntry.current) {
        resultsHistoryEntry.current = false;
        clearResultView();
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [clearResultView]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (view === 'settings') {
          setView('main');
        } else {
          void minimizeOverlay();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [view]);

  useEffect(() => {
    const onMarkerClick = (message: { type?: string; issueId?: string }) => {
      if (message.type === 'INSPECTRA_ISSUE_MARKER_CLICK' && message.issueId) {
        setSelectedIssueId(message.issueId);
        setView('main');
      }
    };
    chrome.runtime.onMessage.addListener(onMarkerClick);
    return () => chrome.runtime.onMessage.removeListener(onMarkerClick);
  }, []);

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: outcome?.audit.issues.length ?? 0 };
    for (const i of outcome?.audit.issues ?? []) {
      const normalizedSev =
        i.severity === 'important' ? 'major' : i.severity === 'improvement' ? 'suggestion' : i.severity;
      c[normalizedSev] = (c[normalizedSev] ?? 0) + 1;
    }
    return c;
  }, [outcome]);

  const visibleIssues = useMemo(() => {
    if (!outcome) return [];
    if (filter === 'all') return outcome.audit.issues;
    return outcome.audit.issues.filter((i) => {
      const normalizedSev =
        i.severity === 'important' ? 'major' : i.severity === 'improvement' ? 'suggestion' : i.severity;
      return normalizedSev === filter;
    });
  }, [outcome, filter]);

  const busy = ['scanning', 'analyzing', 'exploring', 'crawling'].includes(stage);
  const reportPageUrl = sanitizeReportedUrl(outcome?.page.url || pageUrl);

  return (
    <div className="in-app flex min-h-screen flex-col">
      {/* Header */}
      <header className="in-header sticky top-0 z-10 px-4 py-3 backdrop-blur">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <img src="/icons/icon128.png" alt="" className="h-8 w-8 rounded-lg" />
            <div>
              <h1 className="in-title text-sm font-bold leading-tight">Inspectra</h1>
              <p className="in-caption text-[11px] leading-tight">Autonomous Frontend Audit Agent</p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => setView((v) => (v === 'settings' ? 'main' : 'settings'))}
              className="in-btn-ghost px-2.5 py-1.5 text-xs font-medium"
              aria-label="Settings"
            >
              {view === 'settings' ? '← Back' : '⚙ Settings'}
            </button>
            <button
              onClick={() => { void minimizeOverlay(); }}
              className="in-winbtn"
              aria-label="Minimize Inspectra"
              title="Minimize (keeps session state)"
            >
              —
            </button>
            <button
              onClick={() => { void closeOverlay(); }}
              className="in-winbtn in-winbtn-close"
              aria-label="Close Inspectra"
              title="Close panel"
            >
              ×
            </button>
          </div>
        </div>
        {showResults && stage === 'done' && (
          <div className="mt-3 flex items-center justify-between gap-2">
            <button
              onClick={returnToHome}
              className="in-btn-ghost flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium"
              aria-label="Back to scan configuration"
            >
              <span aria-hidden="true">←</span> Back
            </button>
            <button
              onClick={startNewScan}
              className="in-btn-primary px-3 py-1.5 text-xs font-semibold"
            >
              New Scan
            </button>
          </div>
        )}
        {domain && (
          <p className="in-caption mt-1.5 truncate text-xs">
            Target: <span className="in-body font-medium">{domain}</span>
          </p>
        )}
      </header>

      <main className="flex flex-1 flex-col gap-3 p-4">
        {view === 'settings' ? (
          <div className="in-card rounded-2xl p-4">
            <Settings onChanged={() => refreshTab()} />
          </div>
        ) : stage === 'idle' || (stage === 'done' && !showResults) ? (
          <IdleView
            domain={domain}
            pageUrl={pageUrl}
            scannable={scannable}
            aiStatus={aiStatus}
            onStartAgent={() => { setShowResults(false); void startAgentAudit(); }}
            onQuickScan={() => { setShowResults(false); runQuickScan(); }}
            onStartSiteScan={(options) => { setShowResults(false); void startSiteScan(options); }}
            onSettings={() => setView('settings')}
            onSwitch={switchActive}
          />
        ) : stage === 'exploring' ? (
          <AgentExploringView
            progress={agentProgress}
            onPause={pauseAgent}
            onResume={resumeAgent}
            onStop={stopAgent}
          />
        ) : stage === 'crawling' ? (
          <CrawlProgressView
            progress={crawlProgress}
            onPause={pauseSiteScan}
            onResume={resumeSiteScan}
            onStop={stopSiteScan}
          />
        ) : busy ? (
          <ProgressSteps stage={stage} />
        ) : stage === 'done' && outcome && showResults ? (
          <ResultsView
            summary={outcome.audit.summary}
            overall={outcome.audit.overallAssessment}
            providerName={outcome.providerName}
            model={outcome.model}
            auditMode={outcome.auditMode}
            fallbackNotice={outcome.fallbackNotice}
            hadScreenshot={outcome.hadScreenshot}
            counts={counts}
            filter={filter}
            setFilter={setFilter}
            issues={visibleIssues}
            totalIssues={outcome.audit.issues.length}
            cleanup={outcome.audit.potentialCleanup}
            prompt={outcome.fixPrompt}
            pageUrl={reportPageUrl}
            viewport={{ width: outcome.page.viewportWidth, height: outcome.page.viewportHeight }}
            selectedIssueId={selectedIssueId}
            statesVisited={outcome.statesVisited}
            timeline={outcome.timeline}
            crawlSummary={outcome.crawlSummary}
            onExport={() => {
              const report = {
                product: 'Inspectra',
                generatedAt: new Date().toISOString(),
                auditMode: outcome.auditMode,
                fallbackNotice: outcome.fallbackNotice,
                scan: outcome.crawlSummary ?? { mode: 'quick', url: outcome.page.url, viewport: `${outcome.page.viewportWidth}x${outcome.page.viewportHeight}` },
                provider: { name: outcome.providerName, model: outcome.model },
                screenshotIncludedInAIRequest: outcome.hadScreenshot,
                summary: outcome.audit.summary,
                overallAssessment: outcome.audit.overallAssessment,
                issues: outcome.audit.issues,
                potentialCleanup: outcome.audit.potentialCleanup,
                codingPrompt: outcome.fixPrompt,
              };
              const href = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }));
              const link = document.createElement('a');
              link.href = href;
              link.download = `inspectra-audit-${new Date().toISOString().slice(0, 10)}.json`;
              link.click();
              window.setTimeout(() => URL.revokeObjectURL(href), 1000);
            }}
            onFocusIssue={(issue) => {
              setSelectedIssueId(issue.id);
              if (!issue.affectedUrls?.length || issue.affectedUrls.includes(reportPageUrl)) void focusIssue(issue);
            }}
            onMarkerIssues={setIssueMarkers}
            onScanAgain={() => {
              startNewScan();
            }}
          />
        ) : (
          <ErrorView
            error={error ?? { kind: 'message', message: 'Something went wrong.' }}
            scannable={scannable}
            onRetry={() => {
              reset();
              retryLastScan();
            }}
            onSettings={() => setView('settings')}
          />
        )}
      </main>

      <footer className="in-footer px-4 py-2">
        <p className="text-center text-[11px]">
          Local-rules scans stay in your browser. AI scans send page evidence only to your configured provider.
        </p>
      </footer>
    </div>
  );
}



/* ── Idle View ───────────────────────────────────────────────────────────── */

function IdleView({
  domain,
  pageUrl,
  scannable,
  aiStatus,
  onStartAgent,
  onQuickScan,
  onStartSiteScan,
  onSettings,
  onSwitch,
}: {
  domain: string;
  pageUrl: string;
  scannable: boolean;
  aiStatus: AIStatus;
  onStartAgent: () => void;
  onQuickScan: () => void;
  onStartSiteScan: (options: SiteScanOptions) => void;
  onSettings: () => void;
  onSwitch: (id: string) => void;
}) {
  const [mode, setMode] = useState<'quick' | 'deep' | 'custom'>('quick');
  const [startUrl, setStartUrl] = useState(pageUrl);
  const [maxPages, setMaxPages] = useState(5);
  const [maxDepth, setMaxDepth] = useState(2);
  const [includePatterns, setIncludePatterns] = useState('');
  const [excludePatterns, setExcludePatterns] = useState('');
  const [categories, setCategories] = useState<IssueCategory[]>(ALL_AUDIT_CATEGORIES);

  useEffect(() => setStartUrl(pageUrl), [pageUrl]);

  const launchSiteScan = (scanMode: 'deep' | 'custom') => onStartSiteScan({
    mode: scanMode,
    startUrl: scanMode === 'deep' ? pageUrl : startUrl || pageUrl,
    maxPages: scanMode === 'deep' ? 5 : maxPages,
    maxDepth: scanMode === 'deep' ? 2 : maxDepth,
    includePatterns: scanMode === 'custom' ? includePatterns.split(/\n|,/).map((value) => value.trim()).filter(Boolean) : [],
    excludePatterns: scanMode === 'custom' ? excludePatterns.split(/\n|,/).map((value) => value.trim()).filter(Boolean) : [],
    categories: scanMode === 'custom' ? categories : ALL_AUDIT_CATEGORIES,
  });

  const toggleCategoryGroup = (group: IssueCategory[]) => {
    setCategories((current) => {
      const selected = group.every((category) => current.includes(category));
      return selected
        ? current.filter((category) => !group.includes(category))
        : [...new Set([...current, ...group])];
    });
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="in-card rounded-2xl p-5 text-center">
        <img src="/icons/icon128.png" alt="" className="mx-auto mb-3 h-16 w-16 rounded-2xl" />
        <h2 className="in-title text-base font-bold">Frontend AI Auditor</h2>
        <p className="in-body mx-auto mt-1.5 max-w-xs text-[13px] leading-relaxed">
          Autonomous browser agent that explores, tests, and audits your live frontend, then generates a complete fix prompt.
        </p>
        {domain && (
          <p className="in-chip mt-2 inline-block rounded-full px-3 py-1 font-mono text-xs">
            {domain}
          </p>
        )}

        {/* Active AI selector */}
        {aiStatus.kind === 'ready' && (
          <div className="mx-auto mt-3 max-w-xs text-left">
            <p className="in-label">Active AI Model</p>
            {aiStatus.all.length > 1 ? (
              <select
                value={aiStatus.active.id}
                onChange={(e) => onSwitch(e.target.value)}
                className="in-input mt-1 text-xs font-medium"
                aria-label="Active AI provider"
              >
                {aiStatus.all.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.model})
                  </option>
                ))}
              </select>
            ) : (
              <p className="in-body mt-1 truncate text-xs font-medium">
                {aiStatus.active.name} — <span className="font-mono">{aiStatus.active.model}</span>
              </p>
            )}
          </div>
        )}

        <div className="mt-4 grid grid-cols-3 gap-1.5" role="tablist" aria-label="Scan mode">
          {(['quick', 'deep', 'custom'] as const).map((scanMode) => (
            <button
              key={scanMode}
              role="tab"
              aria-selected={mode === scanMode}
              onClick={() => setMode(scanMode)}
              className={`rounded-lg px-2 py-2 text-xs font-semibold capitalize ${mode === scanMode ? 'in-filter-active' : 'in-filter-idle'}`}
            >
              {scanMode === 'quick' ? 'Quick' : scanMode === 'deep' ? 'Deep' : 'Custom'}
            </button>
          ))}
        </div>

        {mode === 'custom' && (
          <div className="mt-3 flex flex-col gap-2 text-left">
            <label className="in-label">
              Starting URL
              <input className="in-input mt-1" value={startUrl} onChange={(event) => setStartUrl(event.target.value)} />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="in-label">
                Maximum pages
                <input className="in-input mt-1" type="number" min={1} max={10} value={maxPages} onChange={(event) => setMaxPages(Math.max(1, Math.min(10, Number(event.target.value) || 1)))} />
              </label>
              <label className="in-label">
                Maximum depth
                <input className="in-input mt-1" type="number" min={0} max={5} value={maxDepth} onChange={(event) => setMaxDepth(Math.max(0, Math.min(5, Number(event.target.value) || 0)))} />
              </label>
            </div>
            <label className="in-label">
              Include URL patterns (optional, * wildcard)
              <textarea className="in-input mt-1 min-h-14" value={includePatterns} onChange={(event) => setIncludePatterns(event.target.value)} placeholder="*/docs/*" />
            </label>
            <label className="in-label">
              Exclude URL patterns (optional, * wildcard)
              <textarea className="in-input mt-1 min-h-14" value={excludePatterns} onChange={(event) => setExcludePatterns(event.target.value)} placeholder="*/blog/*" />
            </label>
            <fieldset>
              <legend className="in-label mb-1">Inspection categories</legend>
              <div className="grid grid-cols-2 gap-1">
                {CUSTOM_CATEGORY_GROUPS.map((group) => {
                  const checked = group.categories.every((category) => categories.includes(category));
                  return (
                    <label key={group.label} className="in-chip flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[10px]">
                      <input type="checkbox" checked={checked} onChange={() => toggleCategoryGroup(group.categories)} />
                      {group.label}
                    </label>
                  );
                })}
              </div>
            </fieldset>
            <p className="in-caption text-[11px]">Responsive checks use the current browser viewport. The scanner will not resize your window.</p>
            <p className="in-caption text-[11px]">Interaction testing is a separate, current-page action and is not run during route crawling.</p>
          </div>
        )}

        <button
          onClick={() => {
            if (mode === 'quick') onQuickScan();
            else launchSiteScan(mode);
          }}
          disabled={!scannable || (mode === 'custom' && categories.length === 0)}
          className="in-btn-primary mt-3 flex w-full items-center justify-center gap-2 px-4 py-3 text-sm"
        >
          {mode === 'quick'
            ? aiStatus.kind === 'ready' ? 'Run Quick Scan' : 'Run Quick Scan · Local rules'
            : mode === 'deep'
              ? aiStatus.kind === 'ready' ? 'Start Deep Scan · up to 5 pages' : 'Start Deep Scan · Local rules'
              : aiStatus.kind === 'ready' ? 'Start Custom Scan' : 'Start Custom Scan · Local rules'}
        </button>
        {aiStatus.kind !== 'ready' && (
          <p className="in-caption mx-auto mt-1.5 max-w-xs text-[11px] leading-relaxed">
            No AI review will run. Results use deterministic in-browser rules; page evidence stays local.
          </p>
        )}
        {mode === 'custom' && categories.length === 0 && (
          <p className="mt-1 text-xs text-[var(--in-warn)]">Select at least one inspection category.</p>
        )}

        {mode === 'deep' && (
          <p className="in-caption mt-2 text-xs">Same-origin routes · max 5 pages · depth 2 · current viewport only</p>
        )}
        <button
          onClick={onStartAgent}
          disabled={!scannable || aiStatus.kind !== 'ready'}
          className="in-btn-ghost mt-2 w-full px-4 py-2 text-xs font-medium"
        >
          Safe interaction audit (current page)
        </button>
        {aiStatus.kind !== 'ready' && scannable && (
          <p className="in-caption mt-1 text-[11px]">
            Interaction testing requires a complete AI provider configuration because the agent needs an AI decision model.
          </p>
        )}

        {!scannable && (
          <p className="mt-2 text-xs leading-relaxed text-[var(--in-warn)]">
            This page cannot be scanned by Chrome extensions.
          </p>
        )}
      </div>

      {scannable && aiStatus.kind === 'none' && (
        <div className="in-notice-warn rounded-xl p-4 text-center">
          <p className="in-title text-sm font-medium">No AI provider configured.</p>
          <p className="in-body mt-1 text-xs leading-relaxed">
            Quick, Deep, and Custom scans still run with deterministic local rules. Add a provider for AI-assisted UI/UX judgment.
          </p>
          <button
            onClick={onSettings}
            className="in-btn-ghost mt-2 px-4 py-1.5 text-xs font-semibold"
          >
            Configure AI Provider
          </button>
        </div>
      )}

      {scannable && aiStatus.kind === 'incomplete' && (
        <div className="in-notice-warn rounded-xl p-4 text-center">
          {aiStatus.blockers.map((b) => (
            <p key={b} className="in-title text-sm font-medium">
              {b}
            </p>
          ))}
          <p className="in-body mt-1 text-xs leading-relaxed">
            Scans will use local rules until the AI configuration is complete.
          </p>
          <button
            onClick={onSettings}
            className="in-btn-ghost mt-2 px-4 py-1.5 text-xs font-semibold"
          >
            Open Settings
          </button>
        </div>
      )}
    </div>
  );
}

function CrawlProgressView({
  progress,
  onPause,
  onResume,
  onStop,
}: {
  progress: CrawlProgress | null;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
}) {
  const percent = progress ? Math.min(100, Math.round((progress.pagesScanned / progress.maxPages) * 100)) : 0;
  return (
    <div className="in-card flex flex-col gap-3 rounded-2xl p-4">
      <div className="flex items-center justify-between">
        <h2 className="in-title text-sm font-bold">{progress?.mode === 'custom' ? 'Custom Website Scan' : 'Deep Website Scan'}</h2>
        <span className="in-chip rounded-full px-2 py-1 text-[11px]">{progress?.status ?? 'starting'}</span>
      </div>
      <p className="in-caption break-all font-mono text-xs">{progress?.currentUrl}</p>
      <div className="in-well h-1.5 overflow-hidden rounded-full">
        <div className="h-full rounded-full transition-all" style={{ width: `${percent}%`, background: 'var(--in-accent)' }} />
      </div>
      <div className="grid grid-cols-2 gap-2 text-xs">
        <CrawlMetric label="Discovered" value={progress?.pagesDiscovered ?? 0} />
        <CrawlMetric label="Scanned" value={progress?.pagesScanned ?? 0} />
        <CrawlMetric label="Failed" value={progress?.pagesFailed ?? 0} />
        <CrawlMetric label="Skipped" value={progress?.pagesSkipped ?? 0} />
      </div>
      <p className="in-caption text-[11px]">Pages are inspected in a temporary inactive tab. The active page is not navigated or resized.</p>
      <div className="flex gap-2">
        {progress?.status === 'paused' ? (
          <button onClick={onResume} className="in-btn-primary flex-1 px-3 py-2 text-xs">Resume</button>
        ) : (
          <button onClick={onPause} className="in-btn-ghost flex-1 px-3 py-2 text-xs">Pause</button>
        )}
        <button onClick={onStop} className="in-btn-danger-ghost flex-1 px-3 py-2 text-xs">Stop scan</button>
      </div>
    </div>
  );
}

function CrawlMetric({ label, value }: { label: string; value: number }) {
  return <div className="in-well rounded-lg p-2"><p className="in-caption">{label}</p><p className="in-title text-sm font-bold">{value}</p></div>;
}

/* ── Results View ────────────────────────────────────────────────────────── */

function ResultsView(props: {
  summary: string;
  overall: string;
  providerName: string;
  model: string;
  auditMode: 'ai' | 'local';
  fallbackNotice?: string;
  hadScreenshot: boolean;
  counts: Record<string, number>;
  filter: (typeof FILTERS)[number];
  setFilter: (f: (typeof FILTERS)[number]) => void;
  issues: AuditIssue[];
  totalIssues: number;
  cleanup: import('../shared/types').CleanupSuggestion[];
  prompt: string;
  pageUrl: string;
  viewport: { width: number; height: number };
  selectedIssueId: string | null;
  statesVisited?: StateRecord[];
  timeline?: ExplorationStep[];
  crawlSummary?: CrawlSummary;
  onExport: () => void;
  onFocusIssue: (issue: AuditIssue) => void;
  onMarkerIssues: (issues: AuditIssue[]) => void;
  onScanAgain: () => void;
}) {
  const [categoryFilter, setCategoryFilter] = useState<(typeof CATEGORY_FILTERS)[number]>('all');
  const [markersVisible, setMarkersVisible] = useState(true);
  const [showTimeline, setShowTimeline] = useState(false);

  const filteredIssues = useMemo(() => {
    if (categoryFilter === 'all') return props.issues;
    return props.issues.filter((issue) => issue.category === categoryFilter);
  }, [categoryFilter, props.issues]);

  const selectedIssue =
    filteredIssues.find((issue) => issue.id === props.selectedIssueId) ?? filteredIssues[0];
  const selectedIndex = selectedIssue ? filteredIssues.findIndex((i) => i.id === selectedIssue.id) : -1;

  useEffect(() => {
    const pageIssues = filteredIssues.filter((issue) =>
      !issue.affectedUrls?.length || issue.affectedUrls.includes(props.pageUrl),
    );
    props.onMarkerIssues(markersVisible ? pageIssues : []);
  }, [filteredIssues, markersVisible, props.onMarkerIssues, props.pageUrl]);

  useEffect(() => {
    if (props.selectedIssueId) {
      document.getElementById('inspectra-selected-issue')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [props.selectedIssueId]);

  function navigateIssue(offset: number) {
    if (filteredIssues.length === 0) return;
    const nextIndex = (Math.max(selectedIndex, 0) + offset + filteredIssues.length) % filteredIssues.length;
    props.onFocusIssue(filteredIssues[nextIndex]);
  }

  return (
    <div className="flex flex-col gap-3">
      {props.auditMode === 'local' && (
        <div className="in-notice-warn rounded-xl p-3.5">
          <p className="in-title text-xs font-bold">Local rules report — no AI review</p>
          <p className="in-body mt-1 text-[12px] leading-relaxed">
            {props.fallbackNotice || 'No AI provider was contacted. These findings come from deterministic browser-side rules and cover fewer subjective UI/UX judgments than an AI-assisted audit.'}
          </p>
        </div>
      )}

      {props.auditMode === 'ai' && props.hadScreenshot && (
        <div className="in-notice-info rounded-xl p-3">
          <p className="in-body text-[12px] leading-relaxed">
            A downscaled screenshot of the audited viewport was included in the AI request. It may contain visible personal content.
          </p>
        </div>
      )}

      {/* Summary card */}
      {props.crawlSummary && (
        <div className="in-card rounded-2xl p-4">
          <div className="flex items-center justify-between">
            <p className="in-label">{props.crawlSummary.mode === 'deep' ? 'Deep Scan Coverage' : 'Custom Scan Coverage'}</p>
          </div>
          <div className="mt-2 grid grid-cols-4 gap-1.5 text-center">
            <CrawlMetric label="Discovered" value={props.crawlSummary.pagesDiscovered} />
            <CrawlMetric label="Scanned" value={props.crawlSummary.pagesScanned} />
            <CrawlMetric label="Failed" value={props.crawlSummary.pagesFailed} />
            <CrawlMetric label="Skipped" value={props.crawlSummary.pagesSkipped} />
          </div>
          <p className="in-caption mt-2 text-[11px]">Measured viewport: {props.crawlSummary.viewport.width}×{props.crawlSummary.viewport.height}. Other viewport sizes were not tested.</p>
          <details className="mt-2">
            <summary className="in-link cursor-pointer text-xs">View scanned routes</summary>
            <ul className="mt-2 flex flex-col gap-1">
              {props.crawlSummary.scannedUrls.map((url) => <li key={url} className="in-caption break-all font-mono text-[10px]">{url}</li>)}
              {props.crawlSummary.failedUrls.map((url) => <li key={url} className="text-[10px] text-[var(--in-warn)]">Failed: {url}</li>)}
              {(props.crawlSummary.skippedUrls ?? []).map((url) => <li key={url} className="in-caption break-all font-mono text-[10px]">Skipped: {url}</li>)}
            </ul>
          </details>
        </div>
      )}
      <div className="in-card rounded-2xl p-4">
        <div className="flex items-center justify-between">
          <p className="in-label">Audit Summary</p>
          <div className="flex items-center gap-2">
            <button onClick={props.onExport} className="in-btn-ghost px-2 py-1 text-[10px] font-semibold">Export JSON</button>
            <p className="in-caption max-w-[44%] truncate text-[11px]" title={`${props.providerName} · ${props.model}`}>
              {props.providerName} · <span className="font-mono">{props.model}</span>
            </p>
          </div>
        </div>

        <p className="in-title mt-1 text-sm leading-relaxed">{props.summary}</p>
        <p className="in-caption mt-2 text-[11px]">
          Audited viewport: {props.viewport.width} × {props.viewport.height}.
          Automated checks are advisory; keyboard, focus, and WCAG conformance need manual review.
        </p>

        {props.overall && props.overall !== props.summary && (
          <p className="in-body mt-2 border-t in-divider pt-2 text-[13px] leading-relaxed">
            {props.overall}
          </p>
        )}

        {/* Severity badges */}
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {(['critical', 'major', 'minor', 'suggestion'] as IssueSeverity[]).map((s) =>
            props.counts[s] ? (
              <span
                key={s}
                className="in-chip inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium"
              >
                <span className={`h-1.5 w-1.5 rounded-full ${SEVERITY_DOT[s]}`} />
                {severityLabel(s)}: {props.counts[s]}
              </span>
            ) : null,
          )}

          {props.totalIssues === 0 && (
            <span className="in-notice-ok rounded-full px-2.5 py-0.5 text-[11px] font-semibold text-[var(--in-ok)]">
              ✓ Clean frontend: no meaningful defects found
            </span>
          )}
        </div>

        {/* Stats Row */}
        {props.statesVisited && props.statesVisited.length > 0 && (
          <div className="in-body mt-3 flex items-center justify-between border-t in-divider pt-2 text-[11px]">
            <span>
              States explored: <strong className="in-title">{props.statesVisited.length}</strong>
            </span>
            <span>
              Interactions tested: <strong className="in-title">{props.timeline?.length ?? 0}</strong>
            </span>
            <button
              onClick={() => setShowTimeline((t) => !t)}
              className="in-link text-[11px]"
            >
              {showTimeline ? 'Hide Timeline' : 'View Exploration'}
            </button>
          </div>
        )}
      </div>

      {/* Exploration Timeline Drawer */}
      {showTimeline && props.timeline && (
        <div className="in-card flex flex-col gap-2 rounded-2xl p-3.5">
          <div className="flex items-center justify-between">
            <h3 className="in-body text-xs font-bold uppercase tracking-wider">Exploration Timeline</h3>
            <span className="in-caption text-[11px]">{props.timeline.length} actions</span>
          </div>
          <div className="flex max-h-56 flex-col gap-1.5 overflow-y-auto pr-1">
            {props.timeline.map((step, idx) => (
              <div key={idx} className="in-muted-box flex items-start gap-2 rounded-lg p-2 text-xs">
                <span className="in-code mt-0.5 shrink-0 rounded px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase">
                  {step.action.action}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="in-title truncate">{step.description}</p>
                  <p className="in-caption font-mono text-[10px]">{step.stateId}</p>
                </div>
                <span className="in-caption">{step.result?.success ? '✓' : '•'}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Severity Filter Tabs */}
      {props.totalIssues > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {FILTERS.map((f) => (
            <button
              key={f}
              onClick={() => props.setFilter(f)}
              className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                props.filter === f ? 'in-filter-active' : 'in-filter-idle'
              }`}
            >
              {f === 'all'
                ? `All (${props.totalIssues})`
                : `${severityLabel(f)}${props.counts[f] ? ` (${props.counts[f]})` : ''}`}
            </button>
          ))}
        </div>
      )}

      {/* Markers & Category Bar */}
      {props.totalIssues > 0 && (
        <div className="in-card flex flex-col gap-2 rounded-2xl p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="in-body text-xs font-semibold">
              {markersVisible
                ? `${filteredIssues.filter((i) => i.selector).length} mapped markers`
                : 'Markers hidden'}
            </span>
            <button
              onClick={() => setMarkersVisible((v) => !v)}
              className="in-btn-ghost px-2.5 py-1 text-[11px] font-semibold"
            >
              {markersVisible ? 'Hide Markers' : 'Show Markers'}
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {CATEGORY_FILTERS.map((category) => (
              <button
                key={category}
                onClick={() => setCategoryFilter(category)}
                className={`rounded-full px-2 py-1 text-[10px] font-semibold capitalize ${
                  categoryFilter === category ? 'in-filter-active' : 'in-chip-btn'
                }`}
              >
                {category === 'all' ? 'All categories' : category}
              </button>
            ))}
          </div>

          {/* Focused Issue Highlight */}
          {selectedIssue && (
            <div className="border-t in-divider pt-2">
              <div className="mb-2 flex items-center justify-between">
                <span className="in-caption text-[11px] font-semibold">
                  Issue {selectedIndex + 1} of {filteredIssues.length}
                </span>
                <div className="flex gap-1.5">
                  <button
                    onClick={() => navigateIssue(-1)}
                    className="in-btn-ghost px-2 py-0.5 text-xs"
                  >
                    ← Prev
                  </button>
                  <button
                    onClick={() => navigateIssue(1)}
                    className="in-btn-ghost px-2 py-0.5 text-xs"
                  >
                    Next →
                  </button>
                </div>
              </div>

              <div id="inspectra-selected-issue" className="in-notice-info rounded-xl p-3">
                <div className="flex items-center gap-2">
                  <span className={`${SEVERITY_STYLE[selectedIssue.severity]}`}>
                    {severityLabel(selectedIssue.severity)}
                  </span>
                  <span className="in-caption text-[10px] font-semibold uppercase">
                    {selectedIssue.category}
                  </span>
                  <span className="in-caption ml-auto text-[10px] font-semibold">
                    {Math.round(selectedIssue.confidence * 100)}% conf
                  </span>
                </div>

                <h3 className="in-title mt-2 text-sm font-bold">
                  {selectedIssue.title || selectedIssue.problem}
                </h3>

                {selectedIssue.selector ? (
                  <p className="in-caption mt-1 break-all font-mono text-[10px]">{selectedIssue.selector}</p>
                ) : (
                  <p className="in-caption mt-1 text-[11px]">Visual observation (mapping unavailable)</p>
                )}

                <DetailField label="Evidence" value={selectedIssue.evidence} />
                {selectedIssue.affectedUrls?.length && <DetailField label={`Affected routes (${selectedIssue.occurrenceCount ?? selectedIssue.affectedUrls.length})`} value={selectedIssue.affectedUrls.join('\n')} />}
                {selectedIssue.rootCause && <DetailField label="Root Cause" value={selectedIssue.rootCause} />}
                {selectedIssue.whyItMatters && <DetailField label="User Impact" value={selectedIssue.whyItMatters} />}
                <DetailField label="Suggested Fix" value={selectedIssue.suggestedFix || selectedIssue.recommendedFix} />

                {selectedIssue.selector && (
                  <button
                    onClick={() => props.onFocusIssue(selectedIssue)}
                    className="in-btn-primary mt-3 px-3 py-1.5 text-xs"
                  >
                    Focus on Page
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Issues List */}
      <div className="flex flex-col gap-2">
        {filteredIssues.map((issue, i) => (
          <IssueCard key={issue.id || i} issue={issue} index={i} pageUrl={props.pageUrl} onSelect={() => props.onFocusIssue(issue)} />
        ))}

        {props.totalIssues > 0 && filteredIssues.length === 0 && (
          <p className="in-caption rounded-xl border border-dashed in-divider p-4 text-center text-xs">
            No issues match these filters.
          </p>
        )}
      </div>

      {/* Cleanup Suggestions */}
      {props.cleanup.length > 0 && (
        <div className="rounded-xl p-4" style={{ border: '1px solid rgba(167,139,250,0.35)', background: 'rgba(167,139,250,0.06)' }}>
          <p className="text-sm font-bold text-[#c4b0f7]">Potential Cleanup Candidates</p>
          <p className="text-xs text-[#9d8bd4]">Verify business purpose before removing.</p>
          <div className="mt-2 flex flex-col gap-2">
            {props.cleanup.map((c) => (
              <div key={c.id} className="in-card rounded-lg p-3">
                <p className="font-mono text-[11px] text-[#c4b0f7]">{c.element}</p>
                <p className="in-body mt-1 text-[13px]">{c.reason}</p>
                <p className="in-caption mt-1 text-[13px]">{c.recommendation}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Copy-Ready AI Fix Prompt */}
      <PromptView prompt={props.prompt} onScanAgain={props.onScanAgain} />
    </div>
  );
}

function DetailField({ label, value }: { label: string; value: string }) {
  return (
    <div className="mt-2">
      <p className="in-caption text-[10px] font-bold uppercase tracking-wide">{label}</p>
      <p className="in-body mt-0.5 text-xs leading-relaxed">{value}</p>
    </div>
  );
}

/* ── Error View ──────────────────────────────────────────────────────────── */

function ErrorView({
  error,
  scannable,
  onRetry,
  onSettings,
}: {
  error: ScanError;
  scannable: boolean;
  onRetry: () => void;
  onSettings: () => void;
}) {
  const isBlocker = error.kind === 'blockers';
  return (
    <div className="in-card rounded-2xl p-5 text-center">
      <p className="text-2xl">⚠️</p>
      <h2 className="in-title mt-1 text-sm font-bold">Audit Didn't Complete</h2>

      {error.kind === 'message' && (
        <p className="in-body mx-auto mt-1.5 max-w-xs text-[13px] leading-relaxed">{error.message}</p>
      )}

      {error.kind === 'blockers' && (
        <div className="mx-auto mt-1.5 max-w-xs">
          {error.blockers.map((b) => (
            <p key={b} className="in-title text-[13px] font-medium leading-relaxed">
              {b}
            </p>
          ))}
          <p className="in-caption mt-1 text-xs">
            {error.hasProviders
              ? 'Please open Settings and complete the configuration.'
              : 'Please configure an AI provider and model before starting an audit.'}
          </p>
        </div>
      )}

      {error.kind === 'ai' && (
        <div className="in-well mx-auto mt-2 max-w-xs rounded-xl p-3 text-left">
          <p className="in-caption text-xs">
            Provider: <span className="in-title font-semibold">{error.info.providerName}</span>
          </p>
          <p className="in-caption mt-0.5 font-mono text-xs">
            Model: <span className="in-title font-semibold">{error.info.model || '(none)'}</span>
          </p>
          <p className="in-title mt-2 text-[13px] font-medium leading-relaxed">Error: {error.info.reason}</p>
          <p className="in-caption mt-2 text-xs font-semibold uppercase tracking-wide">Possible solutions</p>
          <ul className="in-body mt-1 list-disc pl-4 text-left text-xs leading-relaxed">
            {error.info.solutions.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-4 flex gap-2">
        {isBlocker || error.kind === 'ai' ? (
          <>
            <button
              onClick={onSettings}
              className="in-btn-primary flex-1 px-4 py-2.5 text-sm"
            >
              Open Settings
            </button>
            {error.kind === 'ai' && (
              <button
                onClick={onRetry}
                disabled={!scannable}
                className="in-btn-ghost px-4 py-2.5 text-sm font-medium"
              >
                Retry
              </button>
            )}
          </>
        ) : (
          <button
            onClick={onRetry}
            disabled={!scannable}
            className="in-btn-primary flex-1 px-4 py-2.5 text-sm"
          >
            Try Again
          </button>
        )}
      </div>

      {!scannable && (
        <p className="mt-2 text-xs text-[var(--in-warn)]">This page cannot be scanned by Chrome extensions.</p>
      )}
    </div>
  );
}
