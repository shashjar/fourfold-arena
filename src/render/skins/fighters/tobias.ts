// Tobias Grote, "the Carillon": how his kit looks and sounds.
//
// Sound made visible. Everything he throws is a ring: thick bronze bands that leave his palms small and widen to
// the real cone or radius of the move, a slate-blue haze of pressure inside them, parchment-white where they land.
// Nothing is thin or quick (that is Miri); his air is round, heavy and slow to fade, and every stroke is a bell:
// hand-bell for the small things, tenor bell for the heavy ones, the great bell for the ultimate.
// The moment someone is thrown gets its own beat (`shove`): a ring bursting on the body, streaks along the throw,
// dust torn off the ground under them and a wake that follows them through the air.

import * as THREE from 'three';
import type { LoopHandle } from '../../../audio';
import { v3, type Vec3 } from '../../../core/math';
import { HitFlag, type Fighter, type HitResult, type Projectile, type RemoveReason, type Zone } from '../../../sim/types';
import { Surface } from '../../../world/api';
import { RENDER_ORDER } from '../../shared';
import type {
  Curve, EffectParams, LightHandle, MeshEffectDef, MeshEffectHandle, ParticleDef, ParticleEmitter, ParticleOverrides, ParticlePreset,
  RibbonDef, RibbonHandle, Vfx,
} from '../../vfx';
import { skinAction, skinCue, skinHit, skinProjectile, skinZone, type ActionView, type EntityView, type FxCtx } from '../api';
import { UP, copyV, eyeDistance, fitToEye, flashAt, flatDir, puff, rand01, ring, setV, sfx, sfxLoop, stamp, surfaceDust, unit } from '../util';

// ---------------------------------------------------------------------------
// Palette, sizes
// ---------------------------------------------------------------------------

const BRONZE = 0xc98b2b;
/** Bronze where the light catches it. */
const GOLD = 0xf3c773;
const SLATE = 0x3d5a80;
/** The pressure haze where it is thin enough to see through. */
const HUSH = 0x8fabd0;
const PARCH = 0xede6d6;

/** Clapper's cone is 25° either side of his aim, Toll's 29°. */
const TAN_CLAP = Math.tan(0.44);
const TAN_TOLL = Math.tan(0.5);
/** Standing Wave covers 70° either side of where he faces. */
const WAVE_HALF = 1.22;
const FWD: Readonly<Vec3> = Object.freeze({ x: 0, y: 0, z: -1 });
const LEFT: readonly (-1 | 1)[] = [-1];
const RIGHT: readonly (-1 | 1)[] = [1];
const BOTH: readonly (-1 | 1)[] = [-1, 1];

const tA: Vec3 = v3();
const tB: Vec3 = v3();
const tC: Vec3 = v3();
const tD: Vec3 = v3();
const tE: Vec3 = v3();

// ---------------------------------------------------------------------------
// Geometry: bands, arcs and the bell (built once, shared by every effect)
// ---------------------------------------------------------------------------

function build(pos: number[], nrm: number[], uv: number[], mask: number[], idx: number[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nrm), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uv), 2));
  g.setAttribute('aMask', new THREE.BufferAttribute(new Float32Array(mask), 1));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

function grid(columns: number, rows: number, idx: number[]): void {
  const n = rows + 1;
  for (let i = 0; i < columns; i++) for (let r = 0; r < rows; r++) {
    const a = i * n + r, b = a + 1, c = a + n, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
}

/** A band is solid through its middle and soft at both edges. */
const BAND: readonly number[] = [0, 0.75, 1, 1, 0.75, 0];

/**
 * A flat band of outer radius 1 and inner radius `inner`, spanning `half` radians either side of its middle
 * (PI = a closed ring). 'xy': it stands up, facing +Z, with its middle at the top. 'xz': it lies on the ground with its
 * middle toward +Z. `pointed` > 0 narrows that fraction of each end to a point. uv.x runs along the arc.
 */
function arcBand(half: number, inner: number, plane: 'xy' | 'xz', pointed: number, segments: number): THREE.BufferGeometry {
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], mask: number[] = [], idx: number[] = [];
  const rows = BAND.length - 1;
  const mid = (1 + inner) / 2, w = (1 - inner) / 2;
  for (let i = 0; i <= segments; i++) {
    const s = i / segments;
    const th = (s * 2 - 1) * half;
    const env = pointed > 0 ? Math.sin(Math.min(1, Math.min(s, 1 - s) / pointed) * Math.PI * 0.5) : 1;
    for (let r = 0; r <= rows; r++) {
      const v = r / rows;
      const rad = mid + (v * 2 - 1) * w * (0.2 + 0.8 * env);
      const x = Math.sin(th) * rad, c = Math.cos(th) * rad;
      if (plane === 'xy') { pos.push(x, c, 0); nrm.push(0, 0, 1); } else { pos.push(x, 0, c); nrm.push(0, 1, 0); }
      uv.push(s, v);
      mask.push(BAND[r] * env);
    }
  }
  grid(segments, rows, idx);
  return build(pos, nrm, uv, mask, idx);
}

/**
 * A round bar bent into an arc of radius 1 in the XY plane (its axis is +Z, its middle at the top), `minor` thick,
 * spanning `half` radians either side of the middle (PI = a closed ring). Unlike a flat band it has a side: a ring
 * flying away from you and a ring flying past you are both plainly rings. uv.x runs along the arc, uv.y round the bar.
 */
function torusArc(half: number, minor: number, pointed: number, segments: number, radial: number): THREE.BufferGeometry {
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], mask: number[] = [], idx: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const s = i / segments;
    const th = (s * 2 - 1) * half;
    const env = pointed > 0 ? Math.sin(Math.min(1, Math.min(s, 1 - s) / pointed) * Math.PI * 0.5) : 1;
    const sx = Math.sin(th), sy = Math.cos(th);
    const m = minor * (0.12 + 0.88 * env);
    for (let j = 0; j <= radial; j++) {
      const phi = (j / radial) * Math.PI * 2;
      const cr = Math.cos(phi), cz = Math.sin(phi);
      pos.push(sx * (1 + m * cr), sy * (1 + m * cr), m * cz);
      nrm.push(sx * cr, sy * cr, cz);
      uv.push(s, j / radial);
      mask.push(env);
    }
  }
  grid(segments, radial, idx);
  return build(pos, nrm, uv, mask, idx);
}

/** A standing sheet of radius 1 and height 1 round the Y axis, `half` radians either side of +Z. It thins toward its top and ends. */
function arcWall(half: number, segments: number): THREE.BufferGeometry {
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], mask: number[] = [], idx: number[] = [];
  const rows = 4;
  for (let i = 0; i <= segments; i++) {
    const s = i / segments;
    const th = (s * 2 - 1) * half;
    const env = Math.sin(Math.min(1, Math.min(s, 1 - s) / 0.15) * Math.PI * 0.5);
    for (let r = 0; r <= rows; r++) {
      const v = r / rows;
      pos.push(Math.sin(th), v, Math.cos(th));
      nrm.push(Math.sin(th), 0, Math.cos(th));
      uv.push(s, v);
      mask.push(env * (1 - v * v));
    }
  }
  grid(segments, rows, idx);
  return build(pos, nrm, uv, mask, idx);
}

/** Bell profile, lip to crown: [height, radius] for a lip of radius 1. */
const BELL_PROFILE: readonly (readonly [number, number])[] = [
  [0, 1], [0.06, 0.94], [0.2, 0.79], [0.45, 0.64], [0.74, 0.54], [0.96, 0.48], [1.09, 0.39], [1.17, 0.22], [1.2, 0],
];
const BELL_HEIGHT = 1.2;
/** Height and radius of the bell at `t` (0 lip … 1 crown), smoothly through the profile points. */
function bellAt(t: number, out: [number, number]): [number, number] {
  const n = BELL_PROFILE.length - 1;
  const f = Math.min(Math.max(t, 0), 1) * n;
  const i = Math.min(n - 1, Math.floor(f)), u = f - i;
  const p0 = BELL_PROFILE[Math.max(0, i - 1)], p1 = BELL_PROFILE[i], p2 = BELL_PROFILE[i + 1], p3 = BELL_PROFILE[Math.min(n, i + 2)];
  for (let k = 0; k < 2; k++) {
    out[k] = 0.5 * (2 * p1[k] + (p2[k] - p0[k]) * u + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * u * u + (3 * p1[k] - p0[k] - 3 * p2[k] + p3[k]) * u * u * u);
  }
  if (out[1] < 0) out[1] = 0;
  return out;
}
/** A bell standing on its lip: lip of radius 1 in the XY plane, crown at z = 1.2. uv.x runs round it, uv.y from lip to crown. */
function bellGeometry(radial: number, rings: number): THREE.BufferGeometry {
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], mask: number[] = [], idx: number[] = [];
  const a: [number, number] = [0, 0], b: [number, number] = [0, 0], c: [number, number] = [0, 0];
  for (let i = 0; i <= radial; i++) {
    const ang = (i / radial) * Math.PI * 2;
    const cs = Math.cos(ang), sn = Math.sin(ang);
    for (let j = 0; j <= rings; j++) {
      const t = j / rings;
      bellAt(t, a); bellAt(t - 0.01, b); bellAt(t + 0.01, c);
      // profile tangent (dz, dr) → outward normal (dz, -dr) in (radius, height)
      let nr = c[0] - b[0], nz = -(c[1] - b[1]);
      const l = Math.hypot(nr, nz) || 1;
      nr /= l; nz /= l;
      pos.push(cs * a[1], sn * a[1], a[0]);
      nrm.push(cs * nr, sn * nr, nz);
      uv.push(i / radial, t);
      mask.push(1);
    }
  }
  grid(radial, rings, idx);
  return build(pos, nrm, uv, mask, idx);
}

/** Rings in the air are round bars; rings on the ground are flat bands. */
const RING_THICK = torusArc(Math.PI, 0.085, 0, 56, 10);
const RING_THIN = torusArc(Math.PI, 0.045, 0, 56, 8);
const RING_WIRE = torusArc(Math.PI, 0.02, 0, 56, 6);
const HALF_THICK = torusArc(1.85, 0.085, 0.22, 40, 10);
const HALF_THIN = torusArc(1.85, 0.05, 0.22, 40, 8);
const FLAT_THICK = arcBand(Math.PI, 0.78, 'xy', 0, 64);
const FLAT_THIN = arcBand(Math.PI, 0.9, 'xy', 0, 64);
/** For rings many metres across, where a tenth of the radius would be a road. */
const FLAT_WIRE = arcBand(Math.PI, 0.962, 'xy', 0, 72);
const WAVE_BAND = arcBand(WAVE_HALF, 0.84, 'xz', 0.22, 36);
const WAVE_WALL = arcWall(WAVE_HALF, 36);
const BELL = bellGeometry(44, 26);

// ---------------------------------------------------------------------------
// Looks
// ---------------------------------------------------------------------------

/** Cast bronze: a solid bar that takes the sun, dark in the troughs of the noise, a gold line where it tears. */
const M_BRONZE: EffectParams = {
  color: BRONZE, intensity: 1.2, opaque: 0.88, lit: 0.4, gloss: 0.3, tile: [9, 1], scroll: [0.3, 0], softness: 0.14, heat: 2.4, heatBias: 0.15,
  edgeColor: GOLD, edgeWidth: 1.5,
};
/** The same bronze laid flat on the ground. */
const M_BRONZE_FLAT: EffectParams = {
  color: BRONZE, intensity: 1.7, opaque: 0.75, tile: [12, 1], scroll: [0.2, 0], softness: 0.16, heat: 2.4, heatBias: 0.25, edgeColor: GOLD, edgeWidth: 1.5,
};
/** The quieter rings that follow a stroke: the after-ring. */
const M_AFTER: EffectParams = { color: 0xd9a443, intensity: 1.2, opaque: 0.7, lit: 0.3, tile: [12, 1], scroll: [-0.4, 0], softness: 0.3, heat: 2, heatBias: 0.25 };
const M_WHITE: EffectParams = { color: PARCH, intensity: 1.5, opaque: 0.3, tile: [12, 1], scroll: [0, 0], softness: 0.35, heat: 2, heatBias: 0.4 };
/** Slate-blue pressure inside a ring: a lens of thick air. */
const M_HAZE: EffectParams = { color: 0x5b7fb5, intensity: 1.1, alpha: 0.6, opaque: 0.75, tile: [3, 2], scroll: [0.1, 0.5], softness: 0.7, heat: 1.4, heatBias: 0.35 };
/** The cone of pushed air seen from outside (from the apex, where he stands, it all but vanishes). */
const M_CONE: EffectParams = {
  color: 0x7f9fcf, intensity: 1, alpha: 0.5, opaque: 0.6, fresnel: 0.4, tile: [6, 1], scroll: [0, -2.6], softness: 0.5, maskPower: 0.5, heat: 1.5, heatBias: 0.3,
};
const M_SHELL: EffectParams = { color: HUSH, intensity: 1.2, alpha: 0.6, opaque: 0.3, rim: 2.2, tile: [5, 3], scroll: [0.2, 0.1], softness: 0.5, heat: 2, heatBias: 0.4 };
/** The hush dome seen from outside: taut, faintly ribbed from crown to rim like a drum skin. */
const M_DOME: EffectParams = {
  color: HUSH, intensity: 0.95, alpha: 0.62, opaque: 0.5, rim: 0.9, tile: [20, 1], scroll: [0.01, 0.03], softness: 0.8, erode: -0.2, heat: 1.2, heatBias: 0.3,
  side: 'front',
};
const M_HOOP: EffectParams = { color: HUSH, intensity: 1.3, alpha: 0.6, opaque: 0.3, tile: [16, 1], scroll: [0.05, 0], softness: 0.4, heat: 2, heatBias: 0.35 };
const M_WAVE: EffectParams = { color: BRONZE, intensity: 1.9, alpha: 0.85, opaque: 0.4, tile: [5, 1], scroll: [0.12, 0], softness: 0.25, heat: 2.2, heatBias: 0.25, edgeColor: GOLD, edgeWidth: 1.2 };
const M_WAVE_WALL: EffectParams = { color: HUSH, intensity: 1.1, alpha: 0.3, opaque: 0.25, tile: [3, 4], scroll: [0, 0.35], softness: 0.35, heat: 1.6, heatBias: 0.3 };
/** The ghost of a bell: only where you see its surface edge-on. */
const M_BELL: EffectParams = {
  color: BRONZE, intensity: 2, alpha: 0.9, opaque: 0.3, rim: 1.15, tile: [12, 2], scroll: [0.02, 0.12], softness: 0.5, erode: -0.1, heat: 2, heatBias: 0.3,
  edgeColor: GOLD, edgeWidth: 1.5,
};
const M_VAPOUR: EffectParams = {
  color: PARCH, intensity: 1.15, alpha: 0.55, opaque: 0.5, tile: [7, 1], scroll: [0, -3.2], softness: 0.35, maskPower: 0.55, heat: 1.4, heatBias: 0.45, lit: 0.4,
};
const M_ORB_CORE: EffectParams = { color: SLATE, intensity: 1.5, alpha: 0.75, opaque: 0.5, fresnel: 0.9, tile: [2, 2], scroll: [0.3, 0.2], softness: 0.6, heat: 1.6, heatBias: 0.35 };

interface Look { material: EffectParams; scale: Curve; erode?: Curve; alpha?: Curve; glow?: Curve }

/** A ring that leaves the hands small and reaches full size at the end of its run. */
const L_TRAVEL: Look = { material: M_BRONZE, scale: [0.05, 1], erode: [0, 0, 0.05, 0.3, 0.9], alpha: [1, 1, 1, 0.75, 0] };
const L_TRAVEL_AFTER: Look = { material: M_AFTER, scale: [0.05, 1], erode: [0.05, 0.1, 0.3, 0.8], alpha: [0.8, 0.7, 0.4, 0] };
const L_TRAVEL_WHITE: Look = { material: M_WHITE, scale: [0.05, 1], erode: [0, 0.2, 0.85], alpha: [0.7, 0.4, 0] };
const L_TRAVEL_HAZE: Look = { material: M_HAZE, scale: [0.05, 1], alpha: [0.2, 1, 0.7, 0.3, 0] };
/** The same lens for the one who threw it, who has to see through it. */
const L_TRAVEL_HAZE_OWN: Look = { material: M_HAZE, scale: [0.05, 1], alpha: [0.1, 0.45, 0.3, 0.12, 0] };
const L_CONE: Look = { material: M_CONE, scale: [0.25, 1, 'outCubic'], erode: [0, 0.15, 0.5, 0.95], alpha: [1, 0.7, 0.3, 0] };
/** A ring that bursts outward from where it stands. */
const L_BURST: Look = { material: M_BRONZE, scale: [0.12, 1, 'outCubic'], erode: [0, 0, 0.12, 0.4, 0.9], alpha: [1, 1, 0.9, 0.6, 0] };
const L_BURST_AFTER: Look = { material: M_AFTER, scale: [0.12, 1, 'outCubic'], erode: [0.05, 0.15, 0.4, 0.85], alpha: [0.8, 0.7, 0.4, 0] };
const L_BURST_WHITE: Look = { material: M_WHITE, scale: [0.1, 1, 'outExpo'], erode: [0, 0.3, 0.9], alpha: [0.9, 0.5, 0] };
const L_GROUND: Look = { material: M_BRONZE_FLAT, scale: [0.12, 1, 'outCubic'], erode: [0, 0, 0.12, 0.4, 0.9], alpha: [1, 1, 0.9, 0.6, 0] };
const L_SHELL: Look = { material: M_SHELL, scale: [0.2, 1, 'outCubic'], alpha: [1, 0.8, 0.4, 0] };
const L_HELD: Look = { material: M_BRONZE, scale: 1 };
const L_HELD_CORE: Look = { material: M_ORB_CORE, scale: 1 };
const L_DOME: Look = { material: M_DOME, scale: [1.14, 1, 'outBack'], alpha: [0, 1] };
const L_HOOP: Look = { material: M_HOOP, scale: [1.14, 1, 'outBack'], alpha: [0, 1] };
const L_LIP: Look = { material: M_BRONZE_FLAT, scale: [1.14, 1, 'outBack'], alpha: [0, 1] };
const L_WAVE: Look = { material: M_WAVE, scale: 1, alpha: [0, 1] };
const L_WAVE_WALL: Look = { material: M_WAVE_WALL, scale: 1, alpha: [0, 1] };
const L_BELL_RISE: Look = { material: M_BELL, scale: [1.08, 1, 'outCubic'], erode: [0.75, 0.45, 0.2, 0, -0.1], alpha: [0, 0.35, 0.65, 0.9, 1], glow: [0.6, 0.8, 1, 1.3] };
const L_BELL_STRUCK: Look = { material: M_BELL, scale: [1, 1.07, 0.98, 1.04, 1, 1.02, 1.01], erode: [-0.1, -0.1, 0.1, 0.45, 0.95], alpha: [1, 1, 0.8, 0.5, 0], glow: [2.6, 1.6, 1.1, 1, 1] };
const L_HOOP_RISE: Look = { material: M_AFTER, scale: [1.06, 1, 'outCubic'], erode: [0.6, 0.2, 0.05, 0.05], alpha: [0, 0.6, 1, 1] };
const L_SHIELD: Look = { material: M_BELL, scale: [1.3, 1, 'outBack'], erode: [0.3, 0, 0, 0.3, 0.9], alpha: [0, 1, 0.8, 0.5, 0], glow: [1.6, 1, 1] };
const L_HANDBELL: Look = { material: { ...M_BELL, rim: 0, alpha: 1, opaque: 0.8, intensity: 1.7 }, scale: [0.4, 1, 'outBack'], erode: [-0.1, -0.1, -0.1, 0.9], alpha: 1 };
const L_VAPOUR: Look = { material: M_VAPOUR, scale: [0.3, 1, 'outCubic'], alpha: [0, 1] };

const sPos: Vec3 = v3();
const sDir: Vec3 = v3(0, 1, 0);
const sVel: Vec3 = v3();
const sShape: Vec3 = v3(1, 1, 1);
const meshDef: MeshEffectDef = { geometry: RING_THICK, material: M_BRONZE, position: sPos, direction: sDir, velocity: sVel, shape: sShape, life: 1 };

/**
 * One pooled mesh of a look: placed at `pos`, its +Z aimed along `dir`, `size` metres at full scale, living `life`
 * seconds (Infinity: until stopped) after `delay`, flying along `dir` at `speed`. `deep` stretches it along its axis.
 */
function cast(
  vfx: Vfx, geometry: THREE.BufferGeometry, look: Look, pos: Vec3, dir: Readonly<Vec3>, size: number, life: number,
  delay = 0, speed = 0, deep = 1, spin = 0,
): MeshEffectHandle {
  meshDef.geometry = geometry;
  meshDef.material = look.material;
  meshDef.scale = look.scale;
  meshDef.erode = look.erode;
  meshDef.alpha = look.alpha;
  meshDef.glow = look.glow;
  copyV(sPos, pos);
  setV(sDir, dir.x, dir.y, dir.z);
  setV(sVel, dir.x * speed, dir.y * speed, dir.z * speed);
  setV(sShape, size, size, size * deep);
  meshDef.life = life;
  meshDef.delay = delay;
  meshDef.spin = spin;
  meshDef.intro = life === Infinity ? 0.25 : undefined;
  return vfx.meshEffect(meshDef);
}

// ---------------------------------------------------------------------------
// Dust, grass and streaks: what the air moves
// ---------------------------------------------------------------------------

/** Dust dragged along the ground by a passing ring (tinted to the ground it comes from). */
const SWEPT_DUST: ParticleDef = {
  shape: 'smoke', count: 5, dir: UP, spread: 1, speed: [0.5, 1.8], life: [0.7, 1.3], jitter: { x: 0.6, y: 0.08, z: 0.6 },
  size: [0.45, 0.85], sizeEnd: 2.3, sizeCurve: 0.5, drag: 2.6, gravity: -0.03, spin: [0.2, 0.8], inherit: 1,
  color: 0xffffff, colorEnd: 0xd8d0c4, alpha: 0.5, opaque: 1, lit: 1, fadeIn: 0.08, fadeOut: 0.6,
};
/** Blades of grass and scraps torn loose and thrown the way the air went. */
const TORN_GRASS: ParticleDef = {
  shape: 'leaf', count: 5, dir: UP, spread: 0.9, speed: [2, 5], life: [0.8, 1.5], jitter: { x: 0.6, y: 0.05, z: 0.6 },
  size: [0.07, 0.13], drag: 1.5, gravity: 0.55, turbulence: 0.4, turbulenceFreq: 1.2, spin: [3, 8], inherit: 0.8,
  color: 0x86a850, colorEnd: 0x6f8f3c, opaque: 1, lit: 1, fadeIn: 0.03, fadeOut: 0.25, variance: 0.35,
};
/** Bronze motes pulled up in a column: the lift of a bell stroke. */
const LIFT_MOTES: ParticleDef = {
  shape: 'spark', count: 16, dir: UP, spread: 0.12, speed: [5, 11], life: [0.35, 0.7], jitter: { x: 1, y: 0.2, z: 1 },
  size: [0.05, 0.08], stretch: 0.09, drag: 1.4, color: GOLD, colorEnd: BRONZE, intensity: 2.6, intensityEnd: 1, alpha: 0.85, fadeIn: 0.1, fadeOut: 0.5,
};
/** Short pale streaks shed behind a body in flight. */
const WAKE_WISP: ParticleDef = {
  shape: 'spark', rate: 36, spread: Math.PI, speed: [0.3, 1.4], life: [0.25, 0.5], jitter: 0.35, size: [0.05, 0.08], stretch: 0.1, drag: 2,
  inherit: 0.35, color: PARCH, colorEnd: HUSH, intensity: 1.5, alpha: 0.7, fadeIn: 0.1, fadeOut: 0.6,
};
/** Slow motes sinking inside the hush dome. */
const HUSH_MOTES: ParticleDef = {
  shape: 'soft', rate: 9, dir: { x: 0, y: -1, z: 0 }, spread: 0.5, speed: [0.15, 0.4], life: [1.6, 2.6], size: [0.05, 0.09], sizeEnd: 0.4,
  drag: 0.4, turbulence: 0.2, turbulenceFreq: 0.5, color: HUSH, colorEnd: SLATE, intensity: 1.6, intensityEnd: 0.6, alpha: 0.7, fadeIn: 0.25, fadeOut: 0.5,
};
/** Wind rushing past the eye of someone running flat out. */
const RUSH_STREAK: ParticleDef = {
  shape: 'spark', rate: 60, spread: 0.06, speed: [16, 24], life: [0.16, 0.3], size: [0.035, 0.06], stretch: 0.09,
  color: 0xffffff, colorEnd: PARCH, intensity: 1.4, alpha: 0.6, fadeIn: 0.2, fadeOut: 0.5,
};

const ov: ParticleOverrides = {};
/** A burst with a start delay and a push (the shared `puff` has neither delay nor a reusable position). */
function burst(
  fx: FxCtx, def: ParticleDef | ParticlePreset, pos: Vec3, scale: number, tint: number | undefined, count: number, delay: number,
  velocity?: Vec3, dir?: Readonly<Vec3>,
): void {
  ov.scale = scale;
  ov.tint = tint;
  ov.countScale = count * fx.vfx.detailAt(pos);
  ov.delay = delay;
  ov.velocity = velocity;
  ov.dir = dir;
  fx.vfx.burst(def, pos, ov);
}

const grassy = (s: Surface): boolean => s === Surface.Grass || s === Surface.Reeds || s === Surface.Moss;

/**
 * The ground under a ring as it runs down its cone: dust dragged along both edges (and the middle for the big ones),
 * grass torn loose, each puff timed to the moment the ring passes over it.
 */
function sweepGround(fx: FxCtx, from: Vec3, dir: Vec3, reach: number, speed: number, tanHalf: number, power: number, steps: number): void {
  const f = flatDir(dir, tD);
  const low = fx.quality === 'low';
  const push = setV(tE, f.x * (2.5 + 5 * power), 0.4 + power, f.z * (2.5 + 5 * power));
  for (let i = 1; i <= steps; i++) {
    const d = (reach * i) / (steps + 0.4);
    for (let side = -1; side <= 1; side++) {
      if (side === 0 && power < 0.6) continue;
      const w = side * d * tanHalf * 0.8;
      const x = from.x + f.x * d - f.z * w, z = from.z + f.z * d + f.x * w;
      const y = fx.ground(x, z);
      // nothing to drag when the ring is high above the ground (or the ground has dropped away under it)
      if (Math.abs(from.y + dir.y * d - y) > 3 + d * tanHalf) continue;
      const surface = fx.sim.world.surfaceAt(x, z);
      setV(tC, x, y + 0.12, z);
      burst(fx, SWEPT_DUST, tC, 0.7 + 0.7 * power, surfaceDust(surface), 0.7 + 0.6 * power, d / speed, push);
      if (!low && grassy(surface)) burst(fx, TORN_GRASS, tC, 1, undefined, 0.5 + power, d / speed, push);
    }
  }
}

const streakDef: RibbonDef = {
  mode: 'strip', width: 0.14, life: 0.24, hold: 0.05, wipe: 0.08, color: PARCH, coreColor: 0xffffff, intensity: 1.7, alpha: 0.9, opaque: 0.15,
  taper: 'both', core: 0.25, edgePower: 2, erode: [0, 1], softness: 0.14, noiseTile: [0.6, 1], noiseSpeed: 2,
};
/** A straight line of air drawn from `a` along `dir` for `length` metres. */
function streak(vfx: Vfx, a: Vec3, dir: Vec3, length: number, width: number, color: number): void {
  streakDef.width = width;
  streakDef.color = color;
  const r = vfx.ribbon(streakDef);
  for (let i = 0; i <= 4; i++) r.push(setV(tC, a.x + dir.x * length * i * 0.25, a.y + dir.y * length * i * 0.25, a.z + dir.z * length * i * 0.25));
}

// ---------------------------------------------------------------------------
// Following a moving body from a cue or a hit
// ---------------------------------------------------------------------------

const wakeDef: RibbonDef = {
  width: 0.9, life: 0.45, color: HUSH, coreColor: PARCH, intensity: 1.2, alpha: 0.55, opaque: 0.3, core: 0.2, edgePower: 1.2,
  erode: [0.1, 1], softness: 0.35, noiseTile: [0.35, 0.6], noiseSpeed: 1.5, minStep: 0.25,
};

/**
 * Hit and cue skins are called once and never again, but the wake of someone he has thrown has to stay on them
 * while they fly. The effects library asks whatever an emitter follows for its position once a frame, so that
 * question is used as the tick: this object answers with the body's chest and feeds the ribbon as it does.
 * Everything it owns ends by itself if the emitter is ever recycled.
 */
class Wake extends THREE.Object3D {
  busy = false;
  private fx: FxCtx | null = null;
  private em: ParticleEmitter | null = null;
  private trail: RibbonHandle | null = null;
  private who = -1;
  private left = 0;
  private last = 0;
  private readonly at: Vec3 = v3();

  begin(fx: FxCtx, fighterId: number, seconds: number, width: number): void {
    this.busy = true;
    this.fx = fx;
    this.who = fighterId;
    this.left = seconds;
    this.last = fx.vfx.time;
    fx.chest(fighterId, this.at);
    wakeDef.width = width;
    this.trail = fx.vfx.ribbon(wakeDef);
    const em = this.em = fx.vfx.emitter(WAKE_WISP);
    em.position.set(this.at.x, this.at.y, this.at.z);
    em.remaining = seconds + 0.2;
    em.follow = this;
  }

  override getWorldPosition(target: THREE.Vector3): THREE.Vector3 {
    const fx = this.fx;
    if (fx && this.busy) {
      const now = fx.vfx.time;
      let dt = now - this.last;
      if (!(dt >= 0 && dt < 0.25)) dt = 1 / 60;
      this.last = now;
      this.left -= dt;
      const f = fx.sim.fighters.get(this.who);
      if (!f || !f.alive || this.left <= 0) {
        this.finish();
      } else {
        fx.chest(this.who, this.at);
        this.trail?.push(this.at);
        const v = f.body.vel;
        this.em?.velocity.set(v.x, v.y, v.z);
      }
    }
    return target.set(this.at.x, this.at.y, this.at.z);
  }

  /** False once it has finished, or when the emitter that ticks it was stopped or recycled under it. */
  get live(): boolean { return this.busy && this.em !== null && this.em.active; }

  finish(): void {
    this.busy = false;
    this.trail?.end();
    this.em?.stop();
    this.trail = null;
    this.em = null;
    this.fx = null;
  }
}
const wakes: Wake[] = [];
function wake(fx: FxCtx, fighterId: number, seconds: number, width: number): void {
  let w: Wake | undefined;
  for (let i = 0; i < wakes.length; i++) if (!wakes[i].live) { w = wakes[i]; break; }
  if (!w) {
    if (wakes.length >= 8) return;
    w = new Wake();
    wakes.push(w);
  }
  w.finish();
  w.begin(fx, fighterId, seconds, width);
}

// ---------------------------------------------------------------------------
// The shove: someone is thrown
// ---------------------------------------------------------------------------

/** Whether the last Clapper ring of each fighter was the stronger second palm. */
const strongClap = new Map<number, boolean>();

/**
 * The beat of being thrown by one of his rings. `power` 0–1 sizes it. A thick ring bursts on the body facing the blow,
 * white at its heart; streaks run the way they are going; dust is torn off the ground under them; a wake follows.
 */
function shove(fx: FxCtx, res: HitResult, power: number, lift = 0): void {
  const vfx = fx.vfx;
  const p = res.point;
  // (a guarded blow chips but does not throw; a shield that soaked all of it likewise)
  const blocked = (res.flags & HitFlag.Blocked) !== 0 || ((res.flags & HitFlag.Shielded) !== 0 && res.damage <= 0);
  if (blocked) power *= 0.4;
  const dir = unit(res.dir, tA, UP);
  const mine = res.victim === fx.viewId;
  const low = fx.quality === 'low';

  // the ring that hit them, flat against the body
  const size = fitToEye(p, 0.8 + 1.5 * power, 0.3, 0.1);
  cast(vfx, RING_THICK, L_BURST, p, dir, size, 0.26 + 0.1 * power);
  if (!low) cast(vfx, RING_WIRE, L_BURST_WHITE, p, dir, size * 1.35, 0.2 + 0.08 * power);
  flashAt(vfx, p, 0.35 + 0.55 * power, PARCH, 0.09, power > 0.5);

  if (!mine && !blocked) {
    // lines of air along the throw, fanned a little round the body
    const side = setV(tB, -dir.z, 0, dir.x);
    const n = low ? 1 : power > 0.7 ? 4 : 3;
    for (let i = 0; i < n; i++) {
      const off = n === 1 ? 0 : (i / (n - 1) - 0.5) * 1.1;
      const up = (rand01(res.victim * 13 + i, res.damage | 0) - 0.4) * 0.9;
      setV(tC, p.x + side.x * off - dir.x * 0.4, p.y + up, p.z + side.z * off - dir.z * 0.4);
      streak(vfx, copyV(tD, tC), dir, 2 + 3.5 * power, 0.1 + 0.1 * power, i % 2 ? GOLD : PARCH);
    }
    // the ground under them lets go
    const gy = fx.ground(p.x, p.z);
    if (p.y - gy < 2.6) {
      const surface = fx.sim.world.surfaceAt(p.x, p.z);
      setV(tC, p.x, gy + 0.12, p.z);
      const push = setV(tD, dir.x * (4 + 7 * power), 1.2 + 1.5 * power, dir.z * (4 + 7 * power));
      burst(fx, SWEPT_DUST, tC, 0.9 + 0.8 * power, surfaceDust(surface), 1.6 + 2 * power, 0, push);
      if (!low && grassy(surface)) burst(fx, TORN_GRASS, tC, 1.1, undefined, 1.5 + 2 * power, 0, push);
    }
    if (lift > 0) {
      setV(tC, p.x, Math.max(gy + 0.1, p.y - 0.9), p.z);
      burst(fx, LIFT_MOTES, tC, 0.8 + 0.4 * lift, undefined, 0.6 + 0.6 * lift, 0);
    }
    if (power > 0.3) wake(fx, res.victim, 0.45 + 0.5 * power, 0.6 + 0.7 * power);
  }

  // the body takes the note of the ring: a short, low stroke under the element's own impact sound
  sfx(fx.audio, 'bell.shrine', p, 0.25 + 0.4 * power, 0.72 - 0.12 * power);
  if (power > 0.55) sfx(fx.audio, 'land.hard', p, 0.4 + 0.3 * power, 0.7);
  fx.feel.shake((mine ? 0.5 : 0.22) + 0.35 * power, p);
}

skinHit('tobias.clapper', (fx, res) => {
  const strong = strongClap.get(res.attacker) === true;
  shove(fx, res, strong ? 0.42 : 0.24);
  // the second palm leaves white on whoever it reaches
  if (strong) flashAt(fx.vfx, res.point, 0.7, 0xffffff, 0.12, false);
});
skinHit('tobias.toll', (fx, res) => shove(fx, res, Math.min(1, 0.62 + res.damage / 160), 0.4));
skinHit('tobias.ringOut', (fx, res) => shove(fx, res, 0.5, 1));
skinHit('tobias.soundBarrier', (fx, res) => shove(fx, res, 0.66));
skinHit('tobias.grandPeal', (fx, res) => shove(fx, res, 1, 1));

// ---------------------------------------------------------------------------
// Hands: a ring of sound held at the palm
// ---------------------------------------------------------------------------

interface HeldMaterials { ring: THREE.ShaderMaterial; haze: THREE.ShaderMaterial; bell: THREE.ShaderMaterial }
const heldMats = new WeakMap<Vfx, HeldMaterials>();
/** Materials for what the viewed fighter holds (drawn with the arms). One set per effects library, kept for its lifetime. */
function heldMaterials(vfx: Vfx): HeldMaterials {
  let m = heldMats.get(vfx);
  if (!m) {
    m = {
      ring: vfx.effectMaterial({ ...M_BRONZE, tile: [5, 1], scroll: [0.6, 0] }),
      haze: vfx.effectMaterial({ ...M_HAZE, alpha: 0.45, scroll: [0.2, 0.6] }),
      bell: vfx.effectMaterial({ ...M_BRONZE, erode: -0.3, tile: [2, 1], scroll: [0, 0], side: 'double' }),
    };
    m.ring.depthWrite = false;
    m.haze.depthWrite = false;
    m.bell.depthWrite = false;
    heldMats.set(vfx, m);
  }
  return m;
}

/** First person: a bronze ring standing round one fist with slate haze inside it, big enough to show past the fingers. */
class PalmRing {
  readonly group = new THREE.Group();
  private readonly ring: THREE.Mesh;
  private readonly haze: THREE.Mesh;
  constructor(vfx: Vfx) {
    const m = heldMaterials(vfx);
    this.ring = new THREE.Mesh(RING_THICK, m.ring);
    this.haze = new THREE.Mesh(vfx.geo.disc, m.haze);
    for (const part of [this.haze, this.ring]) {
      // just beyond the hand: the fist hides the middle, the ring shows all round it
      part.position.set(0, 0.012, -0.08);
      part.frustumCulled = false;
      this.group.add(part);
    }
    this.haze.renderOrder = RENDER_ORDER.firstPerson + 1;
    this.ring.renderOrder = RENDER_ORDER.firstPerson + 2;
  }
  set(radius: number, turn: number): void {
    this.ring.scale.setScalar(radius);
    this.ring.rotation.z = turn;
    this.haze.scale.setScalar(radius * 0.9);
  }
}

interface PalmStyle {
  sides: readonly (-1 | 1)[];
  /** Ring radius in metres when it appears, and how much charge (or the wind-up running out) adds to it. */
  base: number;
  grow: number;
  /** Seconds a wind-up without a charge takes to fill. */
  time: number;
  /** Everyone else sees one orb of rings between the palms instead of a ring at each. */
  between?: boolean;
  /** A hum that climbs with the charge, and hand-bell strokes as it passes each third. */
  hum?: boolean;
  /** Motes of bronze drawn in toward the hands. */
  gather?: boolean;
}

/**
 * The anticipation of every move of his: sound gathering as rings at the palms. The viewed fighter wears them on the
 * fists; everyone else sees a small gyroscope of two rings round a slate core.
 */
class PalmView implements ActionView {
  private readonly held: PalmRing[] = [];
  private readonly rings: MeshEffectHandle[] = [];
  private readonly cores: MeshEffectHandle[] = [];
  private readonly em: ParticleEmitter | null;
  private readonly light: LightHandle | null;
  private readonly loop: LoopHandle | null;
  private readonly id: number;
  private readonly mine: boolean;
  private readonly at: Vec3 = v3();
  private readonly aim: Vec3 = v3(0, 0, -1);
  private t = 0;
  private rung = 0;
  private done = false;

  constructor(private readonly fx: FxCtx, private readonly f: Fighter, private readonly style: PalmStyle) {
    const vfx = fx.vfx;
    this.id = f.id;
    const mine = this.mine = fx.viewId === f.id;
    const scale = f.def.scale ?? 1;
    for (const s of style.sides) {
      // (a move that draws the arms wide takes the fists out of view: its orb between the palms is what the viewer sees too)
      const held = mine && !style.between ? new PalmRing(vfx) : null;
      if (held && fx.fpHold(f.id, s, held.group)) { this.held.push(held); continue; }
      if (style.between && this.rings.length > 0) continue;
      this.where(s);
      this.rings.push(cast(vfx, RING_THICK, L_HELD, this.at, FWD, 1, Infinity, 0, 0, 1, 2.5));
      this.rings.push(cast(vfx, RING_THIN, L_HELD, this.at, UP, 1, Infinity, 0, 0, 1, -3.5));
      this.cores.push(cast(vfx, vfx.geo.sphereLow, L_HELD_CORE, this.at, UP, 1, Infinity));
    }
    this.em = style.gather ? vfx.emitter('chargeMotes', { tint: GOLD, scale: mine ? 0.22 : 0.5, intensity: 2 }) : null;
    if (this.em) this.em.rate = 0;
    // (never for the viewed fighter: a light between the fists bleaches the arms)
    this.light = style.hum && !mine ? vfx.light({ pos: this.where(1), color: BRONZE, intensity: 3, distance: 4, life: Infinity, decay: 0, flicker: 0.1 }) : null;
    this.loop = style.hum ? sfxLoop(fx.audio, 'air.charge', mine ? null : this.where(1), 0.4, 0.55) : null;
    this.update(0, 0);
  }

  /** Where the effect of one side sits: that hand, or the point between both. */
  private where(side: -1 | 1): Vec3 {
    const at = this.fx.hand(this.id, side, this.at);
    if (this.style.between) {
      const other = this.fx.hand(this.id, side < 0 ? 1 : -1, tA);
      at.x = (at.x + other.x) * 0.5; at.y = (at.y + other.y) * 0.5; at.z = (at.z + other.z) * 0.5;
      if (!this.mine) {
        // arms drawn wide put that point inside his chest: hold the orb out in front of it
        const aim = this.fx.sim.aimDir(this.f, this.aim);
        const out = 0.42 * (this.f.def.scale ?? 1);
        at.x += aim.x * out; at.y += aim.y * out; at.z += aim.z * out;
      }
    }
    return at;
  }

  update(dt: number, charge: number): void {
    if (this.done) return;
    const st = this.style;
    this.t += dt;
    // a held charge drives it; a plain wind-up fills over its own time
    const k = Math.max(charge, Math.min(1, this.t / st.time));
    const beat = 1 + 0.07 * Math.sin(this.t * (10 + 16 * k));
    const appear = Math.min(1, this.t / 0.1);
    const r = (st.base + st.grow * k) * (0.35 + 0.65 * appear) * beat;
    for (let i = 0; i < this.held.length; i++) this.held[i].set(r, this.t * (2 + 5 * k) * (i ? -1 : 1));
    if (this.rings.length > 0) {
      const scale = this.f.def.scale ?? 1;
      const aim = this.fx.sim.aimDir(this.f, this.aim);
      const far = (st.between ? (this.mine ? 0.75 : 1.5) : 1.25) * r * scale;
      let n = 0;
      for (const s of st.sides) {
        if (n * 2 >= this.rings.length) break;
        const at = this.where(s);
        const a = this.rings[n * 2], b = this.rings[n * 2 + 1];
        a.setPosition(at); a.setDirection(aim); a.setScale(far);
        // the second ring tumbles, so the pair reads from every side
        b.setPosition(at); b.setDirection(setV(tB, Math.sin(this.t * 2.3), 0.9, Math.cos(this.t * 2.3))); b.setScale(far * 0.78);
        this.cores[n].setPosition(at); this.cores[n].setScale(far * 0.5);
        n++;
      }
    }
    const at = this.where(st.sides[0]);
    if (this.em) {
      this.em.position.set(at.x, at.y, at.z);
      this.em.rate = 10 + 40 * k;
    }
    if (this.light) { this.light.setPosition(at); this.light.setIntensity(3 + 9 * k); }
    if (this.loop) {
      if (!this.mine) this.loop.setPos(at);
      this.loop.setPitch(0.55 + 0.75 * k);
      this.loop.setVolume(0.35 + 0.45 * k);
      // the pauldrons start to ring: one hand-bell stroke as the charge passes each third, each a step higher
      const third = Math.floor(charge * 3 + 0.02);
      if (third > this.rung) {
        this.rung = third;
        sfx(this.fx.audio, 'bell.chime', this.mine ? null : at, 0.3 + 0.1 * third, 0.5 * Math.pow(1.189, third));
        puff(this.fx.vfx, 'glints', this.fx.chest(this.id, tA), this.mine ? 0.25 : 0.6, GOLD, 0.6);
      }
    }
  }

  end(): void {
    if (this.done) return;
    this.done = true;
    for (let i = 0; i < this.held.length; i++) this.fx.fpRelease(this.held[i].group);
    for (let i = 0; i < this.rings.length; i++) this.rings[i].stop(0.1);
    for (let i = 0; i < this.cores.length; i++) this.cores[i].stop(0.1);
    this.em?.stop();
    this.light?.stop(0.15);
    this.loop?.stop(0.12);
  }
}

/** The recoil of a clap or palm for the viewed fighter, and a puff of pushed air off the hands for everyone. */
function clapRelease(fx: FxCtx, f: Fighter, side: -1 | 0 | 1, power: number): void {
  const mine = fx.viewId === f.id;
  const aim = fx.sim.aimDir(f, tA);
  const at = side === 0
    ? setV(tB, (fx.hand(f.id, -1, tB).x + fx.hand(f.id, 1, tC).x) * 0.5, (tB.y + tC.y) * 0.5, (tB.z + tC.z) * 0.5)
    : fx.hand(f.id, side, tB);
  at.x += aim.x * 0.25; at.y += aim.y * 0.25; at.z += aim.z * 0.25;
  puff(fx.vfx, 'airBurst', at, (0.3 + 0.4 * power) * (mine ? 0.42 : 1), PARCH, mine ? 0.4 : 0.7, aim, setV(tC, aim.x * 7, aim.y * 7, aim.z * 7));
  if (!mine) flashAt(fx.vfx, at, 0.25 + 0.35 * power, GOLD, 0.08, power > 0.5);
  if (mine) {
    fx.feel.kick(0.5 + 2 * power, side * 0.3);
    if (power > 0.35) fx.feel.punchFov(1.5 + 3 * power);
  }
}

// ---------------------------------------------------------------------------
// Strike: Clapper
// ---------------------------------------------------------------------------

const PALM_LIGHT: PalmStyle = { sides: LEFT, base: 0.085, grow: 0.045, time: 0.2 };
const PALM_LIGHT_R: PalmStyle = { ...PALM_LIGHT, sides: RIGHT, grow: 0.06 };

skinAction('tobias.clapper', (fx, ev) => {
  const second = ev.pose === 'palmR';
  if (ev.phase === 'windup') return new PalmView(fx, ev.f, second ? PALM_LIGHT_R : PALM_LIGHT);
  if (ev.phase === 'release') clapRelease(fx, ev.f, second ? 1 : -1, second ? 0.3 : 0.12);
  return undefined;
});

skinCue('tobias.clapper', (fx, cue) => {
  const vfx = fx.vfx;
  const strong = cue.dur > 0.3;
  strongClap.set(cue.owner, strong);
  const mine = cue.owner === fx.viewId;
  const dir = unit(cue.dir, tA, FWD);
  const reach = cue.scale, radius = reach * TAN_CLAP;
  const life = Math.max(0.15, cue.dur), speed = reach / life;
  // a half-ring leaves the palm and widens to the cone; the second palm's is thicker and drags a paler one behind it
  cast(vfx, strong ? HALF_THICK : HALF_THIN, L_TRAVEL, cue.pos, dir, radius, life, 0, speed);
  if (fx.quality !== 'low') {
    cast(vfx, vfx.geo.disc, mine ? L_TRAVEL_HAZE_OWN : L_TRAVEL_HAZE, cue.pos, dir, radius * 0.9, life, 0, speed);
    if (strong) cast(vfx, HALF_THIN, L_TRAVEL_AFTER, cue.pos, dir, radius * 0.72, life * 1.1, 0.07, speed * 0.85);
  }
  sweepGround(fx, cue.pos, dir, reach, speed, TAN_CLAP, strong ? 0.45 : 0.25, 3);
  // "tonk", then "dong"
  const at = mine ? null : cue.pos;
  if (strong) {
    sfx(fx.audio, 'bell.shrine', at, 0.6, 1.5);
    sfx(fx.audio, 'air.cast.light', at, 0.55, 0.8);
  } else {
    sfx(fx.audio, 'bell.chime', at, 0.5, 0.6);
    sfx(fx.audio, 'air.cast.light', at, 0.45, 0.95);
  }
});

// ---------------------------------------------------------------------------
// Heavy: Toll
// ---------------------------------------------------------------------------

const PALM_TOLL: PalmStyle = { sides: BOTH, base: 0.09, grow: 0.085, time: 1.5, between: true, hum: true, gather: true };

skinAction('tobias.toll', (fx, ev) => {
  if (ev.phase === 'windup') return new PalmView(fx, ev.f, PALM_TOLL);
  if (ev.phase === 'release') {
    clapRelease(fx, ev.f, 0, 0.6 + 0.4 * ev.charge);
    fx.feel.shake(0.35 + 0.3 * ev.charge, fx.chest(ev.f.id, tA));
  } else if (ev.phase === 'cancel' && ev.charge > 0.15 && fx.viewId !== ev.f.id) {
    puff(fx.vfx, 'airPuff', fx.chest(ev.f.id, tA), 0.4, HUSH, 0.6);
  }
  return undefined;
});

skinCue('tobias.toll', (fx, cue) => {
  const vfx = fx.vfx;
  const mine = cue.owner === fx.viewId;
  const low = fx.quality === 'low';
  const charge = Math.min(1, Math.max(0, (cue.dur - 0.3) / 0.3));
  const dir = unit(cue.dir, tA, FWD);
  const reach = cue.scale, radius = reach * TAN_TOLL;
  const life = Math.max(0.2, cue.dur), speed = reach / life;
  // the wall: one thick ring the width of the cone, white ahead of it, the after-rings behind
  cast(vfx, RING_THICK, L_TRAVEL, cue.pos, dir, radius, life, 0, speed);
  cast(vfx, RING_WIRE, L_TRAVEL_WHITE, cue.pos, dir, radius * 1.08, life * 0.8, 0, speed * 1.2);
  if (!low) {
    cast(vfx, vfx.geo.disc, mine ? L_TRAVEL_HAZE_OWN : L_TRAVEL_HAZE, cue.pos, dir, radius * 0.92, life, 0, speed);
    cast(vfx, RING_THIN, L_TRAVEL_AFTER, cue.pos, dir, radius * 0.78, life * 1.1, 0.08, speed * 0.86);
    cast(vfx, RING_THIN, L_TRAVEL_AFTER, cue.pos, dir, radius * 0.56, life * 1.2, 0.17, speed * 0.74);
    // the cone of pushed air itself, for a moment
    cast(vfx, vfx.geo.cone, L_CONE, cue.pos, dir, radius, life * 0.8, 0, 0, reach / radius);
  }
  sweepGround(fx, cue.pos, dir, reach, speed, TAN_TOLL, 0.7 + 0.3 * charge, 5);
  // where the clap happened: the ground is pressed flat
  const gy = fx.ground(cue.pos.x, cue.pos.z);
  if (cue.pos.y - gy < 3) {
    const f = flatDir(dir, tB);
    stamp(vfx, 'dustMark', setV(tC, cue.pos.x + f.x * reach * 0.3, gy, cue.pos.z + f.z * reach * 0.3), reach * 0.28, 5, undefined, 0.6);
  }
  if (!mine) vfx.light({ pos: cue.pos, color: BRONZE, intensity: 50 + 50 * charge, distance: 12, life: 0.35 });
  // one full tenor-bell stroke with its tail, over the push of air
  const at = mine ? null : cue.pos;
  sfx(fx.audio, 'bell.shrine', at, 0.85 + 0.15 * charge, 1 - 0.1 * charge);
  sfx(fx.audio, 'air.cast.heavy', at, 0.7 + 0.2 * charge, 0.85);
  sfx(fx.audio, 'bell.shrine', at, 0.3, 2 - 0.2 * charge, 0.05);
});

// ---------------------------------------------------------------------------
// Signature: Ring Out
// ---------------------------------------------------------------------------

const PALM_CLAP: PalmStyle = { sides: BOTH, base: 0.085, grow: 0.05, time: 0.28, between: true };

skinAction('tobias.ringOut', (fx, ev) => {
  if (ev.phase === 'windup') return new PalmView(fx, ev.f, PALM_CLAP);
  if (ev.phase === 'release') {
    clapRelease(fx, ev.f, 0, 0.35);
    sfx(fx.audio, 'air.cast.light', fx.viewId === ev.f.id ? null : fx.chest(ev.f.id, tA), 0.6, 0.7);
  }
  return undefined;
});

/** The slow orb: three nested bronze rings turning inside each other round a slate core, humming. */
class OrbView implements EntityView<Projectile> {
  private readonly rings: MeshEffectHandle[] = [];
  private readonly core: MeshEffectHandle;
  private readonly em: ParticleEmitter;
  private readonly trail: RibbonHandle;
  private readonly light: LightHandle;
  private readonly loop: LoopHandle;
  private readonly r: number;
  private t = 0;
  private grown = 0;

  constructor(private readonly fx: FxCtx, p: Projectile) {
    const vfx = fx.vfx;
    const r = this.r = Math.max(0.3, p.radius);
    this.t = rand01(p.id, 1) * 6;
    this.rings.push(cast(vfx, RING_THICK, L_HELD, p.pos, UP, 1, Infinity, 0, 0, 1, 1.5));
    this.rings.push(cast(vfx, RING_THICK, L_HELD, p.pos, FWD, 1, Infinity, 0, 0, 1, -2));
    this.rings.push(cast(vfx, RING_THIN, L_HELD, p.pos, UP, 1, Infinity, 0, 0, 1, 3));
    this.core = cast(vfx, vfx.geo.sphereLow, L_HELD_CORE, p.pos, UP, 1, Infinity);
    this.em = vfx.emitter('glints', { tint: GOLD, scale: 0.7, jitter: r * 0.8 });
    this.em.rate = 0;
    this.trail = vfx.ribbon({ width: r * 1.3, life: 0.35, color: SLATE, coreColor: HUSH, intensity: 1.1, alpha: 0.5, opaque: 0.4, softness: 0.4, erode: [0.1, 1] });
    this.light = vfx.light({ pos: p.pos, color: BRONZE, intensity: 0.01, distance: 7, life: Infinity, decay: 0, flicker: 0.08 });
    this.loop = sfxLoop(fx.audio, 'air.travel', p.pos, 0.55, 0.55);
    this.update(0, p);
  }

  update(dt: number, p: Projectile): void {
    const pos = p.pos;
    const t = this.t += dt;
    // it leaves the hands small and swells to full size over its first moments
    if (this.grown < 1) this.grown = Math.min(1, (this.fx.time - p.born) / 0.18);
    const g = this.grown;
    const r = this.r * (0.3 + 0.7 * g * g);
    const a = this.rings[0], b = this.rings[1], c = this.rings[2];
    a.setPosition(pos); a.setDirection(setV(tA, Math.cos(t * 3.1), 0.35, Math.sin(t * 3.1))); a.setScale(r);
    b.setPosition(pos); b.setDirection(setV(tA, 0.3, Math.cos(t * 2.3 + 1), Math.sin(t * 2.3 + 1))); b.setScale(r * 0.76);
    c.setPosition(pos); c.setDirection(setV(tA, Math.sin(t * 4.1 + 2), Math.cos(t * 4.1 + 2), 0.25)); c.setScale(r * 0.52);
    this.core.setPosition(pos); this.core.setScale(r * 0.42);
    this.em.position.set(pos.x, pos.y, pos.z);
    this.em.rate = 14 * g;
    if (g >= 1) this.trail.push(pos);
    this.light.setPosition(pos);
    this.light.setIntensity(26 * g * g);
    this.loop.setPos(pos);
    this.loop.setPitch(0.55 + 0.06 * Math.sin(t * 9));
  }

  end(reason: RemoveReason, pos: Vec3): void {
    for (let i = 0; i < this.rings.length; i++) this.rings[i].stop(0.1);
    this.core.stop(0.1);
    this.em.stop();
    this.trail.end();
    this.light.stop(0.2);
    this.loop.stop(0.1);
    if (reason === 'turned') {
      flashAt(this.fx.vfx, pos, this.r * 2, 0xffffff, 0.1, false);
      ring(this.fx.vfx, pos, fitToEye(pos, this.r * 4, 0.8, 0.2), GOLD, 0.25, 2.5, 0);
    } else if (reason !== 'hit' && reason !== 'world' && reason !== 'expire') {
      // taken from him quietly (the burst itself is the `tobias.ringOut` cue)
      puff(this.fx.vfx, 'airPuff', pos, 0.6, HUSH, 0.6);
    }
  }
}
skinProjectile('tobias.ringOut', (fx, p) => new OrbView(fx, p));

const BURST_AXES: readonly Readonly<Vec3>[] = [UP, { x: 0.87, y: 0.5, z: 0 }, { x: -0.43, y: 0.5, z: 0.75 }, { x: -0.43, y: 0.5, z: -0.75 }];

skinCue('tobias.ringOut', (fx, cue) => {
  const vfx = fx.vfx;
  const pos = cue.pos, radius = cue.scale;
  const low = fx.quality === 'low';
  const life = Math.max(0.3, cue.dur);
  const near = eyeDistance(pos) < radius;
  // a sphere of concentric rings: one flat, three tilted round it, each a beat behind the last
  const n = low ? 2 : BURST_AXES.length;
  for (let i = 0; i < n; i++) cast(vfx, i === 0 ? RING_THIN : RING_WIRE, i === 0 ? L_BURST : L_BURST_AFTER, pos, BURST_AXES[i], radius * (1 - 0.06 * i), life * (1 + 0.12 * i), 0.05 * i);
  if (!low) {
    cast(vfx, RING_THIN, L_BURST_AFTER, pos, UP, radius * 0.6, life * 1.3, 0.16);
    if (!near) cast(vfx, vfx.geo.sphere, L_SHELL, pos, UP, radius, life * 0.9);
  }
  flashAt(vfx, pos, 1.3, PARCH, 0.1);
  // what it lifts: motes pulled up through the burst, dust off the ground beneath
  burst(fx, LIFT_MOTES, pos, radius / 2.2, undefined, low ? 1 : 1.8, 0);
  const gy = fx.ground(pos.x, pos.z);
  if (pos.y - gy < radius) {
    setV(tC, pos.x, gy + 0.1, pos.z);
    puff(vfx, 'dustRing', tC, radius / 3.2, surfaceDust(fx.sim.world.surfaceAt(pos.x, pos.z)), 1);
    cast(vfx, FLAT_THIN, L_GROUND, tC, UP, radius, life);
    stamp(vfx, 'dustMark', tC, radius * 0.6, 5, undefined, 0.6);
  }
  // a rising "dinnng": the stroke, then two partials climbing out of it
  sfx(fx.audio, 'bell.shrine', pos, 0.8, 1.19);
  sfx(fx.audio, 'bell.chime', pos, 0.5, 0.75, 0.07);
  sfx(fx.audio, 'bell.chime', pos, 0.4, 1.12, 0.16);
  sfx(fx.audio, 'air.explode', pos, 0.5, 1.15);
  fx.feel.shake(0.45, pos);
});

// ---------------------------------------------------------------------------
// Technique 1: Damper
// ---------------------------------------------------------------------------

const PALM_PRESS: PalmStyle = { sides: BOTH, base: 0.085, grow: 0.045, time: 0.28 };

skinAction('tobias.damper', (fx, ev) => {
  if (ev.phase === 'windup') return new PalmView(fx, ev.f, PALM_PRESS);
  if (ev.phase === 'release' && fx.viewId === ev.f.id) fx.feel.kick(-1.1, 0);
  return undefined;
});

/** The hush dome: a slate-blue drum skin, a bronze lip on the ground, two hoops that show its curve from inside. */
class DamperView implements EntityView<Zone> {
  private readonly parts: MeshEffectHandle[] = [];
  private readonly em: ParticleEmitter | null;
  private readonly loop: LoopHandle;

  constructor(private readonly fx: FxCtx, z: Zone) {
    const vfx = fx.vfx;
    const r = z.radius;
    const base = setV(tA, z.pos.x, fx.ground(z.pos.x, z.pos.z) + 0.06, z.pos.z);
    this.parts.push(cast(vfx, vfx.geo.dome, L_DOME, base, UP, r, Infinity));
    this.parts.push(cast(vfx, FLAT_WIRE, L_LIP, base, UP, r * 1.02, Infinity));
    if (fx.quality !== 'low') {
      for (const lat of [0.5, 1.0]) {
        setV(tB, base.x, base.y + r * Math.sin(lat), base.z);
        this.parts.push(cast(vfx, RING_WIRE, L_HOOP, tB, UP, r * Math.cos(lat) * 1.04, Infinity, 0.08 * lat, 0, 1, 0.05));
      }
    }
    this.em = fx.quality === 'low' ? null : vfx.emitter(HUSH_MOTES, { jitter: { x: r * 0.6, y: 0.4, z: r * 0.6 } });
    this.em?.position.set(base.x, base.y + r * 0.55, base.z);
    this.loop = sfxLoop(fx.audio, 'air.zone', z.pos, 0.3, 0.5);
  }

  update(): void { /* it stands where he cast it */ }

  end(_reason: RemoveReason, pos: Vec3): void {
    for (let i = 0; i < this.parts.length; i++) this.parts[i].stop(0.5);
    this.em?.stop();
    this.loop.stop(0.4);
    sfx(this.fx.audio, 'bell.chime', pos, 0.2, 0.4);
  }
}
skinZone('tobias.damper', (fx, z) => new DamperView(fx, z));

skinCue('tobias.damper', (fx, cue) => {
  const vfx = fx.vfx;
  const r = cue.scale;
  const base = setV(tA, cue.pos.x, fx.ground(cue.pos.x, cue.pos.z) + 0.1, cue.pos.z);
  // it settles: a slow ring pressed outward along the ground, dust laid flat under it
  cast(vfx, FLAT_WIRE, L_BURST_AFTER, base, UP, r, 0.7);
  ring(vfx, base, r, HUSH, 0.6, 1.1, 0.3, undefined, 0.6);
  puff(vfx, 'dustRing', base, r / 4.5, surfaceDust(fx.sim.world.surfaceAt(base.x, base.z)), 0.8);
  // a stroke on a muffled bell, and the air going out of the place
  const at = cue.owner === fx.viewId ? null : cue.pos;
  sfx(fx.audio, 'bell.shrine', at, 0.45, 0.5);
  sfx(fx.audio, 'air.construct.rise', at, 0.5, 0.6);
});

// ---------------------------------------------------------------------------
// Technique 2: Rally Peal
// ---------------------------------------------------------------------------

/** He rings his raised fist like a hand-bell: the viewed fighter holds a small bronze bell, everyone else sees one at his hand. */
class HandBellView implements ActionView {
  private readonly held: THREE.Mesh | null = null;
  private readonly bell: MeshEffectHandle | null = null;
  private readonly at: Vec3 = v3();
  private t = 0;
  private done = false;

  constructor(private readonly fx: FxCtx, private readonly f: Fighter, private readonly ringing: boolean) {
    const vfx = fx.vfx;
    const size = 0.11 * (f.def.scale ?? 1);
    if (fx.viewId === f.id) {
      const held = new THREE.Mesh(BELL, heldMaterials(vfx).bell);
      held.frustumCulled = false;
      held.renderOrder = RENDER_ORDER.firstPerson + 2;
      const group = new THREE.Group();
      // the bell hangs mouth-down below the fist
      held.rotation.x = -Math.PI / 2;
      held.position.set(0, -0.2, -0.05);
      held.scale.setScalar(0.07);
      group.add(held);
      if (fx.fpHold(f.id, 1, group)) this.held = held;
    }
    if (!this.held) {
      fx.hand(f.id, 1, this.at);
      this.at.y -= size * 1.3;
      this.bell = cast(vfx, BELL, L_HANDBELL, this.at, UP, size, ringing ? 0.5 : 0.6);
    }
  }

  update(dt: number): void {
    if (this.done) return;
    this.t += dt;
    // it swings as it rings
    const swing = this.ringing ? Math.sin(this.t * 34) * 0.5 * Math.max(0, 1 - this.t / 0.4) : 0;
    if (this.held) this.held.rotation.z = swing;
    if (this.bell) {
      this.fx.hand(this.f.id, 1, this.at);
      this.at.y -= 0.14 * (this.f.def.scale ?? 1);
      this.bell.setPosition(this.at);
      this.bell.setDirection(setV(tA, swing * 0.8, 1, 0));
    }
  }

  end(): void {
    if (this.done) return;
    this.done = true;
    if (this.held && this.held.parent) this.fx.fpRelease(this.held.parent);
    this.bell?.stop(0.12);
  }
}

skinAction('tobias.rallyPeal', (fx, ev) => {
  if (ev.phase === 'windup') return new HandBellView(fx, ev.f, false);
  if (ev.phase === 'release') {
    if (fx.viewId === ev.f.id) fx.feel.kick(0.8, 0);
    return new HandBellView(fx, ev.f, true);
  }
  return undefined;
});

skinCue('tobias.rallyPeal', (fx, cue) => {
  const vfx = fx.vfx;
  const r = cue.scale;
  const life = Math.max(0.3, cue.dur);
  const base = setV(tA, cue.pos.x, fx.ground(cue.pos.x, cue.pos.z) + 0.1, cue.pos.z);
  // a bright, quick ring along the ground, with its after-ring
  cast(vfx, FLAT_WIRE, L_GROUND, base, UP, r, life);
  if (fx.quality !== 'low') cast(vfx, FLAT_WIRE, L_BURST_AFTER, base, UP, r * 0.7, life * 1.2, 0.1);
  puff(vfx, 'glints', cue.pos, fitToEye(cue.pos, 1, 0.5, 0.2), GOLD, 1);
  // a peal: three quick strokes of the hand-bell, climbing
  const at = cue.owner === fx.viewId ? null : cue.pos;
  sfx(fx.audio, 'bell.chime', at, 0.7, 1);
  sfx(fx.audio, 'bell.chime', at, 0.6, 1.26, 0.09);
  sfx(fx.audio, 'bell.chime', at, 0.55, 1.5, 0.18);
});

skinCue('tobias.rallyPealShield', (fx, cue) => {
  const vfx = fx.vfx;
  const who = fx.sim.fighters.get(cue.target);
  if (!who || !who.alive) return;
  const mine = cue.target === fx.viewId;
  const scale = who.def.scale ?? 1;
  // a thin bell of bronze light settles over them and stays on them while it fades
  // (not round the viewer's own head: from inside it is only a yellow wash over the ground; the ring at the feet says it)
  if (!mine) {
    meshDef.follow = who.body.pos;
    cast(vfx, BELL, L_SHIELD, who.body.pos, UP, 0.85 * scale, 0.9, 0, 0, 2);
    meshDef.follow = undefined;
  }
  cast(vfx, FLAT_THIN, L_BURST_AFTER, setV(tA, who.body.pos.x, fx.ground(who.body.pos.x, who.body.pos.z) + 0.08, who.body.pos.z), UP, 1.1 * scale, 0.5);
  if (!mine) puff(vfx, 'glints', cue.pos, 0.8, GOLD, 0.8);
  sfx(fx.audio, 'bell.chime', mine ? null : cue.pos, 0.35, 2, 0.12);
});

// ---------------------------------------------------------------------------
// Mobility: Sound Barrier
// ---------------------------------------------------------------------------

const PALM_BRACE: PalmStyle = { sides: BOTH, base: 0.08, grow: 0.03, time: 0.1 };

/** The lunge: a white vapour cone pushed ahead of his shoulder (for the viewer, a ring of it ahead and wind at the edges). */
class LungeView implements ActionView {
  private readonly cone: MeshEffectHandle | null;
  private readonly bow: MeshEffectHandle;
  private readonly em: ParticleEmitter;
  private readonly dir: Vec3 = v3(0, 0, -1);
  private readonly at: Vec3 = v3();
  private readonly mine: boolean;
  private fading = false;
  private done = false;

  constructor(private readonly fx: FxCtx, private readonly f: Fighter) {
    const vfx = fx.vfx;
    const mine = this.mine = fx.viewId === f.id;
    const scale = f.def.scale ?? 1;
    this.aim();
    // the cone opens backward from a point ahead of him
    this.cone = mine ? null : cast(vfx, vfx.geo.cone, L_VAPOUR, this.at, setV(tA, -this.dir.x, -this.dir.y, -this.dir.z), 1.25 * scale, Infinity, 0, 0, 1.9);
    this.bow = cast(vfx, RING_THIN, L_HELD, this.at, this.dir, (mine ? 0.95 : 1.3) * scale, Infinity);
    this.em = vfx.emitter(RUSH_STREAK, mine ? { jitter: { x: 1.1, y: 0.8, z: 1.1 }, alpha: 0.4 } : { jitter: 0.9 });
    this.update(0, 0, 'sustain');
  }

  private aim(): void {
    const v = this.f.body.vel;
    if (Math.hypot(v.x, v.y, v.z) > 6) unit(v, this.dir, FWD); else this.fx.sim.aimDir(this.f, this.dir);
    this.fx.chest(this.f.id, this.at);
  }

  update(_dt: number, _charge: number, phase: 'windup' | 'charge' | 'sustain' | 'recover'): void {
    if (this.done) return;
    if (phase !== 'sustain') {
      // the run is over: what he was pushing goes on without him and thins out
      if (!this.fading) { this.fading = true; this.cone?.stop(0.2); this.bow.stop(0.18); this.em.stop(); }
      return;
    }
    this.aim();
    const d = this.dir, at = this.at;
    const lead = this.mine ? 2.3 : 1.15;
    setV(tB, at.x + d.x * lead, at.y + d.y * lead, at.z + d.z * lead);
    if (this.cone) { this.cone.setPosition(tB); this.cone.setDirection(setV(tA, -d.x, -d.y, -d.z)); }
    this.bow.setPosition(tB); this.bow.setDirection(d);
    // wind streams back past him from ahead
    const ahead = this.mine ? 5 : 1.6;
    this.em.position.set(at.x + d.x * ahead, at.y + d.y * ahead, at.z + d.z * ahead);
    this.em.direction.set(-d.x, -d.y, -d.z);
  }

  end(): void {
    if (this.done) return;
    this.done = true;
    if (!this.fading) { this.cone?.stop(0.2); this.bow.stop(0.18); this.em.stop(); }
  }
}

skinAction('tobias.soundBarrier', (fx, ev) => {
  if (ev.phase === 'windup') return new PalmView(fx, ev.f, PALM_BRACE);
  if (ev.phase === 'release') {
    if (fx.viewId === ev.f.id) { fx.feel.punchFov(5); fx.feel.kick(-0.6, 0); }
    return new LungeView(fx, ev.f);
  }
  return undefined;
});

const pathDef: RibbonDef = {
  mode: 'strip', width: 1.3, life: 0.5, hold: 0.1, wipe: 0.3, color: SLATE, coreColor: HUSH, intensity: 1.1, alpha: 0.5, opaque: 0.35, taper: 'tail',
  core: 0.15, edgePower: 1, erode: [0.05, 1], softness: 0.4, noiseTile: [0.25, 0.6], noiseSpeed: 2,
};

skinCue('tobias.soundBarrier', (fx, cue) => {
  const vfx = fx.vfx;
  const mine = cue.owner === fx.viewId;
  const dir = unit(cue.dir, tA, FWD);
  const pos = cue.pos, dist = cue.scale;
  // the boom where he left: a ring of white air standing across his path, the ground slapped flat behind him
  cast(vfx, RING_THIN, L_BURST_WHITE, pos, dir, fitToEye(pos, 2.4, 0.5, 0.3), 0.3);
  if (!mine) cast(vfx, RING_THIN, L_BURST, pos, dir, 1.7, 0.36, 0.04);
  const gy = fx.ground(pos.x, pos.z);
  if (pos.y - gy < 2.5) {
    setV(tC, pos.x, gy + 0.1, pos.z);
    const tint = surfaceDust(fx.sim.world.surfaceAt(pos.x, pos.z));
    puff(vfx, 'dustRing', tC, mine ? 0.6 : 0.9, tint, 0.8);
    burst(fx, SWEPT_DUST, tC, 1.2, tint, 2, 0, setV(tD, -dir.x * 4, 1, -dir.z * 4));
  }
  // the wake of pressure along the run, drawn as he covers it
  if (dist > 1 && !mine) {
    pathDef.wipe = Math.max(0.05, cue.dur);
    const r = vfx.ribbon(pathDef);
    for (let i = 0; i <= 6; i++) r.push(setV(tC, pos.x + dir.x * dist * (i / 6), pos.y + dir.y * dist * (i / 6), pos.z + dir.z * dist * (i / 6)));
  }
  // a flat "boom"
  const at = mine ? null : pos;
  sfx(fx.audio, 'air.explode', at, 0.8, 0.62);
  sfx(fx.audio, 'dash', at, 0.6, 0.7);
  sfx(fx.audio, 'bell.shrine', at, 0.25, 0.5);
  fx.feel.shake(0.3, pos);
});

// ---------------------------------------------------------------------------
// Guard: Standing Wave
// ---------------------------------------------------------------------------

const WAVE_AT: readonly number[] = [0.46, 0.73, 1];

/** The air standing in ripples in front of him: three slow bronze bands on the ground and a low sheet at the edge. */
class WaveView implements EntityView<Zone> {
  private readonly bands: MeshEffectHandle[] = [];
  private readonly wall: MeshEffectHandle | null;
  private readonly loop: LoopHandle;
  private readonly dir: Vec3 = v3(0, 0, -1);
  private t = 0;

  constructor(private readonly fx: FxCtx, z: Zone) {
    const vfx = fx.vfx;
    this.face(z);
    const base = setV(tA, z.pos.x, fx.ground(z.pos.x, z.pos.z) + 0.07, z.pos.z);
    for (let i = 0; i < WAVE_AT.length; i++) this.bands.push(cast(vfx, WAVE_BAND, L_WAVE, base, this.dir, 1, Infinity, 0.05 * i));
    this.wall = fx.quality === 'low' ? null : cast(vfx, WAVE_WALL, L_WAVE_WALL, base, this.dir, 1, Infinity);
    this.loop = sfxLoop(fx.audio, 'air.zone', z.pos, 0.28, 0.75);
    this.update(0, z);
  }

  private face(z: Zone): void {
    const o = this.fx.sim.fighters.get(z.owner);
    if (o) setV(this.dir, -Math.sin(o.body.yaw), 0, -Math.cos(o.body.yaw));
  }

  update(dt: number, z: Zone): void {
    const t = this.t += dt;
    this.face(z);
    const base = setV(tA, z.pos.x, this.fx.ground(z.pos.x, z.pos.z) + 0.07, z.pos.z);
    for (let i = 0; i < this.bands.length; i++) {
      const b = this.bands[i];
      b.setPosition(base);
      b.setDirection(this.dir);
      // a standing wave: each band breathes in place, out of step with its neighbours
      b.setScale(z.radius * WAVE_AT[i] * (1 + 0.035 * Math.sin(t * 5.5 + i * 2.1)));
    }
    if (this.wall) {
      this.wall.setPosition(base);
      this.wall.setDirection(this.dir);
      this.wall.setScale(z.radius);
    }
    this.loop.setPos(z.pos);
  }

  end(): void {
    for (let i = 0; i < this.bands.length; i++) this.bands[i].stop(0.2);
    this.wall?.stop(0.2);
    this.loop.stop(0.15);
  }
}
skinZone('tobias.standingWave', (fx, z) => new WaveView(fx, z));

skinCue('tobias.standingWave', (fx, cue) => {
  const vfx = fx.vfx;
  const dir = unit(cue.dir, tA, FWD);
  // where the wave caught it: a ring pinged off the outer band
  const at = setV(tB, cue.pos.x + dir.x * 2.6, cue.pos.y, cue.pos.z + dir.z * 2.6);
  const size = fitToEye(at, 0.5 + Math.min(0.5, cue.scale * 0.012), 0.25, 0.1);
  cast(vfx, RING_THIN, L_BURST, at, dir, size, 0.22);
  puff(vfx, 'glints', at, fitToEye(at, 0.7, 0.4, 0.15), GOLD, 0.7);
  sfx(fx.audio, 'bell.chime', at, 0.5, 1.5 + 0.5 * rand01(Math.round(cue.scale * 10), cue.target));
});

// ---------------------------------------------------------------------------
// Ultimate: Grand Peal
// ---------------------------------------------------------------------------

const PALM_PEAL: PalmStyle = { sides: BOTH, base: 0.09, grow: 0.09, time: 1, gather: true };
const pr: [number, number] = [0, 0];
/** Heights of the hoops drawn on the great bell, as fractions of its profile. */
const HOOPS: readonly number[] = [0.02, 0.36, 0.62];

skinAction('tobias.grandPeal', (fx, ev) => {
  const mine = fx.viewId === ev.f.id;
  if (ev.phase === 'windup') {
    sfx(fx.audio, 'ult.cast', mine ? null : fx.chest(ev.f.id, tA), 1);
    return new PalmView(fx, ev.f, PALM_PEAL);
  }
  if (ev.phase === 'release' && mine) {
    fx.feel.kick(-2.4, 0);
    fx.feel.punchFov(5);
  }
  return undefined;
});

skinCue('tobias.grandPeal', (fx, cue) => {
  const vfx = fx.vfx;
  const mine = cue.owner === fx.viewId;
  const dur = Math.max(0.3, cue.dur);
  // the bell is 14 m across the lip: half the reach of the stroke (the ground marker shows the full reach)
  const lip = cue.scale * 0.5;
  const base = setV(tA, cue.pos.x, fx.ground(cue.pos.x, cue.pos.z) + 0.08, cue.pos.z);
  const who = fx.sim.fighters.get(cue.owner);
  if (who) meshDef.follow = who.body.pos;
  cast(vfx, BELL, L_BELL_RISE, base, UP, lip, dur + 0.12);
  meshDef.follow = undefined;
  // hoops round it, lip first: the lines the eye can hold on to from inside
  const n = fx.quality === 'low' ? 1 : HOOPS.length;
  for (let i = 0; i < n; i++) {
    bellAt(HOOPS[i], pr);
    setV(tB, base.x, base.y + pr[0] * lip, base.z);
    cast(vfx, RING_WIRE, L_HOOP_RISE, tB, UP, pr[1] * lip * 1.02, dur + 0.1 - 0.15 * i, 0.15 * i, 0, 1, i % 2 ? -0.15 : 0.15);
  }
  // the bell wakes: a soft stroke far above the note that is coming, and the air drawn in
  const at = mine ? null : cue.pos;
  sfx(fx.audio, 'bell.great', at, 0.3, 2);
  sfx(fx.audio, 'bell.shrine', at, 0.25, 0.75, dur * 0.5);
});

skinCue('tobias.grandPealStrike', (fx, cue) => {
  const vfx = fx.vfx;
  const mine = cue.owner === fx.viewId;
  const low = fx.quality === 'low';
  const reach = cue.scale, lip = reach * 0.5;
  const pos = cue.pos;
  const base = setV(tA, pos.x, fx.ground(pos.x, pos.z) + 0.1, pos.z);
  // the bell is struck: it flares, shivers and burns away
  cast(vfx, BELL, L_BELL_STRUCK, base, UP, lip, 0.9);
  // the note runs out along the ground: one great ring to the edge of its reach, the after-rings behind it
  cast(vfx, FLAT_THIN, L_GROUND, base, UP, reach, 0.6);
  ring(vfx, base, reach, PARCH, 0.55, 2.4, 0.1, undefined, 0.7);
  if (!low) {
    cast(vfx, FLAT_WIRE, L_BURST_AFTER, base, UP, reach * 0.8, 0.75, 0.12);
    cast(vfx, FLAT_WIRE, L_BURST_AFTER, base, UP, reach * 0.6, 0.9, 0.26);
    cast(vfx, FLAT_WIRE, L_BURST_AFTER, base, UP, reach * 0.4, 1.05, 0.42);
    // and up through the air round him
    // (not round the one who struck it: bars that size cross the whole view)
    if (!mine) for (let i = 1; i < BURST_AXES.length; i++) cast(vfx, RING_WIRE, L_BURST_AFTER, setV(tB, pos.x, pos.y + 1.4, pos.z), BURST_AXES[i], lip, 0.6, 0.04 * i);
  }
  const tint = surfaceDust(fx.sim.world.surfaceAt(pos.x, pos.z));
  puff(vfx, 'shockDust', base, reach / 6, tint, low ? 1 : 1.6);
  puff(vfx, 'dustRing', base, mine ? 1.2 : 2, tint, 1);
  burst(fx, LIFT_MOTES, base, lip / 2.4, undefined, low ? 1.5 : 3, 0.03);
  stamp(vfx, 'crack', base, 2.6, 10);
  stamp(vfx, 'dustMark', base, reach * 0.5, 6, undefined, 0.7);
  setV(tB, pos.x, pos.y + 1.3, pos.z);
  flashAt(vfx, tB, 2.2, PARCH, 0.12);
  if (!mine) vfx.light({ pos: tB, color: GOLD, intensity: 500, distance: 30, life: 0.6 });
  // one enormous bourdon note: the great bell, the strike of metal under it, the air it moves
  const at = mine ? null : pos;
  sfx(fx.audio, 'bell.great', at, 1, 1);
  sfx(fx.audio, 'gong', at, 0.7, 0.6);
  sfx(fx.audio, 'air.ult', at, 0.85, 0.8);
  sfx(fx.audio, 'bell.great', at, 0.35, 1.5, 0.12);
  fx.feel.shake(1, pos);
});

// ---------------------------------------------------------------------------
// Passive: Resonance
// ---------------------------------------------------------------------------

skinCue('tobias.resonance', (fx, cue) => {
  const vfx = fx.vfx;
  const pos = cue.pos;
  const size = fitToEye(pos, 1.5, 0.35, 0.15);
  // a second ring pops where they met the ground or the wall: flat on it, and one facing the eye so it reads from anywhere
  cast(vfx, RING_THICK, L_BURST, pos, UP, size, 0.32);
  puff(vfx, 'shockRing', pos, size * 0.5, GOLD, 1);
  if (fx.quality !== 'low') cast(vfx, RING_THIN, L_BURST_AFTER, pos, UP, size * 1.5, 0.45, 0.06);
  puff(vfx, 'glints', pos, fitToEye(pos, 0.9, 0.4, 0.15), GOLD, 1);
  flashAt(vfx, pos, 0.5, PARCH, 0.08, false);
  // a short, bright "ting"
  sfx(fx.audio, 'bell.chime', pos, 0.7, 2);
  sfx(fx.audio, 'bell.chime', pos, 0.3, 3, 0.03);
  fx.feel.shake(0.2, pos);
});
