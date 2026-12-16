// Visual grouping, calculated by this app (not a Tana relationship):
// galaxy = a large branch or a top-level container, system = a smaller branch inside it.
const GOLDEN = Math.PI * (3 - Math.sqrt(5));
const BIG_BRANCH = 400;   // a top-level branch this size gets its own galaxy
const MAX_SYSTEM = 500;   // larger branches are split into several systems

const hash = (s) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967296;
};

// i-th of n directions spread evenly over a sphere, slightly flattened.
const direction = (i, n, turn) => {
  const y = n === 1 ? 0 : 1 - (2 * (i + 0.5)) / n;
  const r = Math.sqrt(1 - y * y);
  const a = i * GOLDEN + turn * Math.PI * 2;
  return [Math.cos(a) * r, y * 0.6, Math.sin(a) * r];
};

export function layout({ nodes }) {
  const n = nodes.length;
  const kids = nodes.map(() => []);
  // Top-level containers (Home, Library, …) stand on their own, not inside their owner's branch.
  const isSpecial = (i) => nodes[i].type === 'home' || /_(STASH|SCHEMA|CAPTURE_INBOX)$/.test(nodes[i].id);
  const isPerson = (i) => nodes[i].tags.includes('person');
  nodes.forEach((node, i) => node.parent >= 0 && !isSpecial(i) && !isPerson(i) && kids[node.parent].push(i));

  const size = new Array(n).fill(0);
  const measure = (i) => {
    if (size[i]) return size[i];
    size[i] = 1; // guards against owner cycles
    let total = 1;
    for (const k of kids[i]) total += measure(k);
    return (size[i] = total);
  };
  for (let i = 0; i < n; i++) measure(i);

  const isContainer = (i) => isSpecial(i) || nodes[i].parent < 0;

  const galaxies = [];
  const elsewhere = { name: 'Elsewhere', hub: -1, systems: [] };
  const done = new Set();
  const mark = (i) => { for (const k of kids[i]) if (!done.has(k)) { done.add(k); mark(k); } };
  const split = (i, galaxy) => {
    if (done.has(i)) return;
    done.add(i);
    if (size[i] > MAX_SYSTEM && kids[i].length > 1) {
      galaxy.systems.push({ root: i, alone: true, size: 1 });
      for (const k of kids[i]) split(k, galaxy);
    } else {
      galaxy.systems.push({ root: i, alone: false, size: size[i] });
      mark(i);
    }
  };

  const people = { name: 'People (#person)', hub: -1, systems: [] };
  for (let i = 0; i < n; i++) if (isPerson(i)) split(i, people);
  if (people.systems.length) galaxies.push(people);

  const containers = [...Array(n).keys()].filter((i) => isContainer(i) && kids[i].length).sort((a, b) => size[b] - size[a]);
  for (const c of containers) {
    done.add(c);
    const own = { name: nodes[c].name, hub: c, systems: [] };
    for (const k of kids[c]) {
      if (size[k] >= BIG_BRANCH) {
        const g = { name: nodes[k].name, hub: k, systems: [] };
        done.add(k);
        for (const sub of kids[k]) split(sub, g);
        galaxies.push(g);
      } else {
        split(k, own);
      }
    }
    galaxies.push(own);
  }
  for (let i = 0; i < n; i++) if (!done.has(i)) split(i, elsewhere); // anything left: owner cycles
  if (elsewhere.systems.length) galaxies.push(elsewhere);

  const positions = new Float32Array(n * 3);
  const galaxyOf = new Int16Array(n).fill(-1);
  const put = (i, p, g) => { positions.set(p, i * 3); galaxyOf[i] = g; };

  const grow = (i, at, radius, g) => {
    put(i, at, g);
    const list = kids[i].filter((k) => galaxyOf[k] < 0);
    list.forEach((k, j) => {
      const share = Math.cbrt(size[k] / size[i]);
      const d = direction(j, list.length, hash(nodes[i].id));
      const reach = radius * (0.55 + 0.45 * hash(nodes[k].id));
      grow(k, [at[0] + d[0] * reach, at[1] + d[1] * reach, at[2] + d[2] * reach], radius * Math.min(0.75, share), g);
    });
  };

  galaxies.forEach((g, gi) => {
    g.count = g.systems.reduce((s, x) => s + x.size, 1);
    g.radius = 0.09 * Math.sqrt(g.count);
  });
  galaxies.sort((a, b) => b.count - a.count);

  // Largest galaxy in the middle, the others on a spiral around it without overlapping.
  const placed = [];
  galaxies.forEach((g, gi) => {
    let t = 0;
    do {
      const r = t * 0.12;
      const a = t * 0.5 + gi * GOLDEN;
      g.center = gi ? [Math.cos(a) * r, (hash(g.name) - 0.5) * r * 0.5, Math.sin(a) * r] : [0, 0, 0];
      t++;
    } while (placed.some((o) => Math.hypot(...g.center.map((v, k) => v - o.center[k])) < (g.radius + o.radius) * 1.05));
    placed.push(g);
  });

  galaxies.forEach((g, gi) => {
    const tiltX = (hash(g.name) - 0.5) * 0.9;
    const tiltZ = (hash(g.name + 'z') - 0.5) * 0.9;
    const total = g.systems.reduce((s, x) => s + x.size, 0) || 1;
    let used = 0;
    if (g.hub >= 0 && galaxyOf[g.hub] < 0) put(g.hub, g.center, gi);
    g.systems.sort((a, b) => b.size - a.size).forEach((s, i) => {
      const r = g.radius * Math.sqrt((used + s.size / 2) / total);
      used += s.size;
      const a = i * GOLDEN + r * 2.5;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const y = (hash(nodes[s.root].id) - 0.5) * g.radius * 0.18 + x * tiltX * 0.4 + z * tiltZ * 0.4;
      const at = [g.center[0] + x, g.center[1] + y, g.center[2] + z];
      if (s.alone) put(s.root, at, gi);
      else grow(s.root, at, 0.075 * Math.cbrt(s.size), gi);
    });
  });
  for (let i = 0; i < n; i++) if (galaxyOf[i] < 0) put(i, [0, 0, 0], 0);

  // Fit the whole universe into a sphere of radius 1 (metres at scale 1).
  let far = 1e-6;
  for (let i = 0; i < n; i++) far = Math.max(far, Math.hypot(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]));
  for (let i = 0; i < positions.length; i++) positions[i] /= far;

  return {
    positions,
    galaxyOf,
    degree: Uint16Array.from(kids, (k) => Math.min(k.length, 65535)),
    galaxies: galaxies.map((g) => ({ name: g.name, count: g.count, radius: g.radius / far, center: g.center.map((v) => v / far) })),
  };
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})/;
export const LANES = 8;

// Timeline: left to right is time. A node is dated by the daily note it lives in,
// otherwise by when it was created. Untagged notes form the core, the most used
// supertags run as separate strands around it.
export function timeline({ nodes }) {
  const n = nodes.length;
  const when = nodes.map((node) => {
    for (let x = node, steps = 0; x && steps < 100; x = nodes[x.parent], steps++) {
      const day = x.type === 'journalPart' && x.name.match(DAY);
      if (day) return Date.UTC(+day[1], day[2] - 1, +day[3]);
    }
    return node.created;
  });
  const sorted = when.filter((t) => t > 0).sort((a, b) => a - b);
  // Sparse early years are squeezed into a short "earlier" stretch at the left.
  const first = sorted[0] ?? 0;
  const from = Date.UTC(new Date(sorted[Math.floor(sorted.length * 0.03)] ?? 0).getUTCFullYear(), 0, 1);
  const to = Math.max(sorted[Math.floor(sorted.length * 0.995)] ?? 1, from + 86400000);
  const along = (t) => t >= from
    ? -1.08 + (Math.min(t, to) - from) / (to - from) * 2.38
    : -1.3 + (Math.max(t, first) - first) / Math.max(from - first, 1) * 0.18;

  const counts = new Map();
  for (const node of nodes) for (const t of node.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
  const lanes = [...counts].sort((a, b) => b[1] - a[1]).slice(0, LANES).map(([tag]) => tag);
  const laneAt = (i) => {
    const a = (i / Math.max(lanes.length, 1)) * Math.PI * 2 + 0.4;
    return [Math.sin(a) * 0.36, Math.cos(a) * 0.36];
  };

  const positions = new Float32Array(n * 3);
  nodes.forEach((node, i) => {
    const lane = lanes.findIndex((t) => node.tags.includes(t));
    const angle = hash(node.id) * Math.PI * 2;
    const spread = hash(node.id + 'r');
    const [y, z] = lane < 0 ? [0, 0] : laneAt(lane);
    const r = lane < 0 ? 0.02 + 0.2 * spread * spread : 0.045 * spread;
    positions.set([along(when[i]) + (hash(node.id + 'x') - 0.5) * 0.008, y + Math.sin(angle) * r, z + Math.cos(angle) * r], i * 3);
  });

  const marks = first < from ? [{ x: -1.22, text: 'earlier' }] : [];
  for (let year = new Date(from).getUTCFullYear(); year <= new Date(to).getUTCFullYear(); year++) {
    for (let month = 0; month < 12; month += 3) {
      const t = Date.UTC(year, month, 1);
      if (t >= from && t <= to) marks.push({ x: along(t), text: month ? '' : String(year) });
    }
  }
  return {
    positions,
    marks,
    lanes: lanes.map((tag, i) => ({ tag, at: [-1.38, ...laneAt(i)] })),
  };
}
