// A version diff becomes the tasks an investigator needs, measured against the index isolates.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffVersions, tasksFor } from '../src/watch/diff.js';

const m = (run, country, snps, extra = {}) => ({ target_acc: `PDT-${run}`, run, country, collection_date: '2026-02-01', epi_type: 'clinical', nearestIndex: snps == null ? null : { run: 'IDX', snps }, ...extra });
const prev = [m('A', 'United Kingdom', 0), m('B', 'United Kingdom', 1)];

test('a new country, a first food isolate, growth and a missing date each become one task', () => {
  const next = [...prev, m('C', 'Ireland', 0), m('D', 'United Kingdom', 1, { epi_type: 'environmental/other', isolation_source: 'sprouts' }), m('E', 'United Kingdom', 30, { collection_date: null })];
  const d = diffVersions({ prev, next, withinSnps: 2 });
  assert.equal(d.added, 3);
  assert.equal(d.addedWithin, 2);
  assert.deepEqual(tasksFor(d).map((t) => t.kind), ['new-country', 'first-non-clinical', 'growth', 'metadata']);
  assert.match(tasksFor(d)[0].summary, /^First isolate from Ireland: contact Ireland's national focal point$/);
});

test('nothing new raises nothing, and a closed investigation is asked whether to reopen', () => {
  assert.deepEqual(tasksFor(diffVersions({ prev, next: prev, withinSnps: 2 })), []);
  const d = diffVersions({ prev, next: [...prev, m('F', 'United Kingdom', 9)], withinSnps: 2 });
  assert.deepEqual(tasksFor(d, { investigationClosed: true }).map((t) => t.kind), ['reopened']);
});
