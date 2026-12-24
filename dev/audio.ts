// Audio bench: a button board for every sound, controls for ambience and
// music, and an offline analysis of the whole catalogue.
//
// The analysis runs on load, fills `window.__audioReport`, and draws a
// waveform and a spectrogram per sound so the catalogue can be checked by eye
// and by number without listening to it.
//
// Query string:  ?g=fire,ui.   analyse only ids with these prefixes
//                ?kind=sfx     analyse only the playable catalogue (also: music, ambience)
//                ?view=grid    hide the button board
//                ?cols=5       grid columns
//                ?extras=0     skip the mix / variation checks

import { AudioEngine, RENDER_ONLY_IDS, renderOfflineScene, scaleNote, targetLoudness, type AmbienceState, type LoopHandle, type MusicState } from '../src/audio';
import { REGIONS } from '../src/audio/ambience';
import { analyse, integratedLoudness, spectrogram, toMono, type Metrics } from '../src/audio/analysis';
import { getRecipe } from '../src/audio/catalogue';
import { trimFor } from '../src/audio/levels';

const audio = new AudioEngine();
const params = new URLSearchParams(location.search);
const filter = (params.get('g') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const kindFilter = params.get('kind');
const cols = Number(params.get('cols') ?? 6);
const extras = params.get('extras') !== '0';
if (params.get('view') === 'grid') document.body.classList.add('gridonly');

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, parent?: HTMLElement): HTMLElementTagNameMap[K] => {
  const e = Object.assign(document.createElement(tag), props);
  parent?.appendChild(e);
  return e;
};

// ---------------------------------------------------------------------------
// Live board
// ---------------------------------------------------------------------------

const volumes = (): void => {
  audio.setVolumes({
    master: Number($<HTMLInputElement>('v-master').value), sfx: Number($<HTMLInputElement>('v-sfx').value),
    music: Number($<HTMLInputElement>('v-music').value), ambience: Number($<HTMLInputElement>('v-ambience').value),
  });
};
for (const k of ['master', 'sfx', 'music', 'ambience']) $(`v-${k}`).addEventListener('input', volumes);
volumes();
$('muffle').addEventListener('input', () => audio.setMuffle(Number($<HTMLInputElement>('muffle').value)));

const unlock = async (): Promise<void> => {
  await audio.unlock();
  $('unlock').textContent = audio.ready ? 'Audio on' : 'Unlock audio';
  $('unlock').classList.toggle('on', audio.ready);
};
$('unlock').addEventListener('click', unlock);

const loops = new Map<string, LoopHandle>();
const pitchInput = $<HTMLInputElement>('pitch');
pitchInput.addEventListener('input', () => { for (const h of loops.values()) h.setPitch(Number(pitchInput.value)); });

let orbit = 0;
const spatial = $<HTMLInputElement>('spatial');
const orbitPos = (): { x: number; y: number; z: number } | undefined =>
  spatial.checked ? { x: Math.sin(orbit) * 8, y: 0, z: -Math.cos(orbit) * 8 } : undefined;

const ids = audio.listIds();
const groupOf = (id: string): string => id.slice(0, id.indexOf('.') < 0 ? id.length : id.indexOf('.'));
const ELEMENTS = ['fire', 'water', 'ice', 'earth', 'air', 'lightning', 'steam', 'neutral'];
const BODY = ['foot', 'jump', 'land', 'dash', 'slide', 'glide', 'swim', 'splash', 'hurt', 'death', 'respawn', 'breath'];
const COMBAT = ['guard', 'turn', 'hit', 'ult', 'status'];
/** The catalogue section an id belongs to: an element name, or body / combat / ui / world / amb / bell / music / ambience. */
const sectionOf = (id: string): string => {
  const g = groupOf(id);
  if (ELEMENTS.includes(g) || g === 'ui' || g === 'amb' || g === 'bell' || g === 'music' || g === 'ambience') return g;
  if (BODY.includes(g)) return 'body';
  if (COMBAT.includes(g)) return 'combat';
  return 'world';
};

function buildBoard(): void {
  const host = $('buttons');
  const sections = new Map<string, string[]>();
  for (const id of ids) {
    const s = sectionOf(id);
    if (!sections.has(s)) sections.set(s, []);
    sections.get(s)!.push(id);
  }
  for (const [name, list] of sections) {
    const row = el('div', { className: 'row' }, host);
    el('span', { className: 'tag', textContent: name }, row);
    for (const id of list) {
      const isLoop = !!getRecipe(id)?.loop;
      const label = ELEMENTS.includes(name) ? id.slice(name.length + 1) : id;
      const b = el('button', { textContent: isLoop ? `${label} ⟳` : label, title: id }, row);
      b.addEventListener('click', async () => {
        await unlock();
        if (isLoop) {
          const h = loops.get(id);
          if (h) { h.stop(0.3); loops.delete(id); b.classList.remove('on'); }
          else { loops.set(id, audio.loop(id, { pitch: Number(pitchInput.value), pos: orbitPos() })); b.classList.add('on'); }
        } else {
          audio.play(id, { pos: orbitPos() });
        }
      });
    }
  }

  // Bells
  const bells = $('bells');
  const size = el('select', {}, bells);
  for (const s of ['chime', 'shrine', 'great']) el('option', { value: s, textContent: s }, size);
  size.value = 'shrine';
  const crackedLabel = el('label', {}, bells);
  const cracked = el('input', { type: 'checkbox' }, crackedLabel);
  crackedLabel.append(' cracked');
  for (let d = -7; d <= 14; d++) {
    const midi = scaleNote(d, 0);
    const b = el('button', { textContent: String(midi) }, bells);
    b.addEventListener('click', async () => {
      await unlock();
      const sz = size.value as 'chime' | 'shrine' | 'great';
      audio.bell(midi + (sz === 'chime' ? 12 : sz === 'great' ? -12 : 0), { size: sz, cracked: cracked.checked, pos: orbitPos() });
    });
  }

  // Music
  const music = $('music');
  let state: MusicState = 'none';
  const intensity = el('input', { type: 'range', min: '0', max: '1', step: '0.01', value: '0.6' });
  const setMusic = (): void => audio.setMusic(state, { intensity: Number(intensity.value) });
  for (const s of ['none', 'menu', 'explore', 'tension', 'combat', 'victory', 'defeat'] as MusicState[]) {
    const b = el('button', { textContent: s }, music);
    b.addEventListener('click', async () => { await unlock(); state = s; setMusic(); });
  }
  const il = el('label', { textContent: 'intensity ' }, music);
  il.appendChild(intensity);
  intensity.addEventListener('input', setMusic);

  // Ambience
  const amb = $('ambience');
  const region = el('select', {}, amb);
  for (const r of REGIONS) el('option', { value: r, textContent: r }, region);
  region.value = 'green';
  const keys: (keyof AmbienceState)[] = ['altitude', 'water', 'waterfall', 'lava', 'wind', 'rain', 'night', 'underwater', 'thunder'];
  const sliders = new Map<string, HTMLInputElement>();
  const push = async (): Promise<void> => {
    await unlock();
    const s: Partial<AmbienceState> = { region: region.value as AmbienceState['region'] };
    for (const k of keys) (s as Record<string, number>)[k] = Number(sliders.get(k)!.value);
    audio.setAmbience(s);
  };
  region.addEventListener('change', push);
  for (const k of keys) {
    const l = el('label', { textContent: `${k} ` }, amb);
    const i = el('input', { type: 'range', min: '0', max: '1', step: '0.01', value: k === 'wind' ? '0.35' : k === 'altitude' ? '0.2' : '0' }, l);
    sliders.set(k, i);
    i.addEventListener('input', push);
  }
  el('button', { textContent: 'start' }, amb).addEventListener('click', push);
}

let last = performance.now();
function frame(now: number): void {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  orbit += dt * 0.8;
  audio.setListener({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -1 });
  const p = orbitPos();
  if (p) for (const h of loops.values()) h.setPos(p);
  audio.update(dt);
  requestAnimationFrame(frame);
}

// ---------------------------------------------------------------------------
// Analysis
// ---------------------------------------------------------------------------

interface Row extends Metrics {
  id: string;
  section: string;
  kind: 'shot' | 'loop' | 'music' | 'ambience';
  /** Rendered length in seconds. */
  length: number;
  target: number;
  /** Measured loudness minus target, dB. */
  dev: number;
  trim: number;
  /** Trim that would hit the target (capped so the peak stays under 0.9). */
  suggestedTrim: number;
  problems: string[];
}

interface Report {
  done: boolean;
  count: number;
  elapsedMs: number;
  sounds: Row[];
  failures: string[];
  warnings: string[];
  sections: Record<string, { n: number; meanDev: number; maxAbsDev: number; minLoud: number; maxLoud: number }>;
  checks: Record<string, unknown>;
  /** Compact text table of the per-sound metrics. */
  table: string;
}

declare global {
  interface Window { __audioReport: Report; __audioTrims: Record<string, number>; __audio: AudioEngine }
}

const report: Report = { done: false, count: 0, elapsedMs: 0, sounds: [], failures: [], warnings: [], sections: {}, checks: {}, table: '' };
window.__audioReport = report;
window.__audioTrims = {};
window.__audio = audio;

/** What a sound is supposed to look like: duration, attack and spectral balance by intent. */
interface Intent { dur?: [number, number]; attackMax?: number; attackMin?: number; centroid?: [number, number]; lowMin?: number; highMin?: number; subMax?: number; highMax?: number }

function intentFor(id: string, isLoop: boolean): Intent {
  const dot = id.indexOf('.');
  const g = dot < 0 ? id : id.slice(0, dot);
  const ev = dot < 0 ? '' : id.slice(dot + 1);
  const it: Intent = {};
  if (ELEMENTS.includes(g)) {
    const byEvent: Record<string, Intent> = {
      'cast.light': { dur: [0.1, 0.8], attackMax: 0.06 },
      'cast.heavy': { dur: [0.35, 1.7], attackMax: 0.12 },
      'impact.light': { dur: [0.06, 0.7], attackMax: 0.02 },
      'impact.heavy': { dur: [0.25, 1.6], attackMax: 0.03 },
      explode: { dur: [0.8, 3.4], attackMax: 0.03 },
      'construct.rise': { dur: [0.5, 1.9], attackMin: 0.12 },
      'construct.break': { dur: [0.3, 1.9], attackMax: 0.06 },
      ult: { dur: [2.2, 5.5], attackMin: 0.3 },
      charge: { dur: [3, 9] }, travel: { dur: [3, 9] }, zone: { dur: [3, 9] },
    };
    Object.assign(it, byEvent[ev]);
    // Nothing may live only below 120 Hz (small speakers would lose it), and only ice, steam and
    // lightning may be mostly above 4 kHz.
    it.subMax = g === 'earth' ? 0.75 : 0.6;
    it.highMax = g === 'ice' || g === 'steam' || g === 'lightning' ? 0.8 : 0.6;
    // Spectral character, checked on the events where the element's voice is not buried under a boom.
    const voiced = ['cast.light', 'impact.light', 'travel', 'zone', 'charge'].includes(ev);
    if (voiced) {
      if (g === 'earth') { it.centroid = [30, 1600]; it.lowMin = 0.45; }
      if (g === 'ice') { it.centroid = [1800, 12000]; it.highMin = 0.25; }
      if (g === 'steam') { it.centroid = [1500, 8000]; it.highMin = 0.2; }
      if (g === 'air') it.centroid = [500, 7000];
      if (g === 'lightning') { it.centroid = [1200, 12000]; it.highMin = 0.15; }
      if (g === 'water') it.centroid = [200, 4000];
      if (g === 'fire') it.centroid = [300, 6000];
      if (g === 'neutral') it.centroid = [60, 3500];
    }
    return it;
  }
  if (isLoop) it.dur = [3, 9];
  if (g === 'foot') { it.dur = [0.03, 0.4]; it.attackMax = 0.04; }
  if (g === 'ui') { it.dur = [0.01, 2.2]; it.attackMax = 0.35; }
  const exact: Record<string, Intent> = {
    'ui.hover': { dur: [0.005, 0.2] }, 'ui.click': { dur: [0.01, 0.3], attackMax: 0.01 }, 'ui.chat': { dur: [0.01, 0.3] },
    'hit.tick': { dur: [0.01, 0.16], attackMax: 0.006 }, 'hit.heavy': { dur: [0.03, 0.4], attackMax: 0.01 },
    'land.hard': { attackMax: 0.02, dur: [0.1, 0.8] }, 'land.soft': { attackMax: 0.03, dur: [0.05, 0.5] },
    'guard.block': { attackMax: 0.01, dur: [0.08, 0.6] }, 'guard.break': { attackMax: 0.02, dur: [0.3, 1.6] },
    'thunder.near': { dur: [3.2, 9], attackMax: 0.06 }, 'thunder.far': { dur: [3.5, 9], attackMin: 0.12, centroid: [20, 400] },
    gong: { dur: [3.5, 12] }, 'bell.great': { dur: [6, 30], subMax: 0.9 }, 'bell.shrine': { dur: [2.5, 14] }, 'bell.chime': { dur: [0.6, 4] }, 'bell.cracked': { dur: [0.2, 1.8] },
    waterfall: { centroid: [500, 6000] }, lava: { centroid: [20, 1200], lowMin: 0.5 }, 'boulder.roll': { centroid: [20, 1200], lowMin: 0.5 },
    'pipe.sing': { centroid: [250, 1500] }, death: { dur: [0.6, 3] }, 'lake.drain': { dur: [3.5, 7] }, geyser: { dur: [2, 5] },
    'shrine.wake': { dur: [1.8, 6] }, 'bird.flush': { dur: [0.8, 2.5] },
  };
  Object.assign(it, exact[id]);
  return it;
}

const fmt = (x: number, d = 1): string => (Number.isFinite(x) ? x.toFixed(d) : '—');

async function measure(id: string): Promise<{ row: Row; mono: Float32Array; sr: number }> {
  const isMusic = id.startsWith('music.'), isAmb = id.startsWith('ambience.');
  const rec = isMusic || isAmb ? null : getRecipe(id);
  const buf = await audio.renderOffline(id);
  const ch = [buf.getChannelData(0), buf.numberOfChannels > 1 ? buf.getChannelData(1) : buf.getChannelData(0)];
  const m = analyse(ch, buf.sampleRate);
  const kind: Row['kind'] = isMusic ? 'music' : isAmb ? 'ambience' : rec?.loop ? 'loop' : 'shot';
  const problems: string[] = [];
  let target: number, loud = m.loud;
  if (isMusic || isAmb) {
    loud = integratedLoudness(ch, buf.sampleRate);
    target = isMusic ? MUSIC_TARGET[id] ?? -22 : -30;
  } else {
    target = targetLoudness(id);
  }
  const dev = loud - target;
  const trim = isMusic || isAmb ? 1 : trimFor(id);
  let suggested = trim * Math.pow(10, -dev / 20);
  const peakAfter = (m.peak / trim) * suggested;
  if (peakAfter > 0.9) suggested *= 0.9 / peakAfter;

  if (m.nan) problems.push('NaN');
  if (m.silent) problems.push('silent');
  if (m.clipped) problems.push(`clipped (peak ${fmt(m.peak, 2)})`);
  if (!isMusic && !isAmb) {
    if (Math.abs(dev) > 2) problems.push(`loudness ${fmt(loud)} vs target ${target} (${dev > 0 ? '+' : ''}${fmt(dev)} dB)`);
    const it = intentFor(id, kind === 'loop');
    if (it.dur && (m.duration < it.dur[0] || m.duration > it.dur[1])) problems.push(`duration ${fmt(m.duration, 2)} s outside ${it.dur[0]}–${it.dur[1]}`);
    if (it.attackMax !== undefined && m.attack > it.attackMax) problems.push(`attack ${fmt(m.attack * 1000, 0)} ms > ${it.attackMax * 1000}`);
    if (it.attackMin !== undefined && m.attack < it.attackMin) problems.push(`attack ${fmt(m.attack * 1000, 0)} ms < ${it.attackMin * 1000}`);
    if (it.centroid && (m.centroid < it.centroid[0] || m.centroid > it.centroid[1])) problems.push(`centroid ${fmt(m.centroid, 0)} Hz outside ${it.centroid[0]}–${it.centroid[1]}`);
    if (it.lowMin !== undefined && m.bands[0] + m.bands[1] < it.lowMin) problems.push(`low share ${fmt((m.bands[0] + m.bands[1]) * 100, 0)} % < ${it.lowMin * 100}`);
    if (it.highMin !== undefined && m.bands[3] < it.highMin) problems.push(`high share ${fmt(m.bands[3] * 100, 0)} % < ${it.highMin * 100}`);
    const subMax = it.subMax ?? (kind === 'loop' || m.duration > 1.5 ? 0.8 : 0.85);
    if (m.bands[0] > subMax) problems.push(`sub share ${fmt(m.bands[0] * 100, 0)} % > ${subMax * 100}`);
    if (it.highMax !== undefined && m.bands[3] > it.highMax) problems.push(`high share ${fmt(m.bands[3] * 100, 0)} % > ${it.highMax * 100}`);
  } else if (isMusic) {
    if (Math.abs(dev) > 3) problems.push(`loudness ${fmt(loud)} vs target ${target}`);
  } else if (loud < -44 || loud > -20) {
    problems.push(`ambience loudness ${fmt(loud)} outside -44…-20`);
  }
  const row: Row = { ...m, loud, id, section: sectionOf(id), kind, length: buf.duration, target, dev, trim, suggestedTrim: suggested, problems };
  return { row, mono: toMono(ch), sr: buf.sampleRate };
}

/** Integrated-loudness targets for the score, per rendered state. */
const MUSIC_TARGET: Record<string, number> = {
  'music.menu': -24, 'music.explore': -27, 'music.tension': -23, 'music.combat.0': -22, 'music.combat.50': -20.5, 'music.combat.100': -19,
  'music.victory': -19, 'music.defeat': -22,
};

/** Single-hue ramp for the spectrogram: dark surface → amber → near white. */
const ramp = (() => {
  const lut = new Uint8ClampedArray(256 * 3);
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    lut[i * 3] = 10 + 245 * Math.pow(t, 0.8);
    lut[i * 3 + 1] = 13 + 215 * Math.pow(t, 1.5);
    lut[i * 3 + 2] = 17 + 180 * Math.pow(t, 3.2);
  }
  return lut;
})();

function drawCard(row: Row, mono: Float32Array, sr: number, host: HTMLElement): void {
  const fail = row.nan || row.silent || row.clipped;
  const card = el('div', { className: `card${fail ? ' fail' : row.problems.length ? ' warn' : ''}` }, host);
  const head = el('div', { className: 'id' }, card);
  el('span', { textContent: row.id }, head);
  el('span', { textContent: `${row.kind} · ${fmt(row.length, 2)} s` }, head);
  const W = 300, H1 = 46, H2 = 84;
  const cv = el('canvas', { width: W, height: H1 + H2 + 2 }, card);
  const g = cv.getContext('2d')!;
  // Waveform: min/max per column, scaled to the peak so the shape is readable at any level.
  const scale = row.peak > 0 ? 0.95 / Math.max(row.peak, 0.02) : 1;
  g.fillStyle = '#d9a441';
  const n = mono.length;
  for (let x = 0; x < W; x++) {
    const a = Math.floor((x / W) * n), b = Math.max(a + 1, Math.floor(((x + 1) / W) * n));
    let lo = 0, hi = 0;
    for (let i = a; i < b; i++) { const v = mono[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
    const y0 = H1 / 2 - hi * scale * (H1 / 2), y1 = H1 / 2 - lo * scale * (H1 / 2);
    g.fillRect(x, y0, 1, Math.max(1, y1 - y0));
  }
  // Spectrogram: log frequency 40 Hz – 18 kHz, -84…-12 dB.
  const sp = spectrogram(mono, sr, W, H2);
  const img = g.createImageData(W, H2);
  for (let x = 0; x < W; x++) {
    for (let r = 0; r < H2; r++) {
      const db = sp.data[x * H2 + r];
      const t = Math.max(0, Math.min(255, Math.round(((db + 84) / 72) * 255)));
      const o = ((H2 - 1 - r) * W + x) * 4;
      img.data[o] = ramp[t * 3]; img.data[o + 1] = ramp[t * 3 + 1]; img.data[o + 2] = ramp[t * 3 + 2]; img.data[o + 3] = 255;
    }
  }
  g.putImageData(img, 0, H1 + 2);
  // Frequency guides at 100 Hz, 1 kHz, 10 kHz.
  g.fillStyle = 'rgba(230,233,238,0.55)';
  g.font = '9px ui-monospace, monospace';
  for (const [f, label] of [[100, '100'], [1000, '1k'], [10000, '10k']] as [number, string][]) {
    const r = (Math.log(f / sp.fMin) / Math.log(sp.fMax / sp.fMin)) * H2;
    const y = H1 + 2 + H2 - r;
    g.fillRect(0, y, 5, 1);
    g.fillText(label, 7, y + 3);
  }
  const b = row.bands.map((x) => Math.round(x * 100));
  el('div', {
    className: 'm',
    textContent:
      `dur ${fmt(row.duration, 2)}s  atk ${fmt(row.attack * 1000, 0)}ms  peak ${fmt(row.peak, 2)}  crest ${fmt(row.crest, 0)}dB\n` +
      `loud ${fmt(row.loud)} (target ${row.target}, ${row.dev >= 0 ? '+' : ''}${fmt(row.dev)})  rms ${fmt(row.rmsDb)}dB\n` +
      `centroid ${fmt(row.centroid, 0)}Hz  sub/low/mid/high ${b.join('/')}%`,
  }, card);
  if (row.problems.length) el('div', { className: 'flag', textContent: `${fail ? '✕ FAIL' : '! CHECK'}: ${row.problems.join('; ')}` }, card);
}

/** Normalised correlation at zero lag between two mono signals. */
function similarity(a: Float32Array, b: Float32Array): number {
  const n = Math.min(a.length, b.length);
  let ab = 0, aa = 0, bb = 0;
  for (let i = 0; i < n; i++) { ab += a[i] * b[i]; aa += a[i] * a[i]; bb += b[i] * b[i]; }
  return aa > 0 && bb > 0 ? ab / Math.sqrt(aa * bb) : 1;
}

async function extraChecks(): Promise<void> {
  const mono = (b: AudioBuffer): Float32Array => toMono([b.getChannelData(0), b.getChannelData(1)]);
  const chans = (b: AudioBuffer): Float32Array[] => [b.getChannelData(0), b.getChannelData(1)];

  // 1. The bus chain passes quiet material at unity (compressor make-up is cancelled).
  const raw = analyse(chans(await audio.renderOffline('_test.sine', 1.2, { chain: false })), 48000);
  const viaChain = analyse(chans(await audio.renderOffline('_test.sine', 1.2, { chain: true })), 48000);
  const unityDb = viaChain.rmsDb - raw.rmsDb;
  report.checks.chainUnityDb = Number(unityDb.toFixed(2));
  if (Math.abs(unityDb) > 0.5) report.failures.push(`bus chain is not unity for quiet signals: ${fmt(unityDb, 2)} dB`);

  // 2. Repeats are never identical: the same id with different seeds must differ.
  const variation: Record<string, number> = {};
  for (const id of ['foot.rock', 'fire.impact.light', 'earth.impact.heavy', 'water.cast.light', 'guard.block', 'ice.explode']) {
    const a = mono(await audio.renderOffline(id, 1.2, { seed: 11 }));
    const b = mono(await audio.renderOffline(id, 1.2, { seed: 12 }));
    const c = mono(await audio.renderOffline(id, 1.2, { seed: 11 }));
    variation[id] = Number(similarity(a, b).toFixed(3));
    if (similarity(a, b) > 0.98) report.failures.push(`${id}: two plays are identical (similarity ${fmt(similarity(a, b), 3)})`);
    if (similarity(a, c) < 0.9999) report.failures.push(`${id}: the same seed did not reproduce`);
  }
  report.checks.variation = variation;

  // 3. Stress: everything at once must stay under full scale and inside the voice budget.
  let maxVoices = 0;
  const loudIds = ids.filter((i) => /\.(explode|ult|impact\.heavy)$/.test(i) || ['thunder.near', 'gong', 'guard.break', 'hit.kill', 'ult.cast'].includes(i));
  let k = 0;
  const stress = await renderOfflineScene(5, (e, t) => {
    if (t === 0) {
      e.setMusic('combat', 1);
      e.setAmbience({ region: 'kiln', lava: 1, rain: 1, wind: 1, thunder: 1, altitude: 0.5 });
      e.loop('lava'); e.loop('waterfall'); e.loop('fire.zone'); e.loop('lightning.charge');
    }
    if (t >= 1 && t < 3) {
      // Twelve loud sounds every 50 ms, in a ring around the listener and on top of it.
      for (let j = 0; j < 12; j++) {
        const a = (k * 2.399) % (Math.PI * 2);
        e.play(loudIds[k % loudIds.length], j % 3 === 0 ? {} : { pos: { x: Math.cos(a) * (2 + (k % 7)), y: 0, z: Math.sin(a) * (2 + (k % 7)) } });
        k++;
      }
      e.bell(38 + (k % 5) * 7, { size: 'great' });
    }
    maxVoices = Math.max(maxVoices, e.voiceCount());
  });
  const sm = analyse(chans(stress), 48000);
  report.checks.stress = { peak: Number(sm.peak.toFixed(3)), loud: Number(sm.loud.toFixed(1)), nan: sm.nan, maxVoices, soundsRequested: k };
  if (sm.nan) report.failures.push('stress mix: NaN');
  if (sm.peak > 1.0) report.failures.push(`stress mix: peak ${fmt(sm.peak, 3)} exceeds full scale`);
  if (maxVoices > 32) report.failures.push(`stress mix: ${maxVoices} voices exceed the budget of 32`);

  // 4. A normal busy moment should sit well below the limiter.
  let j = 0;
  const typical = await renderOfflineScene(8, (e, t) => {
    if (t === 0) { e.setMusic('combat', 0.7); e.setAmbience({ region: 'green', wind: 0.4, water: 0.3 }); e.setVolumes({ master: 0.8, sfx: 0.9, music: 0.5, ambience: 0.7 }); }
    const beat = Math.round(t / 0.05);
    if (beat % 6 === 0) e.play(['foot.grass', 'foot.rock'][j++ % 2]);
    if (beat % 16 === 3) e.play(['fire.cast.light', 'water.cast.light', 'air.cast.light', 'earth.cast.heavy'][(beat >> 4) % 4], { pos: { x: 4, y: 0, z: -6 } });
    if (beat % 16 === 9) e.play(['fire.impact.light', 'water.impact.heavy', 'air.impact.light', 'earth.impact.heavy'][(beat >> 4) % 4], { pos: { x: -3, y: 0, z: -9 } });
    if (beat % 16 === 10) e.play('hit.tick', { pitch: 1 + ((beat >> 4) % 6) * 0.06 });
    if (beat === 100) e.play('fire.explode', { pos: { x: 6, y: 0, z: -12 } });
  });
  const tm = analyse(chans(typical), 48000);
  report.checks.typical = { peak: Number(tm.peak.toFixed(3)), loud: Number(integratedLoudness(chans(typical), 48000).toFixed(1)) };

  // 5. State changes: explore → combat → victory keeps sounding and never clips.
  const journey = await renderOfflineScene(24, (e, t) => {
    if (t === 0) e.setMusic('explore');
    if (Math.abs(t - 4) < 0.01) e.setMusic('tension');
    if (Math.abs(t - 9) < 0.01) e.setMusic('combat', 0.9);
    if (Math.abs(t - 15) < 0.01) e.setMusic('victory');
  });
  const jc = chans(journey);
  const seg = (a: number, b: number): number => {
    const s = jc.map((c) => c.subarray(Math.floor(a * 48000), Math.floor(b * 48000)));
    return Number(integratedLoudness(s, 48000).toFixed(1));
  };
  report.checks.journey = { explore: seg(0, 4), tension: seg(5.5, 9), combat: seg(10.5, 15), victory: seg(15.2, 21), after: seg(22, 24), peak: Number(analyse(jc, 48000).peak.toFixed(3)) };
  const jv = report.checks.journey as Record<string, number>;
  for (const key of ['tension', 'combat', 'victory']) if (jv[key] < -45) report.failures.push(`music journey: "${key}" segment is silent (${jv[key]} dB)`);
}

async function analyseAll(): Promise<void> {
  const t0 = performance.now();
  const grid = $('grid');
  grid.innerHTML = '';
  grid.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
  report.done = false;
  report.sounds = []; report.failures = []; report.warnings = []; report.sections = {}; report.checks = {};
  const pool = kindFilter === 'sfx' ? ids : kindFilter ? RENDER_ONLY_IDS.filter((id) => id.startsWith(kindFilter)) : [...ids, ...RENDER_ONLY_IDS];
  const all = pool.filter((id) => filter.length === 0 || filter.some((f) => id.startsWith(f)));
  report.count = all.length;
  let done = 0;
  for (const id of all) {
    try {
      const { row, mono, sr } = await measure(id);
      report.sounds.push(row);
      const hard = row.nan || row.silent || row.clipped;
      for (const p of row.problems) (hard || /loudness|duration|attack|centroid|share/.test(p) ? report.failures : report.warnings).push(`${id}: ${p}`);
      drawCard(row, mono, sr, grid);
      if (row.kind === 'shot' || row.kind === 'loop') window.__audioTrims[id] = Number(row.suggestedTrim.toFixed(3));
    } catch (e) {
      report.failures.push(`${id}: render threw ${(e as Error).message}`);
    }
    done++;
    if (done % 8 === 0) {
      $('progress').textContent = `${done} / ${all.length}`;
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  if (extras && filter.length === 0 && !kindFilter) {
    $('progress').textContent = 'mix checks…';
    try { await extraChecks(); } catch (e) { report.failures.push(`extra checks threw: ${(e as Error).message}`); }
  }
  for (const r of report.sounds) {
    const s = (report.sections[r.section] ??= { n: 0, meanDev: 0, maxAbsDev: 0, minLoud: 0, maxLoud: -200 });
    s.n++;
    s.meanDev += r.dev;
    s.maxAbsDev = Math.max(s.maxAbsDev, Math.abs(r.dev));
    s.minLoud = s.n === 1 ? r.loud : Math.min(s.minLoud, r.loud);
    s.maxLoud = Math.max(s.maxLoud, r.loud);
  }
  for (const k in report.sections) {
    const s = report.sections[k];
    s.meanDev = Number((s.meanDev / s.n).toFixed(2));
    s.maxAbsDev = Number(s.maxAbsDev.toFixed(2));
    s.minLoud = Number(s.minLoud.toFixed(1));
    s.maxLoud = Number(s.maxLoud.toFixed(1));
  }
  report.table = report.sounds.map((r) =>
    `${r.id.padEnd(26)} ${r.kind.padEnd(5)} dur ${fmt(r.duration, 2).padStart(5)} atk ${fmt(r.attack * 1000, 0).padStart(4)} pk ${fmt(r.peak, 2)} loud ${fmt(r.loud).padStart(6)} tgt ${String(r.target).padStart(5)} dev ${fmt(r.dev).padStart(5)} cen ${fmt(r.centroid, 0).padStart(5)} b ${r.bands.map((x) => Math.round(x * 100)).join('/')} trim ${fmt(r.trim, 2)}→${fmt(r.suggestedTrim, 2)}${r.problems.length ? '  !! ' + r.problems.join('; ') : ''}`,
  ).join('\n');
  report.elapsedMs = Math.round(performance.now() - t0);
  report.done = true;
  $('progress').textContent = `${all.length} sounds in ${(report.elapsedMs / 1000).toFixed(1)} s`;
  $('status').textContent = report.failures.length ? `✕ ${report.failures.length} failures` : '✓ all checks pass';
  const lines = [
    `${report.sounds.length} sounds analysed · ${report.failures.length} failures · ${report.warnings.length} warnings`,
    ...Object.entries(report.sections).map(([k, s]) => `  ${k.padEnd(10)} n=${String(s.n).padStart(2)}  loudness ${s.minLoud}…${s.maxLoud} dB  mean dev ${s.meanDev >= 0 ? '+' : ''}${s.meanDev}  max |dev| ${s.maxAbsDev}`),
    Object.keys(report.checks).length ? `checks: ${JSON.stringify(report.checks)}` : '',
    ...report.failures.map((f) => `✕ ${f}`),
    ...report.warnings.map((f) => `! ${f}`),
  ];
  $('summary').textContent = lines.filter(Boolean).join('\n');
}

$('rerun').addEventListener('click', () => { void analyseAll(); });
$('copy-trims').addEventListener('click', () => { void navigator.clipboard?.writeText(JSON.stringify(window.__audioTrims, null, 1)); });

buildBoard();
requestAnimationFrame(frame);
void analyseAll();
