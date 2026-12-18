// The demo loader's run, kept apart from the page so it can be tested: steps run in order, and
// only a failed step that later steps depend on (the space, the first investigation) stops it.
// Any other step can fail or be skipped (the brief, on a site without Confluence) and the rest still load.
const REQUIRED = new Set(['space', 'investigation']);

export async function runSteps(steps, call, onResult = () => {}) {
  const out = {};
  for (const step of steps) {
    out[step.key] = await Promise.resolve()
      .then(() => call(step.key))
      .catch((e) => ({ ok: false, error: String(e && e.message ? e.message : e) }));
    onResult({ ...out });
    if (!out[step.key].ok && REQUIRED.has(step.key)) break;
  }
  return out;
}
