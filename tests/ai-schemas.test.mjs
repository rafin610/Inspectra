import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTsModule } from './helpers/load-ts.mjs';

const schemas = await loadTsModule('src/ai/schemas.ts');

test('normalizes canonical and legacy severities', () => {
  assert.equal(schemas.normalizeSeverity('Critical'), 'critical');
  assert.equal(schemas.normalizeSeverity('important'), 'major');
  assert.equal(schemas.normalizeSeverity('improvement'), 'suggestion');
  assert.equal(schemas.normalizeSeverity('potential-cleanup'), 'suggestion');
  assert.equal(schemas.normalizeSeverity('unknown'), 'minor');
});

test('normalizes categories and aliases', () => {
  assert.equal(schemas.normalizeCategory('a11y'), 'accessibility');
  assert.equal(schemas.normalizeCategory('Responsive Design'), 'responsive');
  assert.equal(schemas.normalizeCategory('not-a-real-category'), 'layout');
});

test('extracts JSON from fenced and prose-wrapped provider replies', () => {
  assert.deepEqual(schemas.extractJson('```json\n{"summary":"ok","issues":[]}\n```'), {
    summary: 'ok',
    issues: [],
  });
  assert.deepEqual(schemas.extractJson('Here is the audit:\n{"summary":"ok","issues":[]}\nDone.'), {
    summary: 'ok',
    issues: [],
  });
});

test('normalizes malformed issues item-by-item instead of discarding the audit', () => {
  const audit = schemas.validateAuditResult({
    summary: 'One valid issue and one unusable item.',
    issues: [
      {
        problem: 'Primary button is clipped on narrow screens',
        category: 'a11y',
        severity: 'important',
        evidence: 'The label extends beyond the container.',
        confidence: 0.88,
        selector: '.cta',
      },
      { problem: '', confidence: 0.9 },
      { problem: 'Low confidence guess', confidence: 0.1 },
    ],
    potentialCleanup: [{ element: '.badge', reason: 'Duplicate status label' }],
    overallAssessment: 'Review the primary action first.',
  });

  assert.equal(audit.issues.length, 1);
  assert.equal(audit.issues[0].severity, 'major');
  assert.equal(audit.issues[0].category, 'accessibility');
  assert.equal(audit.potentialCleanup[0].element, '.badge');
});

test('dedupes repeated findings, keeps the strongest severity, and merges routes', () => {
  const base = {
    title: 'Content overflows horizontally',
    category: 'responsive',
    confidence: 0.7,
    problem: 'Content overflows horizontally.',
    evidence: 'scrollWidth exceeds viewport',
    suggestedFix: 'Remove the fixed width.',
    recommendedFix: 'Remove the fixed width.',
    element: '.panel',
    selector: '.panel',
  };
  const merged = schemas.dedupeIssues([
    { ...base, id: 'UI-001', severity: 'minor', affectedUrls: ['https://site.test/a'] },
    { ...base, id: 'UI-002', severity: 'critical', confidence: 0.93, affectedUrls: ['https://site.test/b'] },
  ]);

  assert.equal(merged.length, 1);
  assert.equal(merged[0].severity, 'critical');
  assert.equal(merged[0].confidence, 0.93);
  assert.deepEqual(merged[0].affectedUrls, ['https://site.test/a', 'https://site.test/b']);
  assert.equal(merged[0].occurrenceCount, 2);
});
