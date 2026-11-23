import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTsModule } from './helpers/load-ts.mjs';

const redaction = await loadTsModule('src/shared/redaction.ts');

test('redacts common personal and secret patterns from page text', () => {
  const text = redaction.redactSensitiveText(
    'Email jane.doe@example.com or call +1 (555) 123-4567. Key sk-abcdefghijklmnop.',
  );
  assert.match(text, /\[redacted email\]/);
  assert.match(text, /\[redacted phone\]/);
  assert.match(text, /\[redacted secret\]/);
  assert.doesNotMatch(text, /jane\.doe@example\.com/);
  assert.doesNotMatch(text, /sk-abcdefghijklmnop/);
});

test('redacts provider keys and bearer tokens from error text', () => {
  const key = 'sk-live-super-secret-key';
  const text = redaction.redactSecrets(
    `Request failed with ${key} using Authorization: Bearer abc.def.ghi and ?key=${key}`,
    key,
  );
  assert.doesNotMatch(text, new RegExp(key));
  assert.match(text, /Bearer ••••/);
  assert.match(text, /\?key=••••/);
});
