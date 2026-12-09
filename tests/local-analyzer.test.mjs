import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTsModule, tsModuleUrl } from './helpers/load-ts.mjs';

const schemasUrl = await tsModuleUrl('src/ai/schemas.ts');
const local = await loadTsModule('src/ai/local-analyzer.ts', { './schemas': schemasUrl });

function pageEvidence(url, overrides = {}) {
  return {
    page: {
      url,
      title: 'Example page',
      viewportWidth: 1280,
      viewportHeight: 720,
      devicePixelRatio: 1,
      scrollWidth: 1320,
      scrollHeight: 1600,
      bodyScrollWidth: 1320,
      hasHorizontalOverflow: true,
    },
    elements: [],
    layoutSignals: [],
    responsive: {
      hasHorizontalOverflow: true,
      overflowPx: 40,
      fixedWidthElements: [{ selector: '.hero', width: '1200px' }],
      mediaQueryCount: 0,
      hasViewportMeta: false,
      smallTapTargets: 1,
      tinyTextNodes: 2,
    },
    performance: {
      sampledResources: 12,
      knownTransferBytes: 9_500_000,
      resourcesOverOneSecond: 9,
      resourcesWithoutTransferSize: 3,
    },
    clutter: [{ selector: '.promo', reason: 'Duplicate call to action' }],
    ...overrides,
  };
}

function analysisWith(pages, extra = {}) {
  const first = pages[0];
  return {
    page: first.page,
    elementCount: 0,
    elements: [],
    layoutSignals: [],
    responsive: first.responsive,
    typography: { headingOrder: ['h1', 'h2'], fontFamilies: ['Inter'], fontSizes: ['16px'], minBodySize: 16 },
    visual: { colors: ['#111'], borderRadii: ['8px'], shadows: ['none'] },
    clutter: first.clutter,
    collectedAt: '2026-01-01T00:00:00.000Z',
    performance: first.performance,
    crawledPages: pages,
    ...extra,
  };
}

test('local rules turn structural evidence into bounded findings without an AI provider', () => {
  const pages = [
    pageEvidence('https://site.test/a', {
      layoutSignals: [
        { kind: 'low-contrast', selector: '.muted', detail: 'Estimated contrast 2.4:1' },
        { kind: 'missing-alt', selector: 'img.hero', detail: 'Visible image has no alt attribute' },
        { kind: 'clutter', selector: '.promo', detail: 'not a real signal' },
      ],
    }),
    pageEvidence('https://site.test/b', {
      layoutSignals: [
        { kind: 'low-contrast', selector: '.muted', detail: 'Estimated contrast 2.2:1 on this route' },
      ],
    }),
  ];
  const page = pages[0];

  const audit = local.runLocalAudit(analysisWith(pages));

  const categories = new Set(audit.issues.map((issue) => issue.category));
  assert.ok(categories.has('contrast'));
  assert.ok(categories.has('accessibility'));
  assert.ok(categories.has('responsive'));
  assert.ok(categories.has('performance'));
  assert.match(audit.summary, /Local rules/);
  assert.match(audit.overallAssessment, /No AI provider was contacted/i);

  const contrast = audit.issues.find((issue) => issue.category === 'contrast');
  assert.ok(contrast);
  assert.equal(contrast.selector, '.muted');
  assert.equal(contrast.affectedUrls.length, 2);
  assert.equal(contrast.occurrenceCount, 2);
  assert.ok(audit.potentialCleanup.length > 0);
  assert.equal(page.page.url, 'https://site.test/a');
});

test('local rules respect requested category filtering', () => {
  const pages = [
    pageEvidence('https://site.test/a', {
      layoutSignals: [{ kind: 'low-contrast', selector: '.muted', detail: 'Estimated contrast 2.4:1' }],
    }),
  ];
  const audit = local.runLocalAudit(analysisWith(pages, { auditCategories: ['contrast'] }));

  assert.ok(audit.issues.length > 0);
  assert.ok(audit.issues.every((issue) => issue.category === 'contrast'));
  assert.equal(audit.potentialCleanup.length, 0);
});

test('local audit computes transparent audit score, distinguishes confirmed vs heuristic issues, and groups repeated systemic signals', () => {
  const cleanPages = [
    pageEvidence('https://site.test/clean', {
      page: {
        url: 'https://site.test/clean',
        title: 'Clean page',
        viewportWidth: 1280,
        viewportHeight: 720,
        devicePixelRatio: 1,
        scrollWidth: 1280,
        scrollHeight: 900,
        bodyScrollWidth: 1280,
        hasHorizontalOverflow: false,
      },
      responsive: {
        hasHorizontalOverflow: false,
        overflowPx: 0,
        fixedWidthElements: [],
        mediaQueryCount: 4,
        hasViewportMeta: true,
        smallTapTargets: 0,
        tinyTextNodes: 0,
      },
      performance: {
        sampledResources: 4,
        knownTransferBytes: 300_000,
        resourcesOverOneSecond: 0,
        resourcesWithoutTransferSize: 0,
      },
      clutter: [],
    }),
  ];
  const cleanAudit = local.runLocalAudit(analysisWith(cleanPages));
  assert.ok(cleanAudit.auditScore);
  assert.equal(cleanAudit.auditScore.overall, 100);
  assert.equal(cleanAudit.auditScore.grade, 'A');
  assert.equal(cleanAudit.auditScore.confirmedCount, 0);
  assert.equal(cleanAudit.auditScore.heuristicCount, 0);

  const richPages = [
    pageEvidence('https://site.test/app', {
      layoutSignals: [
        { kind: 'overflow-x', selector: 'document', detail: 'Page scrolls horizontally by ~64px at 390px viewport.', metric: '64px' },
        { kind: 'fixed-sticky-conflict', selector: 'header.top-bar', detail: 'Fixed header covers 28% of viewport height and overlaps interactive controls.', metric: '28%' },
        { kind: 'keyboard-inaccessible', selector: 'div.card-cta', detail: 'Clickable non-interactive element lacks tabindex and role.' },
        { kind: 'suspicious-aria', selector: 'input#email', detail: 'aria-describedby references missing element id "email-hint".' },
        { kind: 'blocking-script', selector: 'head', detail: '3 external scripts in <head> lack async, defer, or type="module".', metric: '3' },
        { kind: 'missing-lazy-load', selector: 'img.gallery-1', detail: 'Below-the-fold image lacks loading="lazy".' },
        { kind: 'missing-lazy-load', selector: 'img.gallery-2', detail: 'Below-the-fold image lacks loading="lazy".' },
        { kind: 'missing-lazy-load', selector: 'img.gallery-3', detail: 'Below-the-fold image lacks loading="lazy".' },
        { kind: 'inconsistent-buttons', selector: '.toolbar', detail: 'Buttons in container vary in height from 28px to 46px.', metric: '18px' },
        { kind: 'poor-readability', selector: 'article > p', detail: 'Body paragraph line-height is 1.08 with 1050px measure.' },
      ],
      telemetry: {
        domNodeCount: 2200,
        maxDomDepth: 28,
        blockingHeadScripts: 3,
        imagesCount: 8,
        imagesMissingDimensions: 4,
        imagesMissingLazyLoad: 3,
        oversizedImagesCount: 2,
        expensiveEffectsCount: 12,
        unreadableStylesheets: 0,
        responsiveMediaRules: 2,
        whitespaceAnomalies: 0,
      },
    }),
  ];

  const audit = local.runLocalAudit(analysisWith(richPages));
  assert.ok(audit.auditScore);
  assert.ok(audit.auditScore.overall < 90);
  assert.ok(audit.auditScore.confirmedCount >= 3);
  assert.ok(audit.auditScore.heuristicCount >= 2);
  assert.ok(audit.auditScore.deductions.length > 0);
  assert.ok(audit.issues.every((issue) => issue.source === 'local-engine'));
  assert.ok(audit.issues.every((issue) => issue.certainty === 'confirmed' || issue.certainty === 'heuristic'));
  assert.ok(audit.issues.every((issue) => typeof issue.impactScore === 'number' && issue.impactScore > 0));
  // Combined lazy-load findings rather than 3 duplicate cards
  const lazyIssues = audit.issues.filter((issue) => /lazy/i.test(issue.title));
  assert.equal(lazyIssues.length, 1);
  // Prioritized descending by impactScore
  for (let i = 1; i < audit.issues.length; i += 1) {
    assert.ok((audit.issues[i - 1].impactScore ?? 0) >= (audit.issues[i].impactScore ?? 0));
  }
});
