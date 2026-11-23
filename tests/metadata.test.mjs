import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const manifest = JSON.parse(await readFile(new URL('../manifest.json', import.meta.url), 'utf8'));
const listing = await readFile(new URL('../STORE_LISTING.md', import.meta.url), 'utf8');
const popupHtml = await readFile(new URL('../popup.html', import.meta.url), 'utf8');

test('Chrome Web Store metadata stays within title and description limits', () => {
  assert.ok(manifest.name.length <= 75, 'extension name must be at most 75 characters');
  assert.ok(manifest.description.length <= 132, 'manifest description must be at most 132 characters');
  assert.match(manifest.description, /website UI auditor/i);
  assert.match(listing, /responsive design/i);
  assert.match(listing, /accessibility/i);
});

test('the toolbar action points at the built popup entry point', () => {
  assert.equal(manifest.action.default_popup, 'popup.html');
  assert.match(popupHtml, /id="root"/);
});
