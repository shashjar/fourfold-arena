// Test harness: one simulation with a recording network stub, or several joined by a LoopbackHub.

import { v3, yawFromDir, type Vec3 } from '../../src/core/math';
import { CharacterController, CollisionWorld } from '../../src/sim/physics';
import {
  LoopbackHub, Sim,
  type Cue, type Entity, type Fighter, type HitResult, type LoopbackEndpoint, type LoopbackOptions, type SimEvents, type SimFighter,
  type SimNet, type SimNetEvent,
} from '../../src/sim';
import type { IWorldQuery } from '../../src/world/api';
import { kitLog, landed } from './kit';
import { makeTestWorld, TEST_COLLIDERS } from './world';

export const DT = 1 / 60;

export type Button = 'strike' | 'guard' | 'signature' | 'tech1' | 'tech2' | 'mobility' | 'ultimate';

/** A network that goes nowhere: it keeps the clock and remembers what was sent. */
export class StubNet implements SimNet {
  t = 0;
  sent: { ev: SimNetEvent; target: 'all' | 'host' | number }[] = [];
  constructor(readonly myId = 1, public isHost = true) {}
  now(): number { return this.t; }
  send(ev: SimNetEvent, target: 'all' | 'host' | number): void { this.sent.push({ ev: JSON.parse(JSON.stringify(ev)), target }); }
  ofType<T extends SimNetEvent['t']>(t: T): Extract<SimNetEvent, { t: T }>[] {
    return this.sent.filter((s) => s.ev.t === t).map((s) => s.ev as Extract<SimNetEvent, { t: T }>);
  }
}

/** Everything a sim emitted, by event name. */
export interface Seen {
  hit: HitResult[];
  hitSent: SimEvents['hitSent'][];
  action: SimEvents['action'][];
  denied: SimEvents['denied'][];
  guard: SimEvents['guard'][];
  ko: SimEvents['ko'][];
  respawn: SimEvents['respawn'][];
  status: SimEvents['status'][];
  entitySpawn: Entity[];
  entityRemove: SimEvents['entityRemove'][];
  projectileBounce: SimEvents['projectileBounce'][];
  constructHit: SimEvents['constructHit'][];
  heal: SimEvents['heal'][];
  cue: Cue[];
  body: SimEvents['body'][];
  ultReady: SimEvents['ultReady'][];
}

export function watch(sim: Sim): Seen {
  const seen: Seen = {
    hit: [], hitSent: [], action: [], denied: [], guard: [], ko: [], respawn: [], status: [], entitySpawn: [], entityRemove: [],
    projectileBounce: [], constructHit: [], heal: [], cue: [], body: [], ultReady: [],
  };
  for (const k of Object.keys(seen) as (keyof Seen)[]) {
    sim.events.on(k, (p: unknown) => { (seen[k] as unknown[]).push(p); });
  }
  return seen;
}

export interface AddOpts {
  id?: number;
  team?: number;
  pos?: Vec3;
  yaw?: number;
  local?: boolean;
  bot?: boolean;
  name?: string;
}

export function newSim(world: IWorldQuery, net: SimNet, seed = 1): Sim {
  const col = new CollisionWorld(world, TEST_COLLIDERS);
  const ctl = new CharacterController(col);
  return new Sim({ world, col, ctl, net, seed });
}

export function addTo(sim: Sim, def: string, id: number, o: AddOpts = {}): SimFighter {
  const pos = o.pos ?? v3(0, 0, 0);
  const f = sim.addFighter(
    { id, def, name: o.name ?? `${def}#${id}`, team: o.team ?? 0, isBot: o.bot ?? false, local: o.local ?? true },
    { pos, yaw: o.yaw ?? 0 },
  );
  sim.ctl.teleport(f.body, pos, true);
  face(f, o.yaw ?? 0);
  return f;
}

/** Point a fighter: body and input together. Yaw 0 looks down −Z. */
export function face(f: Fighter, yaw: number, pitch = 0): void {
  f.body.yaw = yaw; f.body.pitch = pitch;
  f.intent.move.yaw = yaw; f.intent.move.pitch = pitch;
}

export function lookAt(f: Fighter, target: Vec3, pitch = 0): void {
  face(f, yawFromDir(target.x - f.body.pos.x, target.z - f.body.pos.z), pitch);
}

export interface Rig {
  sim: Sim;
  net: StubNet;
  world: IWorldQuery;
  seen: Seen;
  add(def: string, o?: AddOpts): SimFighter;
  /** Advance `n` ticks. */
  step(n?: number): void;
  /** Advance by simulated seconds. */
  run(seconds: number): void;
  /** Hold a button for one tick. */
  tap(f: Fighter, b: Button): void;
  press(f: Fighter, b: Button): void;
  release(f: Fighter, b: Button): void;
  /** Press, hold for `seconds`, release. */
  hold(f: Fighter, b: Button, seconds: number): void;
  /** Put a fighter somewhere, standing. */
  place(f: Fighter, x: number, z: number, y?: number): void;
}

/** One simulation that owns every fighter added to it (unless `local: false`). */
export function makeRig(o: { host?: boolean } = {}): Rig {
  kitLog.length = 0;
  landed.length = 0;
  const world = makeTestWorld();
  const net = new StubNet(1, o.host ?? true);
  const sim = newSim(world, net);
  const seen = watch(sim);
  let nextId = 1;
  const rig: Rig = {
    sim, net, world, seen,
    add(def, opts = {}) {
      const id = opts.id ?? nextId++;
      if (id >= nextId) nextId = id + 1;
      return addTo(sim, def, id, opts);
    },
    step(n = 1) {
      for (let i = 0; i < n; i++) {
        net.t += DT;
        sim.step(DT);
      }
    },
    run(seconds) { rig.step(Math.round(seconds / DT)); },
    tap(f, b) { f.intent[b] = true; rig.step(); f.intent[b] = false; },
    press(f, b) { f.intent[b] = true; },
    release(f, b) { f.intent[b] = false; },
    hold(f, b, seconds) { f.intent[b] = true; rig.run(seconds); f.intent[b] = false; },
    place(f, x, z, y) {
      const gy = y ?? sim.col.groundHeight(x, z, 50);
      sim.teleport(f, v3(x, gy, z), y === undefined);
    },
  };
  // start the clock so that "time 0" bookkeeping (lastSpendAt and the like) is in the past
  rig.step();
  return rig;
}

export interface Client {
  id: number;
  sim: Sim;
  net: LoopbackEndpoint;
  seen: Seen;
}

export interface Cluster {
  hub: LoopbackHub;
  clients: Client[];
  /** Add a fighter to every client; it is simulated on client `owner` (index). */
  add(def: string, owner: number, o?: AddOpts): SimFighter[];
  run(seconds: number): void;
  step(n?: number): void;
}

/** `n` clients on one hub (client 0 hosts), each with its own collision world over the same test world. */
export function makeCluster(n: number, opts: LoopbackOptions = {}): Cluster {
  kitLog.length = 0;
  landed.length = 0;
  const world = makeTestWorld();
  const hub = new LoopbackHub(opts);
  const clients: Client[] = [];
  for (let i = 0; i < n; i++) {
    const net = hub.endpoint(i + 1, i === 0);
    const sim = newSim(world, net, i + 1);
    hub.attach(net, sim);
    clients.push({ id: i + 1, sim, net, seen: watch(sim) });
  }
  let nextId = 1;
  const cluster: Cluster = {
    hub, clients,
    add(def, owner, o = {}) {
      const id = o.id ?? nextId++;
      if (id >= nextId) nextId = id + 1;
      return clients.map((c, i) => addTo(c.sim, def, id, { ...o, local: i === owner }));
    },
    step(k = 1) { for (let i = 0; i < k; i++) hub.tick(DT); },
    run(seconds) { cluster.step(Math.round(seconds / DT)); },
  };
  return cluster;
}
