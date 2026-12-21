// The Memory tab's source label: "Not in graph yet" only when the graph answered that it holds no
// copy. A version the resolver did not ask about says "Not read back".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sourceOf } from '../src/frontend/memory.js';

const row = { version: 'PDS000000001.3' };

test('a version the graph holds is saved in graph', () => {
  assert.deepEqual(sourceOf(row, { connected: true, found: true }, true), ['success', 'Saved in graph']);
});

test('only a version the graph answered for can be not in graph yet', () => {
  assert.deepEqual(sourceOf(row, { connected: true, found: false }, true), ['inprogress', 'Not in graph yet']);
  assert.deepEqual(sourceOf(row, { connected: true, asked: false }, true), ['default', 'Not read back']);
  assert.deepEqual(sourceOf(row, undefined, true), ['default', 'Not read back']);
  assert.deepEqual(sourceOf(row, { connected: true, error: 'HTTP 503' }, true), ['default', 'No answer']);
});

test('a rebuilt starting point and an unconnected site keep their own labels', () => {
  assert.deepEqual(sourceOf({ ...row, asOf: '2026-10-27' }, undefined, true), ['moved', 'Rebuilt']);
  assert.deepEqual(sourceOf(row, undefined, false), ['default', 'App record']);
});
