// An in-memory stand-in for the network session, for tests, bots-only matches
// and single-page experiments: N `SimNet` endpoints joined through one hub.
//
//   const hub = new LoopbackHub({ latency: 0.08 });
//   const a = hub.endpoint(1, true), b = hub.endpoint(2);
//   const simA = new Sim({ world, col: colA, ctl: ctlA, net: a, seed: 1 });   hub.attach(a, simA);
//   const simB = new Sim({ world, col: colB, ctl: ctlB, net: b, seed: 2 });   hub.attach(b, simB);
//   …add every fighter to every sim (local on exactly one)…
//   hub.tick(1 / 60);   // advances the clock, delivers what is due, steps every sim, exchanges snapshots
//
// Routing matches the real session: 'all' reaches every other endpoint, 'host' the
// host's, and a fighter id the endpoint whose sim simulates that fighter. Every
// message is copied through JSON on the way, as it would be on a wire.

import { SNAPSHOT_BYTES, type SimNet, type SimNetEvent } from './types';
import type { Sim } from './sim';

export interface LoopbackOptions {
  /** One-way delay of every message, seconds (default 0). */
  latency?: number;
  /** Extra one-way delay, uniformly random in [0, jitter] seconds. Events between two endpoints still arrive in order. */
  jitter?: number;
  /** Fighter snapshots per second (default 30; 0 turns them off). */
  snapshotRate?: number;
  /** Follow the wall clock instead of a manual one: `tick()` and `deliver()` then ignore simulated time. */
  realTime?: boolean;
  /** Seed for the jitter (default 1). */
  seed?: number;
}

interface Queued {
  at: number;
  seq: number;
  to: LoopbackEndpoint;
  from: number;
  ev: SimNetEvent | null;
  /** Snapshot payload (when `ev` is null). */
  snap: Uint8Array | null;
  fighter: number;
  time: number;
}

/** One client's view of the hub: pass it to `new Sim({ net })`. */
export class LoopbackEndpoint implements SimNet {
  sim: Sim | null = null;
  /** Events this endpoint has sent / received (for tests and diagnostics). */
  sent = 0;
  received = 0;

  constructor(private readonly hub: LoopbackHub, readonly myId: number, readonly isHost: boolean) {}

  now(): number {
    return this.hub.now();
  }

  send(ev: SimNetEvent, target: 'all' | 'host' | number): void {
    this.sent++;
    this.hub.route(this, ev, target);
  }
}

export class LoopbackHub {
  latency: number;
  jitter: number;
  snapshotRate: number;
  readonly endpoints: LoopbackEndpoint[] = [];
  /** Called for every event as it is delivered (tests). */
  onDeliver: ((ev: SimNetEvent, from: number, to: number) => void) | null = null;

  private clock = 0;
  private readonly realTime: boolean;
  private readonly t0: number;
  private readonly queue: Queued[] = [];
  private seq = 0;
  private seed: number;
  private nextSnapshot = 0;
  /** Latest arrival time scheduled per ordered pair of endpoints, so that jitter never reorders events. */
  private readonly lastAt = new Map<number, number>();
  private readonly buf = new Uint8Array(SNAPSHOT_BYTES);

  constructor(opts: LoopbackOptions = {}) {
    this.latency = opts.latency ?? 0;
    this.jitter = opts.jitter ?? 0;
    this.snapshotRate = opts.snapshotRate ?? 30;
    this.realTime = opts.realTime === true;
    this.seed = (opts.seed ?? 1) >>> 0;
    this.t0 = this.realTime ? performance.now() / 1000 : 0;
  }

  /** The shared session clock, seconds. */
  now(): number {
    return this.realTime ? performance.now() / 1000 - this.t0 : this.clock;
  }

  /** Create an endpoint. Exactly one should be the host. */
  endpoint(id: number, isHost = false): LoopbackEndpoint {
    const e = new LoopbackEndpoint(this, id, isHost);
    this.endpoints.push(e);
    return e;
  }

  /** Tell the hub which simulation an endpoint feeds. */
  attach(endpoint: LoopbackEndpoint, sim: Sim): void {
    endpoint.sim = sim;
  }

  /** Remove an endpoint (a player leaving). Messages already on their way to it are dropped. */
  detach(endpoint: LoopbackEndpoint): void {
    const i = this.endpoints.indexOf(endpoint);
    if (i >= 0) this.endpoints.splice(i, 1);
    endpoint.sim = null;
  }

  private random(): number {
    // mulberry32
    this.seed = (this.seed + 0x6d2b79f5) >>> 0;
    let t = this.seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  private delay(): number {
    return this.latency + (this.jitter > 0 ? this.random() * this.jitter : 0);
  }

  private enqueue(q: Queued): void {
    const queue = this.queue;
    let i = queue.length;
    while (i > 0 && (queue[i - 1].at > q.at || (queue[i - 1].at === q.at && queue[i - 1].seq > q.seq))) i--;
    queue.splice(i, 0, q);
  }

  private ownerOf(fighter: number): LoopbackEndpoint | null {
    let byId: LoopbackEndpoint | null = null;
    let host: LoopbackEndpoint | null = null;
    for (const e of this.endpoints) {
      const f = e.sim ? e.sim.fighters.get(fighter) : undefined;
      if (f && f.local) return e;
      if (e.myId === fighter) byId = e;
      if (e.isHost) host = e;
    }
    return byId ?? host;
  }

  /** Used by endpoints: queue an event for its recipients. */
  route(from: LoopbackEndpoint, ev: SimNetEvent, target: 'all' | 'host' | number): void {
    const wire = JSON.stringify(ev);
    if (target === 'all') {
      for (const e of this.endpoints) if (e !== from) this.post(from, e, wire);
    } else if (target === 'host') {
      for (const e of this.endpoints) if (e.isHost && e !== from) this.post(from, e, wire);
    } else {
      const e = this.ownerOf(target);
      if (e && e !== from) this.post(from, e, wire);
    }
  }

  private post(from: LoopbackEndpoint, to: LoopbackEndpoint, wire: string): void {
    const key = from.myId * 65536 + to.myId;
    let at = this.now() + this.delay();
    const last = this.lastAt.get(key);
    if (last !== undefined && at < last) at = last; // reliable channel: in order
    this.lastAt.set(key, at);
    this.enqueue({ at, seq: this.seq++, to, from: from.myId, ev: JSON.parse(wire) as SimNetEvent, snap: null, fighter: -1, time: 0 });
  }

  /** Deliver everything that is due by now. Returns the number of messages delivered. */
  deliver(): number {
    const queue = this.queue;
    const now = this.now() + 1e-9;
    let n = 0;
    while (queue.length > 0 && queue[0].at <= now) {
      const q = queue.shift()!;
      const sim = q.to.sim;
      if (!sim || this.endpoints.indexOf(q.to) < 0) continue;
      n++;
      if (q.ev) {
        q.to.received++;
        if (this.onDeliver) this.onDeliver(q.ev, q.from, q.to.myId);
        sim.handleNet(q.ev, q.from);
      } else if (q.snap) {
        const f = sim.fighters.get(q.fighter);
        if (f && !f.local) sim.readSnapshot(f, q.snap, q.time);
      }
    }
    return n;
  }

  /** Send one snapshot of every simulated fighter to every other endpoint (unreliable channel: may arrive out of order). */
  sendSnapshots(): void {
    const time = this.now();
    for (const from of this.endpoints) {
      const sim = from.sim;
      if (!sim) continue;
      for (const f of sim.fighters.values()) {
        if (!f.local) continue;
        sim.writeSnapshot(f, this.buf, 0);
        for (const to of this.endpoints) {
          if (to === from) continue;
          this.enqueue({ at: time + this.delay(), seq: this.seq++, to, from: from.myId, ev: null, snap: this.buf.slice(), fighter: f.id, time });
        }
      }
    }
  }

  /** Manual clock: move time forward and deliver what became due. (With `realTime` only delivers.) */
  advance(dt: number): void {
    if (!this.realTime) this.clock += dt;
    this.deliver();
  }

  /**
   * One frame of the whole loop: advance the clock, deliver, step every attached sim by `dt`,
   * then exchange snapshots when one is due.
   */
  tick(dt: number): void {
    this.advance(dt);
    for (const e of this.endpoints) if (e.sim) e.sim.step(dt);
    if (this.snapshotRate > 0 && this.now() + 1e-9 >= this.nextSnapshot) {
      this.nextSnapshot = this.now() + 1 / this.snapshotRate;
      this.sendSnapshots();
    }
  }

  /** `tick` repeatedly for `seconds` of simulated time. */
  run(seconds: number, dt = 1 / 60): void {
    const steps = Math.round(seconds / dt);
    for (let i = 0; i < steps; i++) this.tick(dt);
  }

  /** Messages still on their way. */
  get pending(): number {
    return this.queue.length;
  }
}
