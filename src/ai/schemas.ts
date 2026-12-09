// Validates + normalizes raw AI JSON into AuditResult. A single malformed
// item never discards the whole audit. IDs, severities, categories, and
// duplicate findings are normalized so the UI and exported reports stay
// consistent regardless of which provider produced the reply.

import type {
  AIInsightRecommendation,
  AIInsightsResult,
  AuditIssue,
  AuditResult,
  CleanupSuggestion,
  IssueCategory,
  IssueCertainty,
  IssueSeverity,
  IssueSource,
} from '../shared/types';

export const ISSUE_CATEGORIES: IssueCategory[] = [
  'layout',
  'spacing',
  'responsive',
  'visual',
  'color',
  'contrast',
  'typography',
  'ux',
  'interaction',
  'components',
  'content',
  'performance',
  'accessibility',
  'cleanup',
];

const CATEGORY_ALIASES: Record<string, IssueCategory> = {
  a11y: 'accessibility',
  accessibility: 'accessibility',
  responsive: 'responsive',
  'responsive-design': 'responsive',
  layout: 'layout',
  spacing: 'spacing',
  visual: 'visual',
  color: 'color',
  colour: 'color',
  contrast: 'contrast',
  typography: 'typography',
  font: 'typography',
  ux: 'ux',
  usability: 'ux',
  interaction: 'interaction',
  functionality: 'interaction',
  components: 'components',
  component: 'components',
  content: 'content',
  performance: 'performance',
  cleanup: 'cleanup',
};

const SEVERITY_RANK: Record<IssueSeverity, number> = {
  critical: 0,
  major: 1,
  minor: 2,
  suggestion: 3,
  important: 1,
  improvement: 3,
  'potential-cleanup': 3,
};

const MAX_ISSUES = 30;
const MAX_CLEANUP = 15;

function cleanStr(value: unknown, fallback = '', maxLen = 600): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (!trimmed) return fallback;
  return trimmed.slice(0, maxLen);
}

export function normalizeCategory(value: unknown): IssueCategory {
  if (typeof value !== 'string') return 'layout';
  const key = value.toLowerCase().trim().replace(/\s+/g, '-');
  return CATEGORY_ALIASES[key] ?? ((ISSUE_CATEGORIES as string[]).includes(key) ? (key as IssueCategory) : 'layout');
}

/** Always returns a canonical severity. Legacy V1 aliases are accepted. */
export function normalizeSeverity(value: unknown): IssueSeverity {
  if (typeof value !== 'string') return 'minor';
  const key = value.toLowerCase().trim();
  if (key === 'critical') return 'critical';
  if (key === 'major' || key === 'important' || key === 'high') return 'major';
  if (key === 'minor' || key === 'medium' || key === 'low') return 'minor';
  if (key === 'suggestion' || key === 'improvement' || key === 'potential-cleanup' || key === 'info') {
    return 'suggestion';
  }
  return 'minor';
}

function normalizeConfidence(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0.5;
  const normalized = value > 1 ? value / 100 : value;
  return Math.max(0, Math.min(1, normalized));
}

function normalizeUrls(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const urls = value
    .filter((url): url is string => typeof url === 'string')
    .map((url) => url.trim().slice(0, 2048))
    .filter(Boolean);
  const unique = [...new Set(urls)].slice(0, 20);
  return unique.length ? unique : undefined;
}

function defaultTitle(problem: string): string {
  const first = problem.split(/(?<=[.!?])\s/)[0] ?? problem;
  return first.length > 90 ? `${first.slice(0, 87)}…` : first;
}

export function normalizeIssue(raw: unknown, idx = 0): AuditIssue | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const problem = cleanStr(r.problem, cleanStr(r.title));
  if (!problem) return null;
  const title = cleanStr(r.title, defaultTitle(problem), 160);
  const confidence = normalizeConfidence(r.confidence);
  if (confidence < 0.5) return null;

  const recommendedFix = cleanStr(
    r.recommendedFix || r.suggestedFix,
    'Inspect the element and apply a minimal, root-cause-oriented frontend fix.',
  );
  const suggestedFix = cleanStr(r.suggestedFix || r.recommendedFix, recommendedFix);
  const selector = cleanStr(r.selector, '', 300) || undefined;
  const certainty: IssueCertainty | undefined =
    r.certainty === 'confirmed' || r.certainty === 'heuristic' || r.certainty === 'ai-inferred'
      ? r.certainty
      : undefined;
  const source: IssueSource | undefined =
    r.source === 'local-engine' || r.source === 'ai-provider' ? r.source : undefined;
  const impactScore =
    typeof r.impactScore === 'number' && Number.isFinite(r.impactScore)
      ? Math.max(0, Math.min(100, Math.round(r.impactScore)))
      : undefined;

  return {
    id: cleanStr(r.id, `UI-${String(idx + 1).padStart(3, '0')}`, 40),
    title,
    category: normalizeCategory(r.category),
    severity: normalizeSeverity(r.severity),
    confidence,
    ...(certainty ? { certainty } : {}),
    ...(source ? { source } : {}),
    ...(impactScore !== undefined ? { impactScore } : {}),
    element: cleanStr(r.element, selector || 'page', 300),
    selector,
    viewport: cleanStr(r.viewport, '', 40) || undefined,
    problem,
    evidence: cleanStr(r.evidence, 'Detected during the structured frontend scan.'),
    recommendedFix,
    suggestedFix,
    whyItMatters: cleanStr(r.whyItMatters, '', 900) || undefined,
    rootCause: cleanStr(r.rootCause, '', 900) || undefined,
    stateId: cleanStr(r.stateId, '', 40) || undefined,
    triggeredBy: cleanStr(r.triggeredBy, '', 120) || undefined,
    affectedUrls: normalizeUrls(r.affectedUrls),
    occurrenceCount:
      typeof r.occurrenceCount === 'number' && Number.isFinite(r.occurrenceCount)
        ? Math.max(1, Math.min(100, Math.floor(r.occurrenceCount)))
        : undefined,
  };
}

function normalizeCleanupItem(raw: unknown, idx = 0): CleanupSuggestion | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const reason = cleanStr(r.reason);
  if (!reason) return null;
  return {
    id: cleanStr(r.id, `CL-${String(idx + 1).padStart(3, '0')}`, 40),
    element: cleanStr(r.element, 'page', 300),
    reason,
    recommendation: cleanStr(
      r.recommendation,
      'Verify its purpose with the product owner before removing or consolidating.',
    ),
  };
}

function issueKey(issue: AuditIssue): string {
  const location = (issue.selector || issue.element || 'page').toLowerCase().replace(/\s+/g, ' ').trim();
  const title = (issue.title || defaultTitle(issue.problem))
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  return `${issue.category}|${location}|${title}`;
}

function mergeSeverity(a: IssueSeverity, b: IssueSeverity): IssueSeverity {
  return SEVERITY_RANK[a] <= SEVERITY_RANK[b] ? a : b;
}

/**
 * Merges the same finding reported more than once (common with multi-route
 * evidence) while keeping the clearest evidence and all affected routes.
 */
export function dedupeIssues(issues: AuditIssue[]): AuditIssue[] {
  const grouped = new Map<string, AuditIssue>();
  for (const issue of issues) {
    const key = issueKey(issue);
    const existing = grouped.get(key);
    if (!existing) {
      grouped.set(key, { ...issue, affectedUrls: issue.affectedUrls ? [...issue.affectedUrls] : undefined });
      continue;
    }
    const urls = [...new Set([...(existing.affectedUrls ?? []), ...(issue.affectedUrls ?? [])])];
    existing.affectedUrls = urls.length ? urls : undefined;
    existing.occurrenceCount = Math.max(
      existing.occurrenceCount ?? 1,
      issue.occurrenceCount ?? 1,
      urls.length || 1,
    );
    existing.severity = mergeSeverity(existing.severity, issue.severity);
    const previousConfidence = existing.confidence;
    existing.confidence = Math.max(existing.confidence, issue.confidence);
    if (issue.confidence > previousConfidence || issue.evidence.length > existing.evidence.length) {
      existing.evidence = issue.evidence;
    }
    existing.whyItMatters ??= issue.whyItMatters;
    existing.rootCause ??= issue.rootCause;
    existing.stateId ??= issue.stateId;
    existing.triggeredBy ??= issue.triggeredBy;
    existing.source ??= issue.source;
    if (issue.certainty === 'confirmed') existing.certainty = 'confirmed';
    else existing.certainty ??= issue.certainty;
    if ((issue.impactScore ?? 0) > (existing.impactScore ?? 0)) {
      existing.impactScore = issue.impactScore;
    }
    if (!existing.selector && issue.selector) {
      existing.selector = issue.selector;
      existing.element = issue.element;
    }
    if (issue.suggestedFix.length > existing.suggestedFix.length) {
      existing.suggestedFix = issue.suggestedFix;
      existing.recommendedFix = issue.recommendedFix;
    }
  }

  return [...grouped.values()]
    .sort((a, b) => {
      const impactDiff = (b.impactScore ?? 0) - (a.impactScore ?? 0);
      if (impactDiff !== 0) return impactDiff;
      return SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    })
    .slice(0, MAX_ISSUES)
    .map((issue, index) => ({ ...issue, id: `UI-${String(index + 1).padStart(3, '0')}` }));
}

export function validateAuditResult(raw: unknown): AuditResult {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('AI returned an empty or non-JSON response.');
  }
  const r = raw as Record<string, unknown>;
  const issues = Array.isArray(r.issues)
    ? r.issues.map((item, index) => normalizeIssue(item, index)).filter((item): item is AuditIssue => item !== null)
    : [];
  const potentialCleanup = Array.isArray(r.potentialCleanup)
    ? r.potentialCleanup
        .map((item, index) => normalizeCleanupItem(item, index))
        .filter((item): item is CleanupSuggestion => item !== null)
    : [];
  const summary = cleanStr(r.summary, 'Frontend audit completed.');

  return {
    summary,
    issues: dedupeIssues(issues),
    potentialCleanup: potentialCleanup.slice(0, MAX_CLEANUP),
    overallAssessment: cleanStr(r.overallAssessment, summary),
    statesInspectedCount:
      typeof r.statesInspectedCount === 'number' && Number.isFinite(r.statesInspectedCount)
        ? Math.max(1, Math.floor(r.statesInspectedCount))
        : undefined,
    interactionsTestedCount:
      typeof r.interactionsTestedCount === 'number' && Number.isFinite(r.interactionsTestedCount)
        ? Math.max(0, Math.floor(r.interactionsTestedCount))
        : undefined,
  };
}

/** Extracts JSON from a model reply that may include prose/fences. */
export function extractJson(text: string): unknown {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    /* continue */
  }
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fence) {
    try {
      return JSON.parse(fence[1].trim());
    } catch {
      /* continue */
    }
  }
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(trimmed.slice(start, end + 1));
    } catch {
      /* fall through */
    }
  }
  throw new Error('Could not parse structured JSON from the AI response.');
}

function normalizePriority(value: unknown): AIInsightRecommendation['priority'] {
  if (typeof value !== 'string') return 'medium';
  const k = value.toLowerCase().trim();
  if (k === 'critical' || k === 'high' || k === 'medium' || k === 'low') return k;
  return 'medium';
}

function cleanStringArray(value: unknown, maxItems = 12, maxLen = 500): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim().slice(0, maxLen))
    .filter(Boolean)
    .slice(0, maxItems);
}

export function validateAIInsightsResult(
  raw: unknown,
  meta: { providerName: string; model: string; hadScreenshot: boolean },
): AIInsightsResult {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('AI returned an empty or non-JSON insights response.');
  }
  const r = raw as Record<string, unknown>;

  const rootCauseThemes = Array.isArray(r.rootCauseThemes)
    ? r.rootCauseThemes
        .filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null)
        .map((item) => ({
          theme: cleanStr(item.theme, 'Related frontend pattern', 140),
          relatedIssueIds: cleanStringArray(item.relatedIssueIds, 15, 40),
          explanation: cleanStr(item.explanation, '', 600),
        }))
        .filter((item) => item.explanation.length > 0)
        .slice(0, 8)
    : [];

  const prioritizedRecommendations: AIInsightRecommendation[] = Array.isArray(r.prioritizedRecommendations)
    ? r.prioritizedRecommendations
        .filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null)
        .map((item) => {
          const title = cleanStr(item.title, '', 160);
          const explanation = cleanStr(item.explanation, '', 700);
          const implementationApproach = cleanStr(item.implementationApproach, '', 700);
          if (!title || (!explanation && !implementationApproach)) return null;
          const selector = cleanStr(item.selector, '', 300) || undefined;
          const affectedElement = cleanStr(item.affectedElement, selector || '', 300) || undefined;
          const relatedIssueIds = cleanStringArray(item.relatedIssueIds, 15, 40);
          return {
            title,
            priority: normalizePriority(item.priority),
            ...(relatedIssueIds.length ? { relatedIssueIds } : {}),
            explanation: explanation || implementationApproach,
            implementationApproach: implementationApproach || explanation,
            ...(affectedElement ? { affectedElement } : {}),
            ...(selector ? { selector } : {}),
          } satisfies AIInsightRecommendation;
        })
        .filter((item): item is AIInsightRecommendation => item !== null)
        .slice(0, 12)
    : [];

  const contextualIssues = Array.isArray(r.contextualIssues)
    ? r.contextualIssues
        .map((item, index) => normalizeIssue(item, index))
        .filter((item): item is AuditIssue => item !== null)
        .map((item, index) => ({
          ...item,
          id: `AI-${String(index + 1).padStart(3, '0')}`,
          certainty: 'ai-inferred' as const,
          source: 'ai-provider' as const,
        }))
        .slice(0, 12)
    : [];

  const qualitySummary = cleanStr(
    r.qualitySummary,
    'Contextual AI analysis completed using the collected scan evidence.',
    1000,
  );

  return {
    generatedAt: new Date().toISOString(),
    providerName: meta.providerName,
    model: meta.model,
    hadScreenshot: meta.hadScreenshot,
    qualitySummary,
    rootCauseThemes,
    complexLayoutInsights: cleanStringArray(r.complexLayoutInsights, 10, 600),
    prioritizedRecommendations,
    contextualIssues,
    overallAssessment: cleanStr(r.overallAssessment, qualitySummary, 1200),
  };
}
