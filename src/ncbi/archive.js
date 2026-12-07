// Reads one NCBI Pathogen Detection cluster archive (Results/<group>/<PDG>/SNP_trees/<PDS>.tar.gz)
// into plain objects: the cluster's members with their metadata, and the Newick tree.
// No dependencies beyond Node's zlib, so it runs locally and inside a Forge function.

import { gunzipSync } from 'node:zlib';

// --- tar -------------------------------------------------------------------

export function untar(buf) {
  const files = {};
  let off = 0;
  while (off + 512 <= buf.length) {
    const header = buf.subarray(off, off + 512);
    if (header.every((b) => b === 0)) break;
    const name = cstr(header.subarray(0, 100));
    const prefix = cstr(header.subarray(345, 500));
    const size = parseInt(cstr(header.subarray(124, 136)).trim() || '0', 8);
    const type = String.fromCharCode(header[156] || 48);
    off += 512;
    if (type === '0' || type === '\0') files[(prefix ? prefix + '/' : '') + name] = buf.subarray(off, off + size);
    off += Math.ceil(size / 512) * 512;
  }
  return files;
}

function cstr(b) {
  const z = b.indexOf(0);
  return b.subarray(0, z === -1 ? b.length : z).toString('latin1');
}

// --- BER (indefinite-length encoding, as NCBI's ASN.1 tools write it) ------

function readNode(buf, off) {
  const tag = buf[off++];
  let len = buf[off++];
  let indefinite = false;
  if (len === 0x80) indefinite = true;
  else if (len & 0x80) {
    const n = len & 0x7f;
    len = 0;
    for (let i = 0; i < n; i++) len = len * 256 + buf[off++];
  }
  const constructed = (tag & 0x20) !== 0;
  if (!constructed) {
    const end = off + len;
    return { node: { tag, value: buf.subarray(off, end) }, next: end };
  }
  const children = [];
  if (indefinite) {
    while (!(buf[off] === 0 && buf[off + 1] === 0)) {
      const r = readNode(buf, off);
      children.push(r.node);
      off = r.next;
    }
    off += 2;
  } else {
    const end = off + len;
    while (off < end) {
      const r = readNode(buf, off);
      children.push(r.node);
      off = r.next;
    }
  }
  return { node: { tag, children }, next: off };
}

const INTEGER = 0x02;
const VISIBLE_STRING = 0x1a;

function intOf(n) {
  // context tag wrapping a universal INTEGER
  const v = n.children ? n.children[0] : n;
  if (v.tag !== INTEGER) throw new Error('expected INTEGER');
  let x = 0;
  for (const b of v.value) x = x * 256 + b;
  return x;
}

function strOf(n) {
  const v = n.children ? n.children[0] : n;
  if (v.tag !== VISIBLE_STRING) throw new Error('expected VisibleString');
  return v.value.toString('utf8');
}

// BioTreeContainer ::= SEQUENCE { treetype [0] OPTIONAL, fdict [1] FeatureDictSet, nodes [2] NodeSet, ... }
// FeatureDescr ::= SEQUENCE { id [0] INTEGER, name [1] VisibleString }
// Node ::= SEQUENCE { id [0] INTEGER, parent [1] INTEGER OPTIONAL, features [2] NodeFeatureSet OPTIONAL }
// NodeFeature ::= SEQUENCE { featureid [0] INTEGER, value [1] VisibleString }
export function parseBioTree(buf) {
  const { node: root } = readNode(buf, 0);
  const byTag = (n, t) => n.children.find((c) => c.tag === t);
  const fdictSet = byTag(root, 0xa1).children[0];
  const names = {};
  for (const fd of fdictSet.children) names[intOf(byTag(fd, 0xa0))] = strOf(byTag(fd, 0xa1));
  const nodeSet = byTag(root, 0xa2).children[0];
  const nodes = nodeSet.children.map((nd) => {
    const id = intOf(byTag(nd, 0xa0));
    const p = byTag(nd, 0xa1);
    const f = byTag(nd, 0xa2);
    const features = {};
    if (f) for (const nf of f.children[0].children) features[names[intOf(byTag(nf, 0xa0))]] = strOf(byTag(nf, 0xa1));
    return { id, parent: p ? intOf(p) : null, features };
  });
  return { featureNames: Object.values(names), nodes };
}

// --- the cluster, as Cluster Watch uses it ----------------------------------

const KEEP = [
  'target_acc', 'Run', 'biosample_acc', 'target_creation_date', 'collection_date', 'geo_loc_name',
  'isolation_source', 'epi_type', 'host', 'sra_center', 'collected_by', 'serovar', 'computed_types',
  'outbreak', 'minsame', 'mindiff', 'source_type', 'IFSAC_category', 'strain', 'asm_acc',
];

const missing = (v) => v == null || v === '' || /^(missing|not provided|not collected|not applicable|unknown|NULL)$/i.test(v.trim());

export function readClusterArchive(tgz) {
  const files = untar(gunzipSync(tgz));
  const names = Object.keys(files);
  const asn = names.find((n) => n.endsWith('.biotree.asn'));
  const nwk = names.find((n) => n.endsWith('.newick_tree.newick'));
  if (!asn) throw new Error('no biotree.asn in archive: ' + names.join(', '));
  const tree = parseBioTree(files[asn]);
  const pds = asn.split('/').pop().replace('.biotree.asn', '');
  const members = tree.nodes
    .filter((n) => n.features.target_acc || n.features.Run || n.features.biosample_acc)
    .map((n) => {
      const m = { node: n.id };
      for (const k of KEEP) if (!missing(n.features[k])) m[k] = n.features[k].trim();
      m.country = m.geo_loc_name ? m.geo_loc_name.split(':')[0].trim() : null;
      return m;
    });
  return { pds, featureNames: tree.featureNames, members, newick: nwk ? files[nwk].toString('utf8').trim() : null };
}
