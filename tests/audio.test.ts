import { describe, expect, it } from 'vitest';
import { AudioEngine, RENDER_ONLY_IDS } from '../src/audio';
import { analyse, fft, integratedLoudness, loudness, powerSpectrum, spectrogram, toMono } from '../src/audio/analysis';
import { BELLS, bellDecay } from '../src/audio/bells';
import { getRecipe, hasId, listIds } from '../src/audio/catalogue';
import { compMakeupDb } from '../src/audio/graph';
import { targetLoudness, trimFor } from '../src/audio/levels';
import { ELEMENTS, resolveId } from '../src/audio/resolve';
import { D4_HZ, MODES, QUIRE_STEPS, ROOT_MIDI, inScale, ladder, noteToFreq, scaleNote, snapToScale } from '../src/audio/scale';
import { Composer, euclid, type Instr, type LoopingState, type ScoreBar } from '../src/audio/score';
import { bufferData, type BufKind } from '../src/audio/synth';
import { RateLimiter, airCutoff, audibility, distanceGain, pickSteal } from '../src/audio/voices';

const SR = 48000;
const sine = (f: number, amp: number, seconds: number, decay = 0): Float32Array => {
  const d = new Float32Array(Math.round(seconds * SR));
  for (let i = 0; i < d.length; i++) d[i] = amp * Math.sin((2 * Math.PI * f * i) / SR) * (decay ? Math.exp(-i / (decay * SR)) : 1);
  return d;
};

describe('Quire scale', () => {
  it('is anchored on D and repeats at the octave', () => {
    expect(noteToFreq(62)).toBeCloseTo(D4_HZ, 3);
    expect(noteToFreq(ROOT_MIDI) * 2).toBeCloseTo(noteToFreq(ROOT_MIDI + 12), 6);
    expect(noteToFreq(74) / noteToFreq(50)).toBeCloseTo(4, 6);
  });

  it('tunes its fifths and fourths pure', () => {
    expect(noteToFreq(69) / noteToFreq(62)).toBeCloseTo(3 / 2, 4); // D–A
    expect(noteToFreq(67) / noteToFreq(62)).toBeCloseTo(4 / 3, 4); // D–G
    expect(noteToFreq(64) / noteToFreq(62)).toBeCloseTo(9 / 8, 4); // D–E
  });

  it('rises monotonically', () => {
    for (let m = 24; m < 108; m++) expect(noteToFreq(m + 1)).toBeGreaterThan(noteToFreq(m));
  });

  it('indexes degrees across octaves', () => {
    expect(scaleNote(0)).toBe(ROOT_MIDI);
    expect(scaleNote(7)).toBe(ROOT_MIDI + 12);
    expect(scaleNote(-1)).toBe(ROOT_MIDI - 2);
    expect(scaleNote(2, 1)).toBe(ROOT_MIDI + 12 + 3);
    for (let d = -14; d < 21; d++) expect(inScale(scaleNote(d))).toBe(true);
  });

  it('snaps stray notes into the scale', () => {
    for (let m = 30; m < 100; m++) {
      const s = snapToScale(m);
      expect(inScale(s)).toBe(true);
      expect(Math.abs(s - m)).toBeLessThanOrEqual(1);
      if (inScale(m)) expect(s).toBe(m);
    }
  });

  it('builds ladders that stay in their mode', () => {
    for (const mode of Object.values(MODES)) {
      for (const step of mode) expect(QUIRE_STEPS).toContain(step);
      const l = ladder(mode, 50, 86);
      expect(l.length).toBeGreaterThan(8);
      for (let i = 1; i < l.length; i++) expect(l[i]).toBeGreaterThan(l[i - 1]);
      for (const m of l) expect(mode).toContain((((m - ROOT_MIDI) % 12) + 12) % 12);
    }
  });
});

describe('catalogue', () => {
  const ELEMENT_EVENTS = ['cast.light', 'cast.heavy', 'charge', 'travel', 'impact.light', 'impact.heavy', 'explode', 'construct.rise', 'construct.break', 'zone', 'ult'];
  const REQUIRED = [
    ...ELEMENTS.flatMap((e) => ELEMENT_EVENTS.map((ev) => `${e}.${ev}`)),
    'foot.grass', 'foot.dirt', 'foot.rock', 'foot.sand', 'foot.wood', 'foot.water', 'foot.snow', 'foot.bronze', 'foot.mud',
    'jump', 'land.soft', 'land.hard', 'dash', 'slide', 'glide', 'swim', 'splash.small', 'splash.big', 'hurt.light', 'hurt.heavy', 'death', 'respawn', 'breath.empty',
    'guard.up', 'guard.block', 'guard.break', 'turn.success', 'turn.whiff', 'hit.tick', 'hit.heavy', 'hit.kill', 'ult.ready', 'ult.cast',
    'status.burn', 'status.freeze', 'status.shock', 'status.soak',
    'ui.hover', 'ui.click', 'ui.back', 'ui.join', 'ui.leave', 'ui.countdown', 'ui.start', 'ui.ping', 'ui.award', 'ui.error', 'ui.unlock', 'ui.chat',
    'gong', 'vent.flare', 'updraft', 'waterfall', 'lava', 'thunder.near', 'thunder.far', 'geyser', 'tile.crumble', 'boulder.roll', 'pipe.sing', 'bird.flush', 'shrine.wake', 'lake.drain',
  ];
  const LOOPS = [
    ...ELEMENTS.flatMap((e) => ['charge', 'travel', 'zone'].map((ev) => `${e}.${ev}`)),
    'slide', 'glide', 'updraft', 'waterfall', 'lava', 'boulder.roll', 'pipe.sing',
  ];

  it('authors every required id', () => {
    const ids = new Set(listIds());
    const missing = REQUIRED.filter((id) => !ids.has(id));
    expect(missing).toEqual([]);
    expect(REQUIRED.length).toBe(88 + 23 + 14 + 12 + 14);
  });

  it('marks exactly the sustained sounds as loops', () => {
    for (const id of listIds()) expect(getRecipe(id)?.loop, id).toBe(LOOPS.includes(id));
  });

  it('lists no hidden or duplicate ids', () => {
    const ids = listIds();
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.some((id) => id.startsWith('_'))).toBe(false);
    expect(hasId('_test.sine')).toBe(true);
  });

  it('gives every id a calibrated trim and a target', () => {
    for (const id of listIds()) {
      const trim = trimFor(id);
      expect(trim, id).toBeGreaterThan(0.02);
      expect(trim, id).toBeLessThan(4);
      expect(targetLoudness(id), id).toBeLessThanOrEqual(-10);
      expect(targetLoudness(id), id).toBeGreaterThanOrEqual(-34);
    }
  });

  it('keeps the loudness hierarchy', () => {
    const t = targetLoudness;
    expect(t('foot.grass')).toBeLessThan(t('fire.cast.light'));
    expect(t('fire.cast.light')).toBeLessThan(t('fire.cast.heavy'));
    expect(t('fire.impact.light')).toBeLessThan(t('fire.impact.heavy'));
    expect(t('fire.impact.heavy')).toBeLessThan(t('fire.explode'));
    expect(t('fire.explode')).toBeLessThan(t('fire.ult'));
    expect(t('ui.hover')).toBeLessThan(t('ui.click'));
    expect(t('thunder.far')).toBeLessThan(t('thunder.near'));
    for (const e of ELEMENTS) expect(t(`${e}.ult`)).toBe(t('fire.ult'));
  });

  it('offers render-only ids for the score and every region', () => {
    expect(RENDER_ONLY_IDS).toContain('music.combat.100');
    for (const r of ['bowl', 'reedcrown', 'kiln', 'terraces', 'drumhead', 'green', 'coast', 'fen', 'grove']) expect(RENDER_ONLY_IDS).toContain(`ambience.${r}`);
  });
});

describe('id fallbacks', () => {
  const has = hasId;
  it('returns authored ids unchanged', () => {
    for (const id of listIds()) expect(resolveId(id, has)).toBe(id);
  });

  it('drops unknown variants', () => {
    expect(resolveId('fire.impact.light.3', has)).toBe('fire.impact.light');
    expect(resolveId('foot.rock.left', has)).toBe('foot.rock');
    expect(resolveId('ui.click.soft', has)).toBe('ui.click');
  });

  it('maps element and event aliases', () => {
    expect(resolveId('flame.cast', has)).toBe('fire.cast.light');
    expect(resolveId('frost.shatter', has)).toBe('ice.construct.break');
    expect(resolveId('stone.wall', has)).toBe('earth.construct.rise');
    expect(resolveId('wind.projectile', has)).toBe('air.travel');
    expect(resolveId('shock.boom', has)).toBe('lightning.explode');
    expect(resolveId('water.impact', has)).toBe('water.impact.light');
    expect(resolveId('steam.ultimate', has)).toBe('steam.ult');
  });

  it('falls back by group, then to plain force', () => {
    expect(resolveId('foot.glass', has)).toBe('foot.dirt');
    expect(resolveId('ui.whatever', has)).toBe('ui.click');
    expect(resolveId('guard.parry', has)).toBe('guard.block');
    expect(resolveId('water.unknownevent', has)?.startsWith('water.')).toBe(true);
    expect(resolveId('zzz.qqq', has)).toBe('neutral.impact.light');
    expect(resolveId('', has)).toBe('neutral.impact.light');
  });

  it('always resolves to something authored', () => {
    const words = ['fire', 'bolt', 'cast', 'heavy', 'x', 'impact', 'ui', 'foot', 'zone', 'loop', '9', 'ult'];
    for (const a of words) for (const b of words) for (const c of ['', '.light', '.q']) {
      const r = resolveId(`${a}.${b}${c}`, has);
      expect(r && hasId(r), `${a}.${b}${c} -> ${r}`).toBe(true);
    }
  });
});

describe('analysis', () => {
  it('finds a sine in the spectrum', () => {
    const n = 2048;
    const re = new Float64Array(n), im = new Float64Array(n);
    for (let i = 0; i < n; i++) re[i] = Math.sin((2 * Math.PI * 64 * i) / n);
    fft(re, im);
    let best = 0, bestMag = 0;
    for (let k = 0; k < n / 2; k++) { const m = Math.hypot(re[k], im[k]); if (m > bestMag) { bestMag = m; best = k; } }
    expect(best).toBe(64);
    expect(bestMag).toBeCloseTo(n / 2, 3);
  });

  it('measures a struck, decaying tone', () => {
    const x = sine(1000, 0.5, 1.2, 0.08);
    const m = analyse([x, x], SR);
    expect(m.silent).toBe(false);
    expect(m.clipped).toBe(false);
    expect(m.nan).toBe(false);
    expect(m.peak).toBeGreaterThan(0.45);
    expect(m.peak).toBeLessThanOrEqual(0.5);
    expect(m.attack).toBeLessThan(0.005);
    // -40 dB of an 80 ms time constant is reached after 0.08 * ln(100) = 0.37 s.
    expect(m.duration).toBeGreaterThan(0.33);
    expect(m.duration).toBeLessThan(0.41);
    expect(m.centroid).toBeGreaterThan(900);
    expect(m.centroid).toBeLessThan(1100);
    expect(m.bands[2]).toBeGreaterThan(0.95);
  });

  it('sees a slow swell as a slow attack', () => {
    const x = sine(400, 0.4, 1.5);
    for (let i = 0; i < x.length; i++) x[i] *= Math.min(1, i / (0.5 * SR));
    const m = analyse([x], SR);
    expect(m.attack).toBeGreaterThan(0.35);
    expect(m.attack).toBeLessThan(0.55);
  });

  it('flags silence, clipping and NaN', () => {
    expect(analyse([new Float32Array(SR)], SR).silent).toBe(true);
    expect(analyse([sine(500, 1.2, 0.2)], SR).clipped).toBe(true);
    const bad = sine(500, 0.2, 0.2);
    bad[100] = NaN;
    const m = analyse([bad], SR);
    expect(m.nan).toBe(true);
    expect(m.silent).toBe(true);
  });

  it('tracks level in dB and hears mids louder than sub-bass', () => {
    const a = loudness([sine(1000, 0.1, 1)], SR);
    const b = loudness([sine(1000, 0.2, 1)], SR);
    expect(b - a).toBeCloseTo(6.02, 1);
    const low = loudness([sine(40, 0.1, 1)], SR);
    expect(a - low).toBeGreaterThan(3);
    const il = integratedLoudness([sine(1000, 0.1, 3)], SR);
    expect(Math.abs(il - a)).toBeLessThan(1);
  });

  it('splits power into bands and mixes to mono', () => {
    const lo = sine(60, 0.3, 1), hi = sine(8000, 0.3, 1);
    const mono = toMono([lo, hi]);
    expect(mono.length).toBe(lo.length);
    const m = analyse([mono], SR);
    expect(m.bands[0]).toBeGreaterThan(0.4);
    expect(m.bands[3]).toBeGreaterThan(0.4);
    expect(m.bands[1] + m.bands[2]).toBeLessThan(0.05);
    const ps = powerSpectrum(hi, 2048);
    expect(ps.length).toBe(1024);
  });

  it('draws a spectrogram with energy on the right row', () => {
    const sp = spectrogram(sine(1000, 0.5, 1), SR, 40, 60);
    expect(sp.data.length).toBe(40 * 60);
    const row = Math.round((Math.log(1000 / sp.fMin) / Math.log(sp.fMax / sp.fMin)) * 60);
    let best = 0, bestV = -Infinity;
    for (let r = 0; r < 60; r++) { const v = sp.data[20 * 60 + r]; if (v > bestV) { bestV = v; best = r; } }
    expect(Math.abs(best - row)).toBeLessThanOrEqual(2);
  });
});

describe('voices', () => {
  it('steals the least audible voice, oldest among equals', () => {
    const now = 1;
    const voices = [
      { level: 0.8, start: 0.9, end: 2 },
      { level: 0.1, start: 0.5, end: 2 },
      { level: 0.1, start: 0.2, end: 1.7 },
      { level: 0.5, start: 0, end: 1.05 },
    ];
    expect(pickSteal(voices, now, 1)).toBe(2);
    expect(pickSteal([{ level: 0.3, start: 0.5, end: 3 }, { level: 0.3, start: 0.2, end: 2.7 }], 0.2, 1)).toBe(1);
  });

  it('drops the newcomer when it is the quietest', () => {
    const voices = [{ level: 0.8, start: 0, end: 2 }, { level: 0.6, start: 0, end: 2 }];
    expect(pickSteal(voices, 0.1, 0.01)).toBe(-1);
    expect(pickSteal([], 0, 1)).toBe(-1);
  });

  it('lets voices fade in importance as they age', () => {
    const v = { level: 1, start: 0, end: 2 };
    expect(audibility(v, 0)).toBe(1);
    expect(audibility(v, 1)).toBeCloseTo(0.625, 5);
    expect(audibility(v, 5)).toBeCloseTo(0.25, 5);
  });

  it('limits bursts of one id but not different ids', () => {
    const r = new RateLimiter(0.03, 2);
    expect(r.allow('a', 1)).toBe(true);
    expect(r.allow('a', 1.001)).toBe(true);
    expect(r.allow('a', 1.002)).toBe(false);
    expect(r.allow('b', 1.002)).toBe(true);
    expect(r.allow('a', 1.05)).toBe(true);
  });

  it('models distance', () => {
    expect(distanceGain(0, 4)).toBe(1);
    expect(distanceGain(4, 4)).toBe(1);
    expect(distanceGain(8, 4)).toBeCloseTo(0.5, 6);
    expect(distanceGain(40, 4)).toBeLessThan(distanceGain(20, 4));
    expect(airCutoff(0, 4)).toBe(20000);
    expect(airCutoff(60, 4)).toBeLessThan(airCutoff(20, 4));
    expect(airCutoff(1e6, 4)).toBe(1200);
  });
});

describe('mix maths', () => {
  it('predicts the compressor make-up gain browsers apply', () => {
    // Measured in Chromium with a -40 dBFS tone (see dev/audio.ts): 4.48, 4.99, 4.71, 1.71 dB.
    expect(compMakeupDb({ threshold: -16, knee: 10, ratio: 3, attack: 0.004, release: 0.18 })).toBeCloseTo(4.48, 0);
    expect(compMakeupDb({ threshold: -20, knee: 12, ratio: 2.5, attack: 0.02, release: 0.3 })).toBeCloseTo(4.99, 0);
    expect(compMakeupDb({ threshold: -22, knee: 12, ratio: 2, attack: 0.05, release: 0.5 })).toBeCloseTo(4.71, 0);
    expect(compMakeupDb({ threshold: -3, knee: 0, ratio: 20, attack: 0.001, release: 0.1 })).toBeCloseTo(1.71, 1);
  });

  it('rings low bells longer than high ones, great longer than chime', () => {
    expect(bellDecay('shrine', 100)).toBeGreaterThan(bellDecay('shrine', 400));
    expect(bellDecay('great', 75)).toBeGreaterThan(bellDecay('shrine', 200));
    expect(bellDecay('shrine', 200)).toBeGreaterThan(bellDecay('chime', 600));
    for (const size of ['chime', 'shrine', 'great'] as const) {
      // Inharmonic: at least one partial sits well off the harmonic series.
      const off = BELLS[size].parts.filter((p) => Math.abs(p[0] * 2 - Math.round(p[0] * 2)) > 0.05);
      expect(off.length, size).toBeGreaterThanOrEqual(2);
    }
  });
});

describe('textures', () => {
  const kinds: BufKind[] = ['white', 'pink', 'brown', 'crackle', 'pebble', 'bubble', 'glass', 'rain', 'gurgle', 'spark', 'cricket', 'wander'];
  it('are finite, audible and within full scale', () => {
    for (const k of kinds) {
      const d = bufferData(k);
      let peak = 0, sum = 0, bad = 0;
      for (let i = 0; i < d.length; i++) {
        const v = d[i];
        if (!Number.isFinite(v)) bad++;
        const a = Math.abs(v);
        if (a > peak) peak = a;
        sum += v * v;
      }
      expect(bad, k).toBe(0);
      expect(peak, k).toBeLessThanOrEqual(1.0001);
      expect(peak, k).toBeGreaterThan(0.5);
      expect(Math.sqrt(sum / d.length), k).toBeGreaterThan(0.005);
    }
  });

  it('are deterministic', () => {
    for (const k of ['pink', 'crackle', 'bubble'] as BufKind[]) {
      const a = bufferData(k), b = bufferData(k);
      expect(a.length).toBe(b.length);
      for (let i = 0; i < a.length; i += 997) expect(a[i]).toBe(b[i]);
    }
  });

  it('loop without a step at the seam', () => {
    for (const k of ['pink', 'brown'] as BufKind[]) {
      const d = bufferData(k);
      let maxStep = 0;
      for (let i = 1; i < d.length; i++) maxStep = Math.max(maxStep, Math.abs(d[i] - d[i - 1]));
      expect(Math.abs(d[0] - d[d.length - 1]), k).toBeLessThanOrEqual(maxStep * 1.5);
    }
  });

  it('keep the rumble where speakers can carry it', () => {
    const m = analyse([bufferData('brown')], SR);
    expect(m.bands[0]).toBeLessThan(0.75);
    expect(m.bands[1]).toBeGreaterThan(0.15);
  });
});

describe('composer', () => {
  const STATES: LoopingState[] = ['menu', 'explore', 'tension', 'combat'];
  const PITCHED: Instr[] = ['metal', 'metalHi', 'bell', 'bellLow', 'bellCracked', 'pad', 'drone', 'pipe', 'pot'];
  const sig = (b: ScoreBar): string => b.notes.map((n) => `${n.instr}:${n.midi}:${n.t.toFixed(3)}`).sort().join('|');
  const run = (seed: number, state: LoopingState, minutes: number, intensity = 0.6): ScoreBar[] => {
    const c = new Composer(seed);
    c.enter(state);
    const bars: ScoreBar[] = [];
    for (let t = 0; t < minutes * 60;) { const b = c.nextBar(state, intensity); bars.push(b); t += b.seconds; }
    return bars;
  };

  it('spreads Euclidean rhythms evenly', () => {
    expect(euclid(3, 8).filter(Boolean).length).toBe(3);
    expect(euclid(5, 16).filter(Boolean).length).toBe(5);
    expect(euclid(0, 8).some(Boolean)).toBe(false);
    expect(euclid(8, 8).every(Boolean)).toBe(true);
    const e = euclid(4, 16);
    expect(e.map((x, i) => (x ? i : -1)).filter((i) => i >= 0).map((i, k, a) => (k ? i - a[k - 1] : 0)).slice(1)).toEqual([4, 4, 4]);
  });

  it('is deterministic for a seed and different across seeds', () => {
    for (const s of STATES) {
      const a = run(7, s, 2).map(sig), b = run(7, s, 2).map(sig), c = run(8, s, 2).map(sig);
      expect(a).toEqual(b);
      expect(a.join('/')).not.toBe(c.join('/'));
    }
  });

  it('writes well-formed bars for forty minutes in every state', () => {
    for (const s of STATES) {
      const bars = run(3, s, 40);
      expect(bars.length).toBeGreaterThan(900);
      let notes = 0;
      bars.forEach((b, i) => {
        expect(b.index).toBe(i);
        expect(b.seconds).toBeGreaterThan(1);
        expect(b.seconds).toBeLessThan(4);
        expect(b.notes.length, `${s} bar ${i}`).toBeLessThanOrEqual(72);
        for (const n of b.notes) {
          notes++;
          expect(Number.isFinite(n.t) && Number.isFinite(n.dur) && Number.isFinite(n.midi)).toBe(true);
          expect(n.t).toBeGreaterThanOrEqual(0);
          expect(n.t).toBeLessThan(b.seconds + 1e-6);
          expect(n.vel).toBeGreaterThan(0);
          expect(n.vel).toBeLessThanOrEqual(1);
          expect(n.dur).toBeGreaterThan(0);
          expect(n.dur).toBeLessThan(30);
          if (PITCHED.includes(n.instr)) {
            expect(inScale(n.midi), `${s}: ${n.instr} plays ${n.midi}`).toBe(true);
            expect(n.midi).toBeGreaterThanOrEqual(26);
            expect(n.midi).toBeLessThanOrEqual(98);
          }
        }
      });
      expect(notes / bars.length, s).toBeGreaterThan(s === 'explore' ? 0.25 : 1);
    }
  });

  it('never settles into a loop', () => {
    for (const s of STATES) {
      const sigs = run(11, s, 40).map(sig);
      const filled = sigs.filter((x) => x.length > 0);
      // Many different bars…
      expect(new Set(filled).size, s).toBeGreaterThan(s === 'combat' ? 150 : 200);
      // …no bar repeated more than a few times in a row…
      let runLen = 1, maxRun = 1;
      for (let i = 1; i < sigs.length; i++) {
        runLen = sigs[i] === sigs[i - 1] && sigs[i].length > 0 ? runLen + 1 : 1;
        maxRun = Math.max(maxRun, runLen);
      }
      expect(maxRun, s).toBeLessThanOrEqual(s === 'combat' ? 8 : 3);
      // …and no 16-bar stretch that comes back verbatim.
      const seen = new Map<string, number>();
      let repeats = 0;
      for (let i = 0; i + 16 <= sigs.length; i += 4) {
        const k = sigs.slice(i, i + 16).join('/');
        if (k.replace(/\//g, '').length === 0) continue;
        if (seen.has(k)) repeats++;
        seen.set(k, i);
      }
      expect(repeats, s).toBe(0);
    }
  });

  it('adds layers as combat intensity rises', () => {
    const count = (i: number): number => run(5, 'combat', 6, i).reduce((a, b) => a + b.notes.length, 0);
    const lo = count(0), mid = count(0.5), hi = count(1);
    expect(mid).toBeGreaterThan(lo * 1.15);
    expect(hi).toBeGreaterThan(mid * 1.1);
  });

  it('keeps exploration sparse and combat busy', () => {
    const density = (s: LoopingState): number => {
      const bars = run(9, s, 10);
      return bars.reduce((a, b) => a + b.notes.length, 0) / bars.reduce((a, b) => a + b.seconds, 0);
    };
    expect(density('explore')).toBeLessThan(1.2);
    expect(density('combat')).toBeGreaterThan(4);
    expect(density('tension')).toBeGreaterThan(density('explore'));
  });

  it('ends a match with a short stinger that differs each time', () => {
    const c = new Composer(21);
    const v1 = c.stinger('victory'), v2 = c.stinger('victory'), d = c.stinger('defeat');
    for (const st of [v1, v2, d]) {
      expect(st.seconds).toBeGreaterThan(4);
      expect(st.seconds).toBeLessThan(12);
      expect(st.notes.length).toBeGreaterThan(5);
      for (const n of st.notes) {
        expect(n.t).toBeGreaterThanOrEqual(0);
        expect(n.t).toBeLessThan(st.seconds);
        if (PITCHED.includes(n.instr)) expect(inScale(n.midi)).toBe(true);
      }
    }
    const s = (x: typeof v1): string => x.notes.map((n) => `${n.instr}${n.midi}@${n.t.toFixed(2)}`).join(' ');
    expect(s(v1)).not.toBe(s(v2));
    // Victory climbs, defeat falls: compare the first and last melodic notes.
    const mel = (x: typeof v1): number[] => x.notes.filter((n) => n.instr === 'metal' || n.instr === 'bell' || n.instr === 'bellLow' || n.instr === 'pipe').sort((a, b) => a.t - b.t).map((n) => n.midi);
    const vm = mel(v1), dm = mel(d);
    expect(vm[vm.length - 1]).toBeGreaterThan(vm[0]);
    expect(dm[dm.length - 1]).toBeLessThan(dm[0]);
  });
});

describe('engine without Web Audio', () => {
  it('never throws and stays silent', async () => {
    const a = new AudioEngine();
    expect(a.ready).toBe(false);
    const p = { x: 1, y: 2, z: 3 };
    expect(() => {
      a.play('fire.cast.light');
      a.play('no.such.sound', { pos: p, volume: 2, pitch: 0.5, delay: 0.1, seed: 4 });
      a.play(undefined as unknown as string);
      a.bell(62, { size: 'great', cracked: true, pos: p });
      a.bell(NaN);
      a.setVolumes({ master: 0.5, sfx: NaN });
      a.setVolumes(undefined as unknown as object);
      a.setListener(p, { x: 0, y: 0, z: -1 });
      a.setListener(p, { x: 0, y: 0, z: -1 }, { x: 0, y: 1, z: 0 });
      a.setAmbience({ region: 'kiln', lava: 1 });
      a.setMusic('combat', { intensity: 0.7 });
      a.setMusic('victory');
      a.setMusic('bogus' as never);
      a.setMuffle(0.5);
      a.setMuffle(NaN);
      a.update(0.016);
      a.update(NaN);
    }).not.toThrow();
    const h = a.loop('fire.charge', { pos: p });
    expect(() => { h.setPitch(1.5); h.setVolume(0.5); h.setPos(p); h.stop(0.2); h.stop(); h.setPitch(2); }).not.toThrow();
    const h2 = a.loop('nothing.like.this');
    expect(() => h2.stop()).not.toThrow();
    await expect(a.unlock()).resolves.toBeUndefined();
    await expect(a.unlock()).resolves.toBeUndefined();
    expect(a.ready).toBe(false);
    expect(a.voiceCount).toBe(0);
  });

  it('lists the catalogue and rejects offline renders it cannot make', async () => {
    const a = new AudioEngine();
    expect(a.listIds().length).toBeGreaterThanOrEqual(151);
    expect(a.listIds()).toContain('bell.great');
    await expect(a.renderOffline('fire.cast.light')).rejects.toThrow();
  });
});
