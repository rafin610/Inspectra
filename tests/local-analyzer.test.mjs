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
