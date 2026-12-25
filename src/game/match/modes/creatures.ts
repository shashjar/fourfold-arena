// The unquiet echoes of Last Lantern: four hidden kits the host runs as bots.
//
// They are things the island left lying about: ash that remembers being a fire, salt that kept a lungful of
// sea, a pour of slag that got up, and a bell that was cast and never rung. None of them speaks; all of them
// hate a light they did not call.
//
// PRESENTATION NOTES
// ==================
// Shared look: no faces and no limbs to speak of. Each is a rough upright shape of its material with one warm
// or cold point of light where a heart would be. When one is knocked out it should fall apart into its material
// (ash blows away, salt crumbles, slag cracks and dims, the bell rings once, flat, and goes quiet).
//
// Ashmote (`creature.ashmote`): knee-high swirl of grey ash round a dull ember. Colours: ash grey 0x5a544e,
//   pale ash 0xd8d2c8, ember 0xff7a3c. Fast, weak, comes in handfuls.
//   - Cinder Nip (strike): two darting pecks; a pinch of sparks at the point of contact, a dry "tss".
//   - Scatter (mobility): bursts into a streak of ash along the ground and re-forms five metres on.
// Brinecough (`creature.brinecough`): waist-high crust of salt, cracked, with sea-green water glinting inside.
//   Colours: salt white 0xcfd8d6, sea green 0x7fa39b, glint 0xf2f6f0. Keeps its distance.
//   - Brine Spit (strike): rears back and hawks a fist-sized glob of brine in a shallow arc; a wet slap.
//   - Salt Pan (tech1): heaves a plate of salt crust overhand; it shatters into a pale gritty patch that drags
//     at the feet of whoever crosses it.
// Slagback (`creature.slagback`): broad, taller than a person, black glassy slag over a slow orange glow that
//   shows in the cracks. Colours: slag black 0x3b3432, rust 0x8a4a2a, molten 0xffb347. Slow and heavy.
//   - Clinker Fists (strike): two clubbing swings, the second overhand; a clank of stone on stone.
//   - Slag Hammer (heavy): both arms raised (the cracks brighten with the charge), then brought down.
//   - Shoulder In (signature): lowers one shoulder for half a second, then barges six metres in a straight line.
// The Unrung (`creature.unrung`): a cracked bell of dark iron and slag, twice a person's height, walking on its
//   own rim; blue-white static crawls over it where a clapper should hang. Colours: dark iron 0x2e3138,
//   blue-grey 0x6f7f96, static 0xa8e6ff.
//   - Dull Toll (strike): swings its whole body left, then right: a wide low sweep with a toneless clonk.
//   - Cracked Peal (heavy): tips forward and slams its rim into the ground ahead: a ring of dust and one flat note.
//   - Static Ring (signature): the static gathers at the crown and bursts outward as a ring at chest height.
//   - Slag Spit (tech1): three glowing gobs of slag lobbed in a fan from the crack in its side.
//   - Unringing (ultimate): hauls itself upright, all its static pouring upward for over a second, then lets
//     the note it was never given out at once: a wide grey-blue shock that lifts everyone near and leaves a
//     ringing silence (Hushed).
//
// Projectile archetypes
// - `creature.brinecough.spit`: brine glob, 20 m/s, light arc.
// - `creature.brinecough.crust`: spinning plate of salt, 15 m/s, steep arc; leaves `creature.brinecough.pan`.
// - `creature.unrung.slag`: gob of molten slag, 17 m/s, lobbed; bursts across 2.4 m.
// Zone archetypes
// - `creature.brinecough.pan`: pale salt grit on the ground, radius 2.6 m, 5 s; slows enemies crossing it.
// Cues (`pos`, `dir`, `scale`, `dur`)
// - `creature.ashmote.scatter`: pos = where it burst apart; dir = the way it goes; scale = metres; dur 0.25.
// - `telegraph.line` (Shoulder In): pos = the Slagback's chest; dir = the barge; scale = 6 m; dur = 0.45 s.
// - `telegraph.circle` (Cracked Peal): pos = ground where the rim lands; scale = 4.5 m; dur = the wind-up.
// - `telegraph.circle` (Static Ring): pos = the bell's feet; scale = 7 m; dur = 0.7 s.
// - `telegraph.circle` (Unringing): pos = the bell's feet; scale = 10 m; dur = 1.2 s.
// - `creature.unrung.unringing`: the release. pos = the bell's chest; scale = 10 m; dur 0.6.

import { lerp, v3, type Vec3 } from '../../../core/math';
import {
  chain, charged, defineFighter, defineProjectile, defineZone, flatAim, groundAhead, hitSpec, inertAbility, NO_PASSIVE,
  PLAIN_GUARD, scaleHit, Status, step, strikeTarget,
  type AbilityDef, type FighterDef, type PassiveDef,
} from '../../../sim';

const sA: Vec3 = v3();
const sB: Vec3 = v3();

// ---------------------------------------------------------------------------
// Ashmote: fast, weak swarmer
// ---------------------------------------------------------------------------

const NIP = hitSpec(4, 'none', 'fire', { melee: true, knock: 1.5 });
const NIP_HARD = hitSpec(6, 'none', 'fire', { melee: true, knock: 3 });

const ashNip = chain(
  {
    id: 'creature.ashmote.nip', name: 'Cinder Nip', icon: 'fist', breath: 0,
    text: 'Two quick nips at whoever is in front of it, the second a little harder.',
    ai: { role: 'poke', range: [0, 2] },
  },
  step(0.16, 0.36, 'jabL', (sim, f) => { strikeTarget(sim, f, 2.3, 0.7, NIP); }),
  step(0.16, 0.55, 'jabR', (sim, f) => { strikeTarget(sim, f, 2.3, 0.7, NIP_HARD); }),
);

const ashScatter: AbilityDef = {
  id: 'creature.ashmote.scatter', name: 'Scatter', slot: 'mobility', icon: 'dash', cooldown: 6,
  text: 'Bursts into a streak of ash and re-forms five metres on.',
  steps: [step(0.12, 0.2, 'dash', (sim, f) => {
    flatAim(sim, f, sA);
    sim.cue('creature.ashmote.scatter', f, { pos: f.body.pos, dir: sA, scale: 5, dur: 0.25 });
    sim.dash(f, sA, 5, 0.25, { keep: 0.3 });
  })],
  ai: { role: 'gapclose', range: [4, 10] },
};

export const ASHMOTE: FighterDef = defineFighter({
  id: 'creature.ashmote',
  name: 'Ashmote',
  title: 'the Unswept',
  school: 'None',
  faction: 'Wild',
  role: 'Swarm',
  difficulty: 1,
  quote: '(a hiss, like rain on embers)',
  bio: 'What a hearth leaves when nobody banks it: a knee-high swirl of warm ash that remembers being a fire. It comes in handfuls and goes out at a touch.',
  element: 'fire',
  colors: [0x5a544e, 0xd8d2c8, 0xff7a3c],
  maxHp: 36,
  scale: 0.6,
  move: { walkSpeed: 6.2, sprintSpeed: 8.4 },
  hidden: true,
  abilities: {
    strike: ashNip,
    heavy: inertAbility('heavy', 'creature.ashmote.heavy'),
    signature: inertAbility('signature', 'creature.ashmote.signature'),
    tech1: inertAbility('tech1', 'creature.ashmote.tech1'),
    tech2: inertAbility('tech2', 'creature.ashmote.tech2'),
    mobility: ashScatter,
    ultimate: inertAbility('ultimate', 'creature.ashmote.ultimate'),
  },
  guard: PLAIN_GUARD,
  passive: NO_PASSIVE,
});

// ---------------------------------------------------------------------------
// Brinecough: ranged spitter
// ---------------------------------------------------------------------------

defineProjectile({
  arch: 'creature.brinecough.spit', element: 'water', speed: 20, gravity: 9, radius: 0.28, life: 3, range: 32,
  hit: hitSpec(8, 'wet', 'water', { knock: 2, statuses: [[Status.Soaked, 3]] }),
});

defineZone({
  arch: 'creature.brinecough.pan', element: 'earth', verb: 'none', radius: 2.6, height: 2, life: 5, speedMul: 0.65,
});

defineProjectile({
  arch: 'creature.brinecough.crust', element: 'earth', speed: 15, gravity: 18, radius: 0.35, life: 4,
  hit: hitSpec(6, 'impact', 'earth', { knock: 2 }),
  leaveZone: 'creature.brinecough.pan',
});

const brineSpit = chain(
  {
    id: 'creature.brinecough.spit', name: 'Brine Spit', icon: 'orb', breath: 0,
    text: 'Hawks a glob of brine that soaks whoever it hits.',
    ai: { role: 'poke', range: [6, 16], lead: 20, arc: 9 },
  },
  step(0.2, 1, 'throwR', (sim, f) => { sim.spawnProjectile(f, 'creature.brinecough.spit'); }),
);

const saltPan: AbilityDef = {
  id: 'creature.brinecough.saltPan', name: 'Salt Pan', slot: 'tech1', icon: 'trap', cooldown: 10, moveMul: 0.5,
  text: 'Lobs a crust of salt that shatters into a patch of grit: enemies crossing it are slowed for 5 seconds.',
  steps: [step(0.5, 0.6, 'lob', (sim, f) => { sim.spawnProjectile(f, 'creature.brinecough.crust'); })],
  ai: { role: 'zone', range: [6, 15], lead: 15, arc: 18 },
};

export const BRINECOUGH: FighterDef = defineFighter({
  id: 'creature.brinecough',
  name: 'Brinecough',
  title: 'the Tide\'s Leavings',
  school: 'None',
  faction: 'Wild',
  role: 'Spitter',
  difficulty: 1,
  quote: '(a wet rattle, somewhere inside the salt)',
  bio: 'A crust of salt round a lungful of sea, left on the flats when the tide forgot it. It keeps its distance and hawks brine at anything brighter than itself.',
  element: 'water',
  colors: [0xcfd8d6, 0x7fa39b, 0xf2f6f0],
  maxHp: 64,
  scale: 0.85,
  move: { walkSpeed: 4.6, sprintSpeed: 6.2 },
  hidden: true,
  abilities: {
    strike: brineSpit,
    heavy: inertAbility('heavy', 'creature.brinecough.heavy'),
    signature: inertAbility('signature', 'creature.brinecough.signature'),
    tech1: saltPan,
    tech2: inertAbility('tech2', 'creature.brinecough.tech2'),
    mobility: inertAbility('mobility', 'creature.brinecough.mobility'),
    ultimate: inertAbility('ultimate', 'creature.brinecough.ultimate'),
  },
  guard: PLAIN_GUARD,
  passive: NO_PASSIVE,
});

// ---------------------------------------------------------------------------
// Slagback: heavy bruiser
// ---------------------------------------------------------------------------

const CLINK = hitSpec(12, 'impact', 'earth', { melee: true, knock: 4 });
const CLINK_OVER = hitSpec(17, 'impact', 'earth', { melee: true, knock: 6 });
const BARGE = hitSpec(16, 'impact', 'earth', { melee: true, knock: 9, knockUp: 3 });

const slagFists = chain(
  {
    id: 'creature.slagback.fists', name: 'Clinker Fists', icon: 'fist', breath: 0,
    text: 'Two clubbing swings, the second overhand.',
    ai: { role: 'poke', range: [0, 2.8] },
  },
  step(0.2, 0.45, 'hook', (sim, f) => { strikeTarget(sim, f, 3.2, 0.7, CLINK); }),
  step(0.2, 0.65, 'overhead', (sim, f) => { strikeTarget(sim, f, 3.2, 0.7, CLINK_OVER); }),
);

const slagHammer = charged(
  {
    id: 'creature.slagback.hammer', name: 'Slag Hammer', icon: 'boulder', breath: 0,
    text: 'Raises both arms and brings them down: 26 to 40 damage that breaks a guard and throws its victim back.',
    min: 0.5, max: 1.1, recover: 0.6, pose: 'slam', moveMul: 0.5,
    ai: { role: 'burst', range: [0, 3], hold: 0.8 },
  },
  (sim, f, charge) => {
    strikeTarget(sim, f, 3.5, 0.7, hitSpec(lerp(26, 40, charge), 'impact', 'earth', {
      melee: true, guardBreak: true, weight: 'heavy', knock: lerp(9, 13, charge), knockUp: 3,
    }));
  },
);

const slagShoulder: AbilityDef = {
  id: 'creature.slagback.shoulder', name: 'Shoulder In', slot: 'signature', icon: 'dash', cooldown: 8, moveMul: 0.3,
  text: 'Lowers a shoulder, then barges six metres in a straight line and throws aside the first enemy it meets.',
  start: (sim, f) => { sim.cue('telegraph.line', f, { dir: flatAim(sim, f, sA), scale: 6, dur: 0.45 }); },
  steps: [step(0.45, 0.45, 'dash', (sim, f) => {
    f.vars.barge = 0;
    flatAim(sim, f, sA);
    sim.dash(f, sA, 6, 0.3, { keep: 0.2 });
  })],
  sustain: {
    duration: 0.3,
    tick: (sim, f) => {
      if (f.vars.barge) return;
      // named here: a blow struck from a sustain tick is not attributed to the ability by itself
      if (strikeTarget(sim, f, 2.5, 0.9, BARGE, { ability: 'creature.slagback.shoulder' })) f.vars.barge = 1;
    },
  },
  ai: { role: 'gapclose', range: [4, 9] },
};

export const SLAGBACK: FighterDef = defineFighter({
  id: 'creature.slagback',
  name: 'Slagback',
  title: 'the Kiln\'s Regret',
  school: 'None',
  faction: 'Wild',
  role: 'Bruiser',
  difficulty: 1,
  quote: '(a slow tick of cooling glass)',
  bio: 'A pour that went wrong and got up. Black glass over a slow orange heart; it leans on things until they stop.',
  element: 'earth',
  colors: [0x3b3432, 0x8a4a2a, 0xffb347],
  maxHp: 240,
  scale: 1.3,
  move: { walkSpeed: 4.2, sprintSpeed: 5.6 },
  hidden: true,
  abilities: {
    strike: slagFists,
    heavy: slagHammer,
    signature: slagShoulder,
    tech1: inertAbility('tech1', 'creature.slagback.tech1'),
    tech2: inertAbility('tech2', 'creature.slagback.tech2'),
    mobility: inertAbility('mobility', 'creature.slagback.mobility'),
    ultimate: inertAbility('ultimate', 'creature.slagback.ultimate'),
  },
  guard: PLAIN_GUARD,
  passive: NO_PASSIVE,
});

// ---------------------------------------------------------------------------
// The Unrung: boss
// ---------------------------------------------------------------------------

const TOLL = hitSpec(15, 'impact', 'neutral', { melee: true, knock: 5 });
const TOLL_BACK = hitSpec(20, 'impact', 'neutral', { melee: true, knock: 8 });
const STATIC_RING = hitSpec(22, 'shock', 'lightning', { knock: 6, statuses: [[Status.Shocked, 0.8]] });
const UNRINGING = hitSpec(42, 'shock', 'lightning', {
  weight: 'ult', knock: 9, knockUp: 8, launch: true, statuses: [[Status.Hushed, 3]],
});

const PEAL_REACH = 2.5;
const PEAL_RADIUS = 4.5;
const RING_RADIUS = 7;
const UNRING_RADIUS = 10;
const UNRING_WINDUP = 1.2;

defineProjectile({
  arch: 'creature.unrung.slag', element: 'fire', speed: 17, gravity: 14, radius: 0.4, life: 4,
  hit: hitSpec(16, 'heat', 'fire', { knock: 4 }),
  explode: { radius: 2.4, falloff: 0.5 },
});

const dullToll = chain(
  {
    id: 'creature.unrung.toll', name: 'Dull Toll', icon: 'bell', breath: 0,
    text: 'Swings its whole weight left, then right, striking everyone in front of it.',
    ai: { role: 'poke', range: [0, 3.6] },
  },
  step(0.2, 0.5, 'whipL', (sim, f) => { sim.hitCone(f, 4.6, 0.9, TOLL); }),
  step(0.2, 0.75, 'whipR', (sim, f) => { sim.hitCone(f, 4.6, 0.9, TOLL_BACK); }),
);

const crackedPeal = charged(
  {
    id: 'creature.unrung.peal', name: 'Cracked Peal', icon: 'slab', breath: 0,
    text: 'Slams its rim into the ground ahead: 34 to 48 damage across 4.5 metres that breaks a guard.',
    min: 0.6, max: 1.2, recover: 0.7, pose: 'slam', moveMul: 0.3,
    ai: { role: 'burst', range: [0, 5], hold: 0.9 },
  },
  (sim, f, charge) => {
    groundAhead(sim, f, PEAL_REACH, sA);
    sA.y += 0.8;
    sim.hitSphere(f, sA, PEAL_RADIUS, hitSpec(lerp(34, 48, charge), 'impact', 'neutral', {
      guardBreak: true, weight: 'heavy', knock: lerp(10, 13, charge), knockUp: 4,
    }), { falloff: 0.6 });
  },
);
crackedPeal.start = (sim, f) => {
  sim.cue('telegraph.circle', f, { pos: groundAhead(sim, f, PEAL_REACH, sA), scale: PEAL_RADIUS, dur: 0.6 });
};

const staticRing: AbilityDef = {
  id: 'creature.unrung.staticRing', name: 'Static Ring', slot: 'signature', icon: 'ring', cooldown: 10, moveMul: 0.2,
  text: 'Gathers its static and lets it out as a ring: 22 damage and a moment of shock to everyone within 7 metres.',
  start: (sim, f) => { sim.cue('telegraph.circle', f, { pos: f.body.pos, scale: RING_RADIUS, dur: 0.7 }); },
  steps: [step(0.7, 0.6, 'clap', (sim, f) => {
    sim.hitSphere(f, sim.chest(f, sA), RING_RADIUS, STATIC_RING, { falloff: 0.7 });
  })],
  ai: { role: 'control', range: [0, 6] },
};

const slagSpit: AbilityDef = {
  id: 'creature.unrung.slagSpit', name: 'Slag Spit', slot: 'tech1', icon: 'boulder', cooldown: 7, moveMul: 0.4,
  text: 'Lobs three gobs of molten slag in a fan; each bursts for 16 across 2.4 metres.',
  steps: [step(0.5, 0.6, 'lob', (sim, f) => {
    sim.aimDir(f, sA);
    const x = sA.x, y = sA.y, z = sA.z;
    for (let i = -1; i <= 1; i++) {
      const a = i * 0.17, c = Math.cos(a), s = Math.sin(a);
      sB.x = x * c + z * s; sB.y = y; sB.z = -x * s + z * c;
      sim.spawnProjectile(f, 'creature.unrung.slag', { dir: sB });
    }
  })],
  ai: { role: 'poke', range: [8, 20], lead: 17, arc: 14 },
};

const unringing: AbilityDef = {
  id: 'creature.unrung.unringing', name: 'Unringing', slot: 'ultimate', icon: 'storm', cooldown: 0, moveMul: 0,
  text: 'After more than a second of gathering, lets out the note it was never given: 42 damage, a launch and 3 seconds of Hush within 10 metres.',
  start: (sim, f) => { sim.cue('telegraph.circle', f, { pos: f.body.pos, scale: UNRING_RADIUS, dur: UNRING_WINDUP }); },
  steps: [step(UNRING_WINDUP, 0.9, 'raise', (sim, f) => {
    sim.chest(f, sA);
    sim.cue('creature.unrung.unringing', f, { pos: sA, scale: UNRING_RADIUS, dur: 0.6 });
    sim.hitSphere(f, sA, UNRING_RADIUS, UNRINGING, { falloff: 0.5 });
  })],
  ai: { role: 'burst', range: [0, 8] },
};

const deadweight: PassiveDef = {
  name: 'Deadweight',
  text: 'Too heavy to throw: takes 60% less knockback.',
  incoming: (_sim, _f, _attacker, spec) => (spec.knock || spec.knockUp ? scaleHit(spec, 1, 0.4) : spec),
};

export const UNRUNG: FighterDef = defineFighter({
  id: 'creature.unrung',
  name: 'The Unrung',
  title: 'Bell without a Tongue',
  school: 'None',
  faction: 'Wild',
  role: 'Boss',
  difficulty: 3,
  quote: '(a hum, just under hearing, that never becomes a note)',
  bio: 'Cast for the island and never once struck. It hums with every note it was owed, and it hates a light it did not call.',
  element: 'lightning',
  colors: [0x2e3138, 0x6f7f96, 0xa8e6ff],
  maxHp: 900,
  scale: 1.9,
  move: { walkSpeed: 3.6, sprintSpeed: 4.6 },
  hidden: true,
  abilities: {
    strike: dullToll,
    heavy: crackedPeal,
    signature: staticRing,
    tech1: slagSpit,
    tech2: inertAbility('tech2', 'creature.unrung.tech2'),
    mobility: inertAbility('mobility', 'creature.unrung.mobility'),
    ultimate: unringing,
  },
  guard: PLAIN_GUARD,
  passive: deadweight,
});

// ---------------------------------------------------------------------------
// What Last Lantern needs to know about each kind
// ---------------------------------------------------------------------------

export interface CreatureKind {
  /** Short key used in wave tables and mode data. */
  key: 'mote' | 'spit' | 'brute' | 'boss';
  def: FighterDef;
  /** A living creature within this many metres of the lantern dims it… */
  reach: number;
  /** …by this much lantern health per second. */
  dps: number;
  /** Radius of the goal that sends it at the lantern (`hold` for the small ones, `defend` for the rest). */
  hold: number;
}

export const CREATURE_KINDS: readonly CreatureKind[] = [
  { key: 'mote', def: ASHMOTE, reach: 4.5, dps: 4, hold: 4 },
  { key: 'spit', def: BRINECOUGH, reach: 13, dps: 3, hold: 11 },
  { key: 'brute', def: SLAGBACK, reach: 5.5, dps: 9, hold: 4 },
  { key: 'boss', def: UNRUNG, reach: 7.5, dps: 18, hold: 5 },
];

/** The creature kind a fighter is, or null for anything else. */
export function creatureKind(defId: string): CreatureKind | null {
  for (let i = 0; i < CREATURE_KINDS.length; i++) if (CREATURE_KINDS[i].def.id === defId) return CREATURE_KINDS[i];
  return null;
}
