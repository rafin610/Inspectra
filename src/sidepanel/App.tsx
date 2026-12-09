import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Settings from '../settings/Settings';
import type {
  AIInsightsResult,
  AuditIssue,
  AuditScoreBreakdown,
  ExplorationStep,
  IssueCategory,
  IssueCertainty,
  IssueSeverity,
  ScanTelemetry,
  StateRecord,
  WebsiteAnalysis,
} from '../shared/types';
import AgentExploringView from './components/AgentExploringView';
import {
  IconAlertTriangle,
  IconArrowLeft,
  IconArrowRight,
  IconBolt,
  IconCheck,
  IconChevronDown,
  IconClose,
  IconDownload,
  IconEye,
  IconEyeOff,
  IconGlobe,
  IconMinimize,
  IconMoon,
  IconPause,
  IconPlay,
  IconPointer,
  IconSettings,
  IconShieldCheck,
  IconSparkles,
  IconStop,
  IconSun,
} from './components/Icons';
import IssueCard from './components/IssueCard';
import ProgressSteps from './components/ProgressSteps';
import PromptView from './components/PromptView';
import { SEVERITY_DOT, SEVERITY_STYLE, severityLabel } from './components/severity';
import {
  useScan,
  type AIAnalysisStatus,
  type AIStatus,
  type CrawlProgress,
  type ScanError,
  type SiteScanOptions,
} from './hooks/useScan';
import type { CrawlSummary } from '../shared/types';
import { MSG_CLOSE_OVERLAY, MSG_MINIMIZE_OVERLAY } from '../shared/messages';
import { sanitizeReportedUrl } from '../crawl/url-utils';
import { useTheme } from '../shared/useTheme';

type View = 'main' | 'settings';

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
  'performance',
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
  const { theme, toggleTheme } = useTheme();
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
  const showingResultsBar = view === 'main' && showResults && stage === 'done';

  return (
    <div className="in-app flex min-h-screen flex-col">
      {/* Unified Header */}
      <header className="in-header sticky top-0 z-20">
        <div className="flex items-center justify-between gap-2 px-3.5 py-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="in-logo-badge shrink-0">
              <img src="/icons/icon128.png" alt="" className="h-6.5 w-6.5 rounded-[8px]" />
            </span>
            <div className="min-w-0">
              <h1 className="in-title truncate text-[13.5px] font-bold leading-tight">Inspectra</h1>
              <p className="in-caption truncate text-[10.5px] leading-tight">Autonomous Frontend Audit Agent</p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              onClick={() => setView((v) => (v === 'settings' ? 'main' : 'settings'))}
              className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap px-2.5 py-1.5 text-[11.5px] font-semibold ${
                view === 'settings' ? 'in-btn-accent-soft' : 'in-btn-ghost'
              }`}
              aria-label="Settings"
            >
              {view === 'settings' ? (
                <>
                  <IconArrowLeft className="h-3.5 w-3.5" />
                  <span>Done</span>
                </>
              ) : (
                <>
                  <IconSettings className="h-3.5 w-3.5" />
                  <span>Settings</span>
                </>
              )}
            </button>
            <button
              onClick={toggleTheme}
              className="in-icon-btn"
              aria-label={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
              title={theme === 'light' ? 'Dark mode' : 'Light mode'}
            >
              {theme === 'light' ? <IconMoon className="h-3.5 w-3.5" /> : <IconSun className="h-3.5 w-3.5" />}
            </button>
            <button
              onClick={() => { void minimizeOverlay(); }}
              className="in-winbtn"
              aria-label="Minimize Inspectra"
              title="Minimize (keeps session state)"
            >
              <IconMinimize className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={() => { void closeOverlay(); }}
              className="in-winbtn in-winbtn-close"
              aria-label="Close Inspectra"
              title="Close panel"
            >
              <IconClose className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Single Contextual Target & Action Bar */}
        {(showingResultsBar || domain) && (
          <div className="in-subbar flex items-center justify-between gap-2 px-3.5 py-1.5">
            <div className="flex min-w-0 items-center gap-2">
              {showingResultsBar && (
                <>
                  <button
                    onClick={returnToHome}
                    className="in-body inline-flex shrink-0 items-center gap-1 rounded-lg px-1.5 py-0.5 text-[11px] font-semibold hover:text-[var(--in-accent)]"
                    aria-label="Back to scan configuration"
                  >
                    <IconArrowLeft className="h-3 w-3" />
                    <span>Back</span>
                  </button>
                  <span className="h-3 w-px bg-[var(--in-border)]" aria-hidden="true" />
                </>
              )}
              {domain && (
                <div className="flex min-w-0 items-center gap-1.5 text-[11.5px]">
                  <span
                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{ background: scannable ? 'var(--in-ok)' : 'var(--in-warn)' }}
                  />
                  {!showingResultsBar && <span className="in-caption shrink-0">Target:</span>}
                  <span className="in-title truncate font-mono text-[11px] font-medium">{domain}</span>
                </div>
              )}
            </div>

            {showingResultsBar && (
              <button
                onClick={startNewScan}
                className="in-btn-primary shrink-0 px-2.5 py-1 text-[11px] font-semibold"
              >
                New Scan
              </button>
            )}
          </div>
        )}
      </header>

      <main className="relative z-10 flex flex-1 flex-col gap-3 p-3.5">
        {view === 'settings' ? (
          <div className="in-card rounded-2xl p-4">
            <Settings onChanged={() => refreshTab()} />
          </div>
        ) : stage === 'idle' || (stage === 'done' && !showResults) ? (
          <IdleView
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
            auditScore={outcome.audit.auditScore}
            telemetry={outcome.rawAnalysis?.telemetry}
            rawAnalysis={outcome.rawAnalysis}
            aiInsights={outcome.aiInsights}
            aiStatus={aiStatus}
            aiAnalysisStatus={aiAnalysisStatus}
            aiAnalysisError={aiAnalysisError}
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
            onRunAIAnalysis={() => { void runAIAnalysis(); }}
            onCancelAIAnalysis={cancelAIAnalysis}
            onOpenSettings={() => setView('settings')}
            onExport={() => {
              const report = {
                product: 'Inspectra',
                generatedAt: new Date().toISOString(),
                auditMode: outcome.auditMode,
                fallbackNotice: outcome.fallbackNotice,
                scan: outcome.crawlSummary ?? { mode: 'quick', url: outcome.page.url, viewport: `${outcome.page.viewportWidth}x${outcome.page.viewportHeight}` },
                provider: { name: outcome.providerName, model: outcome.model },
                screenshotIncludedInAIRequest: outcome.hadScreenshot || outcome.aiInsights?.hadScreenshot || false,
                summary: outcome.audit.summary,
                overallAssessment: outcome.audit.overallAssessment,
                standardScan: outcome.rawAnalysis
                  ? {
                      viewport: `${outcome.page.viewportWidth}x${outcome.page.viewportHeight}`,
                      elementCount: outcome.rawAnalysis.elementCount,
                      telemetry: outcome.rawAnalysis.telemetry ?? null,
                      responsive: outcome.rawAnalysis.responsive,
                      typography: outcome.rawAnalysis.typography,
                      visual: outcome.rawAnalysis.visual,
                    }
                  : null,
                localAnalysis: {
                  auditScore: outcome.audit.auditScore ?? null,
                  issues: outcome.audit.issues,
                  potentialCleanup: outcome.audit.potentialCleanup,
                },
                aiPoweredInsights: outcome.aiInsights ?? null,
                recommendedFixes: {
                  local: outcome.audit.issues.map((issue) => ({
                    id: issue.id,
                    title: issue.title,
                    severity: issue.severity,
                    certainty: issue.certainty ?? 'heuristic',
                    selector: issue.selector ?? null,
                    recommendedFix: issue.recommendedFix,
                  })),
                  aiPrioritized: outcome.aiInsights?.prioritizedRecommendations ?? [],
                },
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

      <footer className="in-footer px-3.5 py-2">
        <p className="text-center text-[10.5px]">
          Local-rules scans stay in your browser. AI scans send page evidence only to your configured provider.
        </p>
      </footer>
    </div>
  );
}

/* ── Idle View ───────────────────────────────────────────────────────────── */

function IdleView({
  pageUrl,
  scannable,
  aiStatus,
  onStartAgent,
  onQuickScan,
  onStartSiteScan,
  onSettings,
  onSwitch,
}: {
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
      {/* Main Scan Launcher Card */}
      <div className="in-card rounded-2xl p-4">
        <div className="flex items-start gap-3">
          <div className="in-logo-badge shrink-0 p-1.5">
            <img src="/icons/icon128.png" alt="" className="h-8 w-8 rounded-[9px]" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="in-title text-[14.5px] font-bold leading-snug">Frontend AI Auditor</h2>
            <p className="in-body mt-0.5 text-[12px] leading-relaxed">
              Inspect live DOM, layout, responsive, and accessibility issues — then generate an actionable fix prompt.
            </p>
          </div>
        </div>

        {/* Active AI selector when configured */}
        {aiStatus.kind === 'ready' && (
          <div className="in-well mt-3 flex items-center justify-between gap-2 rounded-xl px-3 py-2">
            <span className="in-label shrink-0">Active AI</span>
            {aiStatus.all.length > 1 ? (
              <select
                value={aiStatus.active.id}
                onChange={(e) => onSwitch(e.target.value)}
                className="in-select-compact max-w-[230px] truncate"
                aria-label="Active AI provider"
              >
                {aiStatus.all.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.model})
                  </option>
                ))}
              </select>
            ) : (
              <span className="in-title truncate font-mono text-[11px] font-semibold">
                {aiStatus.active.name} · {aiStatus.active.model}
              </span>
            )}
          </div>
        )}

        {/* Scan Mode Switcher */}
        <div className="in-segmented mt-3.5 grid grid-cols-3 gap-1" role="tablist" aria-label="Scan mode">
          {(['quick', 'deep', 'custom'] as const).map((scanMode) => (
            <button
              key={scanMode}
              role="tab"
              aria-selected={mode === scanMode}
              onClick={() => setMode(scanMode)}
              className={`rounded-[9px] px-2 py-1.5 text-xs font-semibold capitalize transition-all ${
                mode === scanMode ? 'in-filter-active' : 'in-filter-idle'
              }`}
            >
              {scanMode === 'quick' ? 'Quick' : scanMode === 'deep' ? 'Deep' : 'Custom'}
            </button>
          ))}
        </div>

        <p className="in-caption mt-2 text-[11px]">
          {mode === 'quick'
            ? 'Audits the active page instantly at your current viewport.'
            : mode === 'deep'
              ? 'Same-origin crawl · up to 5 pages · depth 2 · current viewport.'
              : 'Configure target URL, route patterns, depth, and inspection categories.'}
        </p>

        {mode === 'custom' && (
          <div className="mt-3 flex flex-col gap-2.5 border-t in-divider pt-3 text-left">
            <label className="in-label">
              Starting URL
              <input className="in-input mt-1 font-mono" value={startUrl} onChange={(event) => setStartUrl(event.target.value)} />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="in-label">
                Maximum pages
                <input className="in-input in-tabular mt-1" type="number" min={1} max={10} value={maxPages} onChange={(event) => setMaxPages(Math.max(1, Math.min(10, Number(event.target.value) || 1)))} />
              </label>
              <label className="in-label">
                Maximum depth
                <input className="in-input in-tabular mt-1" type="number" min={0} max={5} value={maxDepth} onChange={(event) => setMaxDepth(Math.max(0, Math.min(5, Number(event.target.value) || 0)))} />
              </label>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="in-label">
                Include patterns
                <textarea className="in-input mt-1 min-h-12 font-mono text-[11px]" value={includePatterns} onChange={(event) => setIncludePatterns(event.target.value)} placeholder="*/docs/*" />
              </label>
              <label className="in-label">
                Exclude patterns
                <textarea className="in-input mt-1 min-h-12 font-mono text-[11px]" value={excludePatterns} onChange={(event) => setExcludePatterns(event.target.value)} placeholder="*/blog/*" />
              </label>
            </div>
            <fieldset>
              <legend className="in-label mb-1.5">Inspection categories</legend>
              <div className="grid grid-cols-2 gap-1.5">
                {CUSTOM_CATEGORY_GROUPS.map((group) => {
                  const checked = group.categories.every((category) => categories.includes(category));
                  return (
                    <label key={group.label} className="in-well flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-[11px] font-medium text-[var(--in-text)]">
                      <input type="checkbox" className="in-check" checked={checked} onChange={() => toggleCategoryGroup(group.categories)} />
                      <span className="truncate">{group.label}</span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
            <p className="in-caption text-[10.5px] leading-snug">
              Uses the current browser viewport without resizing. Route crawling runs local checks only.
            </p>
          </div>
        )}

        {/* Primary CTA */}
        <button
          onClick={() => {
            if (mode === 'quick') onQuickScan();
            else launchSiteScan(mode);
          }}
          disabled={!scannable || (mode === 'custom' && categories.length === 0)}
          className="in-btn-primary mt-3 flex w-full items-center justify-center gap-2 px-4 py-2.5 text-[13px]"
        >
          <IconBolt className="h-3.5 w-3.5" />
          <span>
            {mode === 'quick'
              ? 'Run Quick Scan'
              : mode === 'deep'
                ? 'Start Deep Scan · up to 5 pages'
                : 'Start Custom Scan'}
          </span>
        </button>

        <div className="mt-2 flex items-center gap-1.5 text-[11px]">
          <IconShieldCheck className="h-3.5 w-3.5 shrink-0 text-[var(--in-ok)]" />
          <span className="in-caption">
            Standard Analysis runs locally without sending page data externally.
          </span>
        </div>

        {mode === 'custom' && categories.length === 0 && (
          <p className="mt-1.5 text-xs font-medium text-[var(--in-warn)]">Select at least one inspection category.</p>
        )}

        {/* Secondary Interaction Audit Action */}
        <div className="mt-3 border-t in-divider pt-3">
          <button
            onClick={onStartAgent}
            disabled={!scannable || aiStatus.kind !== 'ready'}
            className="in-btn-ghost flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs font-medium"
          >
            <span className="inline-flex min-w-0 items-center gap-2">
              <IconPointer className="h-3.5 w-3.5 shrink-0 text-[var(--in-accent)]" />
              <span className="truncate font-semibold">Safe interaction audit (current page)</span>
            </span>
            {aiStatus.kind === 'ready' ? (
              <span className="in-notice-ok shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-semibold text-[var(--in-ok)]">
                AI Agent
              </span>
            ) : (
              <span className="in-chip shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-medium">
                Needs AI API
              </span>
            )}
          </button>
        </div>

        {!scannable && (
          <p className="in-notice-warn mt-2.5 rounded-xl px-3 py-2 text-xs text-[var(--in-warn)]">
            This page cannot be scanned by Chrome extensions.
          </p>
        )}
      </div>

      {/* Optional AI Card */}
      {scannable && aiStatus.kind === 'none' && (
        <div className="in-card in-card-ai rounded-2xl p-3.5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <IconSparkles className="h-3.5 w-3.5 shrink-0 text-[var(--in-accent)]" />
                <p className="in-title text-[13px] font-bold">AI-Powered Analysis</p>
                <span
                  className="rounded-md px-1.5 py-0.5 text-[9.5px] font-bold tracking-wider text-[var(--in-accent)]"
                  style={{ background: 'var(--in-accent-wash)', border: '1px solid var(--in-accent-border)' }}
                >
                  OPTIONAL
                </span>
              </div>
              <p className="in-body mt-1 text-[11.5px] leading-relaxed">
                Standard Analysis works offline without an API key. Connect an AI provider anytime for deeper contextual insights and interactive agent audits.
              </p>
            </div>
          </div>
          <div className="mt-2.5 flex justify-end">
            <button
              onClick={onSettings}
              className="in-btn-accent-soft inline-flex items-center gap-1.5 px-3 py-1.5 text-[11.5px] font-semibold"
            >
              <span>Connect AI API</span>
              <IconArrowRight className="h-3 w-3" />
            </button>
          </div>
        </div>
      )}

      {scannable && aiStatus.kind === 'incomplete' && (
        <div className="in-notice-warn rounded-2xl p-3.5">
          {aiStatus.blockers.map((b) => (
            <p key={b} className="in-title text-[13px] font-semibold">
              {b}
            </p>
          ))}
          <p className="in-body mt-1 text-[11.5px] leading-relaxed">
            Standard Analysis still runs fully offline. Complete your provider settings to enable optional AI-Powered Analysis.
          </p>
          <div className="mt-2.5">
            <button
              onClick={onSettings}
              className="in-btn-ghost px-3 py-1.5 text-[11.5px] font-semibold"
            >
              Open Settings
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/* ── Crawl Progress View ─────────────────────────────────────────────────── */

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
      <div className="flex items-center justify-between gap-2">
        <h2 className="in-title text-[13.5px] font-bold">
          {progress?.mode === 'custom' ? 'Custom Website Scan' : 'Deep Website Scan'}
        </h2>
        <span className="in-chip rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold capitalize">
          {progress?.status ?? 'starting'}
        </span>
      </div>
      <p className="in-code truncate rounded-lg px-2.5 py-1.5 font-mono text-[11px]">{progress?.currentUrl}</p>
      <div className="in-well h-1.5 overflow-hidden rounded-full">
        <div className="in-progress-fill h-full rounded-full transition-all" style={{ width: `${Math.max(5, percent)}%` }} />
      </div>
      <div className="in-metric-strip grid-cols-4 text-center">
        <CrawlMetric label="Discovered" value={progress?.pagesDiscovered ?? 0} />
        <CrawlMetric label="Scanned" value={progress?.pagesScanned ?? 0} />
        <CrawlMetric label="Failed" value={progress?.pagesFailed ?? 0} />
        <CrawlMetric label="Skipped" value={progress?.pagesSkipped ?? 0} />
      </div>
      <p className="in-caption text-[11px]">
        Pages are inspected in a temporary background tab without navigating or resizing the active tab.
      </p>
      <div className="flex gap-2">
        {progress?.status === 'paused' ? (
          <button onClick={onResume} className="in-btn-primary inline-flex flex-1 items-center justify-center gap-1.5 px-3 py-2 text-xs">
            <IconPlay className="h-3 w-3" />
            Resume
          </button>
        ) : (
          <button onClick={onPause} className="in-btn-ghost inline-flex flex-1 items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold">
            <IconPause className="h-3 w-3" />
            Pause
          </button>
        )}
        <button onClick={onStop} className="in-btn-danger-ghost inline-flex flex-1 items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold">
          <IconStop className="h-3 w-3" />
          Stop scan
        </button>
      </div>
    </div>
  );
}

function CrawlMetric({ label, value }: { label: string; value: number }) {
  return (
    <div className="in-metric-cell px-2 py-2">
      <p className="in-caption text-[10px] font-medium">{label}</p>
      <p className="in-title in-tabular mt-0.5 text-[13px] font-bold">{value}</p>
    </div>
  );
}

/* ── Results View ────────────────────────────────────────────────────────── */

function ResultsView(props: {
  summary: string;
  overall: string;
  auditScore?: AuditScoreBreakdown;
  telemetry?: ScanTelemetry;
  rawAnalysis?: WebsiteAnalysis;
  aiInsights?: AIInsightsResult;
  aiStatus: AIStatus;
  aiAnalysisStatus: AIAnalysisStatus;
  aiAnalysisError: ScanError | null;
  providerName: string;
  model: string;
  auditMode: 'ai' | 'local';
  fallbackNotice?: string;
  hadScreenshot?: boolean;
  counts: Record<string, number>;
  filter: (typeof FILTERS)[number];
  setFilter: (f: (typeof FILTERS)[number]) => void;
  issues: AuditIssue[];
  totalIssues: number;
  cleanup: { id: string; element: string; reason: string; recommendation: string }[];
  prompt: string;
  pageUrl: string;
  viewport: { width: number; height: number };
  selectedIssueId: string | null;
  statesVisited?: StateRecord[];
  timeline?: ExplorationStep[];
  crawlSummary?: CrawlSummary;
  onRunAIAnalysis: () => void;
  onCancelAIAnalysis: () => void;
  onOpenSettings: () => void;
  onExport: () => void;
  onFocusIssue: (issue: AuditIssue) => void;
  onMarkerIssues: (issues: AuditIssue[]) => void;
  onScanAgain: () => void;
}) {
  const [markersVisible, setMarkersVisible] = useState(true);
  const [showTimeline, setShowTimeline] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState<(typeof CATEGORY_FILTERS)[number]>('all');
  const [certaintyFilter, setCertaintyFilter] = useState<'all' | IssueCertainty>('all');

  const filteredIssues = useMemo(
    () =>
      props.issues.filter((issue) => {
        if (categoryFilter !== 'all' && issue.category !== categoryFilter) return false;
        if (certaintyFilter !== 'all' && (issue.certainty ?? 'heuristic') !== certaintyFilter) return false;
        return true;
      }),
    [props.issues, categoryFilter, certaintyFilter],
  );

  useEffect(() => {
    props.onMarkerIssues(markersVisible ? filteredIssues : []);
  }, [filteredIssues, markersVisible, props.onMarkerIssues]);

  const selectedIndex = filteredIssues.findIndex((i) => i.id === props.selectedIssueId);
  const displayIndex = selectedIndex >= 0 ? selectedIndex : 0;
  const selectedIssue =
    selectedIndex >= 0
      ? filteredIssues[selectedIndex]
      : filteredIssues.length > 0
        ? filteredIssues[0]
        : null;

  useEffect(() => {
    if (!props.selectedIssueId) return;
    document.getElementById('inspectra-selected-issue')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [props.selectedIssueId]);

  function navigateIssue(offset: number) {
    if (filteredIssues.length === 0) return;
    const nextIndex = (Math.max(selectedIndex, 0) + offset + filteredIssues.length) % filteredIssues.length;
    props.onFocusIssue(filteredIssues[nextIndex]);
  }

  const scoreTone = (score: number) =>
    score >= 85
      ? 'var(--in-ok)'
      : score >= 65
        ? 'var(--in-accent)'
        : score >= 50
          ? 'var(--in-warn)'
          : 'var(--in-danger)';

  const priorityStyle = (priority: 'critical' | 'high' | 'medium' | 'low') => {
    if (priority === 'critical') return 'in-sev in-sev-critical';
    if (priority === 'high') return 'in-sev in-sev-major';
    if (priority === 'medium') return 'in-sev in-sev-minor';
    return 'in-sev in-sev-suggestion';
  };

  const hasStandardScan = Boolean(props.rawAnalysis || props.auditMode === 'local');

  // SVG Circular Progress Gauge geometry
  const gaugeRadius = 23;
  const gaugeCirc = 2 * Math.PI * gaugeRadius;
  const scoreVal = props.auditScore?.overall ?? 0;
  const gaugeDashOffset = gaugeCirc * (1 - Math.max(0, Math.min(100, scoreVal)) / 100);

  return (
    <div className="flex flex-col gap-3">
      {props.auditMode === 'ai' && props.hadScreenshot && (
        <div className="in-notice-info rounded-2xl p-3">
          <p className="in-body text-[11.5px] leading-relaxed">
            A downscaled screenshot of the audited viewport was included in the AI request. It may contain visible personal content.
          </p>
        </div>
      )}

      {/* Crawl Coverage Card (Deep / Custom) */}
      {props.crawlSummary && (
        <div className="in-card rounded-2xl p-3.5">
          <div className="flex items-center justify-between gap-2">
            <p className="in-label">
              {props.crawlSummary.mode === 'deep' ? 'Deep Scan Coverage' : 'Custom Scan Coverage'}
            </p>
            <span className="in-chip in-tabular rounded-md px-2 py-0.5 font-mono text-[10px]">
              {props.crawlSummary.viewport.width}×{props.crawlSummary.viewport.height}
            </span>
          </div>
          <div className="in-metric-strip mt-2.5 grid-cols-4 text-center">
            <CrawlMetric label="Discovered" value={props.crawlSummary.pagesDiscovered} />
            <CrawlMetric label="Scanned" value={props.crawlSummary.pagesScanned} />
            <CrawlMetric label="Failed" value={props.crawlSummary.pagesFailed} />
            <CrawlMetric label="Skipped" value={props.crawlSummary.pagesSkipped} />
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <p className="in-caption text-[10.5px]">Other viewport sizes were not tested.</p>
            <details className="w-full">
              <summary className="in-link cursor-pointer text-[11px]">
                View scanned routes ({props.crawlSummary.scannedUrls.length})
              </summary>
              <ul className="in-well mt-2 flex flex-col gap-1 rounded-xl p-2.5">
                {props.crawlSummary.scannedUrls.map((url) => (
                  <li key={url} className="in-title break-all font-mono text-[10px]">{url}</li>
                ))}
                {props.crawlSummary.failedUrls.map((url) => (
                  <li key={url} className="font-mono text-[10px] text-[var(--in-warn)]">Failed: {url}</li>
                ))}
                {(props.crawlSummary.skippedUrls ?? []).map((url) => (
                  <li key={url} className="in-caption break-all font-mono text-[10px]">Skipped: {url}</li>
                ))}
              </ul>
            </details>
          </div>
        </div>
      )}

      {/* 1. Standard Scan Results & Audit Score */}
      <div className="in-card rounded-2xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="in-title text-[14px] font-bold">
              {hasStandardScan ? 'Standard Analysis' : 'Safe Interaction Audit'}
            </h2>
            <span className="in-notice-ok inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-[var(--in-ok)]">
              {hasStandardScan ? (
                <>
                  <IconShieldCheck className="h-3 w-3" />
                  <span>LOCAL ENGINE</span>
                </>
              ) : (
                <span>AI AGENT</span>
              )}
            </span>
          </div>
          <button
            onClick={props.onExport}
            className="in-btn-ghost inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold"
          >
            <IconDownload className="h-3 w-3" />
            <span>Export JSON</span>
          </button>
        </div>

        <p className="in-caption mt-1 text-[11.5px] leading-relaxed">
          {hasStandardScan
            ? "Powered by Inspectra's built-in scanning engine. Analyze frontend issues without requiring an external AI API."
            : `${props.providerName} · ${props.model}`}
        </p>

        {/* Transparent SVG Audit Score Panel */}
        {props.auditScore && (
          <div className="in-well mt-3 rounded-xl p-3">
            <div className="flex items-center gap-3">
              {/* SVG Circular Gauge */}
              <div className="relative flex h-14 w-14 shrink-0 items-center justify-center">
                <svg className="h-14 w-14 -rotate-90" viewBox="0 0 56 56" aria-hidden="true">
                  <circle
                    cx="28"
                    cy="28"
                    r={gaugeRadius}
                    fill="none"
                    stroke="var(--in-border)"
                    strokeWidth="4.5"
                  />
                  <circle
                    cx="28"
                    cy="28"
                    r={gaugeRadius}
                    fill="none"
                    stroke={scoreTone(scoreVal)}
                    strokeWidth="4.5"
                    strokeLinecap="round"
                    strokeDasharray={gaugeCirc}
                    strokeDashoffset={gaugeDashOffset}
                  />
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center">
                  <span className="in-tabular text-[15px] font-extrabold leading-none" style={{ color: scoreTone(scoreVal) }}>
                    {scoreVal}
                  </span>
                  <span className="in-caption in-tabular text-[8.5px] font-semibold">/100</span>
                </div>
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="in-title text-[13px] font-bold">Audit Score</span>
                  <span
                    className="in-chip rounded-md px-2 py-0.5 text-[10.5px] font-bold"
                    style={{ color: scoreTone(scoreVal) }}
                  >
                    Grade {props.auditScore.grade}
                  </span>
                </div>
                <p className="in-caption in-tabular mt-0.5 text-[11px]">
                  {props.auditScore.confirmedCount} confirmed · {props.auditScore.heuristicCount} heuristic
                </p>
              </div>
            </div>

            {/* Balanced 2-Column Category Matrix */}
            <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 border-t in-divider pt-2.5">
              {(
                [
                  ['Layout', props.auditScore.categories.layout],
                  ['Responsive', props.auditScore.categories.responsive],
                  ['Accessibility', props.auditScore.categories.accessibility],
                  ['UX & Visual', props.auditScore.categories.ux],
                  ['Performance', props.auditScore.categories.performance],
                ] as const
              ).map(([label, val]) => (
                <div key={label} className="min-w-0">
                  <div className="flex items-center justify-between text-[10.5px]">
                    <span className="in-body truncate font-medium">{label}</span>
                    <span className="in-title in-tabular font-bold">{val}</span>
                  </div>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-[var(--in-border)]">
                    <div
                      className="h-full rounded-full transition-all"
                      style={{ width: `${val}%`, background: scoreTone(val) }}
                    />
                  </div>
                </div>
              ))}
            </div>

            {(props.auditScore.deductions.length > 0 || props.telemetry) && (
              <details className="mt-2.5 border-t in-divider pt-2">
                <summary className="in-link cursor-pointer text-[11px]">
                  Score breakdown &amp; scan telemetry
                </summary>
                {props.auditScore.deductions.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {props.auditScore.deductions.map((d) => (
                      <span key={d.label} className="in-chip in-tabular rounded-md px-2 py-0.5 text-[10px]">
                        {d.label}: −{d.points} pts ({d.count})
                      </span>
                    ))}
                  </div>
                )}
                {props.telemetry && (
                  <div className="mt-2 grid grid-cols-2 gap-1.5 text-[10.5px]">
                    <span className="in-muted-box in-tabular rounded-lg px-2 py-1">
                      DOM nodes: <strong className="in-title">{props.telemetry.domNodeCount}</strong> (depth {props.telemetry.maxDomDepth})
                    </span>
                    <span className="in-muted-box in-tabular rounded-lg px-2 py-1">
                      Sampled: <strong className="in-title">{props.rawAnalysis?.elementCount ?? 0}</strong> elements
                    </span>
                    <span className="in-muted-box in-tabular rounded-lg px-2 py-1">
                      Images: <strong className="in-title">{props.telemetry.imagesCount}</strong> ({props.telemetry.imagesMissingDimensions} un-sized)
                    </span>
                    <span className="in-muted-box in-tabular rounded-lg px-2 py-1">
                      Blocking scripts: <strong className="in-title">{props.telemetry.blockingHeadScripts}</strong>
                    </span>
                    <span className="in-muted-box in-tabular rounded-lg px-2 py-1">
                      @media rules: <strong className="in-title">{props.telemetry.responsiveMediaRules}</strong>
                    </span>
                    <span className="in-muted-box in-tabular rounded-lg px-2 py-1">
                      Lazy-load gaps: <strong className="in-title">{props.telemetry.imagesMissingLazyLoad}</strong>
                    </span>
                  </div>
                )}
              </details>
            )}
          </div>
        )}

        <p className="in-title mt-3 text-[12.5px] leading-relaxed">{props.summary}</p>
        <p className="in-caption mt-1 text-[10.5px]">
          Audited viewport: {props.viewport.width} × {props.viewport.height}. Automated checks are advisory; manual keyboard &amp; WCAG checks recommended.
        </p>

        {props.overall && props.overall !== props.summary && (
          <p className="in-body mt-2 border-t in-divider pt-2 text-[12px] leading-relaxed">
            {props.overall}
          </p>
        )}

        {/* Severity summary strip */}
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {(['critical', 'major', 'minor', 'suggestion'] as IssueSeverity[]).map((s) =>
            props.counts[s] ? (
              <span
                key={s}
                className="in-chip in-tabular inline-flex items-center gap-1.5 rounded-lg px-2 py-0.5 text-[11px] font-medium capitalize"
              >
                <span className={`h-1.5 w-1.5 rounded-full ${SEVERITY_DOT[s]}`} />
                {severityLabel(s)}: {props.counts[s]}
              </span>
            ) : null,
          )}

          {props.totalIssues === 0 && (
            <span className="in-notice-ok inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold text-[var(--in-ok)]">
              <IconCheck className="h-3.5 w-3.5" />
              Clean frontend: no meaningful defects found
            </span>
          )}
        </div>

        {/* Agent Exploration Stats Row */}
        {props.statesVisited && props.statesVisited.length > 0 && (
          <div className="in-body in-tabular mt-3 flex items-center justify-between border-t in-divider pt-2.5 text-[11px]">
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

      {/* 2. Optional AI-Powered Analysis Section (Standard scans only) */}
      {hasStandardScan && props.rawAnalysis && (
        <div className="in-card in-card-ai rounded-2xl p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <IconSparkles className="h-4 w-4 text-[var(--in-accent)]" />
              <h2 className="in-title text-[13.5px] font-bold">AI-Powered Analysis</h2>
            </div>
            <span
              className="rounded-md px-2 py-0.5 text-[9.5px] font-bold tracking-wider text-[var(--in-accent)]"
              style={{ background: 'var(--in-accent-wash)', border: '1px solid var(--in-accent-border)' }}
            >
              OPTIONAL · API REQUIRED
            </span>
          </div>
          <p className="in-body mt-1.5 text-[12px] leading-relaxed">
            Want deeper insights? Connect your own AI API to unlock advanced contextual analysis, smarter recommendations, and more detailed frontend improvement suggestions.
          </p>

          {props.aiStatus.kind !== 'ready' ? (
            <div className="mt-3">
              {props.aiStatus.kind === 'incomplete' && props.aiStatus.blockers[0] && (
                <p className="mb-2 text-xs font-medium text-[var(--in-warn)]">
                  {props.aiStatus.blockers[0]}
                </p>
              )}
              <button
                onClick={props.onOpenSettings}
                className="in-btn-primary flex w-full items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold"
              >
                <span>Connect AI API</span>
                <IconArrowRight className="h-3.5 w-3.5" />
              </button>
              <p className="in-caption mt-1.5 text-center text-[11px]">
                Use your own API key to unlock more powerful AI-driven insights.
              </p>
            </div>
          ) : props.aiAnalysisStatus === 'loading' ? (
            <div className="in-well mt-3 flex flex-col gap-2 rounded-xl p-3.5 text-center">
              <div className="flex items-center justify-center gap-2">
                <span
                  className="h-2 w-2 animate-pulse rounded-full"
                  style={{ background: 'var(--in-accent)', boxShadow: '0 0 8px var(--in-accent)' }}
                />
                <p className="in-title text-xs font-semibold">
                  Running AI analysis with {props.aiStatus.active.name} ({props.aiStatus.active.model})…
                </p>
              </div>
              <p className="in-caption text-[11px]">
                Analyzing collected scan findings and page evidence contextually.
              </p>
              <button
                onClick={props.onCancelAIAnalysis}
                className="in-btn-ghost mx-auto mt-1 px-4 py-1 text-xs font-medium"
              >
                Cancel
              </button>
            </div>
          ) : (
            <div className="mt-3">
              <div className="in-well mb-2.5 flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-[11px]">
                <span className="in-caption shrink-0">Configured provider</span>
                <span className="in-title truncate font-mono font-semibold">
                  {props.aiStatus.active.name} · {props.aiStatus.active.model}
                </span>
              </div>

              {props.aiAnalysisStatus === 'error' && props.aiAnalysisError && (
                <div className="in-notice-error mb-3 rounded-xl p-3 text-left">
                  <p className="text-xs font-bold text-[var(--in-danger)]">AI analysis failed</p>
                  {props.aiAnalysisError.kind === 'ai' ? (
                    <>
                      <p className="in-title mt-1 text-xs">{props.aiAnalysisError.info.reason}</p>
                      <ul className="in-body mt-1 list-disc pl-4 text-[11px]">
                        {props.aiAnalysisError.info.solutions.map((s) => (
                          <li key={s}>{s}</li>
                        ))}
                      </ul>
                    </>
                  ) : props.aiAnalysisError.kind === 'blockers' ? (
                    <p className="in-title mt-1 text-xs">{props.aiAnalysisError.blockers[0]}</p>
                  ) : (
                    <p className="in-title mt-1 text-xs">{props.aiAnalysisError.message}</p>
                  )}
                  <button
                    onClick={props.onOpenSettings}
                    className="in-link mt-1.5 inline-flex items-center gap-1 text-[11px]"
                  >
                    <span>Review provider settings</span>
                    <IconArrowRight className="h-3 w-3" />
                  </button>
                </div>
              )}

              <button
                onClick={props.onRunAIAnalysis}
                className={
                  props.aiInsights
                    ? 'in-btn-ghost flex w-full items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold'
                    : 'in-btn-primary flex w-full items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold'
                }
              >
                <IconSparkles className="h-3.5 w-3.5" />
                <span>{props.aiInsights ? 'Re-run AI Analysis' : 'Run AI Analysis'}</span>
              </button>
              <p className="in-caption mt-1.5 text-center text-[11px]">
                Use your own API key to unlock more powerful AI-driven insights.
              </p>
            </div>
          )}

          {/* 3. AI-Powered Insights & 4. Recommended Fixes */}
          {props.aiInsights && (
            <div className="mt-4 flex flex-col gap-3 border-t in-divider pt-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="in-title text-[11.5px] font-bold uppercase tracking-wider">AI-Powered Insights</span>
                <span className="in-chip rounded-md px-2 py-0.5 font-mono text-[10px] font-semibold">
                  {props.aiInsights.providerName} · {props.aiInsights.model}
                </span>
              </div>

              <div className="in-notice-info rounded-xl p-3">
                <p className="in-label">Contextual Quality Summary</p>
                <p className="in-title mt-1 text-xs leading-relaxed">{props.aiInsights.qualitySummary}</p>
              </div>

              {props.aiInsights.rootCauseThemes.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  <p className="in-label">Root-Cause Themes</p>
                  {props.aiInsights.rootCauseThemes.map((theme, idx) => (
                    <div key={idx} className="in-well rounded-xl p-2.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="in-title text-xs font-bold">{theme.theme}</p>
                        {theme.relatedIssueIds.map((id) => (
                          <span key={id} className="in-chip rounded px-1.5 py-0.5 font-mono text-[10px]">
                            {id}
                          </span>
                        ))}
                      </div>
                      <p className="in-body mt-1 text-[11.5px] leading-relaxed">{theme.explanation}</p>
                    </div>
                  ))}
                </div>
              )}

              {props.aiInsights.complexLayoutInsights.length > 0 && (
                <div className="flex flex-col gap-1">
                  <p className="in-label">Layout &amp; Responsive Context</p>
                  <ul className="in-body list-disc space-y-1 pl-4 text-[11.5px] leading-relaxed">
                    {props.aiInsights.complexLayoutInsights.map((insight, idx) => (
                      <li key={idx}>{insight}</li>
                    ))}
                  </ul>
                </div>
              )}

              {props.aiInsights.prioritizedRecommendations.length > 0 && (
                <div className="flex flex-col gap-2">
                  <p className="in-label">Recommended Fixes (AI Prioritized)</p>
                  {props.aiInsights.prioritizedRecommendations.map((rec, idx) => (
                    <div key={idx} className="in-well rounded-xl p-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={priorityStyle(rec.priority)}>{rec.priority}</span>
                        {rec.relatedIssueIds?.map((id) => (
                          <span key={id} className="in-chip rounded px-1.5 py-0.5 font-mono text-[10px]">
                            {id}
                          </span>
                        ))}
                      </div>
                      <p className="in-title mt-1.5 text-xs font-bold">{rec.title}</p>
                      {(rec.selector || rec.affectedElement) && (
                        <p className="in-code in-code-text mt-1 inline-block max-w-full truncate rounded px-1.5 py-0.5 font-mono text-[10px]">
                          {rec.selector || rec.affectedElement}
                        </p>
                      )}
                      <p className="in-body mt-1.5 text-[11.5px] leading-relaxed">{rec.explanation}</p>
                      <p className="in-title mt-1.5 text-[11.5px] leading-relaxed">
                        <span className="in-caption font-semibold uppercase text-[10px]">Approach: </span>
                        {rec.implementationApproach}
                      </p>
                    </div>
                  ))}
                </div>
              )}

              {props.aiInsights.contextualIssues.length > 0 && (
                <div className="flex flex-col gap-2">
                  <p className="in-label">
                    Additional AI Contextual Findings ({props.aiInsights.contextualIssues.length})
                  </p>
                  {props.aiInsights.contextualIssues.map((issue, idx) => (
                    <IssueCard
                      key={issue.id || idx}
                      issue={issue}
                      index={idx}
                      pageUrl={props.pageUrl}
                      onSelect={() => props.onFocusIssue(issue)}
                    />
                  ))}
                </div>
              )}

              <div className="in-well rounded-xl p-2.5">
                <p className="in-label">Priority Roadmap</p>
                <p className="in-body mt-0.5 text-[11.5px] leading-relaxed">{props.aiInsights.overallAssessment}</p>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Exploration Timeline Drawer */}
      {showTimeline && props.timeline && (
        <div className="in-card flex flex-col gap-2 rounded-2xl p-3.5">
          <div className="flex items-center justify-between">
            <h3 className="in-label">Exploration Timeline</h3>
            <span className="in-caption in-tabular text-[11px]">{props.timeline.length} actions</span>
          </div>
          <div className="flex max-h-56 flex-col gap-1.5 overflow-y-auto pr-0.5">
            {props.timeline.map((step, idx) => (
              <div key={idx} className="in-well flex items-start gap-2 rounded-xl px-2.5 py-2 text-xs">
                <span className="in-chip mt-0.5 shrink-0 rounded px-1.5 py-0.5 font-mono text-[9.5px] font-bold uppercase">
                  {step.action.action}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="in-title truncate text-[12px]">{step.description}</p>
                  <p className="in-caption font-mono text-[10px]">{step.stateId}</p>
                </div>
                <span className="in-caption shrink-0 pt-0.5">
                  {step.result?.success ? <IconCheck className="h-3.5 w-3.5 text-[var(--in-ok)]" /> : '•'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Findings Filter Console & Active Marker Controls */}
      {props.totalIssues > 0 && (
        <div className="in-card flex flex-col gap-2.5 rounded-2xl p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="in-label in-tabular">
              {hasStandardScan ? 'Local Analysis Findings' : 'Audit Findings'} ({filteredIssues.length} of {props.totalIssues})
            </p>
            {hasStandardScan && (
              <div className="in-segmented inline-flex gap-0.5 p-0.5">
                {(['all', 'confirmed', 'heuristic'] as const).map((kind) => (
                  <button
                    key={kind}
                    onClick={() => setCertaintyFilter(kind)}
                    className={`rounded-lg px-2 py-0.5 text-[10px] font-semibold capitalize ${
                      certaintyFilter === kind ? 'in-filter-active' : 'in-filter-idle'
                    }`}
                  >
                    {kind}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Severity Filter Tabs */}
          <div className="flex flex-wrap gap-1">
            {FILTERS.map((f) => (
              <button
                key={f}
                onClick={() => props.setFilter(f)}
                className={`in-tabular rounded-lg px-2.5 py-1 text-[11px] font-semibold capitalize transition-colors ${
                  props.filter === f ? 'in-filter-active' : 'in-filter-idle'
                }`}
              >
                {f === 'all'
                  ? `All (${props.totalIssues})`
                  : `${severityLabel(f)}${props.counts[f] ? ` (${props.counts[f]})` : ''}`}
              </button>
            ))}
          </div>

          {/* Single-row Category Filter Dropdown + Overlay Markers Toggle */}
          <div className="flex items-center justify-between gap-2 border-t in-divider pt-2.5">
            <div className="relative flex-1">
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value as (typeof CATEGORY_FILTERS)[number])}
                aria-label="Filter category"
                className="in-select-compact w-full capitalize"
              >
                {CATEGORY_FILTERS.map((category) => (
                  <option key={category} value={category} className="capitalize">
                    {category === 'all' ? 'All categories' : `Category: ${category === 'ux' ? 'UX' : category}`}
                  </option>
                ))}
              </select>
              <IconChevronDown className="in-caption pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2" />
            </div>

            <button
              onClick={() => setMarkersVisible((v) => !v)}
              className="in-btn-ghost in-tabular inline-flex shrink-0 items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold"
              title={markersVisible ? 'Hide page issue markers' : 'Show page issue markers'}
            >
              {markersVisible ? <IconEyeOff className="h-3.5 w-3.5" /> : <IconEye className="h-3.5 w-3.5" />}
              <span>
                {markersVisible
                  ? `Hide Markers (${filteredIssues.filter((i) => i.selector).length})`
                  : 'Show Markers'}
              </span>
            </button>
          </div>

          {/* Focused Issue Inspector */}
          {selectedIssue && (
            <div className="border-t in-divider pt-2.5">
              <div className="mb-2 flex items-center justify-between">
                <span className="in-caption in-tabular text-[11px] font-semibold">
                  Focused issue {displayIndex + 1} of {filteredIssues.length}
                </span>
                <div className="flex gap-1">
                  <button
                    onClick={() => navigateIssue(-1)}
                    className="in-btn-ghost inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium"
                  >
                    <IconArrowLeft className="h-3 w-3" />
                    Prev
                  </button>
                  <button
                    onClick={() => navigateIssue(1)}
                    className="in-btn-ghost inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium"
                  >
                    Next
                    <IconArrowRight className="h-3 w-3" />
                  </button>
                </div>
              </div>

              <div id="inspectra-selected-issue" className="in-notice-info rounded-xl p-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={SEVERITY_STYLE[selectedIssue.severity]}>
                    {severityLabel(selectedIssue.severity)}
                  </span>
                  <span className="in-chip rounded px-1.5 py-0.5 text-[10px] font-semibold capitalize">
                    {selectedIssue.category}
                  </span>
                  {selectedIssue.certainty && (
                    <span className="in-chip rounded px-1.5 py-0.5 text-[10px] font-semibold capitalize">
                      {selectedIssue.certainty}
                    </span>
                  )}
                  <span className="in-caption in-tabular ml-auto text-[10.5px] font-semibold">
                    {Math.round(selectedIssue.confidence * 100)}% conf
                  </span>
                </div>

                <h3 className="in-title mt-2 text-[13px] font-bold leading-snug">
                  {selectedIssue.title || selectedIssue.problem}
                </h3>

                {selectedIssue.selector ? (
                  <p className="in-code in-code-text mt-1 inline-block max-w-full break-all rounded px-2 py-0.5 font-mono text-[10px]">
                    {selectedIssue.selector}
                  </p>
                ) : (
                  <p className="in-caption mt-1 text-[11px]">Visual observation (mapping unavailable)</p>
                )}

                <DetailField label="Evidence" value={selectedIssue.evidence} />
                {selectedIssue.affectedUrls?.length && (
                  <DetailField
                    label={`Affected routes (${selectedIssue.affectedUrls.length}${
                      selectedIssue.occurrenceCount && selectedIssue.occurrenceCount > selectedIssue.affectedUrls.length
                        ? ` · ${selectedIssue.occurrenceCount} occurrences`
                        : ''
                    })`}
                    value={selectedIssue.affectedUrls.join('\n')}
                  />
                )}
                {selectedIssue.rootCause && <DetailField label="Root Cause" value={selectedIssue.rootCause} />}
                {selectedIssue.whyItMatters && <DetailField label="Why It Matters" value={selectedIssue.whyItMatters} />}
                <DetailField label="Recommended Fix" value={selectedIssue.suggestedFix || selectedIssue.recommendedFix} />

                {selectedIssue.selector && (
                  <button
                    onClick={() => props.onFocusIssue(selectedIssue)}
                    className="in-btn-primary mt-2.5 px-3 py-1.5 text-[11.5px]"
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
        <div className="in-cleanup-box rounded-2xl p-3.5">
          <p className="in-cleanup-title text-[13px] font-bold">Potential Cleanup Candidates</p>
          <p className="in-cleanup-sub mt-0.5 text-[11.5px]">Verify business purpose before removing.</p>
          <div className="mt-2.5 flex flex-col gap-2">
            {props.cleanup.map((c) => (
              <div key={c.id} className="in-card rounded-xl p-3">
                <p className="in-cleanup-code font-mono text-[11px]">{c.element}</p>
                <p className="in-body mt-1 text-[12px]">{c.reason}</p>
                <p className="in-caption mt-1 text-[12px]">{c.recommendation}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 5. Copy-Ready Coding AI Prompt */}
      <PromptView prompt={props.prompt} onScanAgain={props.onScanAgain} hasAIInsights={Boolean(props.aiInsights)} />
    </div>
  );
}

function DetailField({ label, value }: { label: string; value: string }) {
  return (
    <div className="mt-2">
      <p className="in-label">{label}</p>
      <p className="in-body mt-0.5 text-[11.5px] leading-relaxed">{value}</p>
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
      <div className="in-notice-warn mx-auto flex h-10 w-10 items-center justify-center rounded-xl text-[var(--in-warn)]">
        <IconAlertTriangle className="h-5 w-5" />
      </div>
      <h2 className="in-title mt-3 text-[14px] font-bold">Audit Didn't Complete</h2>

      {error.kind === 'message' && (
        <p className="in-body mx-auto mt-1.5 max-w-xs text-[12.5px] leading-relaxed">{error.message}</p>
      )}

      {error.kind === 'blockers' && (
        <div className="mx-auto mt-1.5 max-w-xs">
          {error.blockers.map((b) => (
            <p key={b} className="in-title text-[12.5px] font-medium leading-relaxed">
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
        <div className="in-well mx-auto mt-3 max-w-xs rounded-xl p-3 text-left">
          <p className="in-caption text-xs">
            Provider: <span className="in-title font-semibold">{error.info.providerName}</span>
          </p>
          <p className="in-caption mt-0.5 font-mono text-xs">
            Model: <span className="in-title font-semibold">{error.info.model || '(none)'}</span>
          </p>
          <p className="in-title mt-2 text-xs font-medium leading-relaxed">Error: {error.info.reason}</p>
          <p className="in-label mt-2">Possible solutions</p>
          <ul className="in-body mt-1 list-disc pl-4 text-left text-[11.5px] leading-relaxed">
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
              className="in-btn-primary flex-1 px-4 py-2 text-xs font-semibold"
            >
              Open Settings
            </button>
            {error.kind === 'ai' && (
              <button
                onClick={onRetry}
                disabled={!scannable}
                className="in-btn-ghost px-4 py-2 text-xs font-semibold"
              >
                Retry
              </button>
            )}
          </>
        ) : (
          <button
            onClick={onRetry}
            disabled={!scannable}
            className="in-btn-primary flex-1 px-4 py-2 text-xs font-semibold"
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
