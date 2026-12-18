// The demo loader carries on past a failed brief, and stops only when a later step needs the failed one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runSteps } from '../src/frontend/steps.js';

const STEPS = ['space', 'investigation', 'check', 'brief', 'live', 'closed'].map((key) => ({ key }));

test('a failed brief is skipped and the other investigations still load', async () => {
  const out = await runSteps(STEPS, async (k) => (k === 'brief' ? { ok: false, error: 'Confluence is not on this site' } : { ok: true }));
  assert.deepEqual(Object.keys(out), STEPS.map((s) => s.key));
  assert.equal(out.brief.ok, false);
  assert.equal(out.closed.ok, true);
});

test('a step that throws counts as failed, not as a crash', async () => {
  const out = await runSteps(STEPS, async (k) => { if (k === 'live') throw new Error('timed out'); return { ok: true }; });
  assert.deepEqual(out.live, { ok: false, error: 'timed out' });
  assert.equal(out.closed.ok, true);
});

test('without the space nothing else runs', async () => {
  const out = await runSteps(STEPS, async (k) => (k === 'space' ? { ok: false, error: 'no permission' } : { ok: true }));
  assert.deepEqual(Object.keys(out), ['space']);
});
