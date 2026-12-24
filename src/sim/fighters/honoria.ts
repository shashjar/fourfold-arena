// Honoria Morcant, "the Verdict": Embercaller (lightning), Ashen Court, charge artillery. Slow, precise, long.
//
// PRESENTATION NOTES
// ==================
// Honoria is sixty-one, narrow and upright: stiff collar, an oxblood robe (#6A1B2E) split for walking, gold
// piping (#F4E04D) and copper hairpins that spit sparks when she is charged; steel grey (#C0C5CE) at collar and
// cuffs. One hand stays behind her back, always. The other points with two fingers, and everything she does
// leaves along that line. Her lightning is thin and exact: a white core with a violet edge (#B8A6FF to
// #5B3FD9), jittering by a hand's width, never a messy fork. Sound is dry and judicial: a clerk's pen-tick for
// small things, a gavel crack for large ones, and a held, rising whine whenever she charges.
//
// Moves
// - Citation (strike, `honoria.citation`): a flick of the two fingers sends a needle of lightning, a metre long
//   and no thicker than a finger, very fast and dead straight for forty metres. Tick… tick… and the third in a
//   row is brighter, with a snap, and leaves its target twitching (Shocked).
// - Summary Judgment (heavy, `honoria.summaryJudgment`): she levels the two fingers and holds. A hair-thin
//   violet aim line runs from the fingertips to whatever she is looking at for as long as she charges, the
//   hairpins climb from sparks to a steady corona and the whine rises. On release the line becomes, for a
//   quarter of a second, a white bar as thick as an arm from her hand to the first thing in the way, sixty
//   metres at most: one flat gavel crack, a rolling echo, and a scorch where it ends. She walks slowly while
//   she charges and lowers the hand for a long moment afterwards.
// - Arc Fence (signature, `honoria.arcFence`): she draws the two fingers sideways and eight metres of ground
//   out at the crosshair sprout a row of thin copper-bright posts with a low arc strung between them, humming.
//   It takes a breath to come alive (posts rise dull, then light). Whoever crosses is caught with a loud zap
//   and stands rigid; the arcs dim where they struck and relight.
// - Warrant (tech1, `honoria.warrant`): she points at a spot up to thirty-five metres away. A five-metre ring
//   of violet script burns onto the ground there, tightening and brightening for 1.2 s (a rising tick-tick-
//   tick), then a single thick bolt drops from the sky into it: white flash, gavel crack, ring of dust.
// - Ground Out (tech2, `honoria.groundOut`): a sharp heel-tap; a flat ring of lightning bursts outward along
//   the ground from her feet to five metres and throws back everyone it touches. A low "whumm-CRACK"; her robe
//   and hair lift for an instant.
// - Recess (mobility, `honoria.recess`): she folds into a vertical thread of light: 0.3 s of sparks gathering
//   at her outline (the tell: a quick ascending trill), then she is simply eight metres away (the way she was
//   moving, or straight back if she stood still), an after-image of sparks collapsing where she stood and a
//   soft thunder-pop where she arrives.
// - Discharge (guard): the guard is the back of the pointing hand, raised, with a faint lattice of arcs in
//   front of it. A successful Turn makes it crackle for 0.45 s as a three-metre sphere of snapping arcs that
//   bursts shots like soap bubbles; if the blow she Turned was a melee blow, the attacker is Shocked.
// - Capital Session (ultimate, `honoria.capitalSession`): two fingers raised to the sky and held; clouds of
//   violet static turn above her for five seconds. Once a second a three-metre ring appears where each enemy
//   she can see is heading and, 0.8 s later, a bolt falls into it. Each bolt is a hard white bar with a gavel
//   crack; between them, a continuous low roll of thunder. She can barely move while it lasts.
// - Standing Order (passive): after a second of standing still, a thin gold ring settles round her feet and
//   the hairpins steady; it breaks with a small spark the moment she steps.
//
// Projectile archetypes
// - `honoria.citation`: the spark (beats 1 and 2). 55 m/s, 40 m, a thin needle.
// - `honoria.citationThird`: the third spark of a chain. Same flight, brighter; Shocks.
// - `honoria.summaryJudgment`: the beam's leading edge: 300 m/s (lightning after a charge), 60 m, thin.
//   `charge` 0–1 is the hold. It is gone within a fifth of a second: draw the beam from the cue below and use
//   the projectile only for the impact flash (and for the rare beam that is Turned back at her).
// Zone archetypes
// - `honoria.arcFence`: one post of the live fence and the arc on either side of it: eight of them, a metre
//   apart along the line, each radius 0.5 m, life 8 s, standing on its own patch of ground; yaw = the way
//   Honoria faced, so the fence runs along each zone's local X. They appear when the fence comes alive, 0.4 s
//   after the release (the `honoria.arcFence` cue below covers the stringing). Enemies inside are Shocked.
// - `honoria.warrant`: the 1.2 s warning ring of Warrant (radius 5). The bolt falls when it expires.
// - `honoria.capitalSession`: a 0.8 s warning ring of Capital Session (radius 3). The bolt falls when it expires.
// - `honoria.discharge`: the 0.45 s crackle of a successful Turn: follows her, radius 3 m; enemy projectiles
//   entering it are destroyed.
// Cues (`pos`, `dir`, `scale`, `dur`, `target`)
// - `telegraph.line` while Summary Judgment charges, refreshed every 0.25 s: pos = the ground under her; dir =
//   flat aim; scale = 60; dur = 0.3 (each refresh replaces the last, so the line follows her aim).
// - `honoria.summaryJudgmentAim`, with every refresh: the true aim line. pos = her fingertips; dir = aim (3D,
//   unit); scale = metres to the first thing in the way (60 at most); dur = 0.3.
// - `honoria.summaryJudgment`: the beam, at release. pos = her fingertips; dir = unit direction of the beam;
//   scale = its length in metres; dur = 0.25 (how long to show it). The charge is in the action event.
// - `honoria.summaryJudgmentEnd`: where the beam stopped. pos = the end point; dir = the beam's direction;
//   scale = charge (0–1); dur = 0.3; target = unused.
// - `telegraph.line` when Arc Fence is strung: pos = one end of the line on the ground; dir = along the line;
//   scale = 8; dur = 0.4 (until it is live).
// - `honoria.arcFence`: the fence is being strung. pos = its middle; dir = along the line (unit); scale = 8
//   (length); dur = 8.4 (its whole life: 0.4 s of dull posts rising, then 8 s live).
// - `honoria.arcFenceShock`: someone crossed. pos = their chest; dir = the way they were crossing; scale = 1;
//   dur = 0.4; target = the fighter caught.
// - `telegraph.circle` when Warrant is served: pos = the ring's centre on the ground; scale = 5 (radius);
//   dur = 1.2.
// - `honoria.warrant`: the bolt of Warrant falls. pos = the ring's centre; scale = 5; dur = 0.4.
// - `honoria.groundOut`: the burst. pos = her feet; scale = 5 (radius); dur = 0.3.
// - `honoria.recess`: the tell, when the wind-up starts. pos = her chest; dir = the way she will go (flat,
//   unit; chosen now and kept); scale = 8; dur = 0.3.
// - `honoria.recessOut` / `honoria.recessIn`: she leaves / arrives. pos = chest height at the place left /
//   reached; dir = direction of travel; scale = metres travelled; dur = 0.3.
// - `honoria.discharge`: a Turn succeeded. pos = her chest; scale = 3 (radius); dur = 0.45; target = the
//   attacker whose blow was Turned (-1 when unknown).
// - `telegraph.circle` when Capital Session winds up: pos = the ground under her; scale = 3; dur = 0.6.
// - `honoria.capitalSession`: the channel begins. pos = her chest; scale = 50 (reach); dur = 5.
// - `telegraph.circle` for every ring of Capital Session: pos = ring centre on the ground; scale = 3; dur = 0.8.
// - `honoria.capitalSessionStrike`: a bolt of Capital Session falls. pos = ring centre; scale = 3; dur = 0.3.
// - `honoria.standingOrder`: the passive switched. pos = her chest; scale = 1 (now active) or 0 (broken).

import { v3, type Vec3 } from '../../core/math';
import { FluidKind, type FluidSample } from '../../world/api';
import type { CastOptions, RayHit } from '../physics/api';
import { chain, charged, flatAim, hitSpec, rightOf, step } from '../kit';
import { defineFighter, defineProjectile, defineZone } from '../registry';
import {
  Status,
  type AbilityDef, type Entity, type Fighter, type GuardDef, type HitSpec, type ISim, type PassiveDef, type Zone,
} from '../types';

// ---------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------

const JUDGMENT_MIN = 0.8;
const JUDGMENT_MAX = 2.0;
const JUDGMENT_RANGE = 60;
const JUDGMENT_SPEED = 300;

/** Standing Order: seconds of standing still, and how much faster the heavy then charges. */
const ORDER_SECONDS = 1;
const ORDER_BONUS = 0.3;
/** Slower than this along the ground counts as standing still. */
const STILL_SPEED = 0.5;

const FENCE_RANGE = 14;
const FENCE_LENGTH = 8;
const FENCE_ARM = 0.4;
const FENCE_SECONDS = 8;
/** Half the thickness of the live line: closer than this and you are touching it. Also the radius of a post's zone. */
const FENCE_TOUCH = 0.5;
/** Posts (zones) along the line, a metre apart. */
const FENCE_POSTS = 8;
/** The same fighter is not caught again for this long. */
const FENCE_REHIT = 2;

const WARRANT_RANGE = 35;
const WARRANT_RADIUS = 5;
const WARRANT_DELAY = 1.2;

const GROUND_RADIUS = 5;

const RECESS_DISTANCE = 8;
const RECESS_TELL = 0.3;
const RECESS_STEP = 0.5;
const RECESS_STEPS = RECESS_DISTANCE / RECESS_STEP;

const CRACKLE_RADIUS = 3;
const CRACKLE_SECONDS = 0.45;

const SESSION_SECONDS = 5;
const SESSION_RANGE = 50;
const SESSION_RADIUS = 3;
const SESSION_DELAY = 0.8;
const SESSION_VOLLEYS = 5;
const SESSION_WINDUP = 0.6;

/** A bolt from the sky strikes everything in its ring up to this height. */
const BOLT_HEIGHT = 40;

/** A blink never ends more than this far below where it began, in lava, or outside the map. */
const MAX_DROP = 12;
/** A body afloat rides with its feet this far under the surface. */
const AFLOAT = 1.45;

// ---------------------------------------------------------------------------
// Scratch
// ---------------------------------------------------------------------------

const sDir: Vec3 = v3();
const sRight: Vec3 = v3();
const sPos: Vec3 = v3();
const sEye: Vec3 = v3();
const sAt: Vec3 = v3();
const sFrom: Vec3 = v3();
const sStep: Vec3 = v3();
const sHit: RayHit = { t: 0, point: v3(), normal: v3(), kind: 'terrain', surface: 0 };
const sFluid: FluidSample = { kind: FluidKind.None, level: 0, depth: 0, bodyId: 0 };
/** Blinks stop at whatever stops a body. */
const BODY_CAST: CastOptions = { projectile: false };
const struck: number[] = [];
const seen: (Fighter | null)[] = [];

/** The ground under her feet (her feet themselves when standing), for ground telegraphs. */
function groundUnder(sim: ISim, f: Fighter, out: Vec3): Vec3 {
  const p = f.body.pos;
  out.x = p.x; out.z = p.z;
  out.y = f.body.grounded ? p.y : sim.col.groundHeight(p.x, p.z, p.y + 0.5);
  return out;
}

/**
 * The spot on the ground she is pointing at, at most `range` metres away (flat): under whatever is in the
 * crosshair, be it the ground, a wall (on her side of it) or a fighter.
 */
function aimSpot(sim: ISim, f: Fighter, range: number, out: Vec3): Vec3 {
  const pos = f.body.pos;
  const at = sim.aimPoint(f, range + 30, out);
  const dir = sim.aimDir(f, sStep);
  let x = at.x - dir.x * 0.05, z = at.z - dir.z * 0.05;
  const refY = at.y;
  const dx = x - pos.x, dz = z - pos.z;
  const d = Math.hypot(dx, dz);
  if (d > range) { x = pos.x + (dx / d) * range; z = pos.z + (dz / d) * range; }
  out.x = x; out.z = z;
  out.y = sim.col.groundHeight(x, z, Math.max(refY, pos.y + 1));
  return out;
}

/** Height she would come to rest at over (x, z): the ground, or the surface of water. -Infinity where nobody should land. */
function footing(sim: ISim, x: number, z: number, fromY: number): number {
  if (!sim.world.inBounds(x, z)) return -Infinity;
  const g = sim.col.groundHeight(x, z, fromY);
  const fl = sim.world.fluidAt(x, z, sFluid);
  if (fl && fl.level > g + 0.05) return fl.kind === FluidKind.Lava ? -Infinity : fl.level;
  return g < sim.rules.koBelowY + 2 ? -Infinity : g;
}

/**
 * A bolt from the sky into a ring on the ground: hits every enemy standing in the ring or in the air above it,
 * and the constructs at its foot. Returns the fighters struck.
 */
function skyBolt(sim: ISim, owner: Fighter, x: number, y: number, z: number, radius: number, spec: HitSpec, ability: string): number {
  struck.length = 0;
  let n = 0;
  sFrom.x = x; sFrom.y = y + 1; sFrom.z = z;
  for (const e of sim.fighters.values()) {
    if (!e.alive || !sim.isEnemy(owner, e)) continue;
    const dx = e.body.pos.x - x, dz = e.body.pos.z - z;
    const reach = radius + e.body.radius;
    if (dx * dx + dz * dz > reach * reach) continue;
    const dy = e.body.pos.y - y;
    if (dy < -2 || dy > BOLT_HEIGHT) continue;
    if (!sim.lineOfSight(sFrom, sim.chest(e, sAt))) continue;
    seen[n++] = e;
  }
  for (let i = 0; i < n; i++) {
    const e = seen[i]!;
    seen[i] = null;
    struck.push(e.id);
    sim.hit(owner, e, spec, { ability });
  }
  // whoever is left at its foot (in a hollow below the ring), and the constructs there
  sFrom.y = y + 0.5;
  return n + sim.hitSphere(owner, sFrom, radius, spec, { ability, ignore: struck });
}

// ---------------------------------------------------------------------------
// Standing Order (passive) and the bookkeeping the kit keeps in `f.vars`
//   still   seconds she has stood still (capped)
//   order   1 while Standing Order is active (read by the hands / HUD on her own client)
//   tele    session time of the next aim-line refresh while Summary Judgment charges
//   charging  1 while Summary Judgment is being charged
//   volley  volleys of Capital Session already called
//   recessX, recessZ  the way Recess was aimed when its tell began
//   lives   `stats.deaths` when the passive last ran: a respawn starts from nothing
// ---------------------------------------------------------------------------

const standingOrder: PassiveDef = {
  name: 'Standing Order',
  text: 'After a second of standing still, Summary Judgment charges 30% faster until she moves.',
  tick: (sim, f, dt) => {
    const vars = f.vars;
    const b = f.body;
    if (vars.lives !== f.stats.deaths) {
      vars.lives = f.stats.deaths;
      vars.still = 0;
    }
    const still = b.grounded && Math.hypot(b.vel.x, b.vel.z) < STILL_SPEED;
    vars.still = still ? Math.min((vars.still ?? 0) + dt, 60) : 0;
    const on = vars.still >= ORDER_SECONDS ? 1 : 0;
    if (on !== (vars.order ?? 0)) {
      vars.order = on;
      sim.cue('honoria.standingOrder', f, { scale: on });
    }
    const a = f.action;
    if (a && a.slot === 'heavy' && a.phase === 'charge') {
      // The engine has no per-ability charge rate: the passive moves the charge clock along itself. A held
      // strike only becomes the heavy after a moment: the first time it is seen, that moment is caught up.
      if (on) a.t += ORDER_BONUS * (vars.charging ? dt : a.t + dt);
      vars.charging = 1;
      if (sim.time >= (vars.tele ?? 0)) {
        vars.tele = sim.time + 0.25;
        // the visible aim line: on the ground for everyone, and the true line from her fingertips
        sim.cue('telegraph.line', f, { pos: groundUnder(sim, f, sPos), dir: flatAim(sim, f, sDir), scale: JUDGMENT_RANGE, dur: 0.3 });
        const from = sim.muzzle(f, 0, sPos);
        const at = sim.aimPoint(f, JUDGMENT_RANGE, sAt);
        const len = Math.hypot(at.x - from.x, at.y - from.y, at.z - from.z);
        sim.cue('honoria.summaryJudgmentAim', f, { pos: from, dir: sim.aimDir(f, sDir), scale: len, dur: 0.3 });
      }
    } else {
      vars.charging = 0;
    }
  },
};

// ---------------------------------------------------------------------------
// Citation (strike)
// ---------------------------------------------------------------------------

defineProjectile({
  arch: 'honoria.citation', element: 'lightning', speed: 55, radius: 0.12, life: 0.85, range: 40,
  hit: hitSpec(16, 'shock', 'lightning', { knock: 2 }),
});
defineProjectile({
  arch: 'honoria.citationThird', element: 'lightning', speed: 55, radius: 0.14, life: 0.85, range: 40,
  hit: hitSpec(16, 'shock', 'lightning', { knock: 3, statuses: [[Status.Shocked, 1]] }),
});

const citation = chain(
  {
    id: 'honoria.citation', name: 'Citation', icon: 'bolt',
    text: 'A thin, fast spark that hits for 16 out to forty metres; the third in a row Shocks for a second.',
    ai: { role: 'poke', range: [0, 38], lead: 55 },
  },
  step(0.15, 0.35, 'point', (sim, f) => { sim.spawnProjectile(f, 'honoria.citation'); }),
  step(0.15, 0.35, 'point', (sim, f) => { sim.spawnProjectile(f, 'honoria.citation'); }),
  step(0.15, 0.35, 'point', (sim, f) => { sim.spawnProjectile(f, 'honoria.citationThird'); }),
);

// ---------------------------------------------------------------------------
// Summary Judgment (heavy)
// ---------------------------------------------------------------------------

defineProjectile({
  arch: 'honoria.summaryJudgment', element: 'lightning', speed: JUDGMENT_SPEED, radius: 0.15, life: 0.3, range: JUDGMENT_RANGE,
  hit: hitSpec(45, 'shock', 'lightning', { knock: 8, guardBreak: true, weight: 'heavy' }),
  damage: [45, 110], knock: [8, 14],
  onEnd: (sim, p, _reason, pos) => {
    const owner = sim.fighters.get(p.owner);
    if (!owner) return;
    const l = Math.hypot(p.vel.x, p.vel.y, p.vel.z);
    if (l > 1e-6) { sDir.x = p.vel.x / l; sDir.y = p.vel.y / l; sDir.z = p.vel.z / l; } else { sDir.x = 0; sDir.y = 0; sDir.z = -1; }
    sim.cue('honoria.summaryJudgmentEnd', owner, { pos, dir: sDir, scale: p.charge, dur: 0.3 });
  },
});

const summaryJudgment = charged(
  {
    id: 'honoria.summaryJudgment', name: 'Summary Judgment', icon: 'beam',
    text: 'Hold to charge a near-instant beam down a visible aim line: 45 to 110 damage out to sixty metres, breaking guard; she is slowed while charging.',
    min: JUDGMENT_MIN, max: JUDGMENT_MAX, recover: 1.1, pose: 'point', moveMul: 0.35,
    ai: { role: 'burst', range: [14, 58], lead: JUDGMENT_SPEED, hold: 1.7 },
  },
  (sim, f, charge) => {
    const p = sim.spawnProjectile(f, 'honoria.summaryJudgment', { charge });
    // the bar of light: from the fingertips to the first thing in the way
    const at = sim.aimPoint(f, JUDGMENT_RANGE, sAt);
    const len = Math.min(JUDGMENT_RANGE, Math.hypot(at.x - p.pos.x, at.y - p.pos.y, at.z - p.pos.z));
    const speed = Math.hypot(p.vel.x, p.vel.y, p.vel.z) || 1;
    sDir.x = p.vel.x / speed; sDir.y = p.vel.y / speed; sDir.z = p.vel.z / speed;
    sim.cue('honoria.summaryJudgment', f, { pos: p.pos, dir: sDir, scale: len, dur: 0.25 });
  },
);

// ---------------------------------------------------------------------------
// Arc Fence (signature)
//
// The fence is a row of small zones, a metre apart: they are what everyone sees, what bots steer round, and
// what Shocks a fighter the instant it touches them (on that fighter's own client). The 20 damage is dealt once
// per crossing by Honoria's client, which watches the line itself, so that nobody is charged twice for standing
// in it and nobody slips between two posts at speed.
// ---------------------------------------------------------------------------

defineZone({
  arch: 'honoria.arcFence', element: 'lightning', verb: 'shock', radius: FENCE_TOUCH, height: 2.5, life: FENCE_SECONDS,
  statuses: [[Status.Shocked, 1.5]],
});

const FENCE_HIT: HitSpec = hitSpec(20, 'shock', 'lightning', { statuses: [[Status.Shocked, 1.5]], unblockable: true });

/** Where one fighter was against the fence on the last tick it was near. */
interface FenceMark { d: number; a: number; at: number; again: number }
/** A strung fence, kept by the client that simulates its owner. */
interface Fence {
  x: number; y: number; z: number;
  /** Unit vector along the line, and across it. */
  tx: number; tz: number; nx: number; nz: number;
  yaw: number;
  liveAt: number;
  /** Entity ids of its zones, once it is live. */
  posts: number[];
  marks: Map<number, FenceMark>;
}
const fences = new WeakMap<Fighter, Fence>();
/** Which way each fighter caught this tick was crossing (+1 along the fence's normal, -1 against it). */
const ways: number[] = [];

function dropFence(sim: ISim, f: Fighter): void {
  const st = fences.get(f);
  if (!st) return;
  fences.delete(f);
  for (let i = 0; i < st.posts.length; i++) {
    const z = sim.entities.get(st.posts[i]);
    if (z && z.alive) sim.removeEntity(z, 'cancel');
  }
}

function fenceTick(sim: ISim, f: Fighter): void {
  const st = fences.get(f);
  if (!st) return;
  const now = sim.time;
  if (now < st.liveAt) return;
  if (st.posts.length === 0) {
    // it comes alive: a post every metre, each on its own patch of ground
    for (let i = 0; i < FENCE_POSTS; i++) {
      const k = i + 0.5 - FENCE_POSTS / 2;
      sPos.x = st.x + st.tx * k; sPos.z = st.z + st.tz * k;
      sPos.y = sim.col.groundHeight(sPos.x, sPos.z, st.y + 1);
      st.posts.push(sim.spawnZone(f, 'honoria.arcFence', sPos, { yaw: st.yaw }).id);
    }
  } else {
    let standing = false;
    for (let i = 0; i < st.posts.length && !standing; i++) {
      const z = sim.entities.get(st.posts[i]);
      standing = z !== undefined && z.alive;
    }
    if (!standing) { fences.delete(f); return; } // the fence is its posts: gone with them
  }
  sFrom.x = st.x; sFrom.y = st.y + 1; sFrom.z = st.z;
  const near = sim.fightersInSphere(sFrom, FENCE_LENGTH / 2 + 2);
  let n = 0;
  for (let i = 0; i < near.length; i++) {
    const e = near[i];
    if (!sim.isEnemy(f, e)) continue;
    const rx = e.body.pos.x - st.x, rz = e.body.pos.z - st.z;
    const d = rx * st.nx + rz * st.nz;
    const a = rx * st.tx + rz * st.tz;
    const dy = e.body.pos.y - st.y;
    const half = FENCE_LENGTH / 2 + e.body.radius;
    let m = st.marks.get(e.id);
    if (!m) { m = { d, a, at: -1, again: 0 }; st.marks.set(e.id, m); }
    const fresh = m.at >= now - 0.06; // seen on the last tick or two
    let crossed = false;
    if (dy > -1.5 && dy < 2.5) {
      if (Math.abs(d) <= FENCE_TOUCH) {
        crossed = Math.abs(a) <= half;
      } else if (fresh && m.d * d < 0) {
        // went from one side to the other since the last tick: where did it pass the line?
        const k = m.d / (m.d - d);
        crossed = Math.abs(m.a + (a - m.a) * k) <= half;
      }
    }
    // the way it is going: from the side it was on to the side it is on
    const way = fresh && Math.abs(d - m.d) > 1e-6 ? (d > m.d ? 1 : -1) : d > 0 ? -1 : 1;
    m.d = d; m.a = a; m.at = now;
    if (crossed && now >= m.again) {
      m.again = now + FENCE_REHIT;
      ways[n] = way;
      seen[n++] = e;
    }
  }
  for (let i = 0; i < n; i++) {
    const e = seen[i]!;
    seen[i] = null;
    sDir.x = st.nx * ways[i]; sDir.y = 0; sDir.z = st.nz * ways[i];
    sim.cue('honoria.arcFenceShock', f, { pos: sim.chest(e, sAt), dir: sDir, scale: 1, dur: 0.4, target: e.id });
    // the arc meets them head-on
    sDir.x = -sDir.x; sDir.z = -sDir.z;
    sim.hit(f, e, FENCE_HIT, { ability: 'honoria.arcFence', dir: sDir });
  }
}

const arcFence: AbilityDef = {
  id: 'honoria.arcFence', name: 'Arc Fence', slot: 'signature', icon: 'trap', cooldown: 12,
  text: 'Strings an eight-metre line of lightning across her aim, up to fourteen metres away, for eight seconds: whoever crosses takes 20 and is Shocked for 1.5 s.',
  steps: [step(0.35, 0.3, 'sweep', (sim, f) => {
    dropFence(sim, f); // one fence at a time
    const c = aimSpot(sim, f, FENCE_RANGE, sPos);
    const n = flatAim(sim, f, sDir);
    const t = rightOf(n, sRight);
    fences.set(f, {
      x: c.x, y: c.y, z: c.z, tx: t.x, tz: t.z, nx: n.x, nz: n.z, yaw: Math.atan2(-n.x, -n.z),
      liveAt: sim.time + FENCE_ARM, posts: [], marks: new Map(),
    });
    sim.cue('honoria.arcFence', f, { pos: c, dir: t, scale: FENCE_LENGTH, dur: FENCE_ARM + FENCE_SECONDS });
    sAt.x = c.x - t.x * FENCE_LENGTH / 2; sAt.y = c.y; sAt.z = c.z - t.z * FENCE_LENGTH / 2;
    sim.cue('telegraph.line', f, { pos: sAt, dir: t, scale: FENCE_LENGTH, dur: FENCE_ARM });
  })],
  // The fence is watched by its owner's client for as long as it stands (a moment longer than its posts live,
  // so they always go first), and falls with her.
  sustain: {
    duration: FENCE_ARM + FENCE_SECONDS + 0.1, background: true,
    tick: (sim, f) => { fenceTick(sim, f); },
    end: (sim, f, interrupted) => {
      if (interrupted) dropFence(sim, f); else fences.delete(f);
    },
  },
  ai: { role: 'zone', range: [4, 14], ground: true },
};

// ---------------------------------------------------------------------------
// Warrant (tech1)
// ---------------------------------------------------------------------------

const WARRANT_HIT: HitSpec = hitSpec(50, 'shock', 'lightning', { knock: 4, weight: 'heavy' });

defineZone({
  arch: 'honoria.warrant', element: 'lightning', verb: 'none', radius: WARRANT_RADIUS, height: 3, life: WARRANT_DELAY,
  onExpire: (sim, z: Zone) => {
    const owner = sim.fighters.get(z.owner);
    if (!owner) return;
    sim.cue('honoria.warrant', owner, { pos: z.pos, scale: z.radius, dur: 0.4 });
    skyBolt(sim, owner, z.pos.x, z.pos.y, z.pos.z, z.radius, WARRANT_HIT, 'honoria.warrant');
  },
});

const warrant: AbilityDef = {
  id: 'honoria.warrant', name: 'Warrant', slot: 'tech1', icon: 'target', cooldown: 10,
  text: 'Marks a five-metre ring on the ground up to thirty-five metres away; 1.2 s later a bolt strikes everyone in it for 50.',
  steps: [step(0.3, 0.5, 'point', (sim, f) => {
    const c = aimSpot(sim, f, WARRANT_RANGE, sPos);
    sim.spawnZone(f, 'honoria.warrant', c);
    sim.cue('telegraph.circle', f, { pos: c, scale: WARRANT_RADIUS, dur: WARRANT_DELAY });
  })],
  ai: { role: 'zone', range: [3, 35], ground: true },
};

// ---------------------------------------------------------------------------
// Ground Out (tech2)
// ---------------------------------------------------------------------------

const GROUND_HIT: HitSpec = hitSpec(20, 'shock', 'lightning', { knock: 12, knockUp: 2.5 });

const groundOut: AbilityDef = {
  id: 'honoria.groundOut', name: 'Ground Out', slot: 'tech2', icon: 'ring', cooldown: 10,
  text: 'A burst of lightning around her that hits everyone within five metres for 20 and throws them six metres back.',
  steps: [step(0.28, 0.3, 'stomp', (sim, f) => {
    sim.cue('honoria.groundOut', f, { pos: groundUnder(sim, f, sPos), scale: GROUND_RADIUS, dur: 0.3 });
    sim.hitSphere(f, sim.chest(f, sAt), GROUND_RADIUS, GROUND_HIT);
  })],
  ai: { role: 'escape', range: [0, 4.5] },
};

// ---------------------------------------------------------------------------
// Recess (mobility)
// ---------------------------------------------------------------------------

/** The way she will blink: the way she is moving, else straight back from where she looks (flat, unit). */
function recessDir(sim: ISim, f: Fighter, out: Vec3): Vec3 {
  const fwd = flatAim(sim, f, out);
  const right = rightOf(fwd, sRight);
  const m = f.intent.move;
  const x = fwd.x * m.moveY + right.x * m.moveX, z = fwd.z * m.moveY + right.z * m.moveX;
  const l = Math.hypot(x, z);
  if (l >= 0.2) { out.x = x / l; out.z = z / l; } else { out.x = -fwd.x; out.z = -fwd.z; }
  out.y = 0;
  return out;
}

/** Set by `recessTarget`: the place found is on the ground (not afloat, not in the air). */
let recessLands = false;

/**
 * Where a blink of up to eight metres along (dx, dz) may end. The way there is walked in half-metre steps, so it
 * never passes through a wall, a construct or a face too steep to climb, and never leaves the map. A place is
 * good when a body fits there and neither it nor the half-metre beyond it is lava, a fall off the world or a
 * drop further than she could climb back from: gaps on the way are crossed, never ended in or on the brink of.
 * On foot she follows the ground; in the air or afloat she keeps her height. Returns the distance (0: nowhere
 * to go); `out` is the place.
 */
function recessTarget(sim: ISim, f: Fighter, dx: number, dz: number, out: Vec3): number {
  const p = f.body.pos;
  const walking = f.body.grounded;
  const r = Math.max(0.2, f.body.radius - 0.05);
  const y0 = footing(sim, p.x, p.z, p.y + 0.5);
  // already over a drop (knocked off a ledge): any way out is a good one
  const careful = p.y - y0 <= MAX_DROP;
  let x = p.x, y = p.y, z = p.z;
  let best = 0;
  out.x = p.x; out.y = p.y; out.z = p.z;
  recessLands = walking;
  // a place found but not yet taken: it is taken once the half-metre beyond it is known to be sound
  let held = 0, hx = 0, hy = 0, hz = 0, hLands = false;
  sStep.x = dx; sStep.y = 0; sStep.z = dz;
  for (let i = 1; i <= RECESS_STEPS + 1; i++) {
    const d = i * RECESS_STEP;
    const nx = p.x + dx * d, nz = p.z + dz * d;
    if (!sim.world.inBounds(nx, nz)) break; // the end of the map is a wall
    sFrom.x = x; sFrom.y = y + 1; sFrom.z = z;
    if (sim.col.sphereCast(sFrom, sStep, RECESS_STEP, r, BODY_CAST, sHit)) break;
    x = nx; z = nz;
    const g = sim.col.groundHeight(nx, nz, y + 0.6);
    let ny = walking || g > y ? g : y;
    let rest = g; // where a body left here comes to rest
    let bad = false;
    const fl = sim.world.fluidAt(nx, nz, sFluid);
    if (fl && fl.level > g + 0.05) {
      if (fl.kind === FluidKind.Lava) bad = true;
      rest = fl.level;
      // deep water: arrive afloat, not on the bottom
      if (ny < fl.level - AFLOAT) ny = fl.level - AFLOAT;
    }
    if (rest < sim.rules.koBelowY + 2 || (careful && y0 - rest > MAX_DROP)) bad = true;
    if (bad) { held = 0; continue; } // crossed, not ended in; and nothing ends on its brink
    if (held > 0) {
      best = held; out.x = hx; out.y = hy; out.z = hz; recessLands = hLands;
      held = 0;
    }
    if (i > RECESS_STEPS) break; // the last step only looks ahead
    // room for her head
    sAt.x = nx; sAt.y = ny + f.body.height - r; sAt.z = nz;
    if (sim.col.overlapsSphere(sAt, r, BODY_CAST)) continue;
    y = ny;
    held = d; hx = nx; hy = ny; hz = nz; hLands = ny <= g + 1e-3;
  }
  // stopped by a wall or the end of the map: the place before it is sound
  if (held > 0) { best = held; out.x = hx; out.y = hy; out.z = hz; recessLands = hLands; }
  return best;
}

const recess: AbilityDef = {
  id: 'honoria.recess', name: 'Recess', slot: 'mobility', icon: 'blink', cooldown: 10, moveMul: 0.6,
  text: 'After a 0.3 s tell, blinks eight metres the way she is moving (straight back if standing still).',
  // Rooted feet do not blink: refuse rather than waste the cooldown
  canUse: (sim, f) => !sim.hasStatus(f, Status.Rooted),
  // the way is chosen when the tell starts: what the tell shows is where she goes
  start: (sim, f) => {
    const d = recessDir(sim, f, sDir);
    f.vars.recessX = d.x; f.vars.recessZ = d.z;
    sim.cue('honoria.recess', f, { dir: d, scale: RECESS_DISTANCE, dur: RECESS_TELL });
  },
  steps: [step(RECESS_TELL, 0.15, 'cast', (sim, f) => {
    sDir.x = f.vars.recessX ?? 0; sDir.y = 0; sDir.z = f.vars.recessZ ?? 0;
    if (Math.hypot(sDir.x, sDir.z) < 0.5) recessDir(sim, f, sDir);
    const dist = recessTarget(sim, f, sDir.x, sDir.z, sPos);
    sim.cue('honoria.recessOut', f, { pos: sim.chest(f, sEye), dir: sDir, scale: dist, dur: 0.3 });
    if (dist > 0) sim.teleport(f, sPos, recessLands);
    sim.cue('honoria.recessIn', f, { pos: sim.chest(f, sEye), dir: sDir, scale: dist, dur: 0.3 });
  })],
  ai: { role: 'escape', range: [0, 6] },
};

// ---------------------------------------------------------------------------
// Discharge (guard)
// ---------------------------------------------------------------------------

defineZone({
  arch: 'honoria.discharge', element: 'lightning', verb: 'none', radius: CRACKLE_RADIUS, height: 3, life: CRACKLE_SECONDS,
  follow: true, projectileMul: 0,
});

const DISCHARGE_HIT: HitSpec = hitSpec(6, 'shock', 'lightning', { statuses: [[Status.Shocked, 1]] });

const discharge: GuardDef = {
  name: 'Discharge', icon: 'spark',
  text: 'A well-timed Turn crackles for 0.45 s: it pops the shot and any enemy projectile near her, and Shocks a melee attacker for a second.',
  onTurn: (sim, f, attacker, spec) => {
    // The engine has just sent the shot back: her crackle pops it instead.
    let back: Entity | null = null;
    for (const e of sim.entities.values()) {
      if (e.kind === 'proj' && e.alive && e.owner === f.id && e.turns > 0 && e.born === sim.time) { back = e; break; }
    }
    if (back) sim.removeEntity(back, 'cancel');
    sim.spawnZone(f, 'honoria.discharge', f.body.pos);
    sim.cue('honoria.discharge', f, { scale: CRACKLE_RADIUS, dur: CRACKLE_SECONDS, target: attacker ? attacker.id : -1 });
    if (spec.melee && attacker && attacker !== f && attacker.alive) sim.hit(f, attacker, DISCHARGE_HIT, { ability: 'honoria.discharge' });
  },
};

// ---------------------------------------------------------------------------
// Capital Session (ultimate)
// ---------------------------------------------------------------------------

const SESSION_HIT: HitSpec = hitSpec(30, 'shock', 'lightning', { knock: 3, weight: 'ult' });

defineZone({
  arch: 'honoria.capitalSession', element: 'lightning', verb: 'none', radius: SESSION_RADIUS, height: 3, life: SESSION_DELAY,
  onExpire: (sim, z: Zone) => {
    const owner = sim.fighters.get(z.owner);
    if (!owner) return;
    sim.cue('honoria.capitalSessionStrike', owner, { pos: z.pos, scale: z.radius, dur: 0.3 });
    skyBolt(sim, owner, z.pos.x, z.pos.y, z.pos.z, z.radius, SESSION_HIT, 'honoria.capitalSession');
  },
});

/** One volley: a warning ring where each enemy she can see within fifty metres is heading. */
function sessionVolley(sim: ISim, f: Fighter): void {
  const eye = sim.eye(f, sEye);
  const near = sim.fightersInSphere(eye, SESSION_RANGE);
  let n = 0;
  for (let i = 0; i < near.length; i++) if (sim.isEnemy(f, near[i])) seen[n++] = near[i];
  for (let i = 0; i < n; i++) {
    const e = seen[i]!;
    seen[i] = null;
    const chest = sim.chest(e, sAt);
    if (!sim.lineOfSight(eye, chest) || sim.obscured(eye, chest)) continue;
    // where it will be when the bolt falls, if it keeps going as it is
    const x = e.body.pos.x + e.body.vel.x * SESSION_DELAY, z = e.body.pos.z + e.body.vel.z * SESSION_DELAY;
    sPos.x = x; sPos.z = z;
    sPos.y = sim.col.groundHeight(x, z, e.body.pos.y + 1);
    sim.spawnZone(f, 'honoria.capitalSession', sPos);
    sim.cue('telegraph.circle', f, { pos: sPos, scale: SESSION_RADIUS, dur: SESSION_DELAY, target: e.id });
  }
}

const capitalSession: AbilityDef = {
  id: 'honoria.capitalSession', name: 'Capital Session', slot: 'ultimate', icon: 'storm', cooldown: 0, moveMul: 0.3,
  text: 'A five-second channel: once a second a ring marks where each enemy she can see within fifty metres is heading, and 0.8 s later a bolt strikes it for 30.',
  start: (sim, f) => {
    sim.cue('telegraph.circle', f, { pos: groundUnder(sim, f, sPos), scale: SESSION_RADIUS, dur: SESSION_WINDUP });
  },
  steps: [step(SESSION_WINDUP, 0.4, 'raise', (sim, f) => {
    f.vars.volley = 0;
    sim.cue('honoria.capitalSession', f, { scale: SESSION_RANGE, dur: SESSION_SECONDS });
  })],
  sustain: {
    duration: SESSION_SECONDS,
    tick: (sim, f, _dt, t) => {
      const k = f.vars.volley ?? 0;
      if (k < SESSION_VOLLEYS && t >= k) {
        f.vars.volley = k + 1;
        sessionVolley(sim, f);
      }
    },
  },
  ai: { role: 'burst', range: [8, 48] },
};

// ---------------------------------------------------------------------------
// The fighter
// ---------------------------------------------------------------------------

export const HONORIA = defineFighter({
  id: 'honoria',
  name: 'Honoria Morcant',
  title: 'the Verdict',
  school: 'Embercaller · lightning',
  faction: 'Ashen Court',
  role: 'Artillery',
  difficulty: 3,
  quote: 'I do not miss. I adjourn.',
  bio: 'A magistrate of the Ashen Court for thirty years, Honoria has heard every excuse and sentenced most of them. She stands still, takes her time, and ends arguments from sixty metres.',
  element: 'lightning',
  colors: [0x6a1b2e, 0xf4e04d, 0xc0c5ce],
  maxHp: 175,
  move: { walkSpeed: 5, sprintSpeed: 7 },
  abilities: {
    strike: citation,
    heavy: summaryJudgment,
    signature: arcFence,
    tech1: warrant,
    tech2: groundOut,
    mobility: recess,
    ultimate: capitalSession,
  },
  guard: discharge,
  passive: standingOrder,
});
