import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findCopies } from './copy-check.mjs';

const upstream = 'A service should never throw an HTTP exception because the transport layer decides how a failure is shown to the caller of the API. Short line here.';

test('flags a long upstream sentence found in a pack file, ignoring case, spacing and markdown marks', () => {
  const pack = [{ path: 'a.md', text: 'Intro.\n\n**A service should never throw** an `HTTP exception`  because the transport layer decides how a failure is shown to the caller of the API.' }];
  const hits = findCopies(upstream, pack);
  assert.ok(hits.some((h) => h.kind === 'sentence' && h.path === 'a.md'));
});

test('flags a run of 16 shared words inside a different sentence', () => {
  const pack = [{ path: 'b.md', text: 'We note because the transport layer decides how a failure is shown to the caller of the API, and more.' }];
  const hits = findCopies(upstream, pack);
  assert.ok(hits.some((h) => h.kind === 'run'));
});

test('does not flag a short shared sentence or unrelated text', () => {
  const pack = [{ path: 'c.md', text: 'Short line here.\n\nThe handler throws a domain error and a filter maps it to a status code.' }];
  assert.deepEqual(findCopies(upstream, pack), []);
});
