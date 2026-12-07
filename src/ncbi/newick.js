// SNP distances between members of one NCBI cluster, read from the cluster's Newick tree.
// NCBI's SNP trees are maximum-parsimony trees whose branch lengths are SNP counts, so the
// distance between two isolates is the sum of branch lengths on the path between them.

export function parseNewick(text) {
  let i = 0;
  const s = text.trim().replace(/;$/, '');
  function node(parent) {
    const n = { name: '', len: 0, children: [], parent };
    if (s[i] === '(') {
      i++;
      for (;;) {
        n.children.push(node(n));
        if (s[i] === ',') { i++; continue; }
        if (s[i] === ')') { i++; break; }
        throw new Error('bad newick at ' + i);
      }
    }
    n.name = label();
    if (s[i] === ':') { i++; n.len = Number(number()); }
    return n;
  }
  function label() {
    if (s[i] === "'") {
      const j = s.indexOf("'", i + 1);
      const out = s.slice(i + 1, j);
      i = j + 1;
      return out;
    }
    const m = /^[^:,();]*/.exec(s.slice(i))[0];
    i += m.length;
    return m;
  }
  function number() {
    const m = /^[-0-9.eE+]*/.exec(s.slice(i))[0];
    i += m.length;
    return m;
  }
  return node(null);
}

// Returns a function dist(a, b) giving the path length between two named leaves.
export function treeDistances(newickText) {
  const root = parseNewick(newickText);
  const leaves = new Map();
  (function walk(n, depth) {
    n.depth = depth;
    if (n.name && n.children.length === 0) leaves.set(n.name, n);
    for (const c of n.children) walk(c, depth + c.len);
  })(root, 0);
  function ancestors(n) {
    const set = new Set();
    for (let x = n; x; x = x.parent) set.add(x);
    return set;
  }
  function dist(a, b) {
    const na = leaves.get(a);
    const nb = leaves.get(b);
    if (!na || !nb) return null;
    const anc = ancestors(na);
    let x = nb;
    while (!anc.has(x)) x = x.parent;
    return Math.round(na.depth + nb.depth - 2 * x.depth);
  }
  return { dist, leaves: [...leaves.keys()], rootDistance: (a) => (leaves.has(a) ? Math.round(leaves.get(a).depth) : null) };
}
