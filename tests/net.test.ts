// Networking layer tests. Everything runs over the loopback transport with a manually advanced clock, so
// the tests are deterministic and need no real time (the last suite is the one exception).

import { describe, expect, it } from 'vitest';
import {
  BroadcastTransport,
  ClockSync,
  LoopbackHub,
  NetError,
  PlaybackClock,
  PUBLIC_ROOMS,
  Session,
  SnapshotBuffer,
  makeRoomCode,
  netParams,
  parseRoomCode,
  quickPlay,
  type LoopbackTransport,
  type NetErrorCode,
  type SessionEvents,
} from '../src/net';
import { TokenBucket, fragment, isFiniteDeep, Reassembler } from '../src/net/protocol';

const EVENT_NAMES = [
  'event',
  'state',
  'playerJoin',
  'playerLeave',
  'playerUpdate',
  'pings',
  'room',
  'welcome',
  'hostLost',
  'becameHost',
  'rejoined',
  'closed',
  'warning',
] as const;

type Recorder = { [K in keyof SessionEvents]: SessionEvents[K][] };

/** Attach a listener for every event and collect the payloads. */
const record = (s: Session): Recorder => {
  const rec = {} as Record<string, unknown[]>;
  for (const name of EVENT_NAMES) {
    const list: unknown[] = [];
    rec[name] = list;
    s.on(name, (p) => list.push(name === 'state' ? { ...(p as SessionEvents['state']), bytes: (p as SessionEvents['state']).bytes.slice() } : p));
  }
  return rec as unknown as Recorder;
};

let keyCounter = 0;
const key = (): string => `test-key-${++keyCounter}`;
const who = (name: string): { name: string; fighter: string } => ({ name, fighter: 'alpha' });

interface Peer {
  s: Session;
  t: LoopbackTransport;
  rec: Recorder;
}

const hostPeer = async (hub: LoopbackHub, room: string, name = 'P0', opts = {}): Promise<Peer> => {
  const t = hub.transport();
  const s = await hub.settle(Session.host(room, who(name), t, { clientKey: key(), ...opts }));
  return { s, t, rec: record(s) };
};

const joinPeer = async (hub: LoopbackHub, room: string, name: string, opts = {}, peerOpts = {}): Promise<Peer> => {
  const t = hub.transport(peerOpts);
  const s = await hub.settle(Session.join(room, who(name), t, { clientKey: key(), ...opts }));
  return { s, t, rec: record(s) };
};

/** A host plus `clients` joined peers, settled. */
const makeRoom = async (hub: LoopbackHub, clients: number, room = 'ROOM1'): Promise<Peer[]> => {
  const peers = [await hostPeer(hub, room)];
  for (let i = 1; i <= clients; i++) peers.push(await joinPeer(hub, room, `P${i}`));
  await hub.run(100);
  return peers;
};

const codeOf = async (p: Promise<unknown>): Promise<NetErrorCode | 'resolved'> => {
  try {
    await p;
    return 'resolved';
  } catch (e) {
    expect(e).toBeInstanceOf(NetError);
    return (e as NetError).code;
  }
};

const rosterOf = (s: Session): string[] =>
  [...s.players.values()].sort((a, b) => a.id - b.id).map((p) => `${p.id}:${p.name}:${p.isBot ? 'bot' : 'human'}:${p.clientKey}`);

const tags = (rec: Recorder): string[] => rec.event.map((e) => `${e.from}>${String(e.to)}:${String(e.ev.n ?? e.ev.t)}`);

// ---------------------------------------------------------------------------------------------------------

describe('host, join, leave and roster sync', () => {
  it('gives every peer the same roster with host-assigned ids', async () => {
    const hub = new LoopbackHub({ seed: 1, latency: 20, jitter: 5 });
    const [a, b, c] = await makeRoom(hub, 2);
    expect(a.s.isHost).toBe(true);
    expect(b.s.isHost).toBe(false);
    expect([a.s.myId, b.s.myId, c.s.myId]).toEqual([0, 1, 2]);
    expect(b.s.hostId).toBe(0);
    expect(rosterOf(b.s)).toEqual(rosterOf(a.s));
    expect(rosterOf(c.s)).toEqual(rosterOf(a.s));
    expect([...a.s.players.values()].map((p) => p.joinOrder)).toEqual([0, 1, 2]);
    expect(a.rec.playerJoin.map((e) => e.player.name)).toEqual(['P1', 'P2']);
    expect(b.rec.playerJoin.map((e) => e.player.name)).toEqual(['P2']);
    expect(b.s.me?.name).toBe('P1');
  });

  it('replicates updateSelf, setPlayer and bots as deltas', async () => {
    const hub = new LoopbackHub({ seed: 2, latency: 10 });
    const [a, b, c] = await makeRoom(hub, 2);
    b.s.updateSelf({ name: '  Renamed\u0007  ', team: 2 });
    a.s.setPlayer(2, { fighter: 'beta' });
    const bot = a.s.addBot({ name: 'Bot', fighter: 'gamma', team: 1 });
    await hub.run(100);
    for (const p of [a, b, c]) {
      expect(p.s.players.get(1)?.name).toBe('Renamed');
      expect(p.s.players.get(1)?.team).toBe(2);
      expect(p.s.players.get(2)?.fighter).toBe('beta');
      expect(p.s.players.get(bot)?.isBot).toBe(true);
      expect(p.s.players.get(bot)?.team).toBe(1);
    }
    // The host's own change is applied at once; the client's request takes a network hop to reach it.
    expect(c.rec.playerUpdate.map((e) => e.patch)).toEqual([{ fighter: 'beta' }, { name: 'Renamed', team: 2 }]);
    expect(b.s.addBot({ name: 'x', fighter: 'y' })).toBe(-1); // clients cannot
    a.s.removeBot(bot);
    await hub.run(100);
    expect(c.s.players.has(bot)).toBe(false);
    expect(c.rec.playerLeave.map((e) => e.player.name)).toEqual(['Bot']);
  });

  it('removes a client that leaves, immediately and everywhere', async () => {
    const hub = new LoopbackHub({ seed: 3, latency: 20 });
    const [a, b, c] = await makeRoom(hub, 2);
    b.s.leave();
    expect(b.rec.closed).toEqual([{ code: 'closed', text: 'You left the room.' }]);
    await hub.run(100);
    expect(a.s.players.size).toBe(2);
    expect(c.s.players.size).toBe(2);
    expect(a.rec.playerLeave[0].player.name).toBe('P1');
    expect(c.rec.playerLeave[0].reason).toBe('left');
    expect(b.s.status).toBe('closed');
  });

  it('publishes host-measured pings once a second', async () => {
    const hub = new LoopbackHub({ seed: 4, latency: 10 });
    const a = await hostPeer(hub, 'PING1');
    const b = await joinPeer(hub, 'PING1', 'near');
    const c = await joinPeer(hub, 'PING1', 'far', {}, { latency: 60 });
    await hub.run(4000);
    // near: 2 x 10 ms; far: 2 x (10 + 60) ms.
    expect(a.s.players.get(b.s.myId)?.ping).toBeGreaterThanOrEqual(19);
    expect(a.s.players.get(b.s.myId)?.ping).toBeLessThanOrEqual(22);
    expect(b.s.players.get(c.s.myId)?.ping).toBeGreaterThanOrEqual(139);
    expect(b.s.players.get(c.s.myId)?.ping).toBeLessThanOrEqual(142);
    expect(a.s.players.get(0)?.ping).toBe(0);
    expect(c.s.rtt).toBeGreaterThan(135);
    expect(c.s.rtt).toBeLessThan(150);
    expect(a.s.rtt).toBe(0);
    expect(b.rec.pings.length).toBeGreaterThanOrEqual(3);
  });

  it('drops a silent client after six seconds, warning after two', async () => {
    const hub = new LoopbackHub({ seed: 5, latency: 10 });
    const [a, b, c] = await makeRoom(hub, 2);
    b.t.kill();
    await hub.run(1900);
    expect(a.rec.warning).toEqual([]);
    await hub.run(600);
    expect(a.rec.warning.length).toBe(1);
    expect(a.rec.warning[0].text).toContain('P1');
    expect(a.s.players.size).toBe(3);
    await hub.run(3700);
    expect(a.s.players.size).toBe(2);
    expect(a.rec.playerLeave[0].reason).toBe('timeout');
    expect(c.rec.playerLeave[0].reason).toBe('timeout');
  });
});

// ---------------------------------------------------------------------------------------------------------

describe('event routing', () => {
  it('delivers every target to exactly the right peers', async () => {
    const hub = new LoopbackHub({ seed: 6, latency: 15, jitter: 10 });
    const [a, b, c] = await makeRoom(hub, 2);
    const bot = a.s.addBot({ name: 'Bot', fighter: 'gamma' });
    await hub.run(100);

    b.s.send({ t: 'b-all' }, 'all');
    b.s.send({ t: 'b-host' }, 'host');
    b.s.send({ t: 'b-c' }, c.s.myId);
    b.s.send({ t: 'b-bot' }, bot);
    b.s.send({ t: 'b-self' }, b.s.myId);
    b.s.send({ t: 'b-hostid' }, a.s.myId);
    a.s.send({ t: 'a-all' }, 'all');
    a.s.send({ t: 'a-b' }, b.s.myId);
    a.s.send({ t: 'a-host' }, 'host');
    a.s.send({ t: 'a-bot' }, bot);
    c.s.send({ t: 'c-missing' }, 17); // nobody has this id: silently dropped
    await hub.run(200);

    expect(tags(a.rec).sort()).toEqual(
      ['1>all:b-all', '1>host:b-host', `1>${bot}:b-bot`, '1>0:b-hostid', '0>host:a-host', `0>${bot}:a-bot`].sort(),
    );
    expect(tags(b.rec).sort()).toEqual(['1>1:b-self', '0>all:a-all', '0>1:a-b'].sort());
    expect(tags(c.rec).sort()).toEqual(['1>all:b-all', '1>2:b-c', '0>all:a-all'].sort());
  });

  it('hands receivers a copy, never the sender\'s object', async () => {
    const hub = new LoopbackHub({ seed: 7 });
    const [a] = await makeRoom(hub, 1);
    const ev = { t: 'x', list: [1, 2, 3] };
    a.s.send(ev, 'host');
    ev.list.push(4);
    await hub.run(50);
    expect(a.rec.event[0].ev).toEqual({ t: 'x', list: [1, 2, 3] });
  });

  it('keeps per-sender order and one global order through the host relay', async () => {
    const hub = new LoopbackHub({ seed: 8, latency: 20, jitter: 40, loss: 0.1 });
    const [a, b, c, d] = await makeRoom(hub, 3);
    for (let i = 0; i < 120; i++) {
      b.s.send({ t: 'n', n: `b${i}` }, 'all');
      c.s.send({ t: 'n', n: `c${i}` }, 'all');
      if (i % 3 === 0) a.s.send({ t: 'n', n: `a${i}` }, 'all');
      await hub.run(7);
    }
    await hub.run(1500);

    const seen = (p: Peer, prefix: string): string[] => p.rec.event.map((e) => String(e.ev.n)).filter((n) => n.startsWith(prefix));
    const expectB = Array.from({ length: 120 }, (_, i) => `b${i}`);
    const expectC = Array.from({ length: 120 }, (_, i) => `c${i}`);
    for (const p of [a, c, d]) expect(seen(p, 'b')).toEqual(expectB);
    for (const p of [a, b, d]) expect(seen(p, 'c')).toEqual(expectC);
    // The host emits relayed events in relay order, and every client sees that same order.
    const order = (p: Peer): string[] => p.rec.event.map((e) => String(e.ev.n)).filter((n) => !n.startsWith('a'));
    expect(order(d)).toEqual(order(a));
    // Host-originated events interleave identically for every client too.
    const withoutOwn = (p: Peer, own: string): string[] => p.rec.event.map((e) => String(e.ev.n)).filter((n) => !n.startsWith(own));
    expect(withoutOwn(d, 'b').filter((n) => !n.startsWith('c'))).toEqual(withoutOwn(b, 'b').filter((n) => !n.startsWith('c')));
    expect(d.rec.event.map((e) => String(e.ev.n)).filter((n) => !n.startsWith('b'))).toEqual(
      b.rec.event.map((e) => String(e.ev.n)).filter((n) => !n.startsWith('b')),
    );
  });
});

// ---------------------------------------------------------------------------------------------------------

describe('rate limiting and validation', () => {
  it('token bucket: burst 300, refill 150 per second', () => {
    const bucket = new TokenBucket(300, 150, 0);
    let ok = 0;
    for (let i = 0; i < 400; i++) if (bucket.take(0)) ok++;
    expect(ok).toBe(300);
    ok = 0;
    for (let i = 0; i < 400; i++) if (bucket.take(1000)) ok++;
    expect(ok).toBe(150);
    ok = 0;
    for (let i = 0; i < 400; i++) if (bucket.take(60000)) ok++;
    expect(ok).toBe(300);
  });

  it('a client that floods is throttled locally with a warning', async () => {
    const hub = new LoopbackHub({ seed: 9, latency: 5 });
    const [a, b] = await makeRoom(hub, 1);
    for (let i = 0; i < 450; i++) b.s.send({ t: 'spam', n: i }, 'host');
    await hub.run(100);
    expect(a.rec.event.length).toBe(300);
    expect(b.rec.warning.some((w) => w.text.includes('too fast'))).toBe(true);
    await hub.run(1000);
    for (let i = 0; i < 450; i++) b.s.send({ t: 'spam', n: i }, 'host');
    await hub.run(100);
    expect(a.rec.event.length).toBeGreaterThanOrEqual(300 + 150);
    expect(a.rec.event.length).toBeLessThanOrEqual(300 + 170);
  });

  it('the host enforces the bucket, the size limit and finite numbers against a hostile client', async () => {
    const hub = new LoopbackHub({ seed: 10, latency: 5 });
    const a = await hostPeer(hub, 'RAW1');
    const b = await joinPeer(hub, 'RAW1', 'watcher');
    // A hand-rolled client that ignores every client-side check.
    const raw = hub.transport();
    const inbox: string[] = [];
    raw.onMessage = (_from, _ch, data) => {
      if (typeof data === 'string') inbox.push(data);
    };
    await hub.settle(raw.join('RAW1'));
    raw.send(0, 'rel', JSON.stringify(['h', 1, '', 'Mallory', 'alpha', 'mallory-key']));
    await hub.run(100);
    expect(inbox.some((m) => m.startsWith('["w"'))).toBe(true);
    const mallory = [...a.s.players.values()].find((p) => p.name === 'Mallory');
    expect(mallory).toBeDefined();

    raw.send(0, 'rel', '["e","a",{"t":"inf","v":1e999}]');
    raw.send(0, 'rel', JSON.stringify(['e', 'a', { t: 'big', blob: 'x'.repeat(13000) }]));
    raw.send(0, 'rel', '{not json');
    raw.send(0, 'rel', JSON.stringify(['e', 'a', { t: 5 }]));
    raw.send(0, 'rel', JSON.stringify(['e', 99, { t: 'badtarget' }]));
    raw.send(0, 'rel', JSON.stringify(['zz']));
    raw.send(0, 'unrel', new Uint8Array([2, 1, 2]).buffer); // truncated state
    raw.send(0, 'unrel', new Uint8Array(200).fill(2).buffer); // oversized state
    await hub.run(100);
    expect(a.rec.event).toEqual([]);
    expect(b.rec.event).toEqual([]);
    expect(a.rec.warning.length).toBeGreaterThan(0);
    expect(a.s.players.size).toBe(3); // still connected, just ignored

    // The first six frames above each cost a token or were rejected before the bucket; flood well past it.
    for (let i = 0; i < 500; i++) raw.send(0, 'rel', JSON.stringify(['e', 'a', { t: 'flood', n: i }]));
    await hub.run(50);
    const got = a.rec.event.filter((e) => e.ev.t === 'flood').length;
    expect(got).toBeGreaterThanOrEqual(295);
    expect(got).toBeLessThanOrEqual(305);
    expect(b.rec.event.filter((e) => e.ev.t === 'flood').length).toBe(got);
    expect(b.rec.event[0].from).toBe(mallory?.id);
    expect(a.rec.warning.some((w) => w.text.includes('too fast'))).toBe(true);
  });

  it('refuses to send non-finite numbers and oversized client events', async () => {
    const hub = new LoopbackHub({ seed: 11 });
    const [a, b] = await makeRoom(hub, 1);
    b.s.send({ t: 'nan', v: NaN }, 'all');
    b.s.send({ t: 'inf', v: { deep: [1, Infinity] } }, 'all');
    b.s.send({ t: 'huge', blob: 'y'.repeat(20000) }, 'all');
    a.s.send({ t: 'nan', v: -Infinity }, 'all');
    await hub.run(100);
    expect(a.rec.event).toEqual([]);
    expect(b.rec.event).toEqual([]);
    expect(b.rec.warning.length).toBe(2); // non-finite (once, throttled) and oversize
    expect(() => b.s.send({} as never, 'all')).toThrow(TypeError);
    expect(() => b.s.send({ t: 'x' }, 'everyone' as never)).toThrow(TypeError);
    expect(isFiniteDeep({ a: [1, { b: 2 }] })).toBe(true);
    expect(isFiniteDeep({ a: [1, { b: NaN }] })).toBe(false);
  });

  it('a host may send events far larger than one fragment', async () => {
    const hub = new LoopbackHub({ seed: 12, latency: 5, jitter: 5 });
    const [a, b] = await makeRoom(hub, 1);
    const blob = Array.from({ length: 30000 }, (_, i) => String.fromCharCode(97 + (i % 26))).join('');
    a.s.send({ t: 'snapshot', blob }, 'all');
    a.s.send({ t: 'after' }, 'all');
    await hub.run(200);
    expect(b.rec.event.map((e) => e.ev.t)).toEqual(['snapshot', 'after']);
    expect(b.rec.event[0].ev.blob).toBe(blob);
    const parts = fragment('x'.repeat(20001));
    expect(parts.length).toBe(3);
    const r = new Reassembler();
    expect(r.push(parts[0])).toBe(null);
    expect(r.push(parts[1])).toBe(null);
    expect(r.push(parts[2])).toBe('x'.repeat(20001));
    expect(r.push('["plain"]')).toBe('["plain"]');
    r.push(parts[0]);
    expect(r.push('["plain"]')).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------------------

describe('state replication', () => {
  it('bundles every other player\'s latest state into one message per recipient at 30 Hz', async () => {
    const hub = new LoopbackHub({ seed: 13, latency: 20, jitter: 4 });
    const [a, b, c] = await makeRoom(hub, 2);
    const bot = a.s.addBot({ name: 'Bot', fighter: 'gamma' });
    await hub.run(1200);
    for (const p of [a, b, c]) p.rec.state.length = 0;
    const before = c.s.stats.unrelIn;
    const sentAt = new Map<number, number>();

    let n = 0;
    for (let i = 0; i < 100; i++) {
      // Every peer produces a state each 10 ms step, three times the send rate.
      n++;
      a.s.setState(a.s.myId, new Uint8Array([1, n & 255, n >> 8]));
      a.s.setState(bot, new Uint8Array([9, n & 255, n >> 8, 7]));
      b.s.setState(b.s.myId, new Uint8Array([2, n & 255, n >> 8]));
      c.s.setState(c.s.myId, new Uint8Array([3, n & 255, n >> 8]));
      sentAt.set(n, b.s.now());
      await hub.run(10);
    }
    await hub.run(100);

    const from = (p: Peer, id: number): SessionEvents['state'][] => p.rec.state.filter((s) => s.playerId === id);
    // c sees the host, the bot and b, never itself; about 30 samples a second each.
    expect(from(c, c.s.myId).length).toBe(0);
    for (const id of [a.s.myId, bot, b.s.myId]) {
      expect(from(c, id).length).toBeGreaterThanOrEqual(27);
      expect(from(c, id).length).toBeLessThanOrEqual(33);
    }
    expect(from(a, b.s.myId).length).toBeGreaterThanOrEqual(27); // the host sees clients directly
    expect(from(a, bot).length).toBe(0); // and never its own bots
    expect(from(b, bot)[0].bytes.length).toBe(4);
    expect(from(b, bot)[0].bytes[0]).toBe(9);

    // Three remote players arrive in about 30 datagrams, not 90 (plus one pong and one ping per second).
    const datagrams = c.s.stats.unrelIn - before;
    expect(datagrams).toBeGreaterThanOrEqual(30);
    expect(datagrams).toBeLessThanOrEqual(42);

    // Origin times are the sender's shared-clock time at setState, strictly increasing.
    const bSeenByC = from(c, b.s.myId);
    for (let i = 1; i < bSeenByC.length; i++) expect(bSeenByC[i].time).toBeGreaterThan(bSeenByC[i - 1].time);
    for (const s of bSeenByC) {
      const seq = s.bytes[1] | (s.bytes[2] << 8);
      expect(s.bytes[0]).toBe(2);
      expect(Math.abs(s.time - (sentAt.get(seq) as number))).toBeLessThan(0.004);
    }
  });

  it('rejects state for players this peer does not own and state that is too big', async () => {
    const hub = new LoopbackHub({ seed: 14 });
    const [a, b] = await makeRoom(hub, 1);
    b.s.setState(a.s.myId, new Uint8Array(4));
    a.s.setState(b.s.myId, new Uint8Array(4));
    await hub.run(200);
    expect(b.rec.warning.some((w) => w.text.includes('does not own'))).toBe(true);
    expect(a.rec.warning.some((w) => w.text.includes('does not own'))).toBe(true);
    expect(a.rec.state).toEqual([]);
    expect(() => b.s.setState(b.s.myId, new Uint8Array(49))).toThrow(RangeError);
    b.s.setState(b.s.myId, new Uint8Array(48).fill(5));
    await hub.run(200);
    expect(a.rec.state[0].bytes.length).toBe(48);
  });

  it('survives heavy loss and reordering on the unreliable channel', async () => {
    const hub = new LoopbackHub({ seed: 15, latency: 30, jitter: 60, loss: 0.3 });
    const [a, b] = await makeRoom(hub, 1);
    await hub.run(500);
    b.rec.state.length = 0;
    for (let i = 0; i < 200; i++) {
      a.s.setState(a.s.myId, new Uint8Array([i & 255]));
      await hub.run(10);
    }
    const times = b.rec.state.map((s) => s.time);
    expect(times.length).toBeGreaterThan(20);
    expect(times.length).toBeLessThan(60);
    for (let i = 1; i < times.length; i++) expect(times[i]).toBeGreaterThan(times[i - 1]); // stale ones are discarded
  });
});

describe('SnapshotBuffer', () => {
  const lerp = (a: { x: number }, b: { x: number }, t: number, out: { x: number }): { x: number } => {
    out.x = a.x + (b.x - a.x) * t;
    return out;
  };

  it('interpolates between samples and holds outside the buffered range', () => {
    const buf = new SnapshotBuffer<{ x: number }>();
    const out = { x: -1 };
    expect(buf.sample(1, lerp, out)).toBe(false);
    expect(out.x).toBe(-1);
    expect(buf.lastMode).toBe('empty');
    buf.push(1.0, { x: 10 });
    expect(buf.sample(5, lerp, out)).toBe(true);
    expect(out.x).toBe(10); // one sample: nothing to extrapolate from
    expect(buf.lastMode).toBe('held');
    buf.push(1.1, { x: 20 });
    buf.push(1.2, { x: 40 });
    buf.sample(1.05, lerp, out);
    expect(out.x).toBeCloseTo(15);
    expect(buf.lastMode).toBe('interpolated');
    buf.sample(1.15, lerp, out);
    expect(out.x).toBeCloseTo(30);
    buf.sample(1.1, lerp, out);
    expect(out.x).toBeCloseTo(20);
    buf.sample(0.5, lerp, out);
    expect(out.x).toBe(10);
    expect(buf.lastMode).toBe('held');
  });

  it('extrapolates for at most 120 ms and then holds', () => {
    const buf = new SnapshotBuffer<{ x: number }>();
    const out = { x: 0 };
    buf.push(2.0, { x: 0 });
    buf.push(2.1, { x: 10 }); // 100 units per second
    buf.sample(2.15, lerp, out);
    expect(out.x).toBeCloseTo(15);
    expect(buf.lastMode).toBe('extrapolated');
    buf.sample(2.22, lerp, out);
    expect(out.x).toBeCloseTo(22);
    expect(buf.lastMode).toBe('extrapolated');
    buf.sample(2.5, lerp, out);
    expect(out.x).toBeCloseTo(22); // capped at 120 ms past the newest sample
    expect(buf.lastMode).toBe('held');
    buf.sample(60, lerp, out);
    expect(out.x).toBeCloseTo(22);
  });

  it('does not extrapolate across a long gap, and honours a custom limit', () => {
    const buf = new SnapshotBuffer<{ x: number }>();
    const out = { x: 0 };
    buf.push(1.0, { x: 0 });
    buf.push(1.6, { x: 60 }); // 600 ms apart: no trustworthy velocity
    buf.sample(1.65, lerp, out);
    expect(out.x).toBe(60);
    expect(buf.lastMode).toBe('held');

    const loose = new SnapshotBuffer<{ x: number }>({ maxExtrapolation: 0.05 });
    loose.push(0, { x: 0 });
    loose.push(0.1, { x: 10 });
    loose.sample(0.3, lerp, out);
    expect(out.x).toBeCloseTo(15);
  });

  it('accepts out-of-order and duplicate samples and stays within capacity', () => {
    const buf = new SnapshotBuffer<{ x: number }>({ capacity: 4 });
    const out = { x: 0 };
    buf.push(1.0, { x: 10 });
    buf.push(1.2, { x: 30 });
    buf.push(1.1, { x: 20 }); // late arrival slots into place
    buf.sample(1.05, lerp, out);
    expect(out.x).toBeCloseTo(15);
    buf.push(1.1, { x: 21 }); // same timestamp replaces
    buf.sample(1.1, lerp, out);
    expect(out.x).toBeCloseTo(21);
    buf.push(1.3, { x: 40 });
    buf.push(1.4, { x: 50 });
    expect(buf.size).toBe(4);
    expect(buf.oldestTime).toBe(1.1);
    expect(buf.newestTime).toBe(1.4);
    buf.push(0.5, { x: -99 }); // older than everything kept: ignored
    expect(buf.oldestTime).toBe(1.1);
    buf.push(NaN, { x: 1 });
    expect(buf.size).toBe(4);
    buf.prune(1.35);
    expect(buf.oldestTime).toBe(1.3);
    buf.clear();
    expect(buf.size).toBe(0);
  });

  it('PlaybackClock settles on lateness plus a jitter margin and never jumps', () => {
    const clock = new PlaybackClock();
    let now = 100;
    let last = -Infinity;
    for (let i = 0; i < 600; i++) {
      now += 1 / 60;
      if (i % 2 === 0) clock.observe(now - 0.05 - (i % 4 === 0 ? 0.01 : 0), now); // 50–60 ms late
      const r = clock.advance(now, 1 / 60);
      expect(r).toBeGreaterThan(last);
      if (i > 0) {
        expect(r - last).toBeGreaterThan((1 / 60) * 0.94);
        expect(r - last).toBeLessThan((1 / 60) * 1.06);
      }
      last = r;
    }
    expect(clock.delay).toBeGreaterThan(0.1);
    expect(clock.delay).toBeLessThan(0.14);
    expect(now - last).toBeCloseTo(clock.delay, 2);
  });
});

// ---------------------------------------------------------------------------------------------------------

describe('clock sync', () => {
  it('ClockSync picks the lowest round trip and slews once locked', () => {
    const sync = new ClockSync();
    // Host clock = local + 5000. A symmetric 20 ms sample is exact; an asymmetric 120 ms one is 40 ms off.
    sync.addSample(1000, 6000 + 100, 1120); // 100 ms out, 20 ms back
    expect(sync.offset).toBeCloseTo(5040);
    sync.addSample(2000, 7000 + 10, 2020);
    expect(sync.offset).toBeCloseTo(5000);
    sync.lock();
    sync.update(3000);
    sync.addSample(3000, 8000 + 6, 3010); // better sample says 5001
    expect(sync.offset).toBeCloseTo(5000); // not applied at once
    sync.update(3050);
    expect(sync.offset).toBeCloseTo(5000.5); // 1 % of 50 ms
    sync.update(3200);
    expect(sync.offset).toBeCloseTo(5001);
    sync.addSample(4000, 9000 + 500 + 1, 4002); // the host clock jumped by 500 ms: step
    sync.update(4010);
    expect(sync.offset).toBeCloseTo(5500);
  });

  it('ClockSync defends a kept offset against queued answers but not against a different clock', () => {
    const sync = new ClockSync();
    for (let i = 0; i < 5; i++) sync.addSample(1000 + i * 100, 6000 + i * 100 + 15, 1030 + i * 100); // offset 5000, rtt 30
    sync.lock();
    sync.update(2000);
    expect(sync.offset).toBeCloseTo(5000);
    expect(sync.rtt).toBeCloseTo(30);

    sync.reset(true); // rejoin: same clock, new connection
    expect(sync.samples).toBe(0);
    // Answers that waited 2.5 s in a queue: plausible within their huge uncertainty, and worthless.
    sync.addSample(3000, 8000 + 2500, 5500);
    sync.addSample(3100, 8100 + 2400, 5500);
    sync.update(5500);
    expect(sync.offset).toBeCloseTo(5000);
    expect(sync.rtt).toBeCloseTo(30); // the smoothed round trip is not fooled either
    // A tighter sample than anything seen before is believed, and slewed to.
    sync.addSample(6000, 11002 + 10, 6020);
    expect(sync.targetOffset).toBeCloseTo(5002);
    sync.update(6100);
    sync.update(6500);
    expect(sync.offset).toBeCloseTo(5002);

    sync.reset(true);
    // This time the other end runs a different clock altogether: the kept offset is dropped at once.
    sync.addSample(7000, 900000 + 20, 7040);
    sync.update(7050);
    expect(sync.offset).toBeCloseTo(893000);

    const fresh = new ClockSync();
    fresh.seed(1234, 40);
    expect(fresh.offset).toBe(1234);
    fresh.addSample(100, 100 + 1234 + 300, 700); // slow and consistent: ignored
    fresh.update(700);
    expect(fresh.offset).toBe(1234);
    expect(fresh.rtt).toBe(40);
  });

  it('agrees with the host within a few milliseconds under jitter, and never runs backwards', async () => {
    const hub = new LoopbackHub({ seed: 16, latency: 40, jitter: 25 });
    const a = await hostPeer(hub, 'CLOCK');
    const b = await joinPeer(hub, 'CLOCK', 'b', {}, { clockOffset: 9_000_000 });
    const c = await joinPeer(hub, 'CLOCK', 'c', {}, { clockOffset: 12_345, latency: 30, drift: 80e-6 });
    let lastB = b.s.now();
    let lastC = c.s.now();
    let worst = 0;
    for (let i = 0; i < 2500; i++) {
      await hub.run(10);
      const nb = b.s.now();
      const nc = c.s.now();
      expect(nb).toBeGreaterThanOrEqual(lastB);
      expect(nc).toBeGreaterThanOrEqual(lastC);
      lastB = nb;
      lastC = nc;
      if (i > 150) worst = Math.max(worst, Math.abs(nb - a.s.now()), Math.abs(nc - a.s.now()));
    }
    // Round trips range over 80–130 ms (b) and 140–190 ms (c); the estimate is still good to a few ms.
    expect(worst).toBeLessThan(0.006);
    expect(Math.abs(b.s.now() - a.s.now())).toBeLessThan(0.004);
    expect(a.s.now()).toBeGreaterThan(25);
    expect(a.s.now()).toBeLessThan(28);
  });

  it('is already close when join resolves', async () => {
    const hub = new LoopbackHub({ seed: 17, latency: 60, jitter: 15 });
    const a = await hostPeer(hub, 'CLOCK2');
    await hub.run(5000);
    const b = await joinPeer(hub, 'CLOCK2', 'b');
    expect(Math.abs(b.s.now() - a.s.now())).toBeLessThan(0.01);
  });
});

// ---------------------------------------------------------------------------------------------------------

describe('late join', () => {
  it('welcomes a late joiner with the roster, room state and the game snapshot', async () => {
    const hub = new LoopbackHub({ seed: 18, latency: 25, jitter: 10 });
    const [a, b] = await makeRoom(hub, 1);
    const bot = a.s.addBot({ name: 'Bot', fighter: 'gamma', team: 3 });
    a.s.patchRoom({ mode: 'duel', scores: { 0: 2, 1: 1 }, temp: 1 });
    a.s.patchRoom({ phase: 'play', temp: undefined });
    const big = 'snapshot-'.repeat(4000); // 36 kB: several fragments
    a.s.welcomeProvider = () => ({ constructs: [1, 2, 3], big });
    await hub.run(200);
    expect(b.s.roomState).toEqual({ mode: 'duel', scores: { 0: 2, 1: 1 }, phase: 'play' });
    expect(b.rec.room.map((r) => r.patch)).toEqual([
      { mode: 'duel', scores: { 0: 2, 1: 1 }, temp: 1 },
      { phase: 'play', temp: undefined },
    ]);
    expect(a.rec.room.length).toBe(2); // the host hears its own patches too

    const pending = Session.join('ROOM1', who('Late'), hub.transport(), { clientKey: key() });
    // Traffic that happens while the joiner is still shaking hands must not be lost or reordered.
    await hub.run(120);
    a.s.send({ t: 'during-join' }, 'all');
    a.s.patchRoom({ phase: 'sudden-death' });
    const late = await hub.settle(pending);
    const rec = record(late);
    expect(late.myId).toBe(3);
    expect(rosterOf(late)).toEqual(rosterOf(a.s));
    expect(late.players.get(bot)?.team).toBe(3);
    expect(late.welcomeExtra).toEqual({ constructs: [1, 2, 3], big });
    expect(rec.welcome).toEqual([]); // held until the first tick so listeners can be attached
    await hub.run(50);
    expect(rec.welcome).toEqual([{ extra: { constructs: [1, 2, 3], big }, rejoin: false }]);
    expect(late.roomState).toEqual({ mode: 'duel', scores: { 0: 2, 1: 1 }, phase: 'sudden-death' });
    expect(rec.event.map((e) => e.ev.t)).toContain('during-join');
    expect(b.rec.playerJoin.map((e) => e.player.name)).toEqual(['Bot', 'Late']);
  });

  it('still joins when the welcome provider throws', async () => {
    const hub = new LoopbackHub({ seed: 19 });
    const a = await hostPeer(hub, 'WELC2');
    a.s.welcomeProvider = () => {
      throw new Error('boom');
    };
    const errors: unknown[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => errors.push(args);
    try {
      const b = await joinPeer(hub, 'WELC2', 'b');
      await hub.run(50);
      expect(b.rec.welcome).toEqual([{ extra: null, rejoin: false }]);
      expect(a.rec.warning.length).toBe(1);
      expect(errors.length).toBe(1);
    } finally {
      console.error = original;
    }
  });
});

// ---------------------------------------------------------------------------------------------------------

describe('admission', () => {
  it('room-taken, no-host and claim-first hostOrJoin', async () => {
    const hub = new LoopbackHub({ seed: 20, latency: 10 });
    const a = await hostPeer(hub, 'ADMIT');
    expect(await codeOf(hub.settle(Session.host('ADMIT', who('x'), hub.transport(), { clientKey: key() })))).toBe('room-taken');
    expect(await codeOf(hub.settle(Session.join('EMPTY', who('x'), hub.transport(), { clientKey: key() })))).toBe('no-host');
    expect(await codeOf(hub.settle(Session.join('!!', who('x'), hub.transport(), { clientKey: key() })))).toBe('no-host');
    const b = await hub.settle(Session.hostOrJoin('ADMIT', who('b'), hub.transport(), { clientKey: key() }));
    expect(b.isHost).toBe(false);
    expect(b.room).toBe('ADMIT');
    const c = await hub.settle(Session.hostOrJoin('fresh-1', who('c'), hub.transport(), { clientKey: key() }));
    expect(c.isHost).toBe(true);
    expect(c.room).toBe('FRESH1'); // codes are normalised
    await hub.run(50);
    expect(a.s.players.size).toBe(2);
  });

  it('room-full at eight humans; bots do not count', async () => {
    const hub = new LoopbackHub({ seed: 21, latency: 5 });
    const peers = await makeRoom(hub, 7, 'FULL1');
    const host = peers[0];
    for (let i = 0; i < 5; i++) host.s.addBot({ name: `Bot${i}`, fighter: 'gamma' });
    expect(host.s.players.size).toBe(13);
    expect(await codeOf(hub.settle(Session.join('FULL1', who('ninth'), hub.transport(), { clientKey: key() })))).toBe('room-full');
    await hub.run(600);
    expect(host.s.players.size).toBe(13);
    peers[3].s.leave();
    await hub.run(100);
    const ninth = await joinPeer(hub, 'FULL1', 'ninth');
    expect(ninth.s.players.size).toBe(13);
    // The freed id is not handed out again straight away.
    expect(ninth.s.myId).not.toBe(peers[3].s.myId);
  });

  it('version-mismatch when the builds differ', async () => {
    const hub = new LoopbackHub({ seed: 22, latency: 5 });
    await hostPeer(hub, 'VERS1', 'host', { appVersion: '1.2.0' });
    expect(await codeOf(hub.settle(Session.join('VERS1', who('old'), hub.transport(), { clientKey: key(), appVersion: '1.1.0' })))).toBe(
      'version-mismatch',
    );
    expect(await codeOf(hub.settle(Session.join('VERS1', who('none'), hub.transport(), { clientKey: key() })))).toBe('version-mismatch');
    const ok = await hub.settle(Session.join('VERS1', who('same'), hub.transport(), { clientKey: key(), appVersion: '1.2.0' }));
    expect(ok.myId).toBe(1);
  });

  it('times out against a host id that never completes the handshake', async () => {
    const hub = new LoopbackHub({ seed: 23, latency: 5 });
    const squatter = hub.transport();
    await hub.settle(squatter.host('SQUAT'));
    const p = Session.join('SQUAT', who('x'), hub.transport(), { clientKey: key(), handshakeTimeoutMs: 3000 });
    const started = hub.time;
    expect(await codeOf(hub.settle(p))).toBe('timeout');
    expect(hub.time - started).toBeGreaterThan(2900);
    expect(hub.time - started).toBeLessThan(3200);
  });

  it('keeps client keys unique when two tabs share one stored key', async () => {
    const hub = new LoopbackHub({ seed: 24, latency: 5 });
    const a = await hostPeer(hub, 'KEYS1');
    const b = await hub.settle(Session.join('KEYS1', who('tab1'), hub.transport(), { clientKey: 'shared-browser-key' }));
    const c = await hub.settle(Session.join('KEYS1', who('tab2'), hub.transport(), { clientKey: 'shared-browser-key' }));
    await hub.run(50);
    expect(a.s.players.get(b.myId)?.clientKey).toBe('shared-browser-key');
    expect(a.s.players.get(c.myId)?.clientKey).toBe('shared-browser-key#2');
    expect(c.me?.clientKey).toBe('shared-browser-key#2');
  });

  it('kick removes the player, tells them why, and keeps them out', async () => {
    const hub = new LoopbackHub({ seed: 25, latency: 15 });
    const a = await hostPeer(hub, 'KICK1');
    const bKey = key();
    const bT = hub.transport();
    const bS = await hub.settle(Session.join('KICK1', who('rude'), bT, { clientKey: bKey }));
    const bRec = record(bS);
    const c = await joinPeer(hub, 'KICK1', 'nice');
    await hub.run(100);
    c.s.kick(bS.myId); // clients cannot kick
    await hub.run(100);
    expect(a.s.players.size).toBe(3);
    expect(c.rec.warning.length).toBe(1);

    a.s.kick(bS.myId);
    await hub.run(100);
    expect(bRec.closed.length).toBe(1);
    expect(bRec.closed[0].code).toBe('kicked');
    expect(bS.status).toBe('closed');
    expect(a.s.players.size).toBe(2);
    expect(c.s.players.size).toBe(2);
    expect(c.rec.playerLeave[0].reason).toBe('kicked');
    bS.send({ t: 'ghost' }, 'all'); // a closed session is inert
    await hub.run(1000);
    expect(a.rec.event).toEqual([]);
    expect(bRec.hostLost).toEqual([]); // being kicked is not a host loss: no recovery
    expect(await codeOf(hub.settle(Session.join('KICK1', who('rude'), hub.transport(), { clientKey: bKey })))).toBe('kicked');
    a.s.kick(a.s.myId); // a host cannot kick itself
    expect(a.s.players.size).toBe(2);
  });
});

// ---------------------------------------------------------------------------------------------------------

describe('host loss', () => {
  const settleRecovery = async (hub: LoopbackHub, peers: Peer[], maxMs = 30000): Promise<void> => {
    for (let waited = 0; waited < maxMs; waited += 100) {
      await hub.run(100);
      if (peers.every((p) => p.rec.hostLost.length > 0 && (p.s.status === 'host' || p.s.status === 'client'))) {
        await hub.run(300);
        return;
      }
    }
    throw new Error(`no recovery: ${peers.map((p) => p.s.status).join(', ')}`);
  };

  it('three clients end as one new host and two rejoined clients with a correct id map', async () => {
    const hub = new LoopbackHub({ seed: 26, latency: 25, jitter: 10 });
    const [a, b, c, d] = await makeRoom(hub, 3, 'MIGR1');
    const bot = a.s.addBot({ name: 'Bot', fighter: 'gamma', team: 2 });
    a.s.patchRoom({ mode: 'ffa', scores: { 0: 5, 1: 3, 2: 1, 3: 0 } });
    await hub.run(1500);
    const before = rosterOf(b.s);
    const clockBefore = b.s.now() - a.s.now();
    expect(Math.abs(clockBefore)).toBeLessThan(0.005);

    const t0 = hub.time;
    a.s.leave(); // announced: the others start migrating at once
    await settleRecovery(hub, [b, c, d]);
    const took = hub.time - t0;
    expect(took).toBeLessThan(4500);

    // Exactly one new host, and it is the survivor with the lowest joinOrder.
    expect([b.s.isHost, c.s.isHost, d.s.isHost]).toEqual([true, false, false]);
    expect(b.rec.hostLost).toEqual([{ reason: 'left' }]);
    expect(c.rec.hostLost.length).toBe(1);
    expect(b.rec.becameHost.length).toBe(1);
    expect(b.rec.rejoined).toEqual([]);
    expect(c.rec.rejoined.length).toBe(1);
    expect(d.rec.rejoined.length).toBe(1);
    expect(c.rec.becameHost).toEqual([]);
    expect(b.rec.becameHost[0].previous.map((p) => p.id)).toEqual([0, 1, 2, 3, bot]);

    // Everyone agrees on the roster: the three humans plus the adopted bot; the old host is gone.
    const after = before.filter((line) => !line.startsWith('0:'));
    for (const p of [b, c, d]) {
      expect(rosterOf(p.s)).toEqual(after);
      expect(p.s.hostId).toBe(b.s.myId);
      expect(p.s.players.has(0)).toBe(false);
      expect(p.rec.playerLeave.map((e) => `${e.player.name}:${e.reason}`)).toEqual(['P0:host-lost']);
      expect(p.rec.closed).toEqual([]);
    }
    // Ids survive migration, so the map is the identity on the survivors and has no entry for the old host.
    const expectMap = [
      [1, 1],
      [2, 2],
      [3, 3],
      [bot, bot],
    ];
    expect([...c.rec.rejoined[0].idMap.entries()].sort((x, y) => x[0] - y[0])).toEqual(expectMap);
    expect([...d.rec.rejoined[0].idMap.entries()].sort((x, y) => x[0] - y[0])).toEqual(expectMap);
    expect([...b.rec.becameHost[0].idMap.entries()].sort((x, y) => x[0] - y[0])).toEqual(expectMap);
    expect([b.s.myId, c.s.myId, d.s.myId]).toEqual([1, 2, 3]);

    // Room state was seeded from the new host's last copy.
    for (const p of [b, c, d]) expect(p.s.roomState).toEqual({ mode: 'ffa', scores: { 0: 5, 1: 3, 2: 1, 3: 0 } });
    expect(c.rec.welcome.at(-1)?.rejoin).toBe(true);
    expect(c.rec.room.at(-1)?.full).toBe(true);

    // The shared clock carried straight on.
    expect(Math.abs(c.s.now() - b.s.now())).toBeLessThan(0.008);
    expect(Math.abs(d.s.now() - b.s.now())).toBeLessThan(0.008);

    // The room works again: events, room patches, state, and the adopted bot is now the new host's.
    for (const p of [b, c, d]) {
      p.rec.event.length = 0;
      p.rec.state.length = 0;
    }
    c.s.send({ t: 'hello-again' }, 'all');
    d.s.send({ t: 'to-bot' }, bot);
    b.s.patchRoom({ mode: 'teams' });
    for (let i = 0; i < 40; i++) {
      b.s.setState(bot, new Uint8Array([7, i]));
      c.s.setState(c.s.myId, new Uint8Array([8, i]));
      await hub.run(10);
    }
    await hub.run(200);
    expect(tags(b.rec).sort()).toEqual(['2>all:hello-again', `3>${bot}:to-bot`].sort());
    expect(tags(d.rec)).toEqual(['2>all:hello-again']);
    expect(d.s.roomState.mode).toBe('teams');
    expect(d.rec.state.some((s) => s.playerId === bot && s.bytes[0] === 7)).toBe(true);
    expect(d.rec.state.some((s) => s.playerId === 2 && s.bytes[0] === 8)).toBe(true);
    expect(b.rec.state.some((s) => s.playerId === 2)).toBe(true);

    // A newcomer can still join through the same room code and gets a fresh id.
    const e = await joinPeer(hub, 'MIGR1', 'newcomer');
    expect(e.s.hostId).toBe(1);
    expect(e.s.players.size).toBe(5);
    expect(e.s.myId).not.toBe(0);
  });

  it('a full room recovers quickly after an announced exit, even when the next in line is gone too', async () => {
    const hub = new LoopbackHub({ seed: 39, latency: 25, jitter: 10 });
    const peers = await makeRoom(hub, 7, 'BIG01');
    await hub.run(1200);
    const t0 = hub.time;
    peers[0].s.leave();
    const rest = peers.slice(1);
    await settleRecovery(hub, rest);
    // Nobody waits out a queue position: the last of seven is back about as fast as the second.
    expect(hub.time - t0).toBeLessThan(2500);
    expect(rest.map((p) => p.s.isHost)).toEqual([true, false, false, false, false, false, false]);
    expect(rest.map((p) => p.s.myId)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    for (const p of rest) {
      expect(p.s.players.size).toBe(7);
      expect(p.s.hostId).toBe(1);
      expect(p.rec.closed).toEqual([]);
    }

    // The new host leaves at the very moment the next in line drops dead: the one after that takes over.
    peers[2].t.kill();
    const t1 = hub.time;
    peers[1].s.leave();
    const last = peers.slice(3);
    await settleRecovery(hub, last);
    expect(hub.time - t1).toBeLessThan(4000);
    expect(last.map((p) => p.s.isHost)).toEqual([true, false, false, false, false]);
    for (const p of last) {
      expect(p.s.hostId).toBe(3);
      expect(p.rec.hostLost.length).toBe(2);
      expect(p.s.players.has(1)).toBe(false);
    }
    expect(last.map((p) => p.s.myId)).toEqual([3, 4, 5, 6, 7]);
  });

  it('recovers from a host that vanishes silently, once the six-second timeout fires', async () => {
    const hub = new LoopbackHub({ seed: 27, latency: 20, jitter: 5 });
    const [a, b, c, d] = await makeRoom(hub, 3, 'MIGR2');
    await hub.run(1200);
    const t0 = hub.time;
    a.t.kill();
    await hub.run(5500);
    expect([b, c, d].map((p) => p.s.status)).toEqual(['client', 'client', 'client']);
    expect(b.rec.warning.some((w) => w.text.includes('unstable'))).toBe(true);
    await settleRecovery(hub, [b, c, d]);
    expect(hub.time - t0).toBeGreaterThan(6000);
    expect(hub.time - t0).toBeLessThan(11000);
    expect([b, c, d].filter((p) => p.s.isHost).length).toBe(1);
    expect(b.s.isHost).toBe(true);
    expect(b.rec.hostLost).toEqual([{ reason: 'timeout' }]);
    for (const p of [b, c, d]) expect(p.s.players.size).toBe(3);
    expect([...d.rec.rejoined[0].idMap.entries()].sort((x, y) => x[0] - y[0])).toEqual([
      [1, 1],
      [2, 2],
      [3, 3],
    ]);
  });

  it('waits out a room id that stays claimed by the dead host', async () => {
    const hub = new LoopbackHub({ seed: 28, latency: 20, noHostDelay: 4000 });
    const [a, b, c] = await makeRoom(hub, 2, 'MIGR3');
    await hub.run(1200);
    a.t.kill(9000); // the id lingers nine seconds past the crash
    await settleRecovery(hub, [b, c], 40000);
    expect([b.s.isHost, c.s.isHost].filter(Boolean).length).toBe(1);
    expect(b.s.players.size).toBe(2);
    expect(c.s.players.size).toBe(2);
    expect(b.rec.closed).toEqual([]);
  });

  it('drops survivors that never come back, after holding their seat for a while', async () => {
    const hub = new LoopbackHub({ seed: 29, latency: 20 });
    const [a, b, c, d] = await makeRoom(hub, 3, 'MIGR4');
    await hub.run(1200);
    d.t.kill(); // d is gone for good at the same moment as the host
    a.s.leave();
    await settleRecovery(hub, [b, c]);
    expect(b.s.isHost).toBe(true);
    expect(b.s.players.has(3)).toBe(true); // seat held
    expect(c.s.players.has(3)).toBe(true);
    await hub.run(25000);
    expect(b.s.players.has(3)).toBe(false);
    expect(c.s.players.has(3)).toBe(false);
    expect(c.rec.playerLeave.at(-1)?.reason).toBe('timeout');
    expect(d.s.status).toBe('recovering'); // offline: it keeps trying until its own deadline
    await hub.run(60000);
    expect(d.s.status).toBe('closed');
    expect(d.rec.closed.length).toBe(1);
    expect(['no-host', 'broker-unreachable']).toContain(d.rec.closed[0].code);
  });

  it('a lone client simply becomes the host', async () => {
    const hub = new LoopbackHub({ seed: 30, latency: 20 });
    const [a, b] = await makeRoom(hub, 1, 'MIGR5');
    await hub.run(1200);
    a.s.leave();
    await settleRecovery(hub, [b]);
    expect(b.s.isHost).toBe(true);
    expect(b.s.players.size).toBe(1);
    expect(b.s.myId).toBe(1);
    const c = await joinPeer(hub, 'MIGR5', 'later');
    expect(c.s.hostId).toBe(1);
  });

  it('closes with no-host instead of recovering when autoRecover is off', async () => {
    const hub = new LoopbackHub({ seed: 31, latency: 20 });
    const a = await hostPeer(hub, 'MIGR6');
    const b = await joinPeer(hub, 'MIGR6', 'b', { autoRecover: false });
    await hub.run(1200);
    a.s.leave();
    await hub.run(500);
    expect(b.s.status).toBe('closed');
    expect(b.rec.closed.map((e) => e.code)).toEqual(['no-host']);
  });

  it('a host that dropped off the network steps down and rejoins the room the others moved to', async () => {
    const hub = new LoopbackHub({ seed: 36, latency: 20, jitter: 5 });
    const [a, b, c] = await makeRoom(hub, 2, 'SPLIT');
    const bot = a.s.addBot({ name: 'Bot', fighter: 'gamma' });
    a.s.patchRoom({ round: 3 });
    await hub.run(1200);
    a.t.kill(); // the host's network dies; nobody is told, and its session keeps running
    await settleRecovery(hub, [b, c]);
    expect(b.s.isHost).toBe(true);
    b.s.patchRoom({ round: 4 });
    // The old host has timed everyone out by now and still believes it hosts the room.
    expect(a.s.isHost).toBe(true);
    expect(a.s.players.size).toBe(2); // itself and its bot
    a.t.revive(); // network back
    await hub.run(12000);

    expect(a.s.status).toBe('client');
    expect(a.s.isHost).toBe(false);
    expect(a.s.hostId).toBe(1);
    expect(a.rec.hostLost).toEqual([{ reason: 'timeout' }]);
    expect(a.rec.becameHost).toEqual([]);
    expect(a.rec.rejoined.length).toBe(1);
    expect(a.rec.closed).toEqual([]);
    // Its own id may have changed (the others gave its seat up); the bot it used to own kept its id.
    expect(a.rec.rejoined[0].idMap.get(0)).toBe(a.s.myId);
    expect(a.rec.rejoined[0].idMap.get(bot)).toBe(bot);
    for (const p of [a, b, c]) {
      expect(p.s.players.size).toBe(4);
      expect(rosterOf(p.s)).toEqual(rosterOf(b.s));
      expect(p.s.roomState.round).toBe(4);
      expect([p.s.isHost, p.s.hostId]).toEqual([p === b, 1]);
    }
    expect(Math.abs(a.s.now() - b.s.now())).toBeLessThan(0.008);
    for (const p of [a, b, c]) p.rec.event.length = 0;
    a.s.send({ t: 'back' }, 'all');
    c.s.send({ t: 'hi' }, a.s.myId);
    await hub.run(300);
    expect(tags(b.rec)).toEqual([`${a.s.myId}>all:back`]);
    expect(tags(c.rec)).toEqual([`${a.s.myId}>all:back`]);
    expect(tags(a.rec)).toEqual([`2>${a.s.myId}:hi`]);
  });

  it('a host that stalls briefly gets its clients back in their old seats', async () => {
    const hub = new LoopbackHub({ seed: 38, latency: 20, jitter: 5 });
    const [a, b, c] = await makeRoom(hub, 2, 'STALL');
    const bot = a.s.addBot({ name: 'Bot', fighter: 'gamma' });
    a.s.patchRoom({ round: 7 });
    await hub.run(1200);
    a.t.freeze(); // a suspended tab: still holding the room, hearing and saying nothing
    await hub.run(9000);
    expect([b.s.status, c.s.status]).toEqual(['recovering', 'recovering']);
    expect(b.rec.hostLost).toEqual([{ reason: 'timeout' }]);
    a.t.thaw();
    await settleRecovery(hub, [b, c]);

    // The host never noticed anyone leaving, and nobody's id changed.
    expect(a.s.isHost).toBe(true);
    expect(a.rec.hostLost).toEqual([]);
    expect(a.rec.playerLeave).toEqual([]);
    expect(a.rec.playerJoin.map((e) => e.player.name)).toEqual(['P1', 'P2', 'Bot']);
    expect([a.s.myId, b.s.myId, c.s.myId]).toEqual([0, 1, 2]);
    for (const p of [b, c]) {
      expect(p.s.isHost).toBe(false);
      expect(p.s.hostId).toBe(0);
      expect(p.rec.becameHost).toEqual([]);
      expect(p.rec.closed).toEqual([]);
      expect([...p.rec.rejoined[0].idMap.entries()].sort((x, y) => x[0] - y[0])).toEqual([
        [0, 0],
        [1, 1],
        [2, 2],
        [bot, bot],
      ]);
      expect(rosterOf(p.s)).toEqual(rosterOf(a.s));
      expect(p.s.roomState.round).toBe(7);
      expect(Math.abs(p.s.now() - a.s.now())).toBeLessThan(0.008);
    }
    for (const p of [a, b, c]) p.rec.event.length = 0;
    b.s.send({ t: 'still-here' }, 'all');
    await hub.run(300);
    expect(tags(a.rec)).toEqual(['1>all:still-here']);
    expect(tags(c.rec)).toEqual(['1>all:still-here']);
    // Once the dust settles the host stays the host: it found no rival.
    await hub.run(40000);
    expect(a.s.isHost).toBe(true);
    expect(a.s.players.size).toBe(4);
  });

  it('a client that stalls is dropped by the host and finds its way straight back', async () => {
    const hub = new LoopbackHub({ seed: 40, latency: 20, jitter: 5 });
    const [a, b, c] = await makeRoom(hub, 2, 'CSTAL');
    await hub.run(1200);
    c.t.freeze();
    await hub.run(8000);
    expect(a.s.players.has(2)).toBe(false); // six seconds of silence: dropped
    expect(b.rec.playerLeave.map((e) => `${e.player.name}:${e.reason}`)).toEqual(['P2:timeout']);
    c.t.thaw();
    const t0 = hub.time;
    await settleRecovery(hub, [c]);
    // It learns it was dropped from the host's queued goodbye, not by waiting out another silence.
    expect(hub.time - t0).toBeLessThan(2500);
    expect(c.rec.hostLost).toEqual([{ reason: 'closed' }]);
    expect(c.s.status).toBe('client');
    expect(c.s.hostId).toBe(0);
    expect(c.rec.rejoined.length).toBe(1);
    expect(c.rec.rejoined[0].idMap.get(2)).toBe(c.s.myId);
    expect(c.rec.rejoined[0].idMap.get(0)).toBe(0);
    expect(c.rec.rejoined[0].idMap.get(1)).toBe(1);
    for (const p of [a, b, c]) {
      expect(p.s.players.size).toBe(3);
      expect(rosterOf(p.s)).toEqual(rosterOf(a.s));
    }
    expect(a.s.isHost).toBe(true);
    expect(a.rec.hostLost).toEqual([]);
    expect(b.rec.hostLost).toEqual([]);
  });

  it('a client that stalls for less than the drop time simply carries on', async () => {
    const hub = new LoopbackHub({ seed: 41, latency: 20, jitter: 5 });
    const [a, b] = await makeRoom(hub, 1, 'CSTA2');
    await hub.run(1200);
    b.t.freeze();
    await hub.run(4700); // idle peers speak once a second, so the host hears under six seconds of silence
    b.t.thaw();
    await hub.run(3000);
    expect(b.s.status).toBe('client');
    expect(b.rec.hostLost).toEqual([]);
    expect(a.rec.playerLeave).toEqual([]);
    expect(a.s.players.size).toBe(2);
    expect(Math.abs(b.s.now() - a.s.now())).toBeLessThan(0.008);
  });

  it('a host whose only client times out stays host when nobody else took the room', async () => {
    const hub = new LoopbackHub({ seed: 37, latency: 20 });
    const [a, b] = await makeRoom(hub, 1, 'ALONE');
    await hub.run(1200);
    b.t.kill();
    await hub.run(40000);
    expect(a.s.status).toBe('host');
    expect(a.s.players.size).toBe(1);
    expect(a.rec.hostLost).toEqual([]);
    expect(a.rec.playerLeave.map((e) => e.reason)).toEqual(['timeout']);
    const c = await joinPeer(hub, 'ALONE', 'later');
    expect(c.s.hostId).toBe(0);
  });

  it('sends nothing while recovering and says so', async () => {
    const hub = new LoopbackHub({ seed: 32, latency: 20 });
    const [a, b, c] = await makeRoom(hub, 2, 'MIGR7');
    await hub.run(1200);
    a.t.kill();
    await hub.run(6500);
    expect(c.s.status).toBe('recovering');
    c.s.send({ t: 'lost' }, 'all');
    expect(c.rec.warning.some((w) => w.text.includes('not connected'))).toBe(true);
    await settleRecovery(hub, [b, c]);
    expect(b.rec.event).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------

describe('rooms and quick play', () => {
  it('makes five-character codes from an unambiguous alphabet', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 500; i++) {
      const code = makeRoomCode();
      expect(code).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{5}$/);
      seen.add(code);
    }
    expect(seen.size).toBeGreaterThan(490);
    expect(parseRoomCode(' ab-c2 ')).toBe('ABC2');
    expect(parseRoomCode('a')).toBe(null);
    expect(parseRoomCode(null)).toBe(null);
    expect(PUBLIC_ROOMS.length).toBe(6);
    expect(new Set(PUBLIC_ROOMS).size).toBe(6);
    for (const room of PUBLIC_ROOMS) expect(/[01]/.test(room)).toBe(true); // can never equal a generated code
  });

  it('parses the URL parameters that configure the transports', () => {
    expect(netParams('').kind).toBe('peerjs');
    expect(netParams('?net=bc&lag=80&jitter=20&loss=5')).toMatchObject({ kind: 'broadcast', lag: 80, jitter: 20, loss: 0.05 });
    expect(netParams('?ice=none').iceServers).toEqual([]);
    expect(netParams('?ice=stun')).toMatchObject({ iceServers: null, stunOnly: true });
    expect(netParams('?ice=stun:a.example:3478,turn:b.example:3478|user|pw').iceServers).toEqual([
      { urls: 'stun:a.example:3478' },
      { urls: 'turn:b.example:3478', username: 'user', credential: 'pw' },
    ]);
    expect(netParams('?broker=localhost:9000').broker).toEqual({ host: 'localhost', port: 9000, path: '/', secure: false });
    expect(netParams('?broker=wss://broker.example/myapp').broker).toEqual({ host: 'broker.example', port: 443, path: '/myapp', secure: true });
    expect(netParams('?broker=').broker).toBe(null);
  });

  it('quick play fills the first public room, then overflows to the next', async () => {
    const hub = new LoopbackHub({ seed: 33, latency: 10 });
    const sessions: Session[] = [];
    for (let i = 0; i < 10; i++) {
      sessions.push(await hub.settle(quickPlay(who(`Q${i}`), { transport: () => hub.transport(), clientKey: key() })));
      await hub.run(30);
    }
    expect(sessions[0].isHost).toBe(true);
    expect(sessions.slice(0, 8).map((s) => s.room)).toEqual(Array(8).fill(PUBLIC_ROOMS[0]));
    expect(sessions[0].players.size).toBe(8);
    expect(sessions[8].room).toBe(PUBLIC_ROOMS[1]);
    expect(sessions[8].isHost).toBe(true);
    expect(sessions[9].room).toBe(PUBLIC_ROOMS[1]);
    expect(sessions[9].isHost).toBe(false);
  });

  it('quick play skips a squatted room and reports when every room is unusable', async () => {
    const hub = new LoopbackHub({ seed: 34, latency: 10 });
    const squatter = hub.transport();
    await hub.settle(squatter.host(PUBLIC_ROOMS[0]));
    const t0 = hub.time;
    const s = await hub.settle(quickPlay(who('q'), { transport: () => hub.transport(), clientKey: key() }));
    expect(s.room).toBe(PUBLIC_ROOMS[1]);
    expect(hub.time - t0).toBeLessThan(3500);

    const hub2 = new LoopbackHub({ seed: 35, latency: 10 });
    for (const room of ['AAA', 'BBB']) await hub2.settle(hub2.transport().host(room));
    expect(await codeOf(hub2.settle(quickPlay(who('q'), { transport: () => hub2.transport(), rooms: ['AAA', 'BBB'], clientKey: key() })))).toBe(
      'timeout',
    );
  });
});

// ---------------------------------------------------------------------------------------------------------

describe('BroadcastChannel transport (real timers)', () => {
  it('claims, refuses a second host, connects a client and carries both channels', async () => {
    const room = `BC${Math.floor(Math.random() * 1e6)}`;
    const host = new BroadcastTransport();
    const second = new BroadcastTransport();
    const client = new BroadcastTransport({ lag: 20 });
    const lonely = new BroadcastTransport();
    try {
      await host.host(room);
      expect(await codeOf(second.host(room))).toBe('room-taken');
      expect(await codeOf(lonely.join(`${room}X`))).toBe('no-host');

      const joined: number[] = [];
      const left: number[] = [];
      const hostGot: unknown[] = [];
      const clientGot: unknown[] = [];
      host.onPeerJoin = (c) => joined.push(c);
      host.onPeerLeave = (c) => left.push(c);
      host.onMessage = (from, ch, d) => hostGot.push([from, ch, typeof d === 'string' ? d : [...new Uint8Array(d)]]);
      client.onMessage = (from, ch, d) => clientGot.push([from, ch, typeof d === 'string' ? d : [...new Uint8Array(d)]]);
      await client.join(room);
      expect(joined).toEqual([1]);

      client.send(0, 'rel', 'hello');
      client.send(0, 'unrel', new Uint8Array([1, 2, 3]).buffer);
      host.send(1, 'rel', 'one');
      host.send('all', 'rel', 'two');
      await new Promise((r) => setTimeout(r, 120));
      expect(hostGot).toEqual([
        [1, 'rel', 'hello'],
        [1, 'unrel', [1, 2, 3]],
      ]);
      expect(clientGot).toEqual([
        [0, 'rel', 'one'],
        [0, 'rel', 'two'],
      ]);

      client.close();
      await new Promise((r) => setTimeout(r, 60));
      expect(left).toEqual([1]);

      // Two simultaneous claims: exactly one wins.
      const x = new BroadcastTransport();
      const y = new BroadcastTransport();
      const results = await Promise.all([codeOf(x.host(`${room}Y`)), codeOf(y.host(`${room}Y`))]);
      expect(results.sort()).toEqual(['resolved', 'room-taken']);
      x.close();
      y.close();
    } finally {
      host.close();
      second.close();
      client.close();
      lonely.close();
    }
  });
});
