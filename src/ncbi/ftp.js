// Paths and small readers for NCBI Pathogen Detection's public FTP mirror over HTTPS.
// The caller passes its own fetch: Forge's fetch inside the app, global fetch in local scripts.

export const NCBI_BASE = 'https://ftp.ncbi.nlm.nih.gov/pathogen/Results';

export const paths = {
  descriptor: (group, pdg) => `${NCBI_BASE}/${group}/latest_snps/${pdg}.final.descriptor.xml`,
  latestListing: (group) => `${NCBI_BASE}/${group}/latest_snps/`,
  newIsolates: (group, pdg, latest = true) =>
    `${NCBI_BASE}/${group}/${latest ? 'latest_snps' : pdg}/Clusters/${pdg}.reference_target.new_isolates.tsv`,
  clusterArchive: (group, pdg, pds) => `${NCBI_BASE}/${group}/${pdg}/SNP_trees/${pds}.tar.gz`,
  releases: (group) => `${NCBI_BASE}/${group}/`,
  snpTreesListing: (group, pdg) => `${NCBI_BASE}/${group}/${pdg}/SNP_trees/`,
};

// The latest release (PDG accession.version) named in the latest_snps folder listing.
export async function latestRelease(fetchFn, group) {
  const res = await fetchFn(paths.latestListing(group));
  if (!res.ok) throw new Error(`latest_snps listing: HTTP ${res.status}`);
  const html = await res.text();
  const m = html.match(/(PDG\d{9}\.\d+)\.final\.descriptor\.xml/);
  if (!m) throw new Error('no final descriptor in latest_snps listing');
  return m[1];
}

// Publication times from the release's descriptor (about 370 bytes).
export async function readDescriptor(fetchFn, group, pdg) {
  const res = await fetchFn(paths.descriptor(group, pdg));
  if (!res.ok) throw new Error(`descriptor: HTTP ${res.status}`);
  const xml = await res.text();
  const attr = (el) => (xml.match(new RegExp(`<${el}[^>]*publication_date="([^"]+)"`)) || [])[1] || null;
  return { pdg, metadataPublished: attr('Metadata'), clustersPublished: attr('Clusters'), treesPublished: attr('SNP_Trees') };
}

// Isolates new in this release, with the cluster (PDS accession.version) each joined.
export async function readNewIsolates(fetchFn, group, pdg, latest = true) {
  const res = await fetchFn(paths.newIsolates(group, pdg, latest));
  if (!res.ok) throw new Error(`new_isolates: HTTP ${res.status}`);
  const [head, ...rows] = (await res.text()).trim().split('\n');
  const cols = head.split('\t');
  return rows.map((r) => {
    const v = r.split('\t');
    const o = {};
    cols.forEach((c, i) => (o[c] = v[i] === 'NULL' ? null : v[i]));
    return o;
  });
}

// The organism groups NCBI publishes under Results/, as folder names (Salmonella,
// Escherichia_coli_Shigella, Listeria, and so on). About 130 of them on 18 December 2026.
export async function listGroups(fetchFn) {
  const res = await fetchFn(`${NCBI_BASE}/`);
  if (!res.ok) throw new Error(`group listing: HTTP ${res.status}`);
  const html = await res.text();
  const names = [...new Set((html.match(/href="([A-Za-z][A-Za-z0-9_]*)\/"/g) || []).map((m) => m.slice(6, -2)))];
  // Not an organism group: NCBI's index of BioProjects.
  return names.filter((n) => n !== 'BioProject_Hierarchy').sort();
}

// The release folders NCBI keeps for a group, oldest first.
export async function listReleases(fetchFn, group) {
  const res = await fetchFn(paths.releases(group));
  if (!res.ok) throw new Error(`release listing: HTTP ${res.status}`);
  const html = await res.text();
  const set = new Set(html.match(/PDG\d{9}\.\d+(?=\/)/g) || []);
  return [...set].sort((a, b) => Number(a.split('.')[1]) - Number(b.split('.')[1]));
}

export async function fetchArchive(fetchFn, group, pdg, pds) {
  const res = await fetchFn(paths.clusterArchive(group, pdg, pds));
  if (!res.ok) throw new Error(`${pds} in ${pdg}: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

// The cluster's current version in a release. Each release folder holds only the current
// version of every cluster, and versions only go up, so we first try versions upwards from the
// last one we knew (one HEAD each, a few hundred bytes). Failing that, the release's SNP_trees
// listing names every cluster's current version in one request: 4.0 MB and 3 s for Salmonella,
// 7.5 MB and 4 s for Escherichia coli and Shigella, the largest group (measured 18 Dec 2026). The
// probe is tried 12 times first so a large group reaches the listing only after a long gap, and
// both routes keep us far below Forge's 100 egress requests per minute.
export async function findClusterVersion(fetchFn, group, pdg, base, hint = 1) {
  for (let v = Math.max(1, hint), tries = 0; tries < 12; v++, tries++) {
    const res = await fetchFn(paths.clusterArchive(group, pdg, `${base}.${v}`), { method: 'HEAD' });
    if (res.ok) return `${base}.${v}`;
  }
  console.log(JSON.stringify({ ncbi: 'reading the whole SNP_trees listing', group, pdg, base, hint }));
  const res = await fetchFn(paths.snpTreesListing(group, pdg));
  if (!res.ok) throw new Error(`SNP_trees listing: HTTP ${res.status}`);
  const m = (await res.text()).match(new RegExp(`${base}\\.(\\d+)\\.tar\\.gz`));
  if (!m) {
    // NCBI merges clusters into larger ones and retires accessions, so a watch can outlive its
    // cluster. The code lets the caller tell this apart from NCBI being unreachable.
    const gone = new Error(`${base} is not in NCBI release ${pdg}: NCBI has merged or retired it`);
    gone.code = 'cluster-missing';
    throw gone;
  }
  return `${base}.${m[1]}`;
}
