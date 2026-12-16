// Summarises a Tana JSON export: { docs: [{ id, props: { name, _docType, _ownerId }, children }] }
export function summarize(data) {
  if (!data || !Array.isArray(data.docs)) {
    throw new Error('This does not look like a Tana export (no "docs" list).');
  }
  const byId = new Map(data.docs.map((d) => [d.id, d]));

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

  const content = data.docs.filter(
    (d) => d.props?.name && !d.props._docType && !d.id.startsWith('SYS_') && !isTrashed(d.id)
  );
  const ids = new Set(content.map((d) => d.id));
  let links = 0;
  for (const d of content) for (const c of d.children ?? []) if (ids.has(c)) links++;

  return {
    records: data.docs.length,
    nodes: content.length,
    links,
    supertags: data.docs.filter((d) => d.props?._docType === 'tagDef' && !d.id.startsWith('SYS_') && !isTrashed(d.id)).length,
  };
}
