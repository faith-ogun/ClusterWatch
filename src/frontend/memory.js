// The Memory tab's source label for one row, kept apart from the page so it can be tested.
// Short labels: the panel is often narrow (Jira's Quickstart sits beside it on a new site).
// "Not in graph yet" only when the graph answered that it holds no copy; a version the resolver
// did not ask about, for lack of time, says "Not read back".
export const notRead = (copy) => !copy || copy.asked === false;

export function sourceOf(e, copy, connected) {
  if (e.asOf) return ['moved', 'Rebuilt'];
  if (copy && copy.found) return ['success', 'Saved in graph'];
  if (!connected) return ['default', 'App record'];
  if (notRead(copy)) return ['default', 'Not read back'];
  return copy.error ? ['default', 'No answer'] : ['inprogress', 'Not in graph yet'];
}
