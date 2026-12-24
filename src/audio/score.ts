// The composer: an original generative score for the Isle of Quire.
//
// Pure logic (no Web Audio): given a seed it produces, bar by bar, the notes
// each state should play. The scheduler in music.ts turns them into sound.
//
// Nothing here is a fixed tune. Each state has rules — which notes of the
// Quire mode it may use, which instruments, how dense it may get — and a small
// memory of motifs that it varies, answers and eventually forgets, so the
// music stays recognisably itself without ever repeating a passage.

import { makeRng, type Rng } from '../core/math';
import { MODES, ROOT_MIDI, ladder, snapToScale } from './scale';

export type MusicState = 'none' | 'menu' | 'explore' | 'tension' | 'combat' | 'victory' | 'defeat';

export type Instr =
  /** struck bronze bars */ | 'metal' | 'metalHi'
  /** hand bell / shrine bell / a cracked one */ | 'bell' | 'bellLow' | 'bellCracked'
  /** bowed bronze */ | 'pad' | 'drone'
  /** a breathy flue pipe */ | 'pipe'
  /** damped bronze pot: the bass */ | 'pot'
  | 'drumLow' | 'drumMid' | 'drumHigh' | 'clack' | 'shaker' | 'gong';

export interface ScoreNote {
  /** Seconds from the start of the bar. */
  t: number;
  instr: Instr;
  midi: number;
  /** 0–1 */
  vel: number;
  /** Seconds. */
  dur: number;
}

export interface ScoreBar {
  state: MusicState;
  /** Bar number since this state was last entered. */
  index: number;
  seconds: number;
  notes: ScoreNote[];
}

interface Planned { beat: number; instr: Instr; midi: number; vel: number; beats: number }

const D = ROOT_MIDI; // D3

/** Euclidean rhythm: `k` hits spread as evenly as possible over `n` steps, starting on a hit. */
export function euclid(k: number, n: number, rotate = 0): boolean[] {
  const out: boolean[] = new Array(n).fill(false);
  if (k <= 0) return out;
  const kk = Math.min(k, n);
  for (let i = 0; i < kk; i++) out[(Math.floor((i * n) / kk) + rotate + n * 8) % n] = true;
  return out;
}

/** A motif: steps along a ladder and lengths on a grid. */
interface Motif { steps: number[]; lens: number[] }

/** Writes melodies as walks along a ladder of allowed notes, remembering and varying a few motifs. */
class Melodist {
  private motifs: Motif[] = [];
  /** Current position on the ladder. */
  pos: number;

  constructor(private readonly rng: Rng, public notes: number[], private readonly lenChoices: number[]) {
    this.pos = Math.floor(notes.length / 2);
  }

  private fresh(n: number): Motif {
    const steps: number[] = [], lens: number[] = [];
    let dir = this.rng.chance(0.5) ? 1 : -1;
    for (let i = 0; i < n; i++) {
      // Mostly steps, some leaps; direction tends to persist, then turns.
      if (this.rng.chance(0.3)) dir = -dir;
      const size = this.rng.pick([1, 1, 1, 1, 2, 2, 3, 0]);
      steps.push(i === 0 ? 0 : dir * size);
      lens.push(this.rng.pick(this.lenChoices));
    }
    return { steps, lens };
  }

  private vary(m: Motif): Motif {
    const steps = m.steps.slice(), lens = m.lens.slice();
    switch (this.rng.int(0, 4)) {
      case 0: for (let i = 0; i < steps.length; i++) steps[i] = -steps[i]; break; // inversion
      case 1: steps.reverse(); steps.unshift(0); steps.pop(); lens.reverse(); break; // retrograde
      case 2: { const i = this.rng.int(1, Math.max(1, steps.length - 1)); steps[i] += this.rng.pick([-1, 1]); break; }
      case 3: { const i = this.rng.int(0, lens.length - 1); lens[i] = this.rng.pick(this.lenChoices); break; }
      default: break; // plain restatement (from wherever the line now stands)
    }
    return { steps, lens };
  }

  /**
   * The next phrase: usually a variation of a remembered motif, sometimes a
   * new one that replaces the oldest. Returns ladder notes and grid lengths.
   */
  phrase(minNotes: number, maxNotes: number, restOn?: number[]): { midi: number; len: number }[] {
    let m: Motif;
    if (this.motifs.length > 0 && this.rng.chance(0.62)) {
      m = this.vary(this.rng.pick(this.motifs));
    } else {
      m = this.fresh(this.rng.int(minNotes, maxNotes));
      this.motifs.push(m);
      if (this.motifs.length > 3) this.motifs.shift();
    }
    const n = Math.max(minNotes, Math.min(maxNotes, m.steps.length));
    const out: { midi: number; len: number }[] = [];
    const hi = this.notes.length - 1;
    // Drift back toward the middle of the range between phrases.
    const mid = hi / 2;
    if (this.pos > mid + 3) this.pos -= this.rng.int(1, 3);
    else if (this.pos < mid - 3) this.pos += this.rng.int(1, 3);
    for (let i = 0; i < n; i++) {
      let p = this.pos + (m.steps[i] ?? 0);
      if (p < 0) p = -p;
      if (p > hi) p = hi - (p - hi);
      p = Math.max(0, Math.min(hi, p));
      this.pos = p;
      out.push({ midi: this.notes[p], len: m.lens[i] ?? this.lenChoices[0] });
    }
    // Land on a stable tone of the current harmony if one is a step away.
    if (restOn && out.length > 0) {
      const last = out[out.length - 1];
      for (const d of [0, 1, -1]) {
        const p = this.pos + d;
        if (p >= 0 && p <= hi && restOn.includes(((this.notes[p] - D) % 12 + 12) % 12)) {
          last.midi = this.notes[p];
          this.pos = p;
          break;
        }
      }
      last.len = Math.max(last.len, this.lenChoices[this.lenChoices.length - 1]);
    }
    return out;
  }
}

/** Stack a three- or four-note pad voicing on a root, in fourths and fifths, snapped to the mode. */
function voicing(root: number, mode: readonly number[], wide = false): number[] {
  const v = [root, snapToScale(root + 7, mode), snapToScale(root + 14, mode)];
  if (wide) v.push(snapToScale(root + 19, mode));
  return v;
}

/** A section of the score: knows its tempo and metre and plans notes ahead on a beat timeline. */
abstract class Section {
  abstract readonly bpm: number;
  abstract readonly beatsPerBar: number;
  protected q: Planned[] = [];
  /** Beats planned so far. */
  protected planned = 0;
  protected bar = 0;

  constructor(readonly state: MusicState, protected readonly rng: Rng) {}

  /** Called when the state is (re-)entered. Motif memory survives; the timeline restarts. */
  enter(): void {
    this.q = [];
    this.planned = 0;
    this.bar = 0;
    this.onEnter();
  }

  protected onEnter(): void { /* optional */ }

  /** Plan at least up to the end of the current bar. Must advance `planned`. */
  protected abstract plan(intensity: number): void;

  protected add(beat: number, instr: Instr, midi: number, vel: number, beats: number): void {
    this.q.push({ beat, instr, midi, vel: Math.max(0.02, Math.min(1, vel)), beats });
  }

  next(intensity: number): ScoreBar {
    const b0 = this.bar * this.beatsPerBar, b1 = b0 + this.beatsPerBar;
    let guard = 0;
    while (this.planned < b1 && guard++ < 64) this.plan(intensity);
    const spb = 60 / this.bpm;
    const notes: ScoreNote[] = [];
    const rest: Planned[] = [];
    for (const n of this.q) {
      if (n.beat < b1) {
        notes.push({ t: Math.max(0, n.beat - b0) * spb, instr: n.instr, midi: n.midi, vel: n.vel, dur: n.beats * spb });
      } else rest.push(n);
    }
    this.q = rest;
    notes.sort((a, b) => a.t - b.t);
    return { state: this.state, index: this.bar++, seconds: this.beatsPerBar * spb, notes };
  }
}

// ---------------------------------------------------------------------------
// Menu: spacious and inviting. Slow chords in the open mode, an unhurried
// bar melody, a low bell now and then.
// ---------------------------------------------------------------------------

class MenuSection extends Section {
  readonly bpm = 50;
  readonly beatsPerBar = 2;
  private readonly mel: Melodist;
  private readonly roots = [D, D + 5, D + 7, D - 3, D + 2]; // D G A B, E
  private root = D;
  private line = 0;

  constructor(rng: Rng) {
    super('menu', rng);
    this.mel = new Melodist(rng, ladder(MODES.open, 62, 86), [1, 2, 2, 3, 4]);
  }

  protected plan(): void {
    const b0 = this.planned;
    const L = this.line++;
    // One line = 8 beats (four bars).
    if (L > 0 && this.rng.chance(0.7)) {
      const options = this.roots.filter((r) => r !== this.root);
      this.root = L % 4 === 0 ? D : this.rng.pick(options);
    }
    const chord = voicing(this.root, MODES.open, this.rng.chance(0.4));
    chord.forEach((m, i) => this.add(b0 + i * 0.12, 'pad', m, 0.5 - i * 0.05, 8.6));
    if (L % 2 === 0) this.add(b0, 'drone', D - 12, 0.45, 16.5);
    if (L % 2 === 0) this.add(b0, 'bellLow', this.root, 0.34, 6);

    const stable = [0, 7, (this.root - D + 12) % 12];
    if (L % 3 === 2) {
      // Every third line the bars rest and a pipe answers with two long notes.
      const a = this.rng.pick(chord) + 12;
      this.add(b0 + 1, 'pipe', a, 0.4, 2.6);
      this.add(b0 + 4.5, 'pipe', snapToScale(a + this.rng.pick([-5, -3, 2, 4]), MODES.open), 0.36, 2.8);
    } else {
      const ph = this.mel.phrase(4, 7, stable);
      let g = this.rng.int(1, 3); // eighth-note grid
      ph.forEach((n, i) => {
        if (g >= 13) return;
        const arc = 1 - Math.abs(i / Math.max(1, ph.length - 1) - 0.5) * 0.5;
        this.add(b0 + g * 0.5, 'metal', n.midi, 0.42 + 0.25 * arc, Math.max(1, n.len * 0.5));
        g += n.len;
      });
    }
    // A few high twinkles.
    const high = ladder(MODES.open, 81, 93);
    for (let e = 0; e < 16; e++) {
      if (this.rng.chance(0.07)) this.add(b0 + e * 0.5, 'bell', this.rng.pick(high), this.rng.range(0.12, 0.22), 1);
    }
    this.planned = b0 + 8;
  }
}

// ---------------------------------------------------------------------------
// Explore: sparse. Short wandering phrases with long rests between them, so
// the island itself is what you mostly hear.
// ---------------------------------------------------------------------------

type ExploreCell = 'rest' | 'pad' | 'phrase' | 'bells' | 'duet';

class ExploreSection extends Section {
  readonly bpm = 60;
  readonly beatsPerBar = 2;
  private readonly mel: Melodist;
  private readonly low: Melodist;
  private centre = D;
  private cells = 0;
  private last: ExploreCell = 'rest';
  private lead: Instr = 'metal';

  constructor(rng: Rng) {
    super('explore', rng);
    this.mel = new Melodist(rng, ladder(MODES.wander, 62, 84), [2, 2, 3, 4, 6]);
    this.low = new Melodist(rng, ladder(MODES.wander, 50, 69), [3, 4, 6]);
  }

  protected onEnter(): void {
    // Always come in quietly.
    this.last = 'phrase';
    this.cells = 0;
  }

  private choose(): ExploreCell {
    const w: Record<ExploreCell, number> = { rest: 2.2, pad: 2.6, phrase: 3.4, bells: 1.6, duet: 1.2 };
    if (this.last === 'phrase' || this.last === 'duet') { w.phrase = 0.6; w.duet = 0.2; w.rest = 3; }
    if (this.last === 'rest') { w.rest = 1; }
    if (this.last === 'bells') w.bells = 0.2;
    if (this.cells === 0) { w.phrase = 0; w.duet = 0; w.bells = 0.5; }
    const keys = Object.keys(w) as ExploreCell[];
    let total = 0;
    for (const k of keys) total += w[k];
    let x = this.rng.next() * total;
    for (const k of keys) { x -= w[k]; if (x <= 0) return k; }
    return 'rest';
  }

  protected plan(): void {
    const b0 = this.planned;
    const bars = this.rng.int(3, 6);
    const beats = bars * this.beatsPerBar;
    if (this.cells % 3 === 2) this.centre = this.rng.pick([D, D, D + 5, D + 7, D + 2].filter((c) => c !== this.centre || c === D));
    const cell = this.choose();
    const chord = voicing(this.centre, MODES.wander);
    const stable = [0, 7, (this.centre - D + 12) % 12];
    const padUnder = (vel: number): void => chord.forEach((m, i) => this.add(b0 + i * 0.2, 'pad', m, vel - i * 0.04, beats * 0.9));

    switch (cell) {
      case 'rest':
        if (this.rng.chance(0.22)) this.add(b0 + this.rng.int(1, beats - 2), 'drumLow', 38, 0.22, 1);
        else if (this.rng.chance(0.25)) this.add(b0 + this.rng.int(1, beats - 2), 'bell', this.rng.pick(ladder(MODES.open, 81, 93)), 0.14, 1);
        break;
      case 'pad':
        padUnder(0.42);
        if (this.rng.chance(0.4)) this.add(b0 + beats * 0.5, 'drone', this.centre - 12, 0.3, beats * 0.6);
        break;
      case 'phrase': {
        this.lead = this.rng.pick<Instr>(['metal', 'pipe', 'metal', 'bell'].filter((i) => i !== this.lead) as Instr[]);
        const m = this.lead === 'pipe' ? this.low : this.mel;
        const ph = m.phrase(3, 7, stable);
        let g = this.rng.int(0, 3);
        const limit = beats * 2 - 3;
        ph.forEach((n) => {
          if (g >= limit) return;
          const hold = this.lead === 'pipe' ? n.len * 0.5 * 0.95 : Math.max(1.5, n.len * 0.5);
          this.add(b0 + g * 0.5, this.lead, n.midi, this.rng.range(0.38, 0.6), hold);
          g += n.len;
        });
        if (this.rng.chance(0.5)) padUnder(0.3);
        break;
      }
      case 'duet': {
        const ph = this.mel.phrase(3, 5, stable);
        let g = this.rng.int(0, 2);
        const shift = this.rng.pick([-7, -5, -12]);
        const delay = this.rng.pick([2, 3, 4]);
        ph.forEach((n) => {
          if (g >= beats * 2 - 6) return;
          this.add(b0 + g * 0.5, 'metal', n.midi, this.rng.range(0.4, 0.55), Math.max(1.5, n.len * 0.5));
          this.add(b0 + (g + delay) * 0.5, 'pipe', snapToScale(n.midi + shift, MODES.wander), 0.32, n.len * 0.5 * 0.95);
          g += n.len;
        });
        break;
      }
      case 'bells': {
        const low = this.rng.chance(0.5);
        const notes = low ? ladder(MODES.open, 50, 64) : ladder(MODES.open, 69, 86);
        let i = this.rng.int(0, notes.length - 3);
        let beat = this.rng.range(0.5, 2);
        const count = this.rng.int(2, 3);
        for (let k = 0; k < count && beat < beats - 1; k++) {
          this.add(b0 + beat, low ? 'bellLow' : 'bell', notes[i], low ? 0.36 : 0.4, 4);
          i = Math.max(0, Math.min(notes.length - 1, i + this.rng.pick([2, 3, -2, 2])));
          beat += this.rng.range(2.5, 4.5);
        }
        if (this.rng.chance(0.35)) padUnder(0.26);
        break;
      }
    }
    this.last = cell;
    this.cells++;
    this.planned = b0 + beats;
  }
}

// ---------------------------------------------------------------------------
// Tension: a pulse enters. Three in a bar, the dark mode, a held rub of
// neighbouring notes, a low pot keeping time.
// ---------------------------------------------------------------------------

const PULSES: boolean[][] = [
  [true, false, false, true, false, false],
  [true, false, false, false, true, false],
  [true, false, true, false, false, false],
  [true, false, false, true, false, true],
  [true, false, false, false, false, true],
];

class TensionSection extends Section {
  readonly bpm = 84;
  readonly beatsPerBar = 3;
  private readonly mel: Melodist;
  private pulse = PULSES[0];
  private ticks: boolean[] = [];

  constructor(rng: Rng) {
    super('tension', rng);
    this.mel = new Melodist(rng, ladder(MODES.dark, 62, 79), [1, 2, 2, 3]);
  }

  protected plan(intensity: number): void {
    const b0 = this.planned;
    const bar = Math.round(b0 / 3);
    const phrase = Math.floor(bar / 4), inPhrase = bar % 4;
    if (inPhrase === 0) {
      this.pulse = this.rng.pick(PULSES);
      this.ticks = euclid(this.rng.int(2, 4), 6, this.rng.int(1, 5));
      // The rub: root, fifth, and the E against the F.
      const top = this.rng.chance(0.5) ? [D + 14, D + 15] : [D + 12, D + 14];
      [D, D + 7, ...top].forEach((m, i) => this.add(b0 + i * 0.3, 'pad', m, i < 2 ? 0.42 : 0.26, 12.6));
      this.add(b0, 'drone', D - 12, 0.5, 12.5);
      if (phrase % 4 === 3) this.add(b0, 'bellLow', D, 0.38, 6);
    }
    for (let s = 0; s < 6; s++) {
      const beat = b0 + s * 0.5;
      if (this.pulse[s]) {
        this.add(beat, 'pot', s === 0 ? D - 12 : this.rng.pick([D - 12, D - 5, D - 12]), s === 0 ? 0.8 : 0.5, 0.5);
        if (s === 0) this.add(beat, 'drumLow', 38, 0.5, 0.5);
      }
      // The tick comes in after the first phrase, or straight away if things are already hot.
      if (this.ticks[s] && (phrase > 0 || intensity > 0.3)) this.add(beat, 'clack', 76, 0.2 + 0.2 * intensity, 0.25);
    }
    if (inPhrase % 2 === 1 && this.rng.chance(0.6)) {
      const ph = this.mel.phrase(2, 3, [0, 7, 3]);
      let g = this.rng.int(0, 2);
      ph.forEach((n) => {
        if (g >= 6) return;
        this.add(b0 + g * 0.5, 'metal', n.midi, this.rng.range(0.36, 0.5), 1);
        g += n.len;
      });
    }
    this.planned = b0 + 3;
  }
}

// ---------------------------------------------------------------------------
// Combat: driving. Low drums on a Euclidean pattern that re-forms every four
// bars, a bar ostinato in threes against the four, and layers that stack up
// with intensity. Every so often it drops to bones for two bars and comes back.
// ---------------------------------------------------------------------------

class CombatSection extends Section {
  readonly bpm = 132;
  readonly beatsPerBar = 4;
  private readonly notes = ladder(MODES.fight, 62, 81);
  private readonly lead: Melodist;
  private kick: boolean[] = euclid(4, 16);
  private mid: boolean[] = [];
  private hi: boolean[] = [];
  /** Eight ladder indices: the ostinato cell (3 + 3 + 2). */
  private cell: number[] = [];
  private tail: number[] = [];
  private root = 0;
  private rootHold = 0;
  private breakdown = 0;
  private sinceBreak = 0;
  private reentry = false;

  constructor(rng: Rng) {
    super('combat', rng);
    this.lead = new Melodist(rng, ladder(MODES.fight, 74, 93), [2, 3, 4, 6]);
    this.newCell();
  }

  private newCell(): void {
    const n = this.notes.length;
    const a = this.rng.int(0, 3), b = a + this.rng.int(1, 3), c = b + this.rng.pick([-1, 1, 2]);
    const d = a + this.rng.int(2, 4), e = this.rng.int(0, 2);
    const clampI = (i: number): number => Math.max(0, Math.min(n - 1, i));
    this.cell = [a, b, c, a, b, c, d, e].map(clampI);
    this.tail = [clampI(d + 1), clampI(e + this.rng.int(0, 2))];
  }

  private mutate(): void {
    const n = this.notes.length;
    const k = this.rng.int(1, 2);
    for (let i = 0; i < k; i++) {
      const slot = this.rng.int(0, 4); // a b c d e
      const delta = this.rng.pick([-1, 1]);
      const idx = [[0, 3], [1, 4], [2, 5], [6], [7]][slot];
      for (const j of idx) this.cell[j] = Math.max(0, Math.min(n - 1, this.cell[j] + delta));
    }
    this.tail = [Math.max(0, Math.min(n - 1, this.cell[6] + this.rng.pick([-1, 1]))), Math.max(0, Math.min(n - 1, this.cell[7] + this.rng.int(0, 2)))];
  }

  protected onEnter(): void {
    this.breakdown = 0;
    this.sinceBreak = 0;
    this.reentry = false;
    this.root = 0;
  }

  /** The harmony arriving: a bowed chord, and bells (and sometimes the gong) when the fight is hot. */
  private stab(b0: number, I: number, beats: number, withGong: boolean): void {
    const chord = voicing(D + this.root, MODES.fight);
    chord.forEach((m, i) => this.add(b0 + i * 0.05, 'pad', m, 0.3 + 0.2 * I - i * 0.03, beats));
    if (I >= 0.6) {
      this.add(b0, 'bell', D + 24 + this.root, 0.4, 2);
      this.add(b0, 'bell', snapToScale(D + 31 + this.root, MODES.fight), 0.34, 2);
    }
    if (I >= 0.8 && withGong) this.add(b0, 'gong', 38, 0.5, 6);
  }

  protected plan(intensity: number): void {
    const b0 = this.planned;
    const bar = Math.round(b0 / 4);
    const phrase = Math.floor(bar / 4), inPhrase = bar % 4;
    const I = Math.max(0, Math.min(1, intensity));
    const rng = this.rng;

    if (inPhrase === 0) {
      const k = rng.pick([3, 4, 4, 5]) + (I > 0.6 ? 1 : 0);
      this.kick = euclid(k, 16);
      this.mid = new Array(16).fill(false);
      this.mid[4] = true; this.mid[12] = true;
      for (const g of [7, 10, 14, 15]) if (rng.chance(0.3)) this.mid[g] = true;
      this.hi = euclid(rng.pick([5, 7]), 16, 2);
      if (phrase > 0) {
        if (rng.chance(0.25)) this.newCell(); else this.mutate();
        if (--this.rootHold <= 0) {
          // The bass moves, and mostly comes home.
          this.root = this.root === 0 ? rng.pick([0, -2, 5, 3, 7]) : rng.chance(0.65) ? 0 : rng.pick([-2, 5, 3]);
          this.rootHold = rng.int(1, 3);
        }
        this.sinceBreak++;
        if (this.breakdown === 0 && this.sinceBreak >= 5 && rng.chance(0.22)) { this.breakdown = 2; this.sinceBreak = 0; }
      }
      if (this.breakdown === 0) this.stab(b0, I, 15.5, phrase % 4 === 0 && phrase > 0);
    }
    // A breakdown strips the first two bars of a phrase to bones; the band comes back in on the third.
    const lean = this.breakdown > 0;
    if (lean) {
      this.breakdown--;
      if (this.breakdown === 0) this.reentry = true;
    } else if (this.reentry) {
      this.reentry = false;
      this.stab(b0, Math.max(I, 0.6), 7.5, I >= 0.5);
    }

    const bass = D - 12 + this.root;
    const human = (v: number): number => v * rng.range(0.92, 1.06);
    const jit = (): number => rng.range(-0.012, 0.012);
    const fill = !lean && inPhrase === 3 && rng.chance(0.4 + 0.5 * I);
    const fillFrom = fill ? rng.pick([8, 10, 12]) : 16;

    for (let s = 0; s < 16; s++) {
      const beat = b0 + s * 0.25;
      const down = s === 0;
      if (lean) {
        if (down) { this.add(beat, 'drumLow', 38, 0.85, 0.5); this.add(beat, 'pot', bass, 0.6, 0.5); }
        if (s % 2 === 0) {
          const idx = s < 8 ? this.cell[s % 8] : (s % 8 < 6 ? this.cell[s % 8] : this.tail[s % 8 - 6]);
          this.add(beat, 'metalHi', this.notes[idx] + 12, human(0.3), 0.3);
        }
        if (s % 4 === 2) this.add(beat, 'shaker', 80, 0.25, 0.1);
        continue;
      }
      if (s >= fillFrom) {
        const x = (s - fillFrom) / (16 - fillFrom);
        this.add(beat + jit(), s % 2 === 0 ? 'drumMid' : 'drumHigh', 50, human(0.45 + 0.4 * x), 0.2);
        if (s === 15) this.add(beat, 'drumLow', 38, 0.7, 0.3);
      } else {
        if (this.kick[s]) {
          this.add(beat, 'drumLow', 38, human(down ? 0.92 : 0.7), 0.4);
          this.add(beat, 'pot', bass, human(down ? 0.62 : 0.48), 0.4);
        }
        if (I >= 0.25 && this.mid[s]) this.add(beat + jit(), 'drumMid', 50, human(s === 4 || s === 12 ? 0.7 : 0.35), 0.25);
        if (I >= 0.5 && this.hi[s] && !this.kick[s]) this.add(beat + jit(), 'clack', 76, human(0.3 + 0.2 * I), 0.1);
      }
      // The ostinato: 3 + 3 + 2 over the bar, eighths when calm, sixteenths when hot.
      const idx = s < 8 ? this.cell[s % 8] : (s % 8 < 6 ? this.cell[s % 8] : this.tail[s % 8 - 6]);
      const accent = s % 8 === 0 || s % 8 === 3 || s % 8 === 6;
      if (I >= 0.35 ? true : s % 2 === 0) {
        const up = I >= 0.75 && accent ? 12 : 0;
        this.add(beat + jit() * 0.5, 'metal', snapToScale(this.notes[idx] + this.root, MODES.fight) + up, human(accent ? 0.5 + 0.12 * I : 0.26 + 0.1 * I), 0.3);
      }
      if (I >= 0.45 && (I >= 0.8 ? true : s % 2 === 0)) this.add(beat + jit() * 0.5, 'shaker', 80, human(s % 4 === 2 ? 0.34 : 0.2), 0.1);
    }

    // A high line over the top when the fight is at its height.
    if (!lean && I >= 0.7 && inPhrase % 2 === 0) {
      const ph = this.lead.phrase(2, 4, [0, 7, (this.root + 12) % 12]);
      let g = rng.pick([0, 2, 4]);
      ph.forEach((n) => {
        if (g >= 30) return;
        this.add(b0 + g * 0.25, 'metalHi', n.midi, human(0.42), 1);
        g += n.len;
      });
    }
    this.planned = b0 + 4;
  }
}

// ---------------------------------------------------------------------------
// Stingers
// ---------------------------------------------------------------------------

export interface Stinger { seconds: number; notes: ScoreNote[] }

/** Victory: a rising figure through the open mode into a struck chord and a gong. */
function victory(rng: Rng): Stinger {
  const spb = 60 / 96;
  const notes: ScoreNote[] = [];
  const add = (beat: number, instr: Instr, midi: number, vel: number, beats: number): void => {
    notes.push({ t: beat * spb, instr, midi, vel, dur: beats * spb });
  };
  const contours = [
    [62, 69, 74, 76, 81],
    [57, 62, 64, 69, 74, 81],
    [62, 64, 69, 76, 74, 81],
    [69, 74, 76, 81, 86],
  ];
  const line = rng.pick(contours);
  const step = 2 / (line.length - 1);
  line.forEach((m, i) => {
    const last = i === line.length - 1;
    add(i * step, 'bell', m, 0.45 + 0.4 * (i / line.length), last ? 6 : 1.5);
    add(i * step, 'metal', m - 12, 0.4 + 0.3 * (i / line.length), last ? 4 : 1);
  });
  add(0, 'drumLow', 38, 0.9, 0.5);
  add(1, 'drumLow', 38, 0.6, 0.5);
  for (let s = 0; s < 6; s++) add(1.25 + s * 0.125, s % 2 ? 'drumHigh' : 'drumMid', 50, 0.3 + 0.1 * s, 0.2);
  add(2, 'drumLow', 38, 1, 0.6);
  add(2, 'gong', 38, 0.75, 8);
  [D, D + 7, D + 14, D + 19, D + 26].forEach((m, i) => add(2 + i * 0.04, 'pad', m, 0.6 - i * 0.05, 8));
  add(2, 'drone', D - 12, 0.6, 8);
  add(4, 'bellLow', D, 0.42, 6);
  const high = ladder(MODES.open, 81, 93);
  for (let k = 0; k < 6; k++) add(3 + k * rng.range(0.55, 0.85), 'bell', rng.pick(high), 0.3 - k * 0.035, 1.5);
  return { seconds: 6.5, notes };
}

/** Defeat: low bells stepping down, a slow drum, and a cracked bell to close. */
function defeat(rng: Rng): Stinger {
  const spb = 60 / 56;
  const notes: ScoreNote[] = [];
  const add = (beat: number, instr: Instr, midi: number, vel: number, beats: number): void => {
    notes.push({ t: beat * spb, instr, midi, vel, dur: beats * spb });
  };
  const lines = [
    [57, 55, 53, 50],
    [60, 57, 53, 50],
    [57, 53, 52, 50],
  ];
  const line = rng.pick(lines);
  line.forEach((m, i) => add(i * 1.5, 'bellLow', m, 0.62 - i * 0.05, 4));
  add(0, 'drumLow', 38, 0.8, 0.6);
  add(3, 'drumLow', 38, 0.5, 0.6);
  [D, D + 3, D + 10].forEach((m, i) => add(i * 0.1, 'pad', m, 0.46 - i * 0.04, 9));
  add(0, 'drone', D - 12, 0.6, 9);
  add(2, 'pipe', 65, 0.3, 1.4);
  add(3.5, 'pipe', 62, 0.28, 2);
  add(6, 'bellCracked', D, 0.65, 3);
  return { seconds: 8.5, notes };
}

// ---------------------------------------------------------------------------

export type LoopingState = 'menu' | 'explore' | 'tension' | 'combat';

/** The composer. Deterministic for a given seed and sequence of calls. */
export class Composer {
  private readonly rng: Rng;
  private readonly sections: Record<LoopingState, Section>;
  private stingers = 0;

  constructor(readonly seed: number) {
    this.rng = makeRng(seed);
    this.sections = {
      menu: new MenuSection(this.rng.fork(1)),
      explore: new ExploreSection(this.rng.fork(2)),
      tension: new TensionSection(this.rng.fork(3)),
      combat: new CombatSection(this.rng.fork(4)),
    };
  }

  /** Call when a looping state starts (or restarts). */
  enter(state: LoopingState): void { this.sections[state].enter(); }

  /** The next bar of a looping state. */
  nextBar(state: LoopingState, intensity = 0.5): ScoreBar { return this.sections[state].next(intensity); }

  /** Length of one bar of a state, seconds. */
  barSeconds(state: LoopingState): number {
    const s = this.sections[state];
    return (s.beatsPerBar * 60) / s.bpm;
  }

  /** A one-off victory or defeat phrase; a little different every time. */
  stinger(kind: 'victory' | 'defeat'): Stinger {
    const rng = this.rng.fork(100 + this.stingers++);
    return kind === 'victory' ? victory(rng) : defeat(rng);
  }
}
