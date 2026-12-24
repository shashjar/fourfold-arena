// Test-only fighters, projectiles, zones and constructs. Not the real roster:
// each definition exists to exercise one part of the simulation.

import { Surface } from '../../src/world/api';
import {
  chain, charged, defineConstruct, defineFighter, defineProjectile, defineZone, flatAim, hitSpec, inertAbility, NO_PASSIVE,
  PLAIN_GUARD, Status, step, strikeTarget,
  type AbilityDef, type FighterDef, type GuardDef, type HitResult, type PassiveDef, type Slot,
} from '../../src/sim';

/** What the test kits did, in order. Cleared by `makeRig`. */
export const kitLog: string[] = [];
/** Hit results seen by `passive.landed`. */
export const landed: HitResult[] = [];

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

// ---------------------------------------------------------------------------
// Projectiles
// ---------------------------------------------------------------------------

defineProjectile({ arch: 'test.bolt', element: 'fire', speed: 30, radius: 0.25, life: 2, hit: hitSpec(20, 'heat', 'fire', { knock: 5 }) });
defineProjectile({ arch: 'test.pebble', element: 'earth', speed: 20, radius: 0.2, life: 3, hit: hitSpec(10, 'impact', 'earth') });
defineProjectile({ arch: 'test.slow', element: 'earth', speed: 6, radius: 0.2, life: 6, hit: hitSpec(10, 'impact', 'earth') });
defineProjectile({ arch: 'test.lob', element: 'earth', speed: 12, gravity: 20, radius: 0.2, life: 6, hit: hitSpec(10, 'impact', 'earth') });
defineProjectile({ arch: 'test.pierce', element: 'air', speed: 40, radius: 0.3, life: 2, pierce: 2, hit: hitSpec(8, 'none', 'air') });
defineProjectile({ arch: 'test.bounce', element: 'earth', speed: 14, gravity: 20, radius: 0.25, life: 6, bounces: 2, hit: hitSpec(10, 'impact', 'earth') });
defineProjectile({
  arch: 'test.bomb', element: 'fire', speed: 15, radius: 0.3, life: 4,
  hit: hitSpec(30, 'none', 'fire', { knock: 6 }),
  explode: { radius: 4, falloff: 0.5 },
});
defineProjectile({
  arch: 'test.selfbomb', element: 'fire', speed: 15, radius: 0.3, life: 4,
  hit: hitSpec(30, 'none', 'fire'),
  explode: { radius: 4, hit: hitSpec(12, 'none', 'fire'), self: true },
});
defineProjectile({ arch: 'test.puddle', element: 'water', speed: 15, radius: 0.3, life: 4, hit: hitSpec(5, 'none', 'water'), leaveZone: 'test.slowzone' });
defineProjectile({ arch: 'test.seed', element: 'earth', speed: 15, radius: 0.3, life: 4, hit: hitSpec(5, 'none', 'earth'), leaveConstruct: 'test.pillar' });
defineProjectile({ arch: 'test.wave', element: 'earth', speed: 15, radius: 0.5, life: 4, hugGround: true, hit: hitSpec(12, 'impact', 'earth', { knockUp: 6 }) });
defineProjectile({ arch: 'test.homing', element: 'air', speed: 12, radius: 0.3, life: 5, homing: 4, hit: hitSpec(9, 'none', 'air') });
defineProjectile({
  arch: 'test.charge', element: 'fire', speed: [10, 30], radius: [0.2, 0.6], life: 4,
  hit: hitSpec(10, 'none', 'fire', { knock: 2 }), damage: [10, 40], knock: [2, 10],
});
defineProjectile({ arch: 'test.ranged', element: 'air', speed: 20, radius: 0.2, life: 5, range: 10, hit: hitSpec(10, 'none', 'air') });
defineProjectile({
  arch: 'test.falloff', element: 'air', speed: 40, radius: 0.2, life: 3, hit: hitSpec(20, 'none', 'air'),
  falloff: { start: 5, end: 15, min: 0.5 },
});
defineProjectile({ arch: 'test.unturnable', element: 'air', speed: 20, radius: 0.2, life: 3, turnable: false, hit: hitSpec(10, 'none', 'air') });
defineProjectile({ arch: 'test.water', element: 'water', speed: 20, radius: 0.25, life: 3, hit: hitSpec(6, 'wet', 'water', { statuses: [[Status.Soaked, 4]] }) });
defineProjectile({ arch: 'test.gust', element: 'air', speed: 20, radius: 0.4, life: 3, hit: hitSpec(4, 'gust', 'air', { knock: 6 }) });
defineProjectile({ arch: 'test.frost', element: 'ice', speed: 20, radius: 0.25, life: 3, hit: hitSpec(6, 'cold', 'ice') });
defineProjectile({
  arch: 'test.hooked', element: 'neutral', speed: 20, radius: 0.2, life: 1, hit: hitSpec(5, 'none', 'neutral'),
  onHitFighter: (_sim, p, v) => { kitLog.push(`hook.hit:${p.owner}>${v.id}`); },
  onEnd: (_sim, _p, reason) => { kitLog.push(`hook.end:${reason}`); },
  onTick: (_sim, p) => { p.charge = Math.min(1, p.charge + 0.01); },
});

// ---------------------------------------------------------------------------
// Zones
// ---------------------------------------------------------------------------

defineZone({ arch: 'test.fire', element: 'fire', verb: 'heat', radius: 3, height: 3, life: 5, tickEvery: 0.5, hit: hitSpec(5, 'heat', 'fire') });
defineZone({ arch: 'test.allfire', element: 'fire', verb: 'heat', radius: 3, height: 3, life: 5, affects: 'all', tickEvery: 0.5, hit: hitSpec(5, 'heat', 'fire') });
defineZone({ arch: 'test.slowzone', element: 'water', verb: 'none', radius: 3, height: 3, life: 5, affects: 'all', speedMul: 0.5 });
defineZone({ arch: 'test.heal', element: 'water', verb: 'none', radius: 3, height: 3, life: 5, affects: 'allies', heal: 10 });
defineZone({ arch: 'test.cloud', element: 'air', verb: 'none', radius: 4, height: 4, life: 8, affects: 'all', obscures: true, blownAway: true });
defineZone({ arch: 'test.lift', element: 'air', verb: 'none', radius: 3, height: 12, life: 8, affects: 'all', lift: 60 });
defineZone({ arch: 'test.lane', element: 'air', verb: 'none', radius: 3, height: 3, life: 8, affects: 'all', push: 30 });
defineZone({ arch: 'test.pond', element: 'water', verb: 'wet', radius: 3, height: 2, life: 8, affects: 'all', statuses: [[Status.Soaked, 1]] });
defineZone({ arch: 'test.damp', element: 'air', verb: 'none', radius: 3, height: 4, life: 8, projectileMul: 0.5 });
defineZone({ arch: 'test.null', element: 'air', verb: 'none', radius: 3, height: 4, life: 8, projectileMul: 0 });
defineZone({ arch: 'test.grow', element: 'air', verb: 'none', radius: 4, height: 3, life: 4, growFrom: 0.25, growTime: 1 });
defineZone({ arch: 'test.aura', element: 'air', verb: 'none', radius: 2, height: 3, life: 6, follow: true, affects: 'allies', statuses: [[Status.Hasted, 0.5, 0.3]] });
defineZone({ arch: 'test.ice', element: 'ice', verb: 'cold', radius: 3, height: 2, life: 6, affects: 'all', tractionMul: 0.15 });
defineZone({
  arch: 'test.hookzone', element: 'neutral', verb: 'none', radius: 2, height: 3, life: 0.5,
  onSpawn: () => { kitLog.push('zone.spawn'); },
  onExpire: () => { kitLog.push('zone.expire'); },
  onInside: (_sim, _z, f) => { f.vars.inside = (f.vars.inside ?? 0) + 1; },
});

// ---------------------------------------------------------------------------
// Constructs
// ---------------------------------------------------------------------------

defineConstruct({ arch: 'test.wall', element: 'earth', shape: 'wall', size: [4, 3, 1], hp: 100, life: 10, riseTime: 0.3, surface: Surface.Rock });
defineConstruct({
  arch: 'test.pillar', element: 'earth', shape: 'pillar', size: [2, 3, 2], hp: 80, life: 10, riseTime: 0.25, surface: Surface.Rock,
  riseHit: hitSpec(8, 'impact', 'earth', { knockUp: 4 }),
  onDestroy: (_sim, c, by) => { kitLog.push(`destroyed:${c.arch}:${by}`); },
});
defineConstruct({ arch: 'test.slab', element: 'earth', shape: 'slab', size: [4, 0.5, 4], hp: 60, life: 10, riseTime: 0, surface: Surface.Rock, needsGround: false });
defineConstruct({ arch: 'test.dome', element: 'earth', shape: 'dome', size: [6, 3, 6], hp: 200, life: 6, riseTime: 0.3, surface: Surface.Rock });
defineConstruct({ arch: 'test.ring', element: 'earth', shape: 'ring', size: [8, 3, 8], count: 6, hp: 200, life: 6, riseTime: 0.3, surface: Surface.Rock });
defineConstruct({ arch: 'test.veil', element: 'water', shape: 'dome', size: [5, 3, 5], hp: 50, life: 6, riseTime: 0, surface: Surface.Ice, noPlayer: true, needsGround: false });
defineConstruct({ arch: 'test.short', element: 'earth', shape: 'pillar', size: [1, 2, 1], hp: 30, life: 0.5, riseTime: 0.1, surface: Surface.Rock });

// ---------------------------------------------------------------------------
// Fighters
// ---------------------------------------------------------------------------

export const JAB = hitSpec(10, 'impact', 'neutral', { melee: true, knock: 4 });

const brawlerStrike = chain(
  { id: 'brawler.strike', name: 'Jabs', text: 'Three blows.', icon: 'fist' },
  step(0.1, 0.2, 'jabL', (sim, f) => { kitLog.push('strike0'); strikeTarget(sim, f, 3, 0.6, JAB); }),
  step(0.1, 0.2, 'jabR', (sim, f) => { kitLog.push('strike1'); strikeTarget(sim, f, 3, 0.6, JAB); }),
  step(0.16, 0.3, 'kick', (sim, f) => { kitLog.push('strike2'); strikeTarget(sim, f, 3, 0.6, hitSpec(14, 'impact', 'neutral', { melee: true, knock: 6 })); }),
);

const brawlerHeavy = charged(
  { id: 'brawler.heavy', name: 'Haymaker', text: 'Hold to hit harder.', icon: 'fist', min: 0.3, max: 1, recover: 0.4, pose: 'hook', moveMul: 0.6 },
  (sim, f, charge) => {
    kitLog.push(`heavy:${charge.toFixed(2)}`);
    strikeTarget(sim, f, 3.5, 0.6, hitSpec(lerp(20, 40, charge), 'impact', 'neutral', { melee: true, guardBreak: true, weight: 'heavy', knock: lerp(6, 12, charge) }));
  },
);

const brawlerAbilities: Record<Exclude<Slot, 'guard'>, AbilityDef> = {
  strike: brawlerStrike,
  heavy: brawlerHeavy,
  signature: {
    id: 'brawler.bolt', name: 'Bolt', text: 'A fire bolt.', slot: 'signature', icon: 'bolt', cooldown: 4, breath: 20,
    steps: [step(0.2, 0.3, 'throwR', (sim, f) => { kitLog.push('signature'); sim.spawnProjectile(f, 'test.bolt'); })],
  },
  tech1: {
    id: 'brawler.pebble', name: 'Pebble', text: 'Two stored pebbles.', slot: 'tech1', icon: 'dart', cooldown: 3, charges: 2, breath: 10,
    steps: [step(0.1, 0.1, 'throwR', (sim, f) => { kitLog.push('tech1'); sim.spawnProjectile(f, 'test.pebble'); })],
  },
  tech2: {
    id: 'brawler.wall', name: 'Wall', text: 'Raise a wall.', slot: 'tech2', icon: 'wall', cooldown: 1, needsGround: true,
    steps: [step(0.1, 0.2, 'raise', (sim, f) => { kitLog.push('tech2'); sim.spawnConstruct(f, 'test.wall', sim.aimGround(f, 6)); })],
  },
  mobility: {
    id: 'brawler.dash', name: 'Dash', text: 'Dash forward.', slot: 'mobility', icon: 'dash', cooldown: 2, breath: 15,
    steps: [step(0, 0.1, 'dash', (sim, f) => { kitLog.push('mobility'); sim.dash(f, flatAim(sim, f), 6, 0.2, { dodge: 0.3 }); })],
  },
  ultimate: {
    id: 'brawler.quake', name: 'Quake', text: 'Hits everything near.', slot: 'ultimate', icon: 'clap', cooldown: 0, moveMul: 0.5,
    steps: [step(0.3, 0.3, 'slam', (sim, f) => {
      kitLog.push('ultimate');
      sim.hitSphere(f, sim.chest(f), 6, hitSpec(50, 'impact', 'earth', { weight: 'ult', knock: 10 }));
    })],
    sustain: {
      duration: 1,
      tick: (_sim, f) => { f.vars.ultTicks = (f.vars.ultTicks ?? 0) + 1; },
      end: (_sim, _f, interrupted) => { kitLog.push(`ultEnd:${interrupted}`); },
    },
  },
};

export const BRAWLER = defineFighter(fighter('test.brawler', { abilities: brawlerAbilities }));

/** A second kit that exercises the less common ability shapes. */
const mageAbilities: Record<Exclude<Slot, 'guard'>, AbilityDef> = {
  // wind-up shorter than the heavy threshold: must still wait for the button to come up
  strike: chain(
    { id: 'mage.flick', name: 'Flick', text: 'A quick flick.', icon: 'palm' },
    step(0.05, 0.15, 'palmL', (sim, f) => { kitLog.push('flick'); strikeTarget(sim, f, 3, 0.6, hitSpec(6, 'none', 'neutral', { melee: true })); }),
  ),
  heavy: charged(
    { id: 'mage.orb', name: 'Orb', text: 'Charged orb.', icon: 'orb', min: 0.25, max: 0.75, recover: 0.3, pose: 'pushBoth', cooldown: 2 },
    (sim, f, charge) => { kitLog.push(`orb:${charge.toFixed(2)}`); sim.spawnProjectile(f, 'test.charge', { charge }); },
  ),
  // several steps outside the strike slot: one scripted combo
  signature: {
    id: 'mage.combo', name: 'Combo', text: 'Three beats.', slot: 'signature', icon: 'slice', cooldown: 5, breath: 30,
    steps: [
      step(0.1, 0.1, 'whipL', () => { kitLog.push('combo0'); }),
      step(0.1, 0.1, 'whipR', () => { kitLog.push('combo1'); }),
      step(0.1, 0.2, 'spin', () => { kitLog.push('combo2'); }),
    ],
  },
  // a channel that ends when the button comes up
  tech1: {
    id: 'mage.channel', name: 'Channel', text: 'Hold to channel.', slot: 'tech1', icon: 'beam', cooldown: 1, moveMul: 0,
    steps: [step(0.1, 0.1, 'channel', () => { kitLog.push('channel'); })],
    sustain: {
      duration: 2, cancelOnRelease: true,
      tick: (_sim, f) => { f.vars.channel = (f.vars.channel ?? 0) + 1; },
      end: (_sim, _f, interrupted) => { kitLog.push(`channelEnd:${interrupted}`); },
    },
  },
  // a buff that runs beside everything else
  tech2: {
    id: 'mage.buff', name: 'Buff', text: 'Background buff.', slot: 'tech2', icon: 'buff', cooldown: 6,
    steps: [step(0.05, 0.1, 'cast', (sim, f) => { kitLog.push('buff'); sim.addStatus(f, f, Status.Hasted, 1.5, 0.5); })],
    sustain: {
      duration: 1.5, background: true,
      tick: (_sim, f) => { f.vars.buff = (f.vars.buff ?? 0) + 1; },
      end: (_sim, _f, interrupted) => { kitLog.push(`buffEnd:${interrupted}`); },
    },
  },
  mobility: {
    id: 'mage.blink', name: 'Blink', text: 'Blink ahead.', slot: 'mobility', icon: 'blink', cooldown: 3,
    canUse: (_sim, f) => f.vars.locked !== 1,
    start: () => { kitLog.push('blinkStart'); },
    steps: [step(0.1, 0.1, 'dash', (sim, f) => {
      kitLog.push('blink');
      const d = flatAim(sim, f);
      sim.teleport(f, { x: f.body.pos.x + d.x * 8, y: f.body.pos.y + 0.2, z: f.body.pos.z + d.z * 8 }, true);
    })],
  },
  ultimate: {
    id: 'mage.nova', name: 'Nova', text: 'Cone of fire.', slot: 'ultimate', icon: 'cone', cooldown: 0,
    steps: [step(0.2, 0.3, 'pushBoth', (sim, f) => { kitLog.push('nova'); sim.hitCone(f, 8, 0.5, hitSpec(30, 'heat', 'fire', { weight: 'ult' })); })],
  },
};

const mageGuard: GuardDef = {
  name: 'Veil', text: 'Swallows projectiles, halves blows.', icon: 'veil',
  reduction: 0.5, projectileReduction: 1, moveMul: 0.3,
  onBlock: (_sim, _f, _a, _spec, blocked) => { kitLog.push(`block:${blocked.toFixed(1)}`); },
  onTurn: (_sim, _f, a) => { kitLog.push(`turn:${a ? a.id : -1}`); },
};

const magePassive: PassiveDef = {
  name: 'Focus', text: 'Test passive.',
  outgoing: (_sim, f, _v, spec) => { if (f.vars.amp) spec.damage *= 1 + f.vars.amp; return spec; },
  incoming: (_sim, f, _a, spec) => { if (f.vars.armor) spec.damage *= 1 - f.vars.armor; return spec; },
  landed: (_sim, _f, res) => { landed.push(res); },
  tick: (_sim, f) => { f.vars.ticks = (f.vars.ticks ?? 0) + 1; },
};

export const MAGE = defineFighter(fighter('test.mage', { abilities: mageAbilities, guard: mageGuard, passive: magePassive, maxHp: 120, scale: 1 }));

/** A big, slow fighter with movement overrides. */
export const GIANT = defineFighter(fighter('test.giant', {
  abilities: brawlerAbilities, maxHp: 200, scale: 1.5, move: { walkSpeed: 4, sprintSpeed: 5.5 },
}));

/** Fill in the descriptive fields nobody tests. */
export function fighter(id: string, part: Partial<FighterDef> & { abilities?: Record<Exclude<Slot, 'guard'>, AbilityDef> }): FighterDef {
  return {
    id, name: id, title: 'the Test', school: 'Test', faction: 'Wild', role: 'Test', difficulty: 1, quote: '', bio: '',
    element: 'neutral', colors: [0xffffff, 0x888888, 0x222222], maxHp: 100,
    abilities: part.abilities ?? {
      strike: inertAbility('strike', `${id}.strike`), heavy: inertAbility('heavy', `${id}.heavy`),
      signature: inertAbility('signature', `${id}.signature`), tech1: inertAbility('tech1', `${id}.tech1`),
      tech2: inertAbility('tech2', `${id}.tech2`), mobility: inertAbility('mobility', `${id}.mobility`),
      ultimate: inertAbility('ultimate', `${id}.ultimate`),
    },
    guard: PLAIN_GUARD, passive: NO_PASSIVE, hidden: true,
    ...part,
  };
}
