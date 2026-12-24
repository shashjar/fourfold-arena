// Signal measurement for rendered sounds. Pure TypeScript (no Web Audio), so
// the demo page and the unit tests share it.

export interface Metrics {
  /** Seconds between the first and the last sample above -40 dB of the peak. */
  duration: number;
  /** Seconds before the sound starts. */
  onset: number;
  peak: number;
  /** RMS over the active part (onset to end). */
  rms: number;
  rmsDb: number;
  /** K-weighted loudness of the loudest 200 ms, in dB: the "perceived level". */
  loud: number;
  /** Peak-to-RMS ratio in dB. */
  crest: number;
  /** Energy-weighted mean frequency, Hz. */
  centroid: number;
  /** Seconds from onset until the envelope first reaches 90 % of its maximum. */
  attack: number;
  /** Share of energy in sub (<120 Hz), low (120–500), mid (500–4k) and high (>4k) bands; sums to 1. */
  bands: [number, number, number, number];
  silent: boolean;
  clipped: boolean;
  nan: boolean;
}

const db = (x: number): number => (x > 1e-12 ? 20 * Math.log10(x) : -240);

/** In-place radix-2 FFT. `re.length` must be a power of two. */
export function fft(re: Float32Array | Float64Array, im: Float32Array | Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i]; re[i] = re[j]; re[j] = tr;
      const ti = im[i]; im[i] = im[j]; im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < half; k++) {
        const a = i + k, b = a + half;
        const xr = re[b] * cr - im[b] * ci;
        const xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr; im[b] = im[a] - xi;
        re[a] += xr; im[a] += xi;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}

const hannCache = new Map<number, Float32Array>();
const hann = (n: number): Float32Array => {
  let w = hannCache.get(n);
  if (!w) {
    w = new Float32Array(n);
    for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
    hannCache.set(n, w);
  }
  return w;
};

/** Mix channels down to mono (average). */
export function toMono(ch: readonly Float32Array[]): Float32Array {
  if (ch.length === 1) return ch[0];
  const n = ch[0].length;
  const out = new Float32Array(n);
  for (const c of ch) for (let i = 0; i < n; i++) out[i] += c[i];
  const k = 1 / ch.length;
  for (let i = 0; i < n; i++) out[i] *= k;
  return out;
}

/** Averaged power spectrum (Welch). Returns `size/2` bins. */
export function powerSpectrum(x: Float32Array, size = 2048): Float64Array {
  const half = size >> 1;
  const acc = new Float64Array(half);
  const w = hann(size);
  const re = new Float64Array(size), im = new Float64Array(size);
  const hop = half;
  let frames = 0;
  for (let s = 0; s + size <= x.length || (frames === 0 && s === 0); s += hop) {
    for (let i = 0; i < size; i++) {
      re[i] = (s + i < x.length ? x[s + i] : 0) * w[i];
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 0; k < half; k++) acc[k] += re[k] * re[k] + im[k] * im[k];
    frames++;
  }
  if (frames > 1) for (let k = 0; k < half; k++) acc[k] /= frames;
  return acc;
}

interface Biquad { b0: number; b1: number; b2: number; a1: number; a2: number }

/** The two K-weighting stages (ITU-R BS.1770) for an arbitrary sample rate. */
function kWeighting(sr: number): [Biquad, Biquad] {
  // High shelf
  const f0 = 1681.974450955533, G = 3.999843853973347, Q = 0.7071752369554196;
  let K = Math.tan((Math.PI * f0) / sr);
  const Vh = Math.pow(10, G / 20), Vb = Math.pow(Vh, 0.4996667741545416);
  let a0 = 1 + K / Q + K * K;
  const shelf: Biquad = {
    b0: (Vh + (Vb * K) / Q + K * K) / a0,
    b1: (2 * (K * K - Vh)) / a0,
    b2: (Vh - (Vb * K) / Q + K * K) / a0,
    a1: (2 * (K * K - 1)) / a0,
    a2: (1 - K / Q + K * K) / a0,
  };
  // High pass
  const f1 = 38.13547087602444, Q1 = 0.5003270373238773;
  K = Math.tan((Math.PI * f1) / sr);
  a0 = 1 + K / Q1 + K * K;
  const hp: Biquad = { b0: 1, b1: -2, b2: 1, a1: (2 * (K * K - 1)) / a0, a2: (1 - K / Q1 + K * K) / a0 };
  return [shelf, hp];
}

function biquad(x: Float32Array, c: Biquad): Float32Array {
  const y = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = c.b0 * x[i] + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
  }
  return y;
}

/**
 * Loudness of the loudest `window` seconds, K-weighted, summed over channels
 * (so a centred mono sound and its stereo copy read the same as in BS.1770).
 * Sounds shorter than the window are averaged over the whole window, which
 * matches the ear's own integration: very short clicks read quieter.
 */
export function loudness(ch: readonly Float32Array[], sr: number, window = 0.2): number {
  const [shelf, hp] = kWeighting(sr);
  const n = ch[0].length;
  const win = Math.max(1, Math.round(window * sr));
  const sq = new Float64Array(n + 1);
  for (const c of ch) {
    const y = biquad(biquad(c, shelf), hp);
    for (let i = 0; i < n; i++) sq[i + 1] += y[i] * y[i];
  }
  for (let i = 0; i < n; i++) sq[i + 1] += sq[i];
  let best = 0;
  const hop = Math.max(1, Math.round(0.01 * sr));
  if (n <= win) best = sq[n] / win;
  else for (let s = 0; s + win <= n; s += hop) best = Math.max(best, (sq[s + win] - sq[s]) / win);
  return best > 1e-14 ? -0.691 + 10 * Math.log10(best) : -120;
}

/** Integrated (whole-signal) K-weighted loudness with a simple -50 dB gate on 400 ms blocks. */
export function integratedLoudness(ch: readonly Float32Array[], sr: number): number {
  const [shelf, hp] = kWeighting(sr);
  const n = ch[0].length;
  const win = Math.round(0.4 * sr), hop = Math.round(0.1 * sr);
  const sq = new Float64Array(n + 1);
  for (const c of ch) {
    const y = biquad(biquad(c, shelf), hp);
    for (let i = 0; i < n; i++) sq[i + 1] += y[i] * y[i];
  }
  for (let i = 0; i < n; i++) sq[i + 1] += sq[i];
  if (n <= win) return sq[n] > 1e-14 ? -0.691 + 10 * Math.log10(sq[n] / n) : -120;
  let sum = 0, count = 0;
  for (let s = 0; s + win <= n; s += hop) {
    const p = (sq[s + win] - sq[s]) / win;
    if (p > 1e-5) { sum += p; count++; }
  }
  return count ? -0.691 + 10 * Math.log10(sum / count) : -120;
}

/** Measure a rendered sound. `ch` holds one Float32Array per channel. */
export function analyse(ch: readonly Float32Array[], sr: number): Metrics {
  const n = ch[0].length;
  let peak = 0, nan = false;
  for (const c of ch) {
    for (let i = 0; i < n; i++) {
      const v = c[i];
      if (v !== v || v === Infinity || v === -Infinity) { nan = true; continue; }
      const a = v < 0 ? -v : v;
      if (a > peak) peak = a;
    }
  }
  const mono = toMono(ch);
  // Envelope: peak over 2 ms blocks.
  const blk = Math.max(1, Math.round(0.002 * sr));
  const nb = Math.ceil(n / blk);
  const env = new Float32Array(nb);
  for (let b = 0; b < nb; b++) {
    let m = 0;
    const e = Math.min(n, (b + 1) * blk);
    for (let i = b * blk; i < e; i++) {
      let a = 0;
      for (const c of ch) { const v = Math.abs(c[i]); if (v > a) a = v; }
      if (a > m) m = a;
    }
    env[b] = m;
  }
  const thr = Math.max(peak * 0.01, 1e-5);
  let first = -1, last = -1, envMax = 0;
  for (let b = 0; b < nb; b++) {
    if (env[b] > thr) { if (first < 0) first = b; last = b; }
    if (env[b] > envMax) envMax = env[b];
  }
  const silent = nan || peak < 0.003 || first < 0;
  const onset = first < 0 ? 0 : (first * blk) / sr;
  const duration = first < 0 ? 0 : ((last + 1 - first) * blk) / sr;
  let attack = 0;
  if (first >= 0) {
    for (let b = first; b < nb; b++) if (env[b] >= envMax * 0.9) { attack = ((b - first) * blk) / sr; break; }
  }
  let sum = 0, cnt = 0;
  if (first >= 0) {
    const s = first * blk, e = Math.min(n, (last + 1) * blk);
    for (const c of ch) for (let i = s; i < e; i++) { const v = c[i]; if (v === v) sum += v * v; }
    cnt = (e - s) * ch.length;
  }
  const rms = cnt ? Math.sqrt(sum / cnt) : 0;

  const size = 2048;
  const ps = nan ? new Float64Array(size >> 1) : powerSpectrum(mono, size);
  const bands: [number, number, number, number] = [0, 0, 0, 0];
  let tot = 0, wsum = 0;
  for (let k = 1; k < ps.length; k++) {
    const f = (k * sr) / size;
    const p = ps[k];
    tot += p; wsum += p * f;
    bands[f < 120 ? 0 : f < 500 ? 1 : f < 4000 ? 2 : 3] += p;
  }
  if (tot > 0) for (let i = 0; i < 4; i++) bands[i] /= tot;
  return {
    duration, onset, peak, rms,
    rmsDb: db(rms),
    loud: nan ? -120 : loudness(ch, sr),
    crest: rms > 0 ? db(peak / rms) : 0,
    centroid: tot > 0 ? wsum / tot : 0,
    attack, bands, silent,
    clipped: peak >= 0.999,
    nan,
  };
}

export interface Spectrogram { cols: number; rows: number; /** dB values, row 0 = lowest frequency band */ data: Float32Array; fMin: number; fMax: number }

/** Log-frequency spectrogram sized for drawing: `cols` time slices by `rows` bands. */
export function spectrogram(x: Float32Array, sr: number, cols: number, rows: number, fMin = 40, fMax = 18000): Spectrogram {
  const size = 1024, half = size >> 1;
  const w = hann(size);
  const re = new Float32Array(size), im = new Float32Array(size);
  const data = new Float32Array(cols * rows).fill(-120);
  const top = Math.min(fMax, sr / 2);
  const edges = new Float32Array(rows + 1);
  for (let r = 0; r <= rows; r++) edges[r] = fMin * Math.pow(top / fMin, r / rows);
  const span = Math.max(1, x.length - 1);
  for (let c = 0; c < cols; c++) {
    const centre = Math.round(((c + 0.5) / cols) * span);
    const s = centre - half;
    for (let i = 0; i < size; i++) {
      const j = s + i;
      re[i] = (j >= 0 && j < x.length ? x[j] : 0) * w[i];
      im[i] = 0;
    }
    fft(re, im);
    for (let r = 0; r < rows; r++) {
      const k0 = Math.max(1, Math.floor((edges[r] * size) / sr));
      const k1 = Math.min(half - 1, Math.max(k0, Math.ceil((edges[r + 1] * size) / sr) - 1));
      let m = 0;
      for (let k = k0; k <= k1; k++) { const p = re[k] * re[k] + im[k] * im[k]; if (p > m) m = p; }
      // Normalise so a full-scale sine reads ~0 dB.
      data[c * rows + r] = m > 1e-20 ? 10 * Math.log10(m / ((size / 4) * (size / 4))) : -120;
    }
  }
  return { cols, rows, data, fMin, fMax: top };
}
