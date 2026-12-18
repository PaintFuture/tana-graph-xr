// Draws the universe. Everything here is rebuilt from the export; nothing is stored.
import * as THREE from './vendor/three.module.js';

export const LINK_COLORS = ['#e8ecf4', '#ffc861', '#5fe3ff']; // child, field, reference
const TAG_COLORS = ['#ff9d6b', '#6be4ff', '#c59bff', '#7dffa8', '#ff7fb6', '#ffe36b', '#8fa8ff', '#ff6f6f', '#54e0c7', '#d5ff7a'];

const vertexShader = `
  attribute float size;
  attribute vec3 tint;
  attribute float fade;
  uniform float zoom;
  uniform float height;
  uniform vec3 lightOrigin[2];
  uniform vec3 lightDir[2];
  uniform float lightPower[2];
  varying vec3 vTint;
  varying float vFade;
  varying float vLit;
  void main() {
    // Stars inside the cone of a controller's light grow, brighten and show up even in the faint shell.
    float lit = 0.0;
    for (int k = 0; k < 2; k++) {
      vec3 d = position - lightOrigin[k];
      float t = dot(d, lightDir[k]);
      if (t > 0.0) lit = max(lit, lightPower[k] * smoothstep(0.09, 0.0, length(d - t * lightDir[k]) / t));
    }
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = clamp(size * sqrt(zoom) * projectionMatrix[1][1] * height * 0.5 / -mv.z * (0.5 + 0.5 * fade) * (1.0 + 1.6 * lit), 2.0, 64.0);
    vTint = tint;
    vFade = max(fade, lit);
    vLit = lit;
  }`;
const fragmentShader = `
  varying vec3 vTint;
  varying float vFade;
  varying float vLit;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    if (d > 1.0) discard;
    float core = smoothstep(0.38, 0.0, d);
    float glow = exp(-d * d * 4.0) * 0.55;
    gl_FragColor = vec4(mix(vTint, vec3(1.0), core * 0.3 + vLit * 0.4), (core + glow * 0.8) * vFade);
  }`;

function glowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const fill = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  fill.addColorStop(0, 'rgba(255,255,255,1)');
  fill.addColorStop(0.4, 'rgba(255,255,255,0.35)');
  fill.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = fill;
  g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

// A text sprite. `height` is the height of one line in metres.
export function label(lines, { height = 0.022, color = '#ffffff', back = 'rgba(8,11,20,0.78)', center } = {}) {
  const c = document.createElement('canvas');
  let g = c.getContext('2d');
  const font = '40px system-ui, sans-serif';
  g.font = font;
  const rows = lines.map((l) => (typeof l === 'string' ? { text: l, color } : l))
    .map((r) => ({ ...r, text: r.text.length > 44 ? `${r.text.slice(0, 43)}…` : r.text }));
  c.width = Math.ceil(Math.max(...rows.map((r) => g.measureText(r.text).width))) + 32;
  c.height = rows.length * 52 + 16;
  g = c.getContext('2d');
  if (back) {
    g.fillStyle = back;
    g.beginPath();
    g.roundRect(0, 0, c.width, c.height, 18);
    g.fill();
  }
  g.font = font;
  g.textBaseline = 'middle';
  rows.forEach((r, i) => { g.fillStyle = r.color; g.fillText(r.text, 16, 34 + i * 52); });
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map, depthTest: false, transparent: true }));
  const h = height * (c.height / 52);
  sprite.scale.set(h * (c.width / c.height), h, 1);
  if (center) sprite.center.set(...center);
  sprite.renderOrder = 10;
  return sprite;
}

export function discard(object) {
  object.removeFromParent();
  object.traverse((o) => {
    o.material?.map?.dispose();
    o.material?.dispose();
    if (!o.isSprite) o.geometry?.dispose();
  });
}

export function createGalaxy(universe) {
  const { nodes, edges, positions, degree, galaxyOf, galaxies, life } = universe;
  const group = new THREE.Group();

  const counts = new Map();
  for (const node of nodes) for (const t of node.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
  const tagColors = new Map([...counts].sort((a, b) => b[1] - a[1]).slice(0, TAG_COLORS.length).map(([t], i) => [t, TAG_COLORS[i]]));
  const galaxyColors = galaxies.map((_, i) => new THREE.Color().setHSL((0.6 + i * 0.381966) % 1, 0.9, 0.6));

  const tint = new Float32Array(nodes.length * 3);
  const size = new Float32Array(nodes.length);
  const color = new THREE.Color();
  nodes.forEach((node, i) => {
    const tagged = node.tags.find((t) => tagColors.has(t));
    if (tagged) color.setStyle(tagColors.get(tagged), THREE.LinearSRGBColorSpace);
    else color.copy(galaxyColors[galaxyOf[i]]).convertLinearToSRGB();
    color.toArray(tint, i * 3);
    size[i] = Math.min(0.022, 0.0042 + 0.0016 * Math.sqrt(degree[i]) + (tagged ? 0.0018 : 0));
  });

  // Life map: one colour per area. Stars outside it keep their own colour, only dimmer.
  const areaColors = life.areas.map((a, i) => (a.none ? new THREE.Color('#8f99b8') : new THREE.Color().setHSL((0.08 + i * 0.381966) % 1, 0.85, 0.62)));
  const lifeTint = tint.slice();
  nodes.forEach((_, i) => { if (life.group[i] >= 0) areaColors[life.group[i]].clone().convertLinearToSRGB().toArray(lifeTint, i * 3); });
  const flat = new Float32Array(nodes.length).fill(1);
  const views = {
    galaxy: { positions, tint, fade: flat },
    life: { positions: life.positions, tint: lifeTint, fade: life.fade },
    timeline: { positions: universe.time.positions, tint, fade: flat },
  };

  const starGeometry = new THREE.BufferGeometry();
  const current = positions.slice(); // what is on screen, between layouts
  const shownTint = tint.slice();
  const shownFade = flat.slice();
  starGeometry.setAttribute('position', new THREE.BufferAttribute(current, 3));
  starGeometry.setAttribute('tint', new THREE.BufferAttribute(shownTint, 3));
  starGeometry.setAttribute('fade', new THREE.BufferAttribute(shownFade, 1));
  starGeometry.setAttribute('size', new THREE.BufferAttribute(size, 1));
  const uniforms = {
    zoom: { value: 1 }, height: { value: 1000 },
    lightOrigin: { value: [new THREE.Vector3(), new THREE.Vector3()] },
    lightDir: { value: [new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 0, -1)] },
    lightPower: { value: [0, 0] },
  };
  const stars = new THREE.Points(starGeometry, new THREE.ShaderMaterial({
    uniforms, vertexShader, fragmentShader, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));

  // Faint filaments: child links only, so the shape of each branch shows.
  const childEdges = edges.filter((e) => e.type === 0);
  const lines = new Float32Array(childEdges.length * 6);
  const lineColors = new Float32Array(childEdges.length * 6);
  childEdges.forEach((e, i) => {
        lineColors.set(tint.subarray(e.a * 3, e.a * 3 + 3), i * 6);
    lineColors.set(tint.subarray(e.b * 3, e.b * 3 + 3), i * 6 + 3);
  });
  const lineGeometry = new THREE.BufferGeometry();
  lineGeometry.setAttribute('position', new THREE.BufferAttribute(lines, 3));
  lineGeometry.setAttribute('color', new THREE.BufferAttribute(lineColors, 3));
  const filaments = new THREE.LineSegments(lineGeometry, new THREE.LineBasicMaterial({
    vertexColors: true, transparent: true, opacity: 0.11, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  const drawFilaments = () => {
    childEdges.forEach((e, i) => {
      // A link fades with its dimmer end, so the faint outer shell draws no lines.
      const weakest = Math.min(shownFade[e.a], shownFade[e.b]), dim = weakest < 0.3 ? 0 : weakest * weakest;
      for (let k = 0; k < 3; k++) {
        lines[i * 6 + k] = current[e.a * 3 + k];
        lines[i * 6 + 3 + k] = current[e.b * 3 + k];
        lineColors[i * 6 + k] = shownTint[e.a * 3 + k] * dim;
        lineColors[i * 6 + 3 + k] = shownTint[e.b * 3 + k] * dim;
      }
    });
    lineGeometry.attributes.position.needsUpdate = true;
    lineGeometry.attributes.color.needsUpdate = true;
  };
  drawFilaments();
  stars.frustumCulled = filaments.frustumCulled = false;
  group.add(filaments, stars);

  // Time axis, shown only in the timeline.
  const axis = new THREE.LineSegments(
    new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-1.3, -0.5, 0), new THREE.Vector3(1.3, -0.5, 0),
      ...universe.time.marks.flatMap((m) => [new THREE.Vector3(m.x, -0.5, 0), new THREE.Vector3(m.x, m.text ? -0.44 : -0.475, 0)]),
    ]),
    new THREE.LineBasicMaterial({ color: 0x8892b8, transparent: true, opacity: 0 })
  );
  group.add(axis);
  const nebulae = { galaxy: [], life: [] };

  const texture = glowTexture();
  const nebula = (color, center, radius, list) => {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: texture, color, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    sprite.position.fromArray(center);
    sprite.scale.setScalar(radius * 2.6);
    group.add(sprite);
    list.push(sprite);
  };
  galaxies.forEach((g, i) => g.count >= 100 && nebula(galaxyColors[i], g.center, g.radius, nebulae.galaxy));
  life.areas.forEach((a, i) => nebula(areaColors[i], a.center, a.radius, nebulae.life));

  const neighbours = (i) => {
    const out = [];
    for (const e of edges) {
      if (e.a === i) out.push({ node: e.b, type: e.type, label: e.label, out: true });
      else if (e.b === i) out.push({ node: e.a, type: e.type, label: e.label, out: false });
    }
    return out;
  };

  // Nearest star to a ray, measured as an angle so it works at any zoom.
  const inverse = new THREE.Matrix4();
  const ray = new THREE.Ray();
  const pick = (worldRay) => {
    group.updateWorldMatrix(true, false);
    ray.copy(worldRay).applyMatrix4(inverse.copy(group.matrixWorld).invert());
    const o = ray.origin, d = ray.direction.normalize();
    let best = -1, bestAngle = 0.022;
    for (let i = 0; i < nodes.length; i++) {
      const x = current[i * 3] - o.x, y = current[i * 3 + 1] - o.y, z = current[i * 3 + 2] - o.z;
      const t = x * d.x + y * d.y + z * d.z;
      if (t <= 0) continue;
      const angle = Math.sqrt(Math.max(0, x * x + y * y + z * z - t * t)) / t;
      if (angle < bestAngle) { bestAngle = angle; best = i; }
    }
    return best;
  };

  // Lights are world-space rays ({ ray, power }); the stars need them in the universe's own space.
  const light = (lights) => {
    group.updateWorldMatrix(true, false);
    inverse.copy(group.matrixWorld).invert();
    for (let k = 0; k < 2; k++) {
      const l = lights[k];
      uniforms.lightPower.value[k] = l ? l.power : 0;
      if (!l) continue;
      uniforms.lightOrigin.value[k].copy(l.ray.origin).applyMatrix4(inverse);
      uniforms.lightDir.value[k].copy(l.ray.direction).transformDirection(inverse);
    }
  };

  // Layouts: 'galaxy', 'life' or 'timeline'. Call update every frame; it eases to the chosen one.
  const OPACITY = {
    galaxy: { filaments: 0.11, axis: 0, galaxy: 0.11, life: 0 },
    life: { filaments: 0.09, axis: 0, galaxy: 0, life: 0.13 },
    timeline: { filaments: 0.012, axis: 0.7, galaxy: 0, life: 0 },
  };
  const opacity = { ...OPACITY.galaxy };
  const apply = () => {
    filaments.material.opacity = opacity.filaments;
    axis.material.opacity = opacity.axis;
    nebulae.galaxy.forEach((s) => { s.material.opacity = opacity.galaxy; });
    nebulae.life.forEach((s) => { s.material.opacity = opacity.life; });
  };
  apply();
  let view = 'galaxy', progress = 1, start = null;
  const setView = (name) => {
    if (name === view) return;
    start = { positions: current.slice(), tint: shownTint.slice(), fade: shownFade.slice(), opacity: { ...opacity } };
    view = name;
    progress = 0;
  };
  const update = (delta) => {
    if (progress >= 1) return false;
    progress = Math.min(1, progress + delta / 1.4);
    const k = progress * progress * (3 - 2 * progress);
    const to = views[view];
    const mixInto = (out, from, goal) => { for (let i = 0; i < out.length; i++) out[i] = from[i] + (goal[i] - from[i]) * k; };
    mixInto(current, start.positions, to.positions);
    mixInto(shownTint, start.tint, to.tint);
    mixInto(shownFade, start.fade, to.fade);
    for (const key in opacity) opacity[key] = start.opacity[key] + (OPACITY[view][key] - start.opacity[key]) * k;
    starGeometry.attributes.position.needsUpdate = true;
    starGeometry.attributes.tint.needsUpdate = true;
    starGeometry.attributes.fade.needsUpdate = true;
    drawFilaments();
    apply();
    return true;
  };

  return { group, uniforms, tagColors, areaColors, neighbours, pick, light, current, fade: shownFade, setView, update };
}
