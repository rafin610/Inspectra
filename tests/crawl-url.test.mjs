import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const source = await readFile(new URL('../src/crawl/url-utils.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const urlUtils = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
const messagesSource = await readFile(new URL('../src/shared/messages.ts', import.meta.url), 'utf8');
const compiledMessages = ts.transpileModule(messagesSource, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const messages = await import(`data:text/javascript;base64,${Buffer.from(compiledMessages).toString('base64')}`);

test('normalizes fragments, trailing slashes, and tracking parameters', () => {
  assert.equal(
    urlUtils.normalizeCrawlUrl('https://site.test/docs/?utm_source=mail&b=2&a=1#intro', 'https://site.test'),
    'https://site.test/docs?a=1&b=2',
  );
});

test('removes credential-like URL query values before crawling or reporting', () => {
  assert.equal(
    urlUtils.normalizeCrawlUrl('https://site.test/reset?access_token=private&view=compact', 'https://site.test'),
    'https://site.test/reset?view=compact',
  );
  assert.equal(
    urlUtils.normalizeCrawlUrl('https://user:password@site.test/page', 'https://site.test'),
    'https://site.test/page',
  );
  assert.equal(
    urlUtils.sanitizeReportedUrl(`https://site.test/reset/${'a'.repeat(40)}`),
    'https://site.test/reset/[redacted]',
  );
  assert.equal(
    urlUtils.sanitizeReportedUrl('https://user:password@site.test/page?access_token=private'),
    'https://site.test/page',
  );
});

test('accepts only same-origin HTTP(S) routes', () => {
  assert.equal(urlUtils.isAllowedCrawlUrl('/docs', 'https://site.test/home'), true);
  assert.equal(urlUtils.isAllowedCrawlUrl('https://other.test/docs', 'https://site.test/home'), false);
  assert.equal(urlUtils.isAllowedCrawlUrl('javascript:alert(1)', 'https://site.test/home'), false);
});

test('marks Chrome Web Store and browser-internal pages as unscannable', () => {
  assert.equal(messages.isScannableUrl('https://chromewebstore.google.com/detail/example'), false);
  assert.equal(messages.isScannableUrl('https://chrome.google.com/webstore/detail/example'), false);
  assert.equal(messages.isScannableUrl('https://site.test'), true);
});

test('excludes destructive, authentication, and payment routes', () => {
  for (const route of ['/logout', '/login', '/account/delete-user', '/cart/checkout', '/payments/confirm', '/document.pdf']) {
    assert.equal(urlUtils.isAllowedCrawlUrl(route, 'https://site.test/home'), false, route);
  }
});

test('applies optional include and exclude wildcard patterns', () => {
  assert.equal(urlUtils.isAllowedCrawlUrl('/docs/getting-started', 'https://site.test', ['*/docs/*']), true);
  assert.equal(urlUtils.isAllowedCrawlUrl('/blog/post', 'https://site.test', ['*/docs/*']), false);
  assert.equal(urlUtils.isAllowedCrawlUrl('/docs/private', 'https://site.test', [], ['*/private']), false);
});
