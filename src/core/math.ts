// Shared math helpers: deterministic RNG, hashing, noise, easing.
// Pure TypeScript with no three.js dependency so the simulation, world
// generation, bots and tests can all use it.

export const TAU = Math.PI * 2;
export const DEG = Math.PI / 180;

export interface Vec2 { x: number; z: number }
export interface Vec3 { x: number; y: number; z: number }

export const v3 = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z });
export const v3copy = (a: Vec3): Vec3 => ({ x: a.x, y: a.y, z: a.z });
export const v3set = (o: Vec3, x: number, y: number, z: number): Vec3 => { o.x = x; o.y = y; o.z = z; return o; };
export const v3add = (a: Vec3, b: Vec3, o: Vec3 = v3()): Vec3 => v3set(o, a.x + b.x, a.y + b.y, a.z + b.z);
export const v3sub = (a: Vec3, b: Vec3, o: Vec3 = v3()): Vec3 => v3set(o, a.x - b.x, a.y - b.y, a.z - b.z);
export const v3scale = (a: Vec3, s: number, o: Vec3 = v3()): Vec3 => v3set(o, a.x * s, a.y * s, a.z * s);
export const v3addScaled = (a: Vec3, b: Vec3, s: number, o: Vec3 = v3()): Vec3 => v3set(o, a.x + b.x * s, a.y + b.y * s, a.z + b.z * s);
export const v3dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
export const v3cross = (a: Vec3, b: Vec3, o: Vec3 = v3()): Vec3 =>
  v3set(o, a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
export const v3len = (a: Vec3): number => Math.hypot(a.x, a.y, a.z);
export const v3lenSq = (a: Vec3): number => a.x * a.x + a.y * a.y + a.z * a.z;
export const v3dist = (a: Vec3, b: Vec3): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
export const v3distSq = (a: Vec3, b: Vec3): number => {
  const dx = a.x - b.x, dy = a.y - b.y, dz = a.z - b.z;
  return dx * dx + dy * dy + dz * dz;
};
export const v3distXZ = (a: Vec3, b: Vec3): number => Math.hypot(a.x - b.x, a.z - b.z);
export const v3norm = (a: Vec3, o: Vec3 = v3()): Vec3 => {
  const l = Math.hypot(a.x, a.y, a.z);
  return l > 1e-9 ? v3set(o, a.x / l, a.y / l, a.z / l) : v3set(o, 0, 0, 0);
};
export const v3lerp = (a: Vec3, b: Vec3, t: number, o: Vec3 = v3()): Vec3 =>
  v3set(o, a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t);

/** Forward unit vector for a yaw/pitch pair. Yaw 0 looks down -Z, positive yaw turns left (three.js camera convention). */
export const dirFromYawPitch = (yaw: number, pitch: number, o: Vec3 = v3()): Vec3 => {
  const cp = Math.cos(pitch);
  return v3set(o, -Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp);
};
export const yawFromDir = (x: number, z: number): number => Math.atan2(-x, -z);

export const clamp = (x: number, a: number, b: number): number => (x < a ? a : x > b ? b : x);
export const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const invLerp = (a: number, b: number, x: number): number => (a === b ? 0 : (x - a) / (b - a));
export const remap = (x: number, a: number, b: number, c: number, d: number): number => c + (d - c) * clamp01(invLerp(a, b, x));
export const smoothstep = (a: number, b: number, x: number): number => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
export const smootherstep = (a: number, b: number, x: number): number => {
  const t = clamp01((x - a) / (b - a));
  return t * t * t * (t * (t * 6 - 15) + 10);
};
/** Frame-rate independent exponential approach. `lambda` ~ speed (higher = snappier). */
export const damp = (a: number, b: number, lambda: number, dt: number): number => lerp(a, b, 1 - Math.exp(-lambda * dt));
export const wrapAngle = (a: number): number => {
  a = (a + Math.PI) % TAU;
  if (a < 0) a += TAU;
  return a - Math.PI;
};
export const angleDiff = (from: number, to: number): number => wrapAngle(to - from);
export const lerpAngle = (a: number, b: number, t: number): number => a + angleDiff(a, b) * t;
export const dampAngle = (a: number, b: number, lambda: number, dt: number): number => a + angleDiff(a, b) * (1 - Math.exp(-lambda * dt));
export const sign = (x: number): number => (x < 0 ? -1 : x > 0 ? 1 : 0);
export const approach = (a: number, b: number, maxDelta: number): number => (a < b ? Math.min(a + maxDelta, b) : Math.max(a - maxDelta, b));

// Easing
export const easeOutCubic = (t: number): number => 1 - Math.pow(1 - clamp01(t), 3);
export const easeInCubic = (t: number): number => Math.pow(clamp01(t), 3);
export const easeInOutCubic = (t: number): number => {
  t = clamp01(t);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
};
export const easeOutBack = (t: number): number => {
  t = clamp01(t);
  const c1 = 1.70158, c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};
export const easeOutElastic = (t: number): number => {
  t = clamp01(t);
  if (t === 0 || t === 1) return t;
  return Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * (TAU / 3)) + 1;
};
export const easeOutQuad = (t: number): number => 1 - (1 - clamp01(t)) * (1 - clamp01(t));

// ---------------------------------------------------------------------------
// Deterministic RNG
// ---------------------------------------------------------------------------

/** 32-bit integer hash (good avalanche). */
export const hash32 = (n: number): number => {
  n = (n ^ 61) ^ (n >>> 16);
  n = Math.imul(n, 9);
  n ^= n >>> 4;
  n = Math.imul(n, 0x27d4eb2d);
  n ^= n >>> 15;
  return n >>> 0;
};
export const hash2i = (x: number, y: number, seed = 0): number =>
  hash32((Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 2147483647)) | 0);
export const hash3i = (x: number, y: number, z: number, seed = 0): number =>
  hash32((Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(z | 0, 1274126177) + Math.imul(seed | 0, 2147483647)) | 0);
/** Hash a string to a 32-bit unsigned int (FNV-1a). */
export const hashString = (s: string): number => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
};

export interface Rng {
  /** float in [0,1) */
  next(): number;
  /** float in [a,b) */
  range(a: number, b: number): number;
  /** integer in [a,b] inclusive */
  int(a: number, b: number): number;
  /** true with probability p */
  chance(p: number): boolean;
  pick<T>(arr: readonly T[]): T;
  /** approx. normal distribution, mean 0, sd 1 */
  gauss(): number;
  /** derive an independent stream */
  fork(salt: number): Rng;
}

/** mulberry32: tiny, fast, deterministic across platforms. */
export const makeRng = (seed: number): Rng => {
  let s = seed >>> 0;
  const next = (): number => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const rng: Rng = {
    next,
    range: (a, b) => a + (b - a) * next(),
    int: (a, b) => Math.floor(a + (b - a + 1) * next()),
    chance: (p) => next() < p,
    pick: (arr) => arr[Math.floor(next() * arr.length)],
    gauss: () => {
      let u = 0;
      for (let i = 0; i < 6; i++) u += next();
      return (u - 3) / Math.SQRT1_2 / 1.4142135623730951;
    },
    fork: (salt) => makeRng(hash32(seed ^ Math.imul(salt + 1, 0x9e3779b1))),
  };
  return rng;
};

// ---------------------------------------------------------------------------
// Noise (deterministic, seedable). Values are in roughly [-1, 1].
// ---------------------------------------------------------------------------

const fade = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);

const grad2 = (h: number, x: number, y: number): number => {
  // 8 gradient directions
  switch (h & 7) {
    case 0: return x + y;
    case 1: return x - y;
    case 2: return -x + y;
    case 3: return -x - y;
    case 4: return x;
    case 5: return -x;
    case 6: return y;
    default: return -y;
  }
};

/** 2D gradient (Perlin-style) noise in ~[-1,1]. */
export const noise2 = (x: number, y: number, seed = 0): number => {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = fade(xf), v = fade(yf);
  const n00 = grad2(hash2i(xi, yi, seed), xf, yf);
  const n10 = grad2(hash2i(xi + 1, yi, seed), xf - 1, yf);
  const n01 = grad2(hash2i(xi, yi + 1, seed), xf, yf - 1);
  const n11 = grad2(hash2i(xi + 1, yi + 1, seed), xf - 1, yf - 1);
  return lerp(lerp(n00, n10, u), lerp(n01, n11, u), v) * 0.7071 * 1.6;
};

const grad3 = (h: number, x: number, y: number, z: number): number => {
  const hh = h & 15;
  const u = hh < 8 ? x : y;
  const v = hh < 4 ? y : hh === 12 || hh === 14 ? x : z;
  return ((hh & 1) === 0 ? u : -u) + ((hh & 2) === 0 ? v : -v);
};

/** 3D gradient noise in ~[-1,1]. */
export const noise3 = (x: number, y: number, z: number, seed = 0): number => {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = fade(xf), v = fade(yf), w = fade(zf);
  const g = (dx: number, dy: number, dz: number): number =>
    grad3(hash3i(xi + dx, yi + dy, zi + dz, seed), xf - dx, yf - dy, zf - dz);
  return lerp(
    lerp(lerp(g(0, 0, 0), g(1, 0, 0), u), lerp(g(0, 1, 0), g(1, 1, 0), u), v),
    lerp(lerp(g(0, 0, 1), g(1, 0, 1), u), lerp(g(0, 1, 1), g(1, 1, 1), u), v),
    w,
  ) * 0.97;
};

/** Fractal Brownian motion over noise2. Returns ~[-1,1]. */
export const fbm2 = (x: number, y: number, octaves = 5, lacunarity = 2, gain = 0.5, seed = 0): number => {
  let amp = 0.5, freq = 1, sum = 0, norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise2(x * freq, y * freq, seed + i * 101);
    norm += amp;
    amp *= gain;
    freq *= lacunarity;
  }
  return sum / norm;
};

/** Ridged multifractal (sharp ridges), returns [0,1]. */
export const ridged2 = (x: number, y: number, octaves = 5, lacunarity = 2, gain = 0.5, seed = 0): number => {
  let amp = 0.5, freq = 1, sum = 0, norm = 0;
  for (let i = 0; i < octaves; i++) {
    const n = 1 - Math.abs(noise2(x * freq, y * freq, seed + i * 131));
    sum += amp * n * n;
    norm += amp;
    amp *= gain;
    freq *= lacunarity;
  }
  return sum / norm;
};

/** Cellular / Worley noise: returns distance to nearest feature point (F1) and second nearest (F2), in cell units. */
export const worley2 = (x: number, y: number, seed = 0): { f1: number; f2: number; id: number } => {
  const xi = Math.floor(x), yi = Math.floor(y);
  let f1 = 9, f2 = 9, id = 0;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const h = hash2i(xi + dx, yi + dy, seed);
      const px = xi + dx + (h & 0xffff) / 65536;
      const py = yi + dy + ((h >>> 16) & 0xffff) / 65536;
      const d = Math.hypot(px - x, py - y);
      if (d < f1) { f2 = f1; f1 = d; id = h; } else if (d < f2) { f2 = d; }
    }
  }
  return { f1, f2, id };
};

/** Short random id (not cryptographic). */
export const randomId = (len = 8): string => {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let s = '';
  for (let i = 0; i < len; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
};
