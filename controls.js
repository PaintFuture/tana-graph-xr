// Headset: trigger or pinch selects, hold and move drags, two hands zoom and turn.
// Left stick: left/right strafe, forward/back closer or further. Right stick: left/right orbit, up/down view from above or below.
// Both triggers together (or both grips) is a chord: onChord('trigger' | 'grip'). Pressing a stick calls onStick.
// Sticks move around the focus (the selected star) when there is one.
import * as THREE from './vendor/three.module.js';

const UP = new THREE.Vector3(0, 1, 0);

// A flashlight: a few thin nested cones of light and a glow where it lands.
function flashlight() {
  const group = new THREE.Group();
  const material = (strength) => new THREE.ShaderMaterial({
    uniforms: { strength: { value: strength }, power: { value: 1 } },
    vertexShader: 'varying float along; void main() { along = -position.z; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `varying float along; uniform float strength; uniform float power;
      void main() { float a = strength * power * smoothstep(0.0, 0.08, along) * (1.0 - smoothstep(0.35, 1.0, along) * 0.9);
        gl_FragColor = vec4(vec3(0.62, 0.78, 1.0) * a, a); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
  const cones = [[0.045, 0.1], [0.028, 0.14], [0.014, 0.22]].map(([angle, strength]) => {
    const geometry = new THREE.ConeGeometry(1, 1, 24, 1, true).rotateX(Math.PI / 2).translate(0, 0, -0.5);
    const cone = new THREE.Mesh(geometry, material(strength));
    cone.userData.angle = angle;
    cone.frustumCulled = false;
    group.add(cone);
    return cone;
  });
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const g = canvas.getContext('2d');
  const fill = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  fill.addColorStop(0, 'rgba(255,255,255,1)');
  fill.addColorStop(0.3, 'rgba(190,215,255,0.4)');
  fill.addColorStop(1, 'rgba(190,215,255,0)');
  g.fillStyle = fill;
  g.fillRect(0, 0, 64, 64);
  const spot = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(canvas), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 }));
  group.add(spot);
  // Shape it for a given length; `landed` is how strongly the glow shows at the end.
  group.shape = (length, power, landed) => {
    for (const cone of cones) {
      const r = Math.tan(cone.userData.angle) * length;
      cone.scale.set(r, r, length);
      cone.material.uniforms.power.value = power;
    }
    spot.position.z = -length;
    spot.scale.setScalar(0.035 + 0.02 * power);
    spot.material.opacity = landed * 0.9;
  };
  return group;
}

export function createControls({ renderer, scene, getUniverse, onSelect, getPivot, onChord, onStick, aim }) {
  const position = new THREE.Vector3();
  const stickDown = new Set();
  let tilt = 0; // how far the view has been tipped by the stick, kept below the poles

  const hands = [0, 1].map((i) => {
    const controller = renderer.xr.getController(i);
    const beam = flashlight();
    controller.add(beam);
    scene.add(controller);
    const hand = { controller, beam, length: 1.5, reach: 1.5, landed: 0, checked: 0, connected: false, held: false, since: 0, travel: 0, last: new THREE.Vector3(), kind: '', chord: false, stick: false };
    const start = (kind) => () => {
      // The other hand already holding the same button: this is a chord, not two separate presses.
      const other = hands.find((h) => h !== hand);
      hand.chord = !!other?.held && other.kind === kind;
      if (hand.chord) other.chord = true;
      hand.kind = kind;
      hand.held = true;
      hand.since = performance.now();
      hand.travel = 0;
      controller.getWorldPosition(hand.last);
    };
    controller.addEventListener('connected', () => { hand.connected = true; });
    beam.visible = false;
    controller.addEventListener('disconnected', () => { hand.connected = false; hand.held = false; hand.beam.visible = false; });
    controller.addEventListener('selectstart', start('trigger'));
    controller.addEventListener('squeezestart', start('grip'));
    const quick = () => performance.now() - hand.since <= 700 && hand.travel <= 0.03;
    // Fires once, when the first of the two hands lets go, if neither moved much.
    const release = (kind) => () => {
      hand.held = false;
      const other = hands.find((h) => h !== hand);
      if (hand.chord && hand.kind === kind) {
        hand.chord = false;
        if (other.chord && quick() && other.travel <= 0.03) onChord?.(kind);
        other.chord = other.held ? other.chord : false;
        return;
      }
      if (kind === 'trigger' && quick()) onSelect(rayOf(controller));
    };
    controller.addEventListener('squeezeend', release('grip'));
    controller.addEventListener('selectend', release('trigger'));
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

  // Turn the universe about a point, left/right about the vertical, up/down about the viewer's right-hand axis.
  function orbit(universe, pivot, yaw, pitch) {
    const step = THREE.MathUtils.clamp(tilt + pitch, -1.3, 1.3) - tilt;
    tilt += step;
    universe.position.sub(pivot);
    if (yaw) {
      universe.position.applyAxisAngle(UP, yaw);
      universe.rotateOnWorldAxis(UP, yaw);
    }
    if (step) {
      const ahead = renderer.xr.getCamera().getWorldDirection(new THREE.Vector3()).setY(0).normalize();
      const right = new THREE.Vector3(-ahead.z, 0, ahead.x);
      universe.position.applyAxisAngle(right, step);
      universe.rotateOnWorldAxis(right, step);
    }
    universe.position.add(pivot);
  }

  const rayOf = (controller) => {
    const ray = new THREE.Ray();
    controller.getWorldPosition(ray.origin);
    ray.direction.set(0, 0, -1).applyQuaternion(controller.getWorldQuaternion(new THREE.Quaternion()));
    return ray;
  };

  // Each hand's light reaches as far as the star it points at, and ends in a glow there.
  function shine(delta) {
    const time = performance.now();
    for (const h of hands) {
      h.beam.visible = h.connected;
      if (!h.connected) continue;
      if (time - h.checked > 60) {
        h.checked = time;
        const distance = aim?.(rayOf(h.controller));
        h.reach = distance > 0 ? distance : 1.6;
        h.hit = distance > 0;
      }
      const k = 1 - Math.exp(-delta * 14);
      h.length += (h.reach - h.length) * k;
      h.landed += ((h.hit ? 1 : 0) - h.landed) * k;
      h.beam.shape(h.length, h.held ? 1.6 : 1, h.landed);
    }
  }

  // The lights as world-space rays, for lighting up the stars they pass.
  update.lights = () => hands.map((h) => (h.connected ? { ray: rayOf(h.controller), power: h.held ? 1 : 0.8 } : null));

  function update(delta) {
    const universe = getUniverse();
    const session = renderer.xr.getSession();
    if (!universe || !session) return false;
    shine(delta);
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
      const pressed = !!source.gamepad?.buttons?.[3]?.pressed;
      if (pressed && !stickDown.has(source)) onStick?.();
      pressed ? stickDown.add(source) : stickDown.delete(source);
      const [, , x = 0, y = 0] = source.gamepad?.axes ?? [];
      const dx = Math.abs(x) > 0.2 ? x : 0, dy = Math.abs(y) > 0.2 ? y : 0;
      if (!dx && !dy) continue;
      const camera = renderer.xr.getCamera();
      const pivot = getPivot?.() ?? camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(0.8).add(camera.getWorldPosition(new THREE.Vector3()));
      if (source.handedness === 'right') {
        orbit(universe, pivot, -dx * delta * 1.2, -dy * delta * 0.9);
      } else {
        if (dx) {
          // Strafe: push right, the view slides right, so the universe shifts left.
          const ahead = renderer.xr.getCamera().getWorldDirection(new THREE.Vector3()).setY(0).normalize();
          const right = new THREE.Vector3(-ahead.z, 0, ahead.x);
          universe.position.addScaledVector(right, -dx * delta * 2.2);
        }
        if (dy) transform(universe, pivot, Math.exp(-dy * delta * 1.4), 0);
      }
      moved = true;
    }
    return moved;
  }

  update.resetTilt = () => { tilt = 0; };

  // The ray of the hand used last, for showing what it points at.
  update.pointer = () => {
    const active = hands.filter((h) => h.connected && !h.held).sort((a, b) => b.since - a.since)[0];
    return active ? rayOf(active.controller) : null;
  };
  return update;
}
