import * as THREE from './vendor/three.module.js';
import { saveExport, loadExport, forgetExport } from './store.js';
import { createGalaxy, label, discard, LINK_COLORS } from './galaxy.js';
import { createControls } from './controls.js';
import { createBackdrop } from './backdrop.js';

const $ = (id) => document.getElementById(id);
const KINDS = ['child', 'field', 'reference'];
const HOME = new THREE.Vector3(0, 1.2, -1.55);
const TILT = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.65);

// ---- scene ----
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
document.body.prepend(renderer.domElement);

const SPACE = new THREE.Color('#05070f');
const scene = new THREE.Scene();
scene.background = SPACE;
const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.02, 100);
camera.position.set(0, 1.7, 0.7);
camera.lookAt(HOME);

// The sky: nebula and stars (hidden in passthrough).
const dust = createBackdrop();
scene.add(dust);

let universe = null; // data from the worker
let galaxy = null;   // its drawing
let selected = -1;
let flight = null;   // the journey in progress
let overlay = [];    // highlight lines and labels of the selection
let labels = { galaxy: [], life: [], timeline: [] }; // text that goes with each view
const VIEWS = [['galaxy', 'Galaxy'], ['life', 'Life map'], ['timeline', 'Timeline']];
let viewName = 'galaxy';
let awaitingPose = false; // in the headset, until it reports where the viewer is
let toast = null;
let history = [];    // stars visited, for "Back"
let hover = null;    // name of the star being pointed at
let hovered = -1;
let fileDate = '';

function build(data) {
  clearSelection();
  history = [];
  showHover(-1);
  if (galaxy) discard(galaxy.group);
  Object.values(labels).flat().forEach((l) => discard(l.sprite));
  universe = data;
  galaxy = createGalaxy(data);
  galaxy.group.position.copy(HOME);
  galaxy.group.quaternion.copy(TILT);
  scene.add(galaxy.group);
  const make = (list) => list.map(({ text, at, color = '#cdd6f4', height, focus }) => {
    const sprite = label([text], { height, back: null, color });
    scene.add(sprite);
    return { sprite, at: new THREE.Vector3(...at), focus: focus && { center: new THREE.Vector3(...focus.center), radius: focus.radius } };
  });
  const STATUS = { ongoing: '#ffffff', '': '#cdd6f4', 'someday/maybe': '#9aa5c4', finished: '#7d88aa', dropped: '#5d6785' };
  labels = {
    galaxy: make(data.galaxies.filter((g) => g.count >= 60).map((g) => ({
      text: g.name, at: [g.center[0], g.center[1] + g.radius * 0.35, g.center[2]], height: 0.04,
      focus: { center: g.center, radius: g.radius },
    }))),
    life: make([
      ...data.life.areas.map((a, i) => ({
        text: a.name, at: [a.center[0], a.center[1] + a.radius * 0.7, a.center[2]], height: 0.05,
        focus: { center: a.center, radius: a.radius },
        color: `#${galaxy.areaColors[i].clone().convertLinearToSRGB().getHexString()}`,
      })),
      ...data.life.items.map((it) => ({
        text: data.nodes[it.node].name, at: [it.at[0], it.at[1] + 0.02, it.at[2]], height: 0.016, color: STATUS[it.status],
      })),
    ]),
    timeline: make([
      ...data.time.marks.filter((m) => m.text).map((m) => ({ text: m.text, at: [m.x, -0.57, 0], height: 0.045 })),
      ...data.time.lanes.map((l) => ({ text: `#${l.tag}`, at: l.at, color: galaxy.tagColors.get(l.tag) ?? '#cdd6f4', height: 0.028 })),
    ]),
  };
  galaxy.setView(viewName);
  legend();
}

const worldOf = (i, target = new THREE.Vector3()) =>
  galaxy.group.localToWorld(target.fromArray(galaxy.current, i * 3));

// ---- selection ----
function clearSelection() {
  selected = -1;
  overlay.forEach((o) => discard(o.object));
  overlay = [];
  $('card').hidden = true;
}

function select(i, remember = true) {
  if (remember && selected >= 0 && selected !== i) history.push(selected);
  clearSelection();
  if (i < 0) return;
  selected = i;
  const node = universe.nodes[i];
  const links = galaxy.neighbours(i);

  const points = [], colors = [];
  for (const l of links) {
    const c = new THREE.Color(LINK_COLORS[l.type]);
    points.push(new THREE.Vector3().fromArray(galaxy.current, i * 3), new THREE.Vector3().fromArray(galaxy.current, l.node * 3));
    colors.push(c.r, c.g, c.b, c.r, c.g, c.b);
  }
  if (links.length) {
    const geometry = new THREE.BufferGeometry().setFromPoints(points);
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    const lines = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: THREE.MathUtils.clamp(14 / links.length, 0.07, 0.85), depthTest: false }));
    galaxy.group.add(lines);
    overlay.push({ object: lines });
  }

  const tags = node.tags.map((t) => `#${t}`).join(' ');
  const counts = KINDS.map((k, t) => [links.filter((l) => l.type === t).length, k]).filter(([c]) => c).map(([c, k]) => `${c} ${k}`).join(' · ');
  const title = label(
    [node.name, ...(tags ? [{ text: tags, color: '#ffc861' }] : []), { text: counts || 'no links', color: '#9aa5c4' }],
    { height: 0.024, center: [0, 0] }
  );
  scene.add(title);
  overlay.push({ object: title, node: i });
  for (const l of links.slice(0, 14)) {
    const text = l.label ? `${l.label}: ${universe.nodes[l.node].name}` : universe.nodes[l.node].name;
    const sprite = label([{ text, color: LINK_COLORS[l.type] }], { height: 0.016 });
    scene.add(sprite);
    overlay.push({ object: sprite, node: l.node });
  }
  showCard(node, links, tags);
  fly(i);
}

// ---- flying ----
// The viewer's eye and view direction, in the headset or on the desktop.
function viewer() {
  const view = renderer.xr.isPresenting ? renderer.xr.getCamera() : camera;
  return { eye: view.getWorldPosition(new THREE.Vector3()), dir: view.getWorldDirection(new THREE.Vector3()) };
}

// Glide so that a point of the universe (local coordinates) arrives at `anchor` at the given scale.
// On long trips the view pulls back in the middle, so the way there can be seen.
function flyTo(local, scale, anchor, arrive) {
  const group = galaxy.group;
  group.updateMatrixWorld();
  const from = group.localToWorld(local.clone());
  const far = from.distanceTo(anchor);
  flight = {
    local, from, anchor, arrive, t: 0,
    s0: group.scale.x, s1: scale,
    duration: 0.8 + 0.6 * Math.min(1, far / 2),
    pull: Math.min(1.1, far * 0.7),
  };
}

function advance(delta) {
  const f = flight;
  const group = galaxy.group;
  f.t = Math.min(1, f.t + delta / f.duration);
  const e = f.t * f.t * (3 - 2 * f.t);
  const scale = THREE.MathUtils.clamp(Math.exp(THREE.MathUtils.lerp(Math.log(f.s0), Math.log(f.s1), e) - f.pull * Math.sin(Math.PI * f.t)), 0.2, 30);
  group.scale.setScalar(scale);
  group.position.lerpVectors(f.from, f.anchor, e).sub(f.local.clone().multiplyScalar(scale).applyQuaternion(group.quaternion));
  if (f.t >= 1) { flight = null; f.arrive?.(); }
}

// Bring a star to arm's length in front of the viewer and zoom in on it.
function fly(i) {
  const { eye, dir } = viewer();
  const scale = THREE.MathUtils.clamp(Math.max(galaxy.group.scale.x, 4), 0.2, 30);
  flyTo(new THREE.Vector3().fromArray(galaxy.current, i * 3), scale, dir.multiplyScalar(0.85).add(eye), () => nearby(i));
}

// Fly to a whole area or galaxy so that it fills a comfortable part of the view.
function flyToArea({ center, radius }) {
  clearSelection();
  const { eye, dir } = viewer();
  flyTo(center, THREE.MathUtils.clamp(0.4 / radius, 0.3, 30), dir.multiplyScalar(1.1).add(eye));
}

// Once there, name the stars around the focus (without the faint outer shell).
function nearby(i) {
  if (selected !== i) return;
  const c = galaxy.current, f = galaxy.fade;
  const linked = new Set(galaxy.neighbours(i).slice(0, 14).map((l) => l.node));
  const near = [];
  for (let j = 0; j < universe.nodes.length; j++) {
    if (j === i || f[j] < 0.3 || linked.has(j)) continue;
    near.push([(c[j * 3] - c[i * 3]) ** 2 + (c[j * 3 + 1] - c[i * 3 + 1]) ** 2 + (c[j * 3 + 2] - c[i * 3 + 2]) ** 2, j]);
  }
  near.sort((a, b) => a[0] - b[0]);
  for (const [, j] of near.slice(0, 16)) {
    const sprite = label([{ text: universe.nodes[j].name, color: '#8d97b8' }], { height: 0.013, back: null });
    scene.add(sprite);
    overlay.push({ object: sprite, node: j });
  }
}

function showCard(node, links, tags) {
  $('card').hidden = false;
  $('card-name').textContent = node.name;
  $('card-tags').textContent = tags;
  $('card-links').replaceChildren(...links.slice(0, 60).map((l) => {
    const button = document.createElement('button');
    button.className = `link ${KINDS[l.type]}`;
    const name = universe.nodes[l.node].name;
    button.textContent = `${l.out ? '→' : '←'} ${l.label ? `${l.label}: ` : ''}${name}`;
    button.onclick = () => select(l.node);
    return button;
  }));
}

function legend() {
  $('legend').replaceChildren(...[...galaxy.tagColors].map(([tag, color]) => {
    const span = document.createElement('span');
    span.textContent = `#${tag}`;
    span.style.color = color;
    return span;
  }));
}

function search(text) {
  const q = text.trim().toLowerCase();
  const found = [];
  for (let i = 0; q.length > 1 && universe && i < universe.nodes.length && found.length < 8; i++) {
    if (universe.nodes[i].name.toLowerCase().includes(q)) found.push(i);
  }
  $('results').replaceChildren(...found.map((i) => {
    const button = document.createElement('button');
    button.className = 'link';
    button.textContent = universe.nodes[i].name;
    button.onclick = () => { $('results').replaceChildren(); select(i); };
    return button;
  }));
}
$('search').addEventListener('input', (e) => search(e.target.value));

// Where the universe sits: in front of the viewer and a little below eye level.
function placeHome() {
  if (!renderer.xr.isPresenting) return HOME.clone();
  const view = renderer.xr.getCamera();
  const eye = view.getWorldPosition(new THREE.Vector3());
  const ahead = view.getWorldDirection(new THREE.Vector3()).setY(0).normalize();
  return eye.addScaledVector(ahead, 1.55).add(new THREE.Vector3(0, -0.4, 0));
}

function overview() {
  clearSelection();
  if (!galaxy) return;
  if (viewName === 'timeline') galaxy.group.quaternion.identity();
  else galaxy.group.quaternion.copy(TILT);
  const position = placeHome();
  // Turn it to face the viewer.
  if (renderer.xr.isPresenting) {
    const eye = renderer.xr.getCamera().getWorldPosition(new THREE.Vector3());
    const yaw = Math.atan2(eye.x - position.x, eye.z - position.z);
    galaxy.group.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw));
  }
  updateControls.resetTilt();
  flyTo(new THREE.Vector3(), viewName === 'life' ? 1.5 : 1, position); // the life map is compact
}

function setView(name) {
  viewName = name;
  for (const button of $('views').children) button.classList.toggle('on', button.dataset.view === name);
  galaxy?.setView(name);
  overview();
}
$('views').replaceChildren(...VIEWS.map(([name, text]) => {
  const button = document.createElement('button');
  button.textContent = text;
  button.dataset.view = name;
  button.onclick = () => setView(name);
  return button;
}));
$('views').firstChild.classList.add('on');

// Switch view: both triggers together in the headset. A short caption says which one.
function cycleView() {
  const next = VIEWS[(VIEWS.findIndex(([name]) => name === viewName) + 1) % VIEWS.length];
  setView(next[0]);
  say(next[1]);
}

function say(text) {
  if (toast) discard(toast.sprite);
  const sprite = label([text], { height: 0.05, back: 'rgba(40,52,100,0.9)' });
  scene.add(sprite);
  toast = { sprite, until: performance.now() + 1800 };
  const { eye, dir } = viewer();
  sprite.position.copy(eye).addScaledVector(dir.setY(0).normalize(), 0.9).y = eye.y - 0.2;
}

// Once the headset reports a pose, put the universe where this viewer is.
function placeUniverse() {
  const eye = renderer.xr.getCamera().getWorldPosition(new THREE.Vector3());
  if (eye.lengthSq() === 0) return;
  awaitingPose = false;
  overview();
}

function back() {
  const previous = history.pop();
  if (previous === undefined) return overview();
  select(previous, false);
}
$('overview').addEventListener('click', overview);

// ---- desktop: drag turns, wheel zooms, click selects ----
const raycaster = new THREE.Raycaster();
let drag = null;
const canvas = renderer.domElement;
canvas.addEventListener('pointerdown', (e) => {
  drag = { x: e.clientX, y: e.clientY, travel: 0 };
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove', (e) => {
  if (!drag || !galaxy) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  drag.travel += Math.abs(dx) + Math.abs(dy);
  drag.x = e.clientX;
  drag.y = e.clientY;
  if (drag.travel < 5) return;
  flight = null;
  // Turn about the selected star, or the middle of the universe.
  const pivot = selected >= 0 ? worldOf(selected) : galaxy.group.position.clone();
  const turn = new THREE.Quaternion().setFromEuler(new THREE.Euler(dy * 0.005, dx * 0.005, 0));
  galaxy.group.position.sub(pivot).applyQuaternion(turn).add(pivot);
  galaxy.group.quaternion.premultiply(turn);
});
canvas.addEventListener('pointerup', (e) => {
  if (drag && drag.travel < 5 && galaxy) {
    raycaster.setFromCamera(new THREE.Vector2((e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2), camera);
    const hit = galaxy.pick(raycaster.ray);
    const area = hit < 0 && labelAt();
    hit >= 0 ? select(hit) : area ? flyToArea(area.focus) : clearSelection();
  }
  drag = null;
});
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (!galaxy) return;
  flight = null;
  raycaster.setFromCamera(new THREE.Vector2((e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2), camera);
  const pivot = selected >= 0 ? worldOf(selected) : raycaster.ray.at(camera.position.distanceTo(HOME), new THREE.Vector3());
  const next = THREE.MathUtils.clamp(galaxy.group.scale.x * Math.exp(-e.deltaY * 0.0012), 0.2, 30);
  galaxy.group.position.sub(pivot).multiplyScalar(next / galaxy.group.scale.x).add(pivot);
  galaxy.group.scale.setScalar(next);
}, { passive: false });
// Desktop only: keep the middle of the universe clear of the side panel.
function frameView() {
  if (renderer.xr.isPresenting) return;
  camera.aspect = innerWidth / innerHeight;
  if (innerWidth > 700) camera.setViewOffset(innerWidth, innerHeight, -150, 0, innerWidth, innerHeight);
  else camera.clearViewOffset();
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
}
addEventListener('resize', frameView);
frameView();

// The area or galaxy name under the ray, if any.
const labelAt = () => labels[viewName].find((l) => l.focus && l.sprite.visible && raycaster.intersectObject(l.sprite).length);

const updateControls = createControls({
  renderer,
  scene,
  getUniverse: () => galaxy?.group,
  onSelect: (ray) => {
    if (!galaxy) return;
    raycaster.ray.copy(ray);
    raycaster.camera = renderer.xr.getCamera();
    const hit = galaxy.pick(ray);
    const area = hit < 0 && labelAt();
    hit >= 0 ? select(hit) : area ? flyToArea(area.focus) : clearSelection();
  },
  getPivot: () => (selected >= 0 && galaxy ? worldOf(selected) : null),
  aim: (ray) => {
    const hit = galaxy ? galaxy.pick(ray) : -1;
    return hit >= 0 ? worldOf(hit, at).distanceTo(ray.origin) : 0;
  },
  onChord: (kind) => (kind === 'trigger' ? cycleView() : overview()), // both triggers / both grips
  onStick: () => back(),                                              // press a thumbstick
});

// Show the name of the star a controller, hand or mouse points at, before it is selected.
function showHover(i) {
  if (i === hovered) return;
  hovered = i;
  if (hover) discard(hover);
  hover = null;
  if (i < 0 || !galaxy) return;
  hover = label([universe.nodes[i].name], { height: 0.018, back: 'rgba(40,52,100,0.9)' });
  scene.add(hover);
}

// ---- frame ----
let stats = null, frames = 0, since = 0, last = 0;

function readout(fps) {
  const line = `${fps} fps · ${renderer.info.render.calls} draw calls${fileDate ? ` · export ${fileDate}` : ''}`;
  $('fps').textContent = line;
  if (stats) discard(stats);
  stats = null;
  if (renderer.xr.isPresenting) {
    stats = label([line], { height: 0.016, color: '#9aa5c4' });
    stats.position.set(0, 0.75, -0.9);
    scene.add(stats);
  }
}

const at = new THREE.Vector3();
let wasMoving = false;
let pointed = 0;
function frame(time) {
  const delta = Math.min((time - last) / 1000, 0.1);
  last = time;
  if (updateControls(delta)) flight = null;

  dust.follow(galaxy?.group.quaternion, time / 1000);
  if (galaxy) {
    const group = galaxy.group;
    if (flight) advance(delta);
    group.updateMatrixWorld();
    const view = renderer.xr.isPresenting ? renderer.xr.getCamera().cameras[0] : null;
    galaxy.uniforms.height.value = view?.viewport?.height ?? renderer.domElement.height;
    galaxy.uniforms.zoom.value = group.scale.x;
    // Selection lines are drawn once, so redraw them when the layouts have finished moving.
    const moving = galaxy.update(delta);
    if (moving) wasMoving = true;
    else if (wasMoving) { wasMoving = false; if (selected >= 0) select(selected); }
    for (const [name, list] of Object.entries(labels)) {
      for (const l of list) { l.sprite.visible = name === viewName; group.localToWorld(l.sprite.position.copy(l.at)); }
    }
    for (const o of overlay) if (o.node !== undefined) o.object.position.copy(worldOf(o.node, at));
    galaxy.light(renderer.xr.isPresenting ? updateControls.lights() : []);
  }

  if (awaitingPose && renderer.xr.isPresenting) placeUniverse();
  if (toast && performance.now() > toast.until) { discard(toast.sprite); toast = null; }
  if (galaxy && time - pointed > 100) {
    pointed = time;
    const ray = renderer.xr.isPresenting ? updateControls.pointer() : null;
    if (renderer.xr.isPresenting) showHover(ray ? galaxy.pick(ray) : -1);
  }
  if (hover && hovered >= 0) hover.position.copy(worldOf(hovered, at)).y += 0.035;

  renderer.render(scene, camera);
  frames++;
  if (time - since >= 1000) {
    readout(Math.round((frames * 1000) / (time - since)));
    frames = 0;
    since = time;
  }
}
renderer.setAnimationLoop(frame);

// ---- data ----
// Which people to leave out is personal, so it is a setting on this device and not in the code.
const DOMAINS = 'hiddenEmailDomains';
const hiddenDomains = () => (localStorage.getItem(DOMAINS) ?? '').split(/[\s,;]+/).filter(Boolean);
let loaded = null; // arguments of the last successful load, to redraw after a setting changes

function parse(file) {
  return new Promise((resolve, reject) => {
    const worker = new Worker('./worker.js', { type: 'module' });
    worker.onmessage = ({ data }) => {
      worker.terminate();
      data.error ? reject(new Error(data.error)) : resolve(data.universe);
    };
    worker.onerror = () => { worker.terminate(); reject(new Error('Could not read the file.')); };
    worker.postMessage({ file, emailDomains: hiddenDomains() });
  });
}

async function show(file, save, source = '', date = file.lastModified) {
  $('data').textContent = 'Reading…';
  let data;
  try {
    data = await parse(file);
  } catch (error) {
    $('data').textContent = error.message;
    return false;
  }
  fileDate = date ? new Date(date).toLocaleDateString() : '';
  build(data);
  loaded = [file, false, source, date];
  let note = source || 'Stored on this device.';
  if (save) {
    try { await saveExport(file); } catch { note = `${source} Could not be stored on this device.`.trim(); }
  }
  $('data').textContent = `${data.nodes.length} stars, ${data.edges.length} links, ${data.ignored} items left out${data.people ? `, including ${data.people} people by email domain` : ''} (${data.ms} ms). ${note}`;
  return true;
}

$('domains').value = localStorage.getItem(DOMAINS) ?? '';
$('domains').addEventListener('change', (e) => {
  localStorage.setItem(DOMAINS, e.target.value.trim());
  if (loaded) show(...loaded);
});

$('file').addEventListener('change', (e) => e.target.files[0] && show(e.target.files[0], true));
$('forget').addEventListener('click', async () => {
  await forgetExport();
  localStorage.removeItem(DOMAINS);
  location.reload();
});

// A self-hosted server offers the export at data/latest.json. On GitHub Pages
// there is none, so the copy stored on this device (or the file picker) is used.
async function loadAutomatically() {
  $('data').textContent = 'Looking for your export…';
  let problem = '';
  try {
    const response = await fetch('./data/latest.json', { cache: 'no-cache' });
    if (response.ok) {
      const date = response.headers.get('Last-Modified');
      if (await show(await response.blob(), true, 'From your server.', date)) return;
      problem = 'The export on your server could not be read.';
    }
  } catch {
    // Server not reachable: fall back to the stored copy.
  }
  const file = await loadExport().catch(() => null);
  if (file && await show(file, false, `${problem} Showing the copy stored on this device.`.trim())) return;
  $('data').textContent = problem || 'No export loaded.';
}

// ---- XR ----
function setButtons(disabled) {
  for (const button of $('modes').children) button.disabled = disabled;
}

async function enter(sessionMode) {
  setButtons(true);
  try {
    const session = await navigator.xr.requestSession(sessionMode, {
      requiredFeatures: ['local-floor'],
      optionalFeatures: ['hand-tracking'],
    });
    const passthrough = sessionMode === 'immersive-ar';
    scene.background = passthrough ? null : SPACE;
    dust.visible = !passthrough;
    session.addEventListener('end', () => {
      scene.background = SPACE;
      dust.visible = true;
      setButtons(false);
      awaitingPose = false;
      overview();
    });
    await renderer.xr.setSession(session);
    awaitingPose = true;
  } catch (error) {
    setButtons(false);
    $('xr').textContent = `Could not start XR: ${error.message}`;
  }
}

async function setupXR() {
  if (!window.isSecureContext) return 'Not a secure page: open it over HTTPS or localhost.';
  if (!navigator.xr) return 'This browser has no WebXR.';
  for (const [sessionMode, text] of [['immersive-vr', 'Enter VR'], ['immersive-ar', 'Enter passthrough']]) {
    if (!(await navigator.xr.isSessionSupported(sessionMode).catch(() => false))) continue;
    const button = document.createElement('button');
    button.textContent = text;
    button.onclick = () => enter(sessionMode);
    $('modes').append(button);
  }
  return $('modes').children.length
    ? 'In the headset: trigger or pinch selects a star or area and flies there, hold and move drags, two hands zoom and turn. Both triggers: next view. Both grips: overview. Press a stick: back. Left stick: orbit and closer/further. Right stick: orbit and view from above or below.'
    : 'Drag to turn, scroll to zoom, click a star.';
}

setupXR().then((text) => { $('xr').textContent = text; });
loadAutomatically();
