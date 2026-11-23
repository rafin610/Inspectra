// Deterministic, offline audit rules. This path never contacts an AI provider;
// it turns the scanner's observed signals into an evidence-bounded report so a
// structural scan still works without configuration or when a provider fails.
//
// These checks are intentionally conservative. They are advisory signals, not
// proof of WCAG conformance or a complete UX review.

import type {
  AuditIssue,
  AuditResult,
  IssueCategory,
  IssueSeverity,
  LayoutSignal,
  PageEvidence,
  WebsiteAnalysis,
} from '../shared/types';
import { dedupeIssues } from './schemas';

interface Rule {
  category: IssueCategory;
  severity: IssueSeverity;
  confidence: number;
  title: string;
  why: string;
  fix: string;
}

const RULES: Record<LayoutSignal['kind'], Rule> = {
  'overflow-x': {
    category: 'responsive',
    severity: 'major',
    confidence: 0.96,
    title: 'Horizontal overflow at the measured viewport',
    why: 'Users can get a sideways-scrolling page or clipped content instead of a layout that fits the viewport.',
    fix: 'Find the element that is wider than its container, remove rigid widths where possible, and add a safe mobile constraint such as max-width: 100% plus appropriate wrapping or overflow handling.',
  },
  clipped: {
    category: 'layout',
    severity: 'major',
    confidence: 0.82,
    title: 'Content is clipped by a hidden overflow container',
    why: 'Text, controls, or content can become partially invisible and impossible to reach.',
    fix: 'Inspect the clipping container. Let the content wrap or grow, or provide a deliberate scroll/expand affordance instead of hidden overflow.',
  },
  overlap: {
    category: 'layout',
    severity: 'major',
    confidence: 0.7,
    title: 'Visible blocks overlap substantially',
    why: 'Overlapping interface elements can obscure text or make controls difficult to read and use.',
    fix: 'Check the positioning, grid/flex sizing, and z-index of the involved elements. Give each block its own layout space unless the overlap is an intentional overlay.',
  },
  misaligned: {
    category: 'spacing',
    severity: 'minor',
    confidence: 0.62,
    title: 'Sibling elements have inconsistent alignment',
    why: 'Inconsistent edges can make a repeated card, list, or item group look unpolished and harder to scan.',
    fix: 'Use a shared alignment rule (grid columns, flex alignment, or consistent margins) for the affected siblings.',
  },
  'inconsistent-gap': {
    category: 'spacing',
    severity: 'minor',
    confidence: 0.6,
    title: 'Inconsistent spacing between repeated elements',
    why: 'Uneven gaps make related groups harder to parse visually.',
    fix: 'Apply a shared spacing token or rule to the repeated group.',
  },
  'fixed-width-risk': {
    category: 'responsive',
    severity: 'suggestion',
    confidence: 0.6,
    title: 'Rigid width may not fit narrow screens',
    why: 'A fixed pixel width can exceed the available width on phones and cause horizontal scrolling.',
    fix: 'Prefer fluid sizing (width: 100%; max-width) and add a narrow-viewport check before keeping a rigid width.',
  },
  'tiny-tap-target': {
    category: 'accessibility',
    severity: 'minor',
    confidence: 0.78,
    title: 'Interactive target is smaller than the recommended minimum',
    why: 'Small targets are difficult to tap accurately, especially for users with limited dexterity or on touch devices.',
    fix: 'Increase the interactive hit area to at least 24×24 CSS pixels, preferably 44×44 for primary touch controls, without relying only on padding on an inline text link.',
  },
  'small-text': {
    category: 'typography',
    severity: 'minor',
    confidence: 0.72,
    title: 'Text is smaller than a comfortable reading size',
    why: 'Very small text increases reading effort and can be inaccessible at normal viewing distances.',
    fix: 'Raise the text size where it carries meaningful content, or verify that the small size is limited to non-essential metadata and remains legible.',
  },
  'low-contrast': {
    category: 'contrast',
    severity: 'major',
    confidence: 0.74,
    title: 'Estimated text contrast is below the WCAG AA guideline',
    why: 'Low-contrast text is hard to read for many users, including people with low vision or color-vision differences.',
    fix: 'Increase the foreground/background contrast and re-check the result with a contrast tool. Account for image or gradient backgrounds before changing colors.',
  },
  'missing-alt': {
    category: 'accessibility',
    severity: 'minor',
    confidence: 0.92,
    title: 'Visible image is missing alternative text',
    why: 'Screen-reader users may miss information conveyed by the image, or hear an unhelpful file name.',
    fix: 'Add meaningful alt text for informative images and alt="" for purely decorative images.',
  },
  'broken-image': {
    category: 'visual',
    severity: 'major',
    confidence: 0.86,
    title: 'Visible image appears not to have loaded',
    why: 'A broken image leaves an empty box or fallback icon and can make the interface look unfinished.',
    fix: 'Check the image source, loading strategy, and fallback behavior. Add a stable fallback for genuinely unavailable assets.',
  },
  'broken-link': {
    category: 'interaction',
    severity: 'minor',
    confidence: 0.8,
    title: 'In-page link target does not exist',
    why: 'The link silently does nothing, which can confuse users who expect to jump to the referenced section.',
    fix: 'Point the link at an existing element id, or remove the in-page action if the destination no longer exists.',
  },
  'missing-label': {
    category: 'accessibility',
    severity: 'major',
    confidence: 0.9,
    title: 'Form field has no detectable label',
    why: 'Users of assistive technology may not know what a field is for, and voice-control users may be unable to target it by name.',
    fix: 'Associate a visible label using for/id, or add a clear aria-label or aria-labelledby. Do not rely on placeholder text alone.',
  },
  'missing-name': {
    category: 'accessibility',
    severity: 'major',
    confidence: 0.88,
    title: 'Interactive control has no detectable accessible name',
    why: 'A control without a name is announced ambiguously and may be impossible to operate by voice.',
    fix: 'Add concise visible text, aria-label, aria-labelledby, or meaningful image alt text to the control.',
  },
  'missing-lang': {
    category: 'accessibility',
    severity: 'minor',
    confidence: 0.96,
    title: 'Document language is not declared',
    why: 'Assistive technology may apply the wrong pronunciation or language rules.',
    fix: 'Add a valid lang attribute to the root html element, for example lang="en".',
  },
  'heading-order': {
    category: 'accessibility',
    severity: 'suggestion',
    confidence: 0.8,
    title: 'Heading hierarchy skips a level',
    why: 'A skipped heading level makes page structure harder to follow with assistive technology.',
    fix: 'Use heading levels to represent structure rather than visual size, and avoid skipping from one level to a level more than one step deeper.',
  },
  'missing-landmark': {
    category: 'accessibility',
    severity: 'suggestion',
    confidence: 0.78,
    title: 'Page has no main landmark',
    why: 'Assistive-technology users lose a reliable way to jump directly to the primary page content.',
    fix: 'Wrap the primary content in a single <main> element or role="main" region.',
  },
  'nested-interactive': {
    category: 'accessibility',
    severity: 'minor',
    confidence: 0.68,
    title: 'Interactive control contains another interactive control',
    why: 'Nested controls can produce confusing focus behavior and invalid accessibility semantics.',
    fix: 'Remove the nested interactive element or restructure the markup so each interactive action has one clear control.',
  },
  'aria-hidden-focusable': {
    category: 'accessibility',
    severity: 'major',
    confidence: 0.86,
    title: 'Focusable control is hidden from assistive technology',
    why: 'Keyboard users may reach an element that screen-reader users cannot identify.',
    fix: 'Remove aria-hidden from focusable content, or remove the element from the tab order and interaction tree if it is truly inactive.',
  },
};

const MAX_LOCAL_ISSUES = 25;

interface PageSlice {
  page: PageEvidence;
  index: number;
}

function pagesOf(analysis: WebsiteAnalysis): PageSlice[] {
  if (analysis.crawledPages?.length) {
    return analysis.crawledPages.map((page, index) => ({ page, index }));
  }
  return [
    {
      page: {
        page: analysis.page,
        elements: analysis.elements,
        layoutSignals: analysis.layoutSignals,
        responsive: analysis.responsive,
        performance: analysis.performance,
        clutter: analysis.clutter,
      },
      index: 0,
    },
  ];
}

function usableSelector(value: string): string | undefined {
  if (!value || value === 'document' || value.includes(' ↔ ') || value.includes('cta:"')) return undefined;
  return value;
}

function uniqueRoutes(routes: Iterable<string>): string[] {
  return [...new Set([...routes].filter(Boolean))];
}

function routeSummary(routes: string[], total: number): string {
  if (routes.length === 0) return 'the inspected page';
  if (routes.length === 1) return routes[0];
  return `${routes.length} of ${total} inspected routes (${routes.slice(0, 3).join(', ')}${routes.length > 3 ? ', …' : ''})`;
}

/**
 * Builds a deterministic report from the scanner evidence. Screenshots and
 * external prompts are never created here.
 */
export function runLocalAudit(analysis: WebsiteAnalysis): AuditResult {
  const pages = pagesOf(analysis);
  const totalRoutes = pages.length;
  const requested = analysis.auditCategories?.length ? new Set(analysis.auditCategories) : null;
  const allows = (category: IssueCategory) => !requested || requested.has(category);
  const issues: AuditIssue[] = [];

  interface Group {
    signal: LayoutSignal;
    routes: Set<string>;
    pageCount: number;
    detail: string;
  }
  const groups = new Map<string, Group>();

  for (const { page } of pages) {
    const route = page.page.url;
    for (const signal of page.layoutSignals) {
      const rule = RULES[signal.kind];
      if (!rule || !allows(rule.category)) continue;
      const key = `${signal.kind}|${signal.selector}`;
      const existing = groups.get(key);
      if (existing) {
        existing.routes.add(route);
        existing.pageCount += 1;
        if (signal.detail.length > existing.detail.length) existing.detail = signal.detail;
      } else {
        groups.set(key, {
          signal,
          routes: new Set([route]),
          pageCount: 1,
          detail: signal.detail,
        });
      }
    }
  }

  for (const group of groups.values()) {
    const rule = RULES[group.signal.kind];
    if (!rule) continue;
    const routes = uniqueRoutes(group.routes);
    const selector = usableSelector(group.signal.selector);
    issues.push({
      id: 'LOCAL-000',
      title: rule.title,
      category: rule.category,
      severity: rule.severity,
      confidence: rule.confidence,
      problem: `${rule.title}.`,
      evidence: `${group.detail}${group.pageCount > 1 ? ` Repeated on ${group.pageCount} route observations.` : ''}`,
      whyItMatters: rule.why,
      suggestedFix: rule.fix,
      recommendedFix: rule.fix,
      element: selector ?? group.signal.selector,
      selector,
      affectedUrls: routes.length ? routes : undefined,
      occurrenceCount: Math.max(1, group.pageCount),
    });
  }

  if (allows('responsive')) {
    const missingViewport = pages.filter(({ page }) => !page.responsive.hasViewportMeta);
    if (missingViewport.length > 0) {
      const routes = uniqueRoutes(missingViewport.map(({ page }) => page.page.url));
      const fix = 'Add <meta name="viewport" content="width=device-width, initial-scale=1"> to the document head and verify the layout at a narrow viewport.';
      issues.push({
        id: 'LOCAL-000',
        title: 'Viewport meta tag is missing',
        category: 'responsive',
        severity: 'minor',
        confidence: 0.9,
        problem: 'The document does not declare a viewport meta tag, so mobile browsers may render it at a desktop width and scale it down.',
        evidence: `No meta[name="viewport"] was found on ${routeSummary(routes, totalRoutes)}. Only the measured viewport was actually rendered.`,
        whyItMatters: 'Scaling a desktop layout down to a phone makes text and controls small and can hide responsive-layout defects.',
        suggestedFix: fix,
        recommendedFix: fix,
        element: 'document head',
        affectedUrls: routes.length ? routes : undefined,
        occurrenceCount: Math.max(1, missingViewport.length),
      });
    }

    const fixed: { selector: string; width: string; routes: Set<string> }[] = [];
    for (const { page } of pages) {
      for (const item of page.responsive.fixedWidthElements) {
        const existing = fixed.find((entry) => entry.selector === item.selector && entry.width === item.width);
        if (existing) existing.routes.add(page.page.url);
        else fixed.push({ ...item, routes: new Set([page.page.url]) });
      }
    }
    for (const item of fixed.slice(0, 6)) {
      const selector = usableSelector(item.selector);
      const routes = uniqueRoutes(item.routes);
      issues.push({
        id: 'LOCAL-000',
        title: 'Rigid fixed width is a narrow-screen risk',
        category: 'responsive',
        severity: 'suggestion',
        confidence: 0.6,
        problem: `The element declares a fixed width of ${item.width}, which may exceed the available width on smaller screens.`,
        evidence: `Observed explicit width ${item.width} on ${selector ?? item.selector} at the measured viewport. Narrow viewports were not rendered.`,
        whyItMatters: 'Rigid widths can force horizontal scrolling or clipped content on phones.',
        suggestedFix: 'Use a fluid width with a sensible max-width, then verify the layout at 390px and 768px in DevTools.',
        recommendedFix: 'Use a fluid width with a sensible max-width, then verify the layout at 390px and 768px in DevTools.',
        element: selector ?? item.selector,
        selector,
        affectedUrls: routes.length ? routes : undefined,
        occurrenceCount: 1,
      });
    }
  }

  if (allows('performance')) {
    const slow = pages.reduce((sum, { page }) => sum + page.performance.resourcesOverOneSecond, 0);
    const bytes = pages.reduce((sum, { page }) => sum + page.performance.knownTransferBytes, 0);
    if (slow >= 8 || bytes >= 8_000_000) {
      issues.push({
        id: 'LOCAL-000',
        title: 'Sampled resources suggest avoidable loading cost',
        category: 'performance',
        severity: 'suggestion',
        confidence: 0.55,
        problem: 'The browser performance timeline shows several slow resource responses or a large known transfer size.',
        evidence: `${slow} sampled resources took over 1s; ${(bytes / 1_000_000).toFixed(1)} MB was reported where transfer size was available. This is a sample, not a full performance audit.`,
        whyItMatters: 'Heavy or slow resources can delay first render and make interactions feel sluggish, especially on mobile networks.',
        suggestedFix: 'Profile the affected resources in DevTools, compress or defer non-critical assets, and verify whether the measured cost is necessary. This is not a Core Web Vitals verdict.',
        recommendedFix: 'Profile the affected resources in DevTools, compress or defer non-critical assets, and verify whether the measured cost is necessary. This is not a Core Web Vitals verdict.',
        element: 'network resource timeline',
        affectedUrls: uniqueRoutes(pages.map(({ page }) => page.page.url)),
      });
    }
  }

  const cleanupMap = new Map<string, { element: string; reason: string; routes: Set<string> }>();
  if (allows('cleanup')) {
    for (const { page } of pages) {
      for (const item of page.clutter ?? []) {
        const key = `${item.selector}|${item.reason}`;
        const existing = cleanupMap.get(key);
        if (existing) existing.routes.add(page.page.url);
        else cleanupMap.set(key, { element: item.selector, reason: item.reason, routes: new Set([page.page.url]) });
      }
    }
  }
  const potentialCleanup = [...cleanupMap.values()].slice(0, 10).map((item, index) => ({
    id: `CL-${String(index + 1).padStart(3, '0')}`,
    element: item.element,
    reason: item.reason,
    recommendation: `Verify the business purpose before removing or consolidating it. Observed on ${routeSummary(uniqueRoutes(item.routes), totalRoutes)}.`,
  }));

  const normalized = dedupeIssues(issues).slice(0, MAX_LOCAL_ISSUES);
  const counts = normalized.reduce<Record<IssueSeverity, number>>(
    (acc, issue) => ({ ...acc, [issue.severity]: acc[issue.severity] + 1 }),
    { critical: 0, major: 0, minor: 0, suggestion: 0, important: 0, improvement: 0, 'potential-cleanup': 0 },
  );
  const checkedLabel = totalRoutes === 1 ? '1 rendered page' : `${totalRoutes} rendered routes`;
  const summary = normalized.length === 0
    ? `Local rules inspected ${checkedLabel} at ${analysis.page.viewportWidth}×${analysis.page.viewportHeight} and found no blocking structural defects. This is not a full UX or WCAG conformance review.`
    : `Local rules inspected ${checkedLabel} at ${analysis.page.viewportWidth}×${analysis.page.viewportHeight} and found ${normalized.length} evidence-based findings: ${counts.critical} critical, ${counts.major} major, ${counts.minor} minor, ${counts.suggestion} suggestion.`;
  const overallAssessment = [
    normalized.length === 0
      ? 'The deterministic checks did not detect overflow, clipping, broken labels, or other structural defects in the evidence collected. Manual keyboard, screen-reader, and visual review is still recommended.'
      : 'Prioritize critical and major findings that affect content visibility or accessibility, then review layout and spacing signals in context. Automated signals can include intentional design choices; verify each before changing code.',
    'No AI provider was contacted. These results come only from deterministic browser-side rules, so they cover fewer subjective UI/UX judgments than an AI-assisted audit.',
  ].join(' ');

  return {
    summary,
    issues: normalized,
    potentialCleanup,
    overallAssessment,
  };
}

export const LOCAL_AUDIT_PROVIDER = 'Local rules';
export const LOCAL_AUDIT_MODEL = 'Deterministic checks';
