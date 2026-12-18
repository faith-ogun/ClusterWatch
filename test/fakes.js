// In-memory stand-ins for the Forge platform, for node's test runner.
export function fakeKvs() {
  const store = new Map();
  return {
    store,
    get: async (k) => (store.has(k) ? structuredClone(store.get(k)) : undefined),
    set: async (k, v) => { store.set(k, structuredClone(v)); },
    delete: async (k) => { store.delete(k); },
  };
}

// A cluster as the store holds it (compact members), newest isolates last.
export function cluster(n, { base = 'PDS000000001', version = `${base}.3`, country = 'United Kingdom' } = {}) {
  const members = Array.from({ length: n }, (_, i) => ({
    r: `SRR${1000000 + i}`, t: `PDT${1000000 + i}.1`, c: country, ad: `2026-01-${String(1 + (i % 28)).padStart(2, '0')}`, cd: '2026-01-01', y: 'clinical', s: 'stool',
  }));
  return { base, version, release: 'PDG000000002.1', group: 'Salmonella', newick: null, members };
}
