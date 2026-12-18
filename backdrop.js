// The sky behind everything: a soft nebula painted once at start-up, and stars in several
// sizes and colours. It turns slowly by itself and follows part of the way when the
// universe is turned, so there is a sense of depth. Nothing is downloaded.
import * as THREE from './vendor/three.module.js';

const hash3 = (x, y, z) => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
const smooth = (t) => t * t * (3 - 2 * t);
const lerp = (a, b, t) => a + (b - a) * t;
function noise(x, y, z) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = smooth(x - ix), fy = smooth(y - iy), fz = smooth(z - iz);
  const at = (a, b, c) => hash3(ix + a, iy + b, iz + c);
  return lerp(
    lerp(lerp(at(0, 0, 0), at(1, 0, 0), fx), lerp(at(0, 1, 0), at(1, 1, 0), fx), fy),
    lerp(lerp(at(0, 0, 1), at(1, 0, 1), fx), lerp(at(0, 1, 1), at(1, 1, 1), fx), fy),
    fz
  );
}
const fbm = (x, y, z) => {
  let sum = 0, amp = 0.5;
  for (let o = 0; o < 5; o++, amp /= 2, x *= 2, y *= 2, z *= 2) sum += amp * noise(x, y, z);
  return sum;
};

function nebulaTexture() {
  const w = 1024, h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d');
  const image = g.createImageData(w, h);
  for (let py = 0; py < h; py++) {
    const lat = (0.5 - (py + 0.5) / h) * Math.PI;
    for (let px = 0; px < w; px++) {
      const lon = ((px + 0.5) / w) * Math.PI * 2;
      // Position on the sphere, so the picture has no seam.
      const x = Math.cos(lat) * Math.cos(lon) * 2.2, y = Math.sin(lat) * 2.2, z = Math.cos(lat) * Math.sin(lon) * 2.2;
      const cloud = Math.max(0, fbm(x + 3, y, z) - 0.42) * 2.2;
      const dust = Math.max(0, fbm(x * 1.7, y * 1.7 + 9, z * 1.7) - 0.5) * 2;
      const hue = fbm(x * 0.6, y * 0.6, z * 0.6 + 5);
      const k = (py * w + px) * 4;
      // Deep blue to violet, with a little warm light in places.
      image.data[k] = Math.min(255, 4 + 48 * cloud * (0.4 + hue) + 28 * dust * hue);
      image.data[k + 1] = Math.min(255, 6 + 24 * cloud * (1.1 - hue));
      image.data[k + 2] = Math.min(255, 12 + 66 * cloud * (0.9 + 0.4 * (1 - hue)));
      image.data[k + 3] = 255;
    }
  }
  g.putImageData(image, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function stars(count, size, spread) {
  const position = new Float32Array(count * 3);
  const color = new Float32Array(count * 3);
  const c = new THREE.Color();
  const v = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    v.randomDirection().multiplyScalar(40 + Math.random() * 6);
    v.toArray(position, i * 3);
    // Mostly white, some blue and some amber.
    c.setHSL(Math.random() < 0.5 ? 0.6 : 0.09, Math.random() * spread, 0.65 + Math.random() * 0.3);
    c.multiplyScalar(0.45 + Math.random() * 0.55).toArray(color, i * 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(color, 3));
  return new THREE.Points(geometry, new THREE.PointsMaterial({ size, sizeAttenuation: false, vertexColors: true, depthWrite: false }));
}

export function createBackdrop() {
  const group = new THREE.Group();
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(50, 48, 24),
    new THREE.MeshBasicMaterial({ map: nebulaTexture(), side: THREE.BackSide, depthWrite: false, fog: false, transparent: true, opacity: 0.2 })
  );
  sky.renderOrder = -2;
  group.add(sky, stars(3200, 1.3, 0.35), stars(500, 2.4, 0.5), stars(40, 3.6, 0.5));
  // Keep the backdrop subtle so the knowledge cloud stands out.
  for (const points of group.children.slice(1)) points.material.transparent = true, points.material.opacity = 0.2;
  const turn = new THREE.Quaternion();
  const axis = new THREE.Vector3(0.2, 1, 0.1).normalize();
  const none = new THREE.Quaternion();
  // `universe` is the quaternion of the drawn universe; the sky follows a fifth of the way.
  group.follow = (universe, seconds) => {
    turn.setFromAxisAngle(axis, seconds * 0.006);
    group.quaternion.copy(none).slerp(universe ?? none, 0.2).multiply(turn);
  };
  return group;
}
