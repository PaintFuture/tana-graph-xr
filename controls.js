// Headset: trigger or pinch selects, hold and move drags, two hands zoom and turn, stick zooms and turns.
import * as THREE from './vendor/three.module.js';

const UP = new THREE.Vector3(0, 1, 0);

export function createControls({ renderer, scene, getUniverse, onSelect }) {
  const position = new THREE.Vector3();

  const hands = [0, 1].map((i) => {
    const controller = renderer.xr.getController(i);
    const beam = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -1.5)]),
      new THREE.LineBasicMaterial({ color: 0x8fa8ff, transparent: true, opacity: 0.5 })
    );
    controller.add(beam);
    scene.add(controller);
    const hand = { controller, connected: false, held: false, since: 0, travel: 0, last: new THREE.Vector3() };
    const start = () => {
      hand.held = true;
      hand.since = performance.now();
      hand.travel = 0;
      controller.getWorldPosition(hand.last);
    };
    controller.addEventListener('connected', () => { hand.connected = true; });
    controller.addEventListener('disconnected', () => { hand.connected = false; hand.held = false; });
    controller.addEventListener('selectstart', start);
    controller.addEventListener('squeezestart', start);
    controller.addEventListener('squeezeend', () => { hand.held = false; });
    controller.addEventListener('selectend', () => {
      hand.held = false;
      if (performance.now() - hand.since > 600 || hand.travel > 0.03) return;
      onSelect(rayOf(controller));
    });
    return hand;
  });

  // Scale and turn the universe about a fixed point in the room.
  function transform(universe, pivot, factor, yaw) {
    const next = THREE.MathUtils.clamp(universe.scale.x * factor, 0.2, 30);
    const applied = next / universe.scale.x;
    universe.position.sub(pivot).applyAxisAngle(UP, yaw).multiplyScalar(applied).add(pivot);
    universe.rotateOnWorldAxis(UP, yaw);
    universe.scale.setScalar(next);
  }

  const rayOf = (controller) => {
    const ray = new THREE.Ray();
    controller.getWorldPosition(ray.origin);
    ray.direction.set(0, 0, -1).applyQuaternion(controller.getWorldQuaternion(new THREE.Quaternion()));
    return ray;
  };

  function update(delta) {
    const universe = getUniverse();
    const session = renderer.xr.getSession();
    if (!universe || !session) return false;
    let moved = false;

    const held = hands.filter((h) => h.held);
    const before = held.map((h) => h.last.clone());
    held.forEach((h) => {
      h.controller.getWorldPosition(position);
      h.travel += position.distanceTo(h.last);
      h.last.copy(position);
    });
    const dragging = held.filter((h) => h.travel > 0.03);

    if (dragging.length === 2) {
      const [a, b] = held;
      const from = before[1].clone().sub(before[0]);
      const to = b.last.clone().sub(a.last);
      const middleBefore = before[0].clone().add(before[1]).multiplyScalar(0.5);
      const middle = a.last.clone().add(b.last).multiplyScalar(0.5);
      universe.position.add(middle.clone().sub(middleBefore));
      const yaw = Math.atan2(to.x, to.z) - Math.atan2(from.x, from.z);
      transform(universe, middle, to.length() / Math.max(from.length(), 0.01), Math.atan2(Math.sin(yaw), Math.cos(yaw)));
      moved = true;
    } else if (dragging.length === 1 && held.length === 1) {
      universe.position.addScaledVector(held[0].last.clone().sub(before[0]), 2);
      moved = true;
    }

    for (const source of session.inputSources) {
      const [, , x = 0, y = 0] = source.gamepad?.axes ?? [];
      if (Math.abs(x) < 0.2 && Math.abs(y) < 0.2) continue;
      const camera = renderer.xr.getCamera();
      const ahead = camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(0.8).add(camera.getWorldPosition(new THREE.Vector3()));
      transform(universe, ahead, Math.abs(y) > 0.2 ? Math.exp(-y * delta * 1.4) : 1, Math.abs(x) > 0.2 ? x * delta * 1.2 : 0);
      moved = true;
    }
    return moved;
  }

  // The ray of the hand used last, for showing what it points at.
  update.pointer = () => {
    const active = hands.filter((h) => h.connected && !h.held).sort((a, b) => b.since - a.since)[0];
    return active ? rayOf(active.controller) : null;
  };
  return update;
}
