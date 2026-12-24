// Tileable RGBA noise texture shared by all shaders (sharedUniforms.uNoise).
//
//   R: smooth fbm, low frequency (4 cells across)   — erosion masks, clouds
//   G: smooth fbm, mid frequency (8 cells across)   — second erosion octave, water normals
//   B: fbm with a different seed (8 cells across)    — water normals, variation
//   A: cellular (Worley F1), 8 cells across          — cracks, foam, caustics
//
// Every channel tiles seamlessly, so shaders can scroll and scale it freely.

import * as THREE from 'three';
import { hash2i } from '../core/math';
import { sharedUniforms } from './shared';

const fade = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Periodic value-gradient noise in [0,1]: lattice wraps every `period` cells. */
const periodicNoise = (x: number, y: number, period: number, seed: number): number => {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const wrap = (n: number): number => ((n % period) + period) % period;
  const g = (ix: number, iy: number, dx: number, dy: number): number => {
    const h = hash2i(wrap(ix), wrap(iy), seed);
    const a = (h / 4294967296) * Math.PI * 2;
    return Math.cos(a) * dx + Math.sin(a) * dy;
  };
  const u = fade(xf), v = fade(yf);
  const n = lerp(
    lerp(g(xi, yi, xf, yf), g(xi + 1, yi, xf - 1, yf), u),
    lerp(g(xi, yi + 1, xf, yf - 1), g(xi + 1, yi + 1, xf - 1, yf - 1), u),
    v,
  );
  return n * 0.7071 + 0.5;
};

const periodicFbm = (x: number, y: number, basePeriod: number, octaves: number, seed: number): number => {
  let amp = 0.5, sum = 0, norm = 0, period = basePeriod, fx = x * basePeriod, fy = y * basePeriod;
  for (let i = 0; i < octaves; i++) {
    sum += amp * periodicNoise(fx, fy, period, seed + i * 17);
    norm += amp;
    amp *= 0.5;
    period *= 2;
    fx *= 2;
    fy *= 2;
  }
  return sum / norm;
};

const periodicWorley = (x: number, y: number, period: number, seed: number): number => {
  const px = x * period, py = y * period;
  const xi = Math.floor(px), yi = Math.floor(py);
  let best = 9;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const cx = xi + dx, cy = yi + dy;
      const h = hash2i(((cx % period) + period) % period, ((cy % period) + period) % period, seed);
      const fx = cx + (h & 0xffff) / 65536;
      const fy = cy + ((h >>> 16) & 0xffff) / 65536;
      const d = Math.hypot(fx - px, fy - py);
      if (d < best) best = d;
    }
  }
  return Math.min(1, best);
};

let cached: THREE.DataTexture | null = null;

/** Build (once) and return the shared noise texture; also stores it in sharedUniforms.uNoise. */
export const getNoiseTexture = (size = 256): THREE.DataTexture => {
  if (cached) return cached;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size;
      const i = (y * size + x) * 4;
      // Stretch contrast a little so thresholds in shaders have range to work with.
      const stretch = (n: number): number => Math.max(0, Math.min(1, (n - 0.5) * 1.9 + 0.5));
      data[i] = Math.round(stretch(periodicFbm(u, v, 4, 5, 11)) * 255);
      data[i + 1] = Math.round(stretch(periodicFbm(u, v, 8, 4, 53)) * 255);
      data[i + 2] = Math.round(stretch(periodicFbm(u, v, 8, 4, 97)) * 255);
      data[i + 3] = Math.round(periodicWorley(u, v, 8, 131) * 255);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  cached = tex;
  sharedUniforms.uNoise.value = tex;
  return tex;
};
