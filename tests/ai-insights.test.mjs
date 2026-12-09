import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTsModule, tsModuleUrl } from './helpers/load-ts.mjs';

const schemasUrl = await tsModuleUrl('src/ai/schemas.ts');
const redactionUrl = await tsModuleUrl('src/shared/redaction.ts');
const urlUtilsUrl = await tsModuleUrl('src/crawl/url-utils.ts');
const promptsUrl = await tsModuleUrl('src/ai/prompts.ts', {
  '../crawl/url-utils': urlUtilsUrl,
  '../shared/redaction': redactionUrl,
});
const promptGenUrl = await tsModuleUrl('src/ai/prompt-generator.ts');
const adaptersUrl = await tsModuleUrl('src/ai/adapters.ts', {
  './prompt-generator': promptGenUrl,
  './prompts': promptsUrl,
  '../agent/context-engine': await tsModuleUrl('src/agent/context-engine.ts', {
    '../crawl/url-utils': urlUtilsUrl,
    '../shared/redaction': redactionUrl,
  }),
  './schemas': schemasUrl,
  '../shared/redaction': redactionUrl,
});

const schemas = await loadTsModule('src/ai/schemas.ts');
const analyzer = await loadTsModule('src/ai/analyzer.ts', {
  '../crawl/url-utils': urlUtilsUrl,
  './adapters': adaptersUrl,
  './schemas': schemasUrl,
});
const promptGen = await loadTsModule('src/ai/prompt-generator.ts');

test('validates and grounds contextual AI insights against observed scan evidence', () => {
  const analysis = {
    page: {
      url: 'https://site.test/app',
      title: 'App',
      viewportWidth: 1280,
      viewportHeight: 720,
      devicePixelRatio: 1,
      scrollWidth: 1340,
      scrollHeight: 900,
      bodyScrollWidth: 1340,
      hasHorizontalOverflow: true,
    },
    elementCount: 1,
    elements: [
      {
        tag: 'div',
        selector: '.pricing-grid',
        rect: { x: 0, y: 100, width: 1340, height: 400 },
        visible: true,
        styles: { width: '1340px', display: 'grid' },
        overflow: { x: 'visible', y: 'visible', clipped: false },
        isInteractive: false,
      },
    ],
    layoutSignals: [
      { kind: 'overflow-x', selector: 'document', detail: 'Horizontal overflow of 60px' },
    ],
    responsive: {
      hasHorizontalOverflow: true,
      overflowPx: 60,
      fixedWidthElements: [{ selector: '.pricing-grid', width: '1340px' }],
      mediaQueryCount: 0,
      hasViewportMeta: true,
      smallTapTargets: 0,
      tinyTextNodes: 0,
    },
    typography: { headingOrder: ['H1'], fontFamilies: ['Inter'], fontSizes: ['16px'], minBodySize: 16 },
    visual: { colors: ['#111'], borderRadii: ['8px'], shadows: ['none'] },
    clutter: [],
    collectedAt: '2026-01-01T00:00:00.000Z',
    performance: { sampledResources: 2, knownTransferBytes: 12000, resourcesOverOneSecond: 0, resourcesWithoutTransferSize: 0 },
  };

  const localAudit = {
    summary: '1 issue',
    overallAssessment: 'Fix overflow.',
    potentialCleanup: [],
    issues: [
      {
        id: 'UI-001',
        title: 'Horizontal overflow',
        category: 'responsive',
        severity: 'major',
        confidence: 0.96,
        certainty: 'confirmed',
        source: 'local-engine',
        problem: 'Overflow detected.',
        evidence: '60px overflow',
        suggestedFix: 'Use fluid grid.',
        recommendedFix: 'Use fluid grid.',
        element: '.pricing-grid',
        selector: '.pricing-grid',
      },
    ],
  };

  const rawInsights = schemas.validateAIInsightsResult(
    {
      qualitySummary: 'Good structure overall, undermined by a fixed-width pricing grid.',
      rootCauseThemes: [
        {
          theme: 'Rigid container width',
          relatedIssueIds: ['UI-001', 'UI-999'],
          explanation: 'A rigid grid width exceeds the 1280px viewport.',
        },
      ],
      complexLayoutInsights: ['The grid forces horizontal scroll when viewport is under 1340px.'],
      prioritizedRecommendations: [
        {
          title: 'Convert pricing grid to responsive CSS Grid',
          priority: 'high',
          relatedIssueIds: ['UI-001'],
          explanation: 'Prevents sideways scrolling across desktop and smaller viewports.',
          implementationApproach: 'Replace fixed width with grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)).',
          selector: '.pricing-grid',
        },
        {
          title: 'Fix invented element',
          priority: 'low',
          explanation: 'Check spacing.',
          implementationApproach: 'Adjust margin.',
          selector: '.nonexistent-invented-selector',
        },
      ],
      contextualIssues: [
        {
          title: 'Lack of responsive breakpoints around grid',
          category: 'responsive',
          severity: 'minor',
          confidence: 0.72,
          problem: 'No media queries were observed in accessible stylesheets to adapt the wide pricing grid.',
          evidence: 'mediaQueryCount=0 with 1340px grid',
          recommendedFix: 'Add CSS Grid auto-fit or responsive breakpoint rules.',
          selector: '.pricing-grid',
        },
      ],
      overallAssessment: 'Resolve the rigid grid width first.',
    },
    { providerName: 'OpenAI', model: 'gpt-4.1', hadScreenshot: false },
  );

  const grounded = analyzer.normalizeAIInsightsForEvidence(rawInsights, analysis, localAudit);
  assert.equal(grounded.providerName, 'OpenAI');
  assert.deepEqual(grounded.rootCauseThemes[0].relatedIssueIds, ['UI-001']);
  assert.equal(grounded.prioritizedRecommendations[0].selector, '.pricing-grid');
  assert.equal(grounded.prioritizedRecommendations[1].selector, undefined);
  assert.equal(grounded.contextualIssues[0].source, 'ai-provider');
  assert.equal(grounded.contextualIssues[0].certainty, 'ai-inferred');

  const promptLocalOnly = promptGen.generateFixPrompt(localAudit, analysis.page);
  assert.doesNotMatch(promptLocalOnly, /AI-POWERED CONTEXTUAL INSIGHTS/);

  const promptWithAI = promptGen.generateFixPrompt(localAudit, analysis.page, undefined, undefined, grounded);
  assert.match(promptWithAI, /AI-POWERED CONTEXTUAL INSIGHTS/);
  assert.match(promptWithAI, /Convert pricing grid to responsive CSS Grid/);
});
