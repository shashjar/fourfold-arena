// The island's voices: every bell, stone and pipe that can be sounded, and the
// rules about sounding them. Pure data and arithmetic (no rendering, no DOM).

import { MODES, scaleNote } from '../../audio/scale';
import type { Collider, Poi, WorldData } from '../../world/api';

export type VoiceElement = 'air' | 'fire' | 'water' | 'earth' | 'neutral';
export type VoiceKind = 'shrine' | 'rest' | 'fifth' | 'quarry' | 'gong' | 'fret' | 'pipe' | 'tower' | 'treble' | 'hush';
export type VoiceSize = 'chime' | 'shrine' | 'great';

/** Names of the world happenings exploration sends through `match.signal`. */
export const SIGNAL = {
  /** A voice sounded. `{ v: voice key, by: fighter id }`. Sent by the client whose player caused it. */
  ring: 'x.ring',
  /** All four element bells rang within one island day. `{ day }`. Sent by the host only. */
  wake: 'x.wake',
  /** A row was played in rising order. `{ g: 'frets' | 'harp' }`. Sent by the host only. */
  run: 'x.run',
  /** Somebody picked up a chime-seed (theirs alone; others only see the sparkle). `{ i: seed index, n: note }`. */
  seed: 'x.seed',
} as const;

export interface Voice {
  index: number;
  /** Stable name used in signals and saved progress: 'air', 'rest', 'fifth', 'gong', 'quarry:2', 'fret:0', 'pipe:4', 'tower:coda'… */
  key: string;
  kind: VoiceKind;
  /** Family for rows and counting: the key itself for single voices; 'quarry', 'frets', 'harp', 'towers'. */
  group: string;
  /** Position within the family, in rising pitch for the frets and the pipes. */
  member: number;
  name: string;
  element: VoiceElement;
  /** sRGB colour of its ring pulse, motes and light. */
  color: number;
  /** Centre of the sounding body. */
  x: number; y: number; z: number;
  /** Horizontal size of the body, metres. */
  radius: number;
  /** Vertical half-extent of the body, metres. */
  half: number;
  /** MIDI note. */
  note: number;
  size: VoiceSize;
  cracked: boolean;
  /** Seconds before it can sound again. */
  cooldown: number;
  /** What the interact key does, e.g. "Ring the bell". */
  verb: string;
  /** One of the Voices listed in the Songbook. */
  major: boolean;
  /** Where it hangs, in a few words. */
  where: string;
  /** One sentence in the island's voice. */
  line: string;
  /** Sounds when walked on: height of the surface to stand on (NaN for voices that are only struck). */
  floor: number;
}

export const VOICE_COLOR: Record<VoiceElement, number> = {
  air: 0xbfefe0, fire: 0xff8a1e, water: 0x3fb6d8, earth: 0xd9a760, neutral: 0xe6b450,
};
/** The glow under the Fifth Voice's lip. */
const FIFTH_COLOR = 0x58e0c8;

/** Notes of the four element bells: together A2 D3 F3 C4, a chord that wants the Rest's low D under it. */
export const ELEMENT_NOTE: Record<Exclude<VoiceElement, 'neutral'>, number> = { earth: 45, water: 50, fire: 53, air: 60 };
/** The Rest: the low D the whole island is tuned from. */
export const REST_NOTE = 38;
/** The Fifth Voice: the one note of the mode the other bells leave out. */
export const FIFTH_NOTE = 47;

export const ELEMENTS: readonly Exclude<VoiceElement, 'neutral'>[] = ['air', 'fire', 'water', 'earth'];
const isElement = (v: unknown): v is Exclude<VoiceElement, 'neutral'> => v === 'air' || v === 'fire' || v === 'water' || v === 'earth';

const WHERE: Record<string, string> = {
  air: 'Reedcrown summit', fire: 'The Crucible', water: 'Scale Terraces', earth: 'Drumhead',
  rest: 'The needle in the Bowl', fifth: 'Under the Bowl',
};

const LINE: Record<VoiceKind | 'air' | 'fire' | 'water' | 'earth', string> = {
  air: 'Hung where the wind could reach it first; it has never been entirely still.',
  fire: 'Cast hot and kept hot; strike it and the vents answer a beat late.',
  water: 'It rings a shade lower after rain, and nobody has been able to say why.',
  earth: 'The low one; when it sounds, the mesa hums along through your boots.',
  shrine: 'One of the four that sing.',
  rest: 'Cracked and patient, louder in the memory than in the air. It is not broken. It is waiting.',
  fifth: 'Sunk under the Bowl by the people who cast it, and still faintly lit from below.',
  gong: 'The caller of the Green: one stroke gathers a room, two starts an argument.',
  quarry: 'All strike and no song: the note it was poured for is still locked in the bronze.',
  fret: 'One note of seven. The stones were tuned by chisel, a hair at a time.',
  pipe: 'A flue of the Wind Harp, which the gorge plays by itself whenever it breathes out.',
  tower: 'A watch bell: rung once for weather, twice for company.',
  treble: 'The small bell at the head of the stair: the reward for the climb, and the proof of it.',
  hush: 'The bell with no clapper. It answers a blow with the sound of something being kept.',
};

interface Body { x: number; y: number; z: number; radius: number; half: number }

/** The solid a tagged collider gives a voice: its centre, horizontal size and vertical half-extent. */
function bodyOf(colliders: readonly Collider[], tag: string): Body | null {
  for (const c of colliders) {
    if (c.tag !== tag) continue;
    if (c.kind === 'cyl') return { x: c.x, y: c.y + c.h / 2, z: c.z, radius: c.r, half: c.h / 2 };
    if (c.kind === 'sphere') return { x: c.x, y: c.y, z: c.z, radius: c.r, half: c.r };
    return { x: c.x, y: c.y, z: c.z, radius: Math.max(c.hx, c.hz), half: c.hy };
  }
  return null;
}

const num = (p: Poi, key: string, fallback: number): number => {
  const v = p.data?.[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
};
const str = (p: Poi, key: string): string => {
  const v = p.data?.[key];
  return typeof v === 'string' ? v : '';
};

/** Every voice on the island, in a fixed order: the four, the Rest, the Fifth, the gong, then the lesser ones. */
export function buildVoices(world: Pick<WorldData, 'pois' | 'colliders' | 'structures'>): Voice[] {
  const out: Voice[] = [];
  const cols = world.colliders;
  const add = (
    key: string, kind: VoiceKind, group: string, member: number, name: string, element: VoiceElement, body: Body,
    note: number, size: VoiceSize, cracked: boolean, cooldown: number, verb: string, extra?: Partial<Voice>,
  ): void => {
    if (out.some((v) => v.key === key)) return;
    out.push({
      index: out.length, key, kind, group, member, name, element, color: VOICE_COLOR[element],
      x: body.x, y: body.y, z: body.z, radius: body.radius, half: body.half,
      note, size, cracked, cooldown, verb, major: false, where: '', line: LINE[kind], floor: NaN, ...extra,
    });
  };

  // ---- the four, and the Rest ----
  const shrines = world.pois.filter((p) => p.kind === 'bellShrine');
  for (const el of ELEMENTS) {
    const p = shrines.find((s) => str(s, 'element') === el);
    if (!p) continue;
    const body = bodyOf(cols, str(p, 'bell') || `bell:${el}`) ?? { x: p.x, y: p.y + 2.2, z: p.z, radius: 0.8, half: 1.1 };
    add(el, 'shrine', el, 0, p.name, el, body, ELEMENT_NOTE[el], 'great', false, 4, `Ring the ${p.name}`, { major: true, where: WHERE[el], line: LINE[el] });
  }
  const rest = shrines.find((s) => !isElement(str(s, 'element')));
  if (rest) {
    const body = bodyOf(cols, str(rest, 'bell') || 'bell:rest') ?? { x: rest.x, y: rest.y + 1.5, z: rest.z, radius: 1.2, half: 1.5 };
    add('rest', 'rest', 'rest', 0, 'The Rest', 'neutral', body, REST_NOTE, 'great', true, 5, 'Ring the Rest', { major: true, where: WHERE.rest });
  }

  // ---- the secrets ----
  for (const p of world.pois) {
    if (p.kind !== 'secret') continue;
    if (str(p, 'bell') !== '') {
      const body = bodyOf(cols, str(p, 'bell')) ?? { x: p.x, y: p.y + 0.6, z: p.z, radius: 1.4, half: 1.4 };
      add('fifth', 'fifth', 'fifth', 0, p.name, 'neutral', body, FIFTH_NOTE, 'great', false, 5, 'Ring the Fifth Voice', { major: true, where: WHERE.fifth, color: FIFTH_COLOR });
    }
  }

  // ---- the gong ----
  const gong = world.pois.find((p) => p.kind === 'gong');
  if (gong) {
    const body = bodyOf(cols, str(gong, 'tag') || 'gong') ?? { x: gong.x, y: gong.y, z: gong.z, radius: 1.5, half: 1.5 };
    add('gong', 'gong', 'gong', 0, gong.name, 'neutral', body, REST_NOTE, 'great', false, 3, 'Strike the gong');
  }

  // ---- half-cast bells ----
  for (const p of world.pois) {
    if (p.kind !== 'quarryBell') continue;
    const i = num(p, 'index', 0);
    const body = bodyOf(cols, str(p, 'tag') || `bell:quarry:${i}`) ?? { x: p.x, y: p.y, z: p.z, radius: p.r * 0.57, half: p.r * 0.57 };
    add(`quarry:${i}`, 'quarry', 'quarry', i, p.name, 'earth', body, num(p, 'note', 41), 'great', true, 3, 'Strike the half-cast bell');
  }

  // ---- fretstones: struck, or stepped on ----
  for (const p of world.pois) {
    if (p.kind !== 'echoStone') continue;
    const i = num(p, 'index', 0);
    const slab = bodyOf(cols, `echo:${i}`);
    const body = { x: p.x, y: p.y, z: p.z, radius: 0.85, half: slab ? Math.max(1.4, slab.half) : 1.6 };
    add(`fret:${i}`, 'fret', 'frets', i, p.name, 'earth', body, num(p, 'note', 48 + i * 2), 'shrine', false, 0.55, 'Strike the fretstone', { floor: p.y - 1.4 });
  }

  // ---- the Wind Harp: tallest pipe first, so the row rises in pitch ----
  const harp = world.pois.find((p) => p.kind === 'secret' && num(p, 'pipes', 0) > 0);
  if (harp) {
    const n = num(harp, 'pipes', 0);
    for (let i = 0; i < n; i++) {
      const pipe = bodyOf(cols, `pipe:${i}`);
      if (!pipe) continue;
      // the flue mouth is about three metres up the pipe; anything landing on its lower length sounds it
      const body = { x: pipe.x, y: pipe.y - pipe.half + 3.1, z: pipe.z, radius: pipe.radius, half: 3 };
      add(`pipe:${i}`, 'pipe', 'harp', i, `${harp.name}, pipe ${i + 1}`, 'air', body, scaleNote(i, 0, MODES.open), 'shrine', false, 1.6, 'Sound the pipe');
    }
  }

  // ---- watch bells, the treble bell, the silent bell ----
  let tower = 0;
  for (const s of world.structures) {
    if (s.kind !== 'tower') continue;
    const id = s.id.startsWith('tower:') ? s.id.slice(6) : s.id;
    const body = bodyOf(cols, `bell:tower:${id}`);
    if (!body) continue;
    add(`tower:${id}`, 'tower', 'towers', tower, `${s.name ?? 'Watch tower'} bell`, 'neutral', body, scaleNote(tower, 1), 'shrine', false, 2, 'Ring the watch bell');
    tower++;
  }
  const treble = bodyOf(cols, 'bell:treble');
  if (treble) add('treble', 'treble', 'treble', 0, 'The Treble Bell', 'air', treble, 72, 'shrine', false, 2, 'Ring the treble bell');
  const hush = bodyOf(cols, 'bell:hush');
  if (hush) add('hush', 'hush', 'hush', 0, 'The Hush Bell', 'neutral', hush, 41, 'chime', true, 2, 'Ring the silent bell');

  return out;
}

/** Index of a voice by key, or -1. */
export function voiceIndex(voices: readonly Voice[], key: unknown): number {
  if (typeof key !== 'string') return -1;
  for (let i = 0; i < voices.length; i++) if (voices[i].key === key) return i;
  return -1;
}

// ---------------------------------------------------------------------------
// Blows that land on or beside a voice
// ---------------------------------------------------------------------------

/** How close to the bronze a blow has to land to count as "beside it", metres. */
export const STRIKE_PAD = 0.9;

/** Does a blow landing at this point, with this blast radius, touch the voice? */
export function blowTouches(v: Voice, x: number, y: number, z: number, blast = 0): boolean {
  const reach = v.radius + STRIKE_PAD + blast;
  const dx = x - v.x, dz = z - v.z;
  if (dx * dx + dz * dz > reach * reach) return false;
  return Math.abs(y - v.y) <= v.half + STRIKE_PAD + blast;
}

/** The voice a blow at this point sounds: the nearest one it touches, or -1. */
export function voiceStruck(voices: readonly Voice[], x: number, y: number, z: number, blast = 0): number {
  let best = -1, bestD = Infinity;
  for (let i = 0; i < voices.length; i++) {
    const v = voices[i];
    if (!blowTouches(v, x, y, z, blast)) continue;
    const d = Math.hypot(x - v.x, z - v.z) - v.radius;
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}

/** Half-angle of a swing: a voice inside this arc in front of the fighter is hit. */
export const SWING_ARC = 0.9;

/**
 * The voice a hand-to-hand swing reaches: within `range` of its surface, in front of the fighter
 * (`yaw` 0 faces −Z, positive turns left), and at a height the fighter can touch. -1 for none.
 */
export function voiceSwung(voices: readonly Voice[], px: number, feetY: number, pz: number, yaw: number, range: number): number {
  const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
  let best = -1, bestD = Infinity;
  for (let i = 0; i < voices.length; i++) {
    const v = voices[i];
    const dx = v.x - px, dz = v.z - pz;
    const d = Math.hypot(dx, dz);
    const gap = d - v.radius;
    if (gap > range || gap >= bestD) continue;
    // from the feet to a raised hand, against the body's vertical span
    if (feetY + 2.4 < v.y - v.half || feetY - 0.3 > v.y + v.half) continue;
    if (d > 1e-3) {
      const arc = SWING_ARC + Math.atan2(v.radius, d);
      if ((dx * fx + dz * fz) / d < Math.cos(Math.min(Math.PI, arc))) continue;
    }
    bestD = gap; best = i;
  }
  return best;
}

/** Distance from the centre of a walked-on voice within which a footfall sounds it. */
export const STEP_RADIUS = 1.45;
/** How far a walker has to move off before the same stone sounds under them again. */
export const STEP_REARM = 2.0;

/** The walked-on voice under a grounded player's feet (the nearest within `STEP_RADIUS`), or -1. */
export function voiceUnderfoot(voices: readonly Voice[], px: number, feetY: number, pz: number): number {
  let best = -1, bestD = STEP_RADIUS;
  for (let i = 0; i < voices.length; i++) {
    const v = voices[i];
    if (!(Math.abs(feetY - v.floor) <= 0.9)) continue; // NaN floors never pass
    const d = Math.hypot(px - v.x, pz - v.z);
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

/** Per-voice cooldowns. Every client keeps its own and applies it to every ring it hears about. */
export class VoiceCooldowns {
  private readonly until: Float64Array;

  constructor(count: number) {
    this.until = new Float64Array(count).fill(-Infinity);
  }

  ready(index: number, now: number): boolean {
    return index >= 0 && index < this.until.length && now >= this.until[index];
  }

  /** True (and the cooldown starts) when the voice may sound now. */
  trigger(index: number, now: number, cooldown: number): boolean {
    if (!this.ready(index, now)) return false;
    this.until[index] = now + cooldown;
    return true;
  }

  /** 0–1: how much of the cooldown is still to run. */
  remaining(index: number, now: number, cooldown: number): number {
    if (index < 0 || index >= this.until.length || cooldown <= 0) return 0;
    return Math.min(1, Math.max(0, (this.until[index] - now) / cooldown));
  }

  reset(): void { this.until.fill(-Infinity); }
}

/** Which island day a session time falls in. */
export const islandDay = (now: number, day0: number, daySeconds: number): number => Math.floor((now - day0) / daySeconds);

/** The four-bells rule: all four element bells rung within one island day wake the Rest, once that day. */
export class FourBells {
  /** Day being counted (-1 before the first bell). */
  day = -1;
  private mask = 0;
  private woke = false;

  /** Note an element bell ringing. True exactly once per day: when the fourth different bell joins in. */
  ring(element: VoiceElement, day: number): boolean {
    const bit = ELEMENTS.indexOf(element as Exclude<VoiceElement, 'neutral'>);
    if (bit < 0) return false;
    if (day !== this.day) { this.day = day; this.mask = 0; this.woke = false; }
    this.mask |= 1 << bit;
    if (this.woke || this.mask !== 0b1111) return false;
    this.woke = true;
    return true;
  }

  has(element: VoiceElement): boolean {
    const bit = ELEMENTS.indexOf(element as Exclude<VoiceElement, 'neutral'>);
    return bit >= 0 && (this.mask & (1 << bit)) !== 0;
  }

  /** How many different element bells have rung today. */
  get count(): number {
    let n = 0;
    for (let m = this.mask; m; m >>= 1) n += m & 1;
    return n;
  }

  get woken(): boolean { return this.woke; }

  reset(): void { this.day = -1; this.mask = 0; this.woke = false; }
}

/** Order detection for a row of stones or pipes: played lowest to highest, without long gaps. */
export class RunTracker {
  /** Member expected next. */
  next = 0;
  private lastAt = -Infinity;

  /** @param window seconds allowed between one note and the next */
  constructor(readonly count: number, readonly window = 6) {}

  /** Feed a note that sounded. True when it completes the whole row in rising order. */
  play(member: number, now: number): boolean {
    if (now - this.lastAt > this.window) this.next = 0;
    this.lastAt = now;
    if (member === this.next) {
      this.next++;
      if (this.next < this.count) return false;
      this.next = 0;
      this.lastAt = -Infinity;
      return true;
    }
    // the note just played, struck again, does not spoil the run
    if (this.next > 0 && member === this.next - 1) return false;
    // anything else starts over; the lowest note is always a fresh start
    this.next = member === 0 ? 1 : 0;
    return false;
  }

  get progress(): number { return this.next / this.count; }

  reset(): void { this.next = 0; this.lastAt = -Infinity; }
}

// ---------------------------------------------------------------------------
// Chime-seeds
// ---------------------------------------------------------------------------

/** Seeds in one climb of the scale: two octaves of the island's mode. */
export const SEED_CLIMB = 14;

/** MIDI note of the nth seed a player picks up (0-based): each one a step higher, starting over every two octaves. */
export const seedNote = (n: number): number => {
  const k = Math.max(0, Math.floor(n));
  return scaleNote(k % SEED_CLIMB, 2);
};

/** True when the nth seed (0-based) tops a climb, or is the last on the island: worth a flourish. */
export const seedCrowns = (n: number, total: number): boolean => (n + 1) % SEED_CLIMB === 0 || n + 1 >= total;
