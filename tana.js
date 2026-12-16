// Adapter: reads a Tana JSON export into a temporary graph. Keeps Tana's node IDs; writes nothing back.
// Export shape: { docs: [{ id, props: { name, _docType, _ownerId, _metaNodeId }, children }] }
const CONTENT = new Set(['', 'home', 'journalPart', 'url', 'code', 'visual', 'chat', 'transcriptLine']);
export const CHILD = 0, FIELD = 1, REFERENCE = 2;

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' };
const decode = (s) => s.replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, e) => ENTITIES[e]);

export function readGraph(data) {
  if (!data || !Array.isArray(data.docs)) throw new Error('This does not look like a Tana export (no "docs" list).');
  const byId = new Map(data.docs.map((d) => [d.id, d]));
  const owner = (d) => byId.get(d?.props?._ownerId);

  const trashed = new Map();
  const isTrashed = (id) => {
    const path = [];
    let result = false;
    while (id && !path.includes(id)) {
      if (trashed.has(id)) { result = trashed.get(id); break; }
      path.push(id);
      if (id.endsWith('_TRASH')) { result = true; break; }
      id = byId.get(id)?.props?._ownerId;
    }
    for (const p of path) trashed.set(p, result);
    return result;
  };

  const plain = (name, depth = 0) => decode(
    name
      .replace(/<span data-inlineref-node="([^"]+)"[^>]*><\/span>/g, (_, id) =>
        depth < 2 ? plain(byId.get(id)?.props?.name ?? '', depth + 1) : '…')
      .replace(/<span data-inlineref-date="([^"]+)"[^>]*><\/span>/g, (_, v) =>
        decode(v).match(/"dateTimeString":"([^"]+)"/)?.[1] ?? '')
      .replace(/<[^>]+>/g, '')
  ).trim();

  const nodes = [];
  const index = new Map();
  for (const d of data.docs) {
    if (!d.props?.name || d.id.startsWith('SYS_') || !CONTENT.has(d.props._docType ?? '') || isTrashed(d.id)) continue;
    const name = plain(d.props.name);
    if (!name) continue;
    index.set(d.id, nodes.length);
    nodes.push({ id: d.id, name, type: d.props._docType ?? '', parent: -1, tags: [], created: d.props.created ?? 0 });
  }

  const edges = [];
  const seen = new Set();
  const link = (a, b, type, label = '') => {
    if (a === b || a === undefined || b === undefined) return;
    const key = `${a}:${b}:${type}:${label}`;
    if (!seen.has(key)) { seen.add(key); edges.push({ a, b, type, label }); }
  };

  nodes.forEach((node, i) => {
    const doc = byId.get(node.id);

    // Structural parent: the nearest owner that is itself a visible node.
    const visited = new Set([doc.id]);
    for (let o = owner(doc); o && !visited.has(o.id); o = owner(o)) {
      visited.add(o.id);
      if (index.has(o.id)) { node.parent = index.get(o.id); break; }
    }

    // Supertags live on the metanode as [SYS_A13, tag…] tuples.
    for (const t of byId.get(doc.props._metaNodeId)?.children ?? []) {
      const [key, ...values] = byId.get(t)?.children ?? [];
      if (key !== 'SYS_A13') continue;
      for (const v of values) {
        const tag = byId.get(v)?.props?.name;
        if (tag && !isTrashed(v)) node.tags.push(plain(tag));
      }
    }

    for (const c of doc.children ?? []) {
      const child = byId.get(c);
      if (!child) continue;
      if (index.has(c)) {
        link(i, index.get(c), child.props._ownerId === doc.id ? CHILD : REFERENCE);
      } else if (child.props?._docType === 'tuple') {
        const [key, ...values] = child.children ?? [];
        if (!key || key === 'SYS_A13') continue;
        const label = plain(byId.get(key)?.props?.name ?? 'field');
        for (const v of values) link(i, index.get(v), FIELD, label);
      }
    }

    for (const m of doc.props.name.matchAll(/data-inlineref-node="([^"]+)"/g)) link(i, index.get(m[1]), REFERENCE);
  });

  return { nodes, edges };
}

// View filter: imports the app leaves out. A #person inside one stays, with everything under it.
export const IGNORED_BRANCHES = ['Google Calendar Events', 'Google Calendar Contacts'];

export function withoutImports({ nodes, edges }, emailDomains = []) {
  // People whose own fields or notes hold an address at one of these domains (or a subdomain).
  const excluded = new Set();
  const patterns = emailDomains
    .map((d) => d.trim().toLowerCase().replace(/^.*@/, ''))
    .filter(Boolean)
    .map((d) => new RegExp(`@([a-z0-9-]+\\.)*${d.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9.-]*[a-z0-9])`, 'i'));
  if (patterns.length) {
    const own = nodes.map(() => []);
    for (const e of edges) if (e.type !== REFERENCE) own[e.a].push(e.b);
    nodes.forEach((node, i) => {
      if (!node.tags.includes('person')) return;
      // Up to two levels down, never into another person.
      const near = [i, ...own[i].filter((k) => !nodes[k].tags.includes('person'))];
      for (const k of near.slice(1)) near.push(...own[k].filter((j) => !nodes[j].tags.includes('person')));
      if (near.some((k) => patterns.some((p) => p.test(nodes[k].name)))) excluded.add(i);
    });
  }
  // Is this node an excluded person, or written under one?
  const isExcluded = (i) => {
    for (let p = i, steps = 0; p >= 0 && steps < 100; p = nodes[p].parent, steps++) if (excluded.has(p)) return true;
    return false;
  };

  const state = new Array(nodes.length);
  const hidden = (i) => {
    if (i < 0) return false;
    if (state[i] !== undefined) return state[i];
    state[i] = false; // guards against owner cycles
    const node = nodes[i];
    if (node.tags.includes('person')) return false;
    if (IGNORED_BRANCHES.includes(node.name)) return (state[i] = true);
    // Under a person nothing is hidden, even inside an ignored branch.
    for (let p = node.parent, steps = 0; p >= 0 && steps < 100; p = nodes[p].parent, steps++) {
      if (nodes[p].tags.includes('person')) return false;
      if (IGNORED_BRANCHES.includes(nodes[p].name)) return (state[i] = true);
    }
    return false;
  };
  const map = new Int32Array(nodes.length).fill(-1);
  const kept = [];
  nodes.forEach((node, i) => { if (!isExcluded(i) && !hidden(i)) { map[i] = kept.length; kept.push({ ...node }); } });
  for (const node of kept) node.parent = node.parent < 0 ? -1 : map[node.parent];
  return {
    nodes: kept,
    edges: edges.filter((e) => map[e.a] >= 0 && map[e.b] >= 0).map((e) => ({ ...e, a: map[e.a], b: map[e.b] })),
    ignored: nodes.length - kept.length,
    people: excluded.size,
  };
}
