// ── Inspectra shared types ────────────────────────────────────────────────
// Compact, evidence-driven representation of the rendered frontend.
// Never include passwords, tokens, cookies, or full HTML dumps.

// ── Flexible AI provider configuration ────────────────────────────────────
// Inspectra knows HOW to speak to an AI provider (adapters), but never
// assumes WHICH provider or model the user must use. The provider name is
// a human label only; the `format` field selects the wire adapter.

export type AIAdapterFormat = 'openai-compatible' | 'gemini-native' | 'custom';

export interface AIProviderConfig {
  id: string;
  name: string;
  format: AIAdapterFormat;
  /** Base endpoint, e.g. "https://example.com/v1". Optional for gemini-native. */
  endpoint: string;
  apiKey: string;
  /** Exact model string sent to the provider. Never defaulted by Inspectra. */
  model: string;
}

export interface AIStore {
  providers: AIProviderConfig[];
  /** Id of the provider used for scans. */
  activeId: string | null;
  includeScreenshot: boolean;
}

export type IssueCategory =
  | 'layout'
  | 'spacing'
  | 'responsive'
  | 'visual'
  | 'color'
  | 'contrast'
  | 'typography'
  | 'ux'
  | 'interaction'
  | 'components'
  | 'content'
  | 'performance'
  | 'accessibility'
  | 'cleanup';

export type IssueSeverity =
  | 'critical'
  | 'major'
  | 'minor'
  | 'suggestion'
  // Legacy aliases
  | 'important'
  | 'improvement'
  | 'potential-cleanup';

export type IssueCertainty = 'confirmed' | 'heuristic' | 'ai-inferred';
export type IssueSource = 'local-engine' | 'ai-provider';

export interface AuditIssue {
  id: string;
  title: string;
  category: IssueCategory;
  severity: IssueSeverity;
  confidence: number;
  certainty?: IssueCertainty;
  source?: IssueSource;
  impactScore?: number;

  problem: string;
  evidence: string;
  whyItMatters?: string;
  rootCause?: string;
  suggestedFix: string;
  recommendedFix: string;

  element: string;
  selector?: string;

  stateId?: string;
  triggeredBy?: string;
  viewport?: string;
  screenshotReference?: string;
  affectedUrls?: string[];
  occurrenceCount?: number;
}

export interface CleanupSuggestion {
  id: string;
  element: string;
  reason: string;
  recommendation: string;
}

export interface AuditScoreBreakdown {
  overall: number;
  grade: 'A' | 'B' | 'C' | 'D' | 'F';
  categories: {
    layout: number;
    responsive: number;
    accessibility: number;
    ux: number;
    performance: number;
  };
  confirmedCount: number;
  heuristicCount: number;
  deductions: Array<{ label: string; points: number; count: number }>;
}

export interface AuditResult {
  summary: string;
  issues: AuditIssue[];
  potentialCleanup: CleanupSuggestion[];
  overallAssessment: string;
  auditScore?: AuditScoreBreakdown;
  statesInspectedCount?: number;
  interactionsTestedCount?: number;
}

export interface AIInsightRecommendation {
  title: string;
  priority: 'critical' | 'high' | 'medium' | 'low';
  relatedIssueIds?: string[];
  explanation: string;
  implementationApproach: string;
  affectedElement?: string;
  selector?: string;
}

export interface AIInsightsResult {
  generatedAt: string;
  providerName: string;
  model: string;
  hadScreenshot: boolean;
  qualitySummary: string;
  rootCauseThemes: Array<{
    theme: string;
    relatedIssueIds: string[];
    explanation: string;
  }>;
  complexLayoutInsights: string[];
  prioritizedRecommendations: AIInsightRecommendation[];
  contextualIssues: AuditIssue[];
  overallAssessment: string;
}

// ── Scan payload (content script → UI) ─────────────────────────────────────

export interface PageInfo {
  url: string;
  title: string;
  viewportWidth: number;
  viewportHeight: number;
  devicePixelRatio: number;
  scrollWidth: number;
  scrollHeight: number;
  bodyScrollWidth: number;
  hasHorizontalOverflow: boolean;
  framework?: string;
  frameworkConfidence?: 'high' | 'medium' | 'low';
}

/** Where an audit came from. Local audits never contact an AI provider. */
export type AuditMode = 'ai' | 'local';

export interface ScannedElement {
  tag: string;
  role?: string;
  selector: string;
  rect: { x: number; y: number; width: number; height: number };
  visible: boolean;
  text?: string;
  styles: Record<string, string>;
  overflow: {
    x: string;
    y: string;
    clipped: boolean;
    clippedX?: boolean;
    clippedY?: boolean;
    scrollWidth?: number;
    clientWidth?: number;
    scrollHeight?: number;
    clientHeight?: number;
  };
  parentSelector?: string;
  isInteractive: boolean;
  /** True when an ancestor clips horizontal overflow, so the element cannot
   *  actually contribute to the page's horizontal scrollbar. */
  clippedByAncestor?: boolean;
  /** True when the element sits inside an intentionally scrollable container
   *  (overflow-x: auto/scroll), so edge overflow is not automatically a bug. */
  inScrollContainer?: boolean;
  /** True when a scrollable element is nested inside another scrollable container. */
  nestedScroll?: boolean;
}

export interface LayoutSignal {
  kind:
    | 'overlap'
    | 'overflow-x'
    | 'viewport-overflow'
    | 'overflow-y-clipped'
    | 'clipped'
    | 'fixed-sticky-conflict'
    | 'container-inconsistency'
    | 'misaligned'
    | 'inconsistent-gap'
    | 'excessive-whitespace'
    | 'layout-shift-risk'
    | 'nested-scroll-conflict'
    | 'fixed-width-risk'
    | 'viewport-meta-restriction'
    | 'oversized-media'
    | 'nav-overflow'
    | 'button-wrap-clip'
    | 'fixed-position-risk'
    | 'media-query-gap'
    | 'tiny-tap-target'
    | 'crowded-targets'
    | 'small-text'
    | 'low-contrast'
    | 'missing-alt'
    | 'missing-label'
    | 'missing-name'
    | 'missing-lang'
    | 'heading-order'
    | 'missing-landmark'
    | 'broken-image'
    | 'broken-link'
    | 'nested-interactive'
    | 'aria-hidden-focusable'
    | 'keyboard-inaccessible'
    | 'positive-tabindex'
    | 'suspicious-aria'
    | 'missing-input-description'
    | 'empty-link-button'
    | 'inconsistent-buttons'
    | 'poor-readability'
    | 'nav-complexity'
    | 'visual-complexity'
    | 'poor-hierarchy'
    | 'oversized-image'
    | 'missing-image-dimensions'
    | 'excessive-dom'
    | 'blocking-script'
    | 'missing-lazy-load'
    | 'expensive-effects';
  selector: string;
  detail: string;
  metric?: string;
}

export interface ScanTelemetry {
  domNodeCount: number;
  maxDomDepth: number;
  blockingHeadScripts: number;
  imagesCount: number;
  imagesMissingDimensions: number;
  imagesMissingLazyLoad: number;
  oversizedImagesCount: number;
  expensiveEffectsCount: number;
  unreadableStylesheets: number;
  responsiveMediaRules: number;
  whitespaceAnomalies: number;
}

export interface ResponsiveSignal {
  hasHorizontalOverflow: boolean;
  overflowPx: number;
  fixedWidthElements: { selector: string; width: string }[];
  mediaQueryCount: number;
  hasViewportMeta: boolean;
  viewportMetaContent?: string;
  smallTapTargets: number;
  tinyTextNodes: number;
}

export interface WebsiteAnalysis {
  page: PageInfo;
  elementCount: number;
  elements: ScannedElement[];
  layoutSignals: LayoutSignal[];
  responsive: ResponsiveSignal;
  typography: {
    headingOrder: string[];
    fontFamilies: string[];
    fontSizes: string[];
    minBodySize: number | null;
  };
  visual: {
    colors: string[];
    borderRadii: string[];
    shadows: string[];
  };
  clutter: { selector: string; reason: string }[];
  collectedAt: string;
  crawledPages?: PageEvidence[];
  crawlSummary?: CrawlSummary;
  auditCategories?: IssueCategory[];
  performance: PerformanceSummary;
  telemetry?: ScanTelemetry;
}

export interface ScanResponse {
  ok: boolean;
  analysis?: WebsiteAnalysis;
  discoveredLinks?: string[];
  error?: string;
}

export interface PageEvidence {
  page: PageInfo;
  elements: ScannedElement[];
  layoutSignals: LayoutSignal[];
  responsive: ResponsiveSignal;
  performance: PerformanceSummary;
  clutter?: { selector: string; reason: string }[];
  telemetry?: ScanTelemetry;
}

export interface PerformanceSummary {
  sampledResources: number;
  knownTransferBytes: number;
  resourcesOverOneSecond: number;
  resourcesWithoutTransferSize: number;
}

export interface CrawlSummary {
  mode: 'deep' | 'custom';
  startUrl: string;
  pagesDiscovered: number;
  pagesScanned: number;
  pagesSkipped: number;
  pagesFailed: number;
  scannedUrls: string[];
  failedUrls: string[];
  /** URLs intentionally not inspected (excluded pattern, depth/page cap, or
   *  a route that was discovered but never reached). */
  skippedUrls?: string[];
  viewport: { width: number; height: number };
}

// ── Browser Action & Autonomous Agent Types ────────────────────────────────

export interface ActionTarget {
  selector?: string;
  id?: string;
  role?: string;
  name?: string;
  text?: string;
  tag?: string;
  dataTestId?: string;
}

export type BrowserActionType =
  | 'OBSERVE'
  | 'SCREENSHOT'
  | 'SCROLL'
  | 'CLICK'
  | 'HOVER'
  | 'FOCUS'
  | 'WAIT'
  | 'GET_ELEMENT_INFO'
  | 'INSPECT_STATE'
  | 'MARK_ISSUE'
  | 'FINISH_AUDIT';

export interface ObserveAction {
  action: 'OBSERVE';
}

export interface ScreenshotAction {
  action: 'SCREENSHOT';
  reason?: string;
}

export interface ScrollAction {
  action: 'SCROLL';
  direction: 'down' | 'up' | 'top' | 'bottom';
  amount?: number;
  target?: ActionTarget;
}

export interface ClickAction {
  action: 'CLICK';
  target: ActionTarget;
}

export interface HoverAction {
  action: 'HOVER';
  target: ActionTarget;
}

export interface FocusAction {
  action: 'FOCUS';
  target: ActionTarget;
}

export interface WaitAction {
  action: 'WAIT';
  duration?: number;
}

export interface GetElementInfoAction {
  action: 'GET_ELEMENT_INFO';
  target: ActionTarget;
}

export interface InspectStateAction {
  action: 'INSPECT_STATE';
  name?: string;
  focusArea?: string;
}

export interface MarkIssueAction {
  action: 'MARK_ISSUE';
  issue: {
    title: string;
    category: IssueCategory;
    severity: IssueSeverity;
    problem: string;
    evidence: string;
    whyItMatters?: string;
    rootCause?: string;
    suggestedFix: string;
    confidence: number;
    target?: ActionTarget;
    selector?: string;
  };
}

export interface FinishAuditAction {
  action: 'FINISH_AUDIT';
  summary?: string;
  overallAssessment?: string;
}

export type BrowserAction =
  | ObserveAction
  | ScreenshotAction
  | ScrollAction
  | ClickAction
  | HoverAction
  | FocusAction
  | WaitAction
  | GetElementInfoAction
  | InspectStateAction
  | MarkIssueAction
  | FinishAuditAction;

export interface ActionResult {
  success: boolean;
  action: BrowserActionType;
  reason?: string;
  newScrollPosition?: number;
  viewport?: { width: number; height: number };
  newVisibleElements?: CompactElement[];
  elementInfo?: Record<string, unknown>;
  stateDescription?: string;
  data?: Record<string, unknown>;
}

export interface CompactElement {
  id?: string;
  tag: string;
  role?: string;
  selector: string;
  name?: string;
  text?: string;
  rect: { x: number; y: number; width: number; height: number };
  isInteractive: boolean;
  priorityCategory?:
    | 'navigation'
    | 'cta'
    | 'menu'
    | 'dropdown'
    | 'tab'
    | 'accordion'
    | 'filter'
    | 'search'
    | 'modal'
    | 'form'
    | 'other';
  classes?: string[];
  disabled?: boolean;
}

export interface CompactPageState {
  url: string;
  title: string;
  viewport: { width: number; height: number };
  scrollPosition: { x: number; y: number; maxScrollY: number };
  activeModalsOrDialogs: string[];
  openMenus: string[];
  interactableCandidates: CompactElement[];
  layoutIssuesSummary: string[];
  responsiveSignals: {
    hasHorizontalOverflow: boolean;
    overflowPx: number;
    fixedWidthElementsCount: number;
  };
  stateFingerprint: string;
}

export interface StateRecord {
  stateId: string;
  title: string;
  url: string;
  viewport: { width: number; height: number };
  scrollPosition: number;
  triggeringAction?: string;
  timestamp: string;
  fingerprint: string;
  screenshotRef?: string;
}

export interface ExplorationStep {
  stepNumber: number;
  action: BrowserAction;
  description: string;
  stateId: string;
  timestamp: string;
  result?: ActionResult;
  issueMarked?: AuditIssue;
}

export interface AgentLimits {
  maxSteps: number;
  maxClicks: number;
  maxScrolls: number;
  maxDurationSec: number;
}

export type AgentStatus =
  | 'idle'
  | 'exploring'
  | 'paused'
  | 'stopped'
  | 'synthesizing'
  | 'completed'
  | 'error';

export interface AgentDecisionContext {
  currentState: CompactPageState;
  previousSteps: ExplorationStep[];
  detectedIssues: AuditIssue[];
  stepNumber: number;
  maxSteps: number;
  clicksRemaining: number;
  scrollsRemaining: number;
  visitedStates: string[];
  screenshot?: string | null;
}

export interface AgentDecision {
  thought?: string;
  action: BrowserAction;
}
