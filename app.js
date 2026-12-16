import * as THREE from './vendor/three.module.js';
import { saveExport, loadExport, forgetExport } from './store.js';

const $ = (id) => document.getElementById(id);
let stats = null;
let mode = null;

// ---- data ----
function parse(file) {
  return new Promise((resolve, reject) => {
    const worker = new Worker('./worker.js', { type: 'module' });
    worker.onmessage = ({ data }) => {
      worker.terminate();
      data.error ? reject(new Error(data.error)) : resolve(data.stats);
    };
    worker.onerror = () => { worker.terminate(); reject(new Error('Could not read the file.')); };
    worker.postMessage(file);
  });
}

async function show(file, save, source = '') {
  $('data').textContent = 'Reading…';
  try {
    stats = await parse(file);
  } catch (error) {
    $('data').textContent = error.message;
    return;
  }
  let note = source || 'Stored on this device.';
  if (save) {
    try { await saveExport(file); } catch { note = `${source} Could not be stored on this device.`.trim(); }
  }
  $('data').textContent =
    `${stats.nodes} nodes, ${stats.links} child links, ${stats.supertags} supertags ` +
    `(${stats.records} records, read in ${stats.ms} ms). ${note}`;
  drawPanel();
}

$('file').addEventListener('change', (e) => e.target.files[0] && show(e.target.files[0], true));
$('forget').addEventListener('click', async () => {
  await forgetExport();
  stats = null;
  $('file').value = '';
  $('data').textContent = 'Removed from this device.';
  drawPanel();
});

// ---- scene ----
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setSize(innerWidth, innerHeight);
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.05, 50);

const canvas = document.createElement('canvas');
canvas.width = 1024;
canvas.height = 512;
const texture = new THREE.CanvasTexture(canvas);
texture.colorSpace = THREE.SRGBColorSpace;
const panel = new THREE.Mesh(
  new THREE.PlaneGeometry(0.8, 0.4),
  new THREE.MeshBasicMaterial({ map: texture })
);
panel.position.set(0, 1.4, -1);
const marker = new THREE.Mesh(
  new THREE.IcosahedronGeometry(0.06),
  new THREE.MeshBasicMaterial({ color: 0x6ee7b7, wireframe: true })
);
marker.position.set(0, 1.08, -1);
scene.add(panel, marker);

let fps = 0, frames = 0, since = 0;

function inputs() {
  const sources = [...(renderer.xr.getSession()?.inputSources ?? [])];
  return sources.map((s) => `${s.handedness} ${s.hand ? 'hand' : 'controller'}`).join(', ') || 'none';
}

function drawPanel() {
  const g = canvas.getContext('2d');
  g.fillStyle = '#10141c';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.fillStyle = '#e8ecf4';
  g.font = '44px system-ui, sans-serif';
  const lines = [
    stats ? `${stats.nodes} nodes, ${stats.links} links` : 'No export loaded',
    stats ? `${stats.supertags} supertags` : 'Load one before entering',
    `Mode: ${mode ?? 'not in XR'}`,
    `Input: ${inputs()}`,
    `Frames per second: ${fps || '…'}`,
  ];
  lines.forEach((line, i) => g.fillText(line, 48, 90 + i * 88));
  texture.needsUpdate = true;
}

function frame(time) {
  marker.rotation.y = time / 1000;
  frames++;
  if (time - since >= 1000) {
    fps = Math.round((frames * 1000) / (time - since));
    frames = 0;
    since = time;
    drawPanel();
  }
  renderer.render(scene, camera);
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
    mode = sessionMode === 'immersive-ar' ? 'passthrough (AR)' : 'VR';
    session.addEventListener('end', () => {
      mode = null;
      renderer.setAnimationLoop(null);
      setButtons(false);
    });
    await renderer.xr.setSession(session);
    renderer.setAnimationLoop(frame);
  } catch (error) {
    setButtons(false);
    $('xr').textContent = `Could not start XR: ${error.message}`;
  }
}

async function setupXR() {
  if (!window.isSecureContext) return 'Not a secure page: open it over HTTPS or localhost.';
  if (!navigator.xr) return 'This browser has no WebXR.';
  const supported = [];
  for (const [sessionMode, label] of [['immersive-ar', 'Enter passthrough'], ['immersive-vr', 'Enter VR']]) {
    if (!(await navigator.xr.isSessionSupported(sessionMode).catch(() => false))) continue;
    const button = document.createElement('button');
    button.textContent = label;
    button.onclick = () => enter(sessionMode);
    $('modes').append(button);
    supported.push(sessionMode);
  }
  return supported.length
    ? `Secure page, ${supported.join(' and ')} supported.`
    : 'Secure page, but no immersive mode on this device.';
}

setupXR().then((text) => { $('xr').textContent = text; });
drawPanel();
// A self-hosted server offers the export at data/latest.json. On GitHub Pages
// there is none, so the copy stored on this device (or the file picker) is used.
async function loadAutomatically() {
  $('data').textContent = 'Looking for your export…';
  try {
    const response = await fetch('./data/latest.json', { cache: 'no-cache' });
    if (response.ok) {
      const date = response.headers.get('Last-Modified');
      const note = date ? `From your server, file dated ${new Date(date).toLocaleString()}.` : 'From your server.';
      return await show(await response.blob(), true, note);
    }
  } catch {
    // Server not reachable: fall back to the stored copy.
  }
  const file = await loadExport().catch(() => null);
  if (file) return show(file, false);
  $('data').textContent = 'No export loaded.';
}

loadAutomatically();
