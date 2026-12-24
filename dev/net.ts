// Networking demo and test page.
//
//   dev/net.html?room=CODE&name=NAME        join (or create) a room over PeerJS
//   dev/net.html?net=bc&room=CODE           the same between tabs of one browser, no network
//   dev/net.html?quick=1                    quick play through the public rooms
//   extra switches: &auto=1 (dot moves by itself)  &ice=none  &broker=host:port  &lag=80&jitter=20&loss=5
//
// Everything interesting is also on `window.__net` for tools/mp.mjs.

import {
  NetError,
  PlaybackClock,
  Session,
  SnapshotBuffer,
  createTransport,
  makeRoomCode,
  netParams,
  quickPlay,
  roomFromUrl,
  startBackgroundTicker,
  urlForRoom,
  type NetEvent,
  type PlayerInfo,
  type SessionEvents,
} from '../src/net';

interface Dot {
  x: number;
  y: number;
}

interface Remote {
  buffer: SnapshotBuffer<Dot>;
  clock: PlaybackClock;
  shown: Dot;
  samples: number;
  lastTime: number;
}

const WORLD_W = 640;
const WORLD_H = 360;
const SPEED = 220;
const COLORS = ['#5fd0ff', '#ff9f6e', '#6ee7a0', '#f5a6ff', '#ffe066', '#9aa8ff', '#ff7a9c', '#7ef0e0'];

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const query = new URLSearchParams(location.search);
const myName = (query.get('name') ?? `P${Math.floor(Math.random() * 900 + 100)}`).slice(0, 24);

const logLines: string[] = [];
const log = (text: string, cls = ''): void => {
  const stamp = new Date().toISOString().slice(14, 23);
  logLines.push(`${stamp} ${text}`);
  if (logLines.length > 400) logLines.shift();
  const el = $('log');
  const line = document.createElement('div');
  if (cls) line.className = cls;
  line.textContent = `${stamp} ${text}`;
  el.appendChild(line);
  while (el.childElementCount > 200) el.firstElementChild?.remove();
  el.scrollTop = el.scrollHeight;
};

// Everything the harness reads.
const net = {
  ready: false,
  error: null as { code: string; text: string } | null,
  session: null as Session | null,
  log: logLines,
  events: [] as Array<{ t: string; n: unknown; from: number; to: string | number }>,
  warnings: [] as string[],
  hostLost: [] as string[],
  becameHost: [] as Array<Array<[number, number]>>,
  rejoined: [] as Array<Array<[number, number]>>,
  closed: [] as string[],
  stateCount: {} as Record<number, number>,
  self: { x: 0, y: 0 } as Dot,
  auto: query.get('auto') === '1',
  roster: (): PlayerInfo[] => (net.session ? [...net.session.players.values()].sort((a, b) => a.id - b.id).map((p) => ({ ...p })) : []),
  positions: (): Record<number, Dot> => {
    const out: Record<number, Dot> = {};
    for (const [id, r] of remotes) if (r.samples > 0) out[id] = { x: r.shown.x, y: r.shown.y };
    return out;
  },
  summary: (): Record<string, unknown> => {
    const s = net.session;
    return {
      ready: net.ready,
      error: net.error,
      status: s?.status ?? 'none',
      isHost: s?.isHost ?? false,
      myId: s?.myId ?? -1,
      hostId: s?.hostId ?? -1,
      players: s ? s.players.size : 0,
      now: s ? s.now() : 0,
      rtt: s ? s.rtt : 0,
      room: s?.room ?? '',
      roomState: s?.roomState ?? {},
      stats: s ? { ...s.stats } : {},
    };
  },
  send: (ev: NetEvent, target: 'host' | 'all' | number): void => net.session?.send(ev, target),
  move: (dx: number, dy: number): void => {
    net.self.x = Math.min(WORLD_W, Math.max(0, net.self.x + dx));
    net.self.y = Math.min(WORLD_H, Math.max(0, net.self.y + dy));
  },
  autopilot: (on: boolean): void => {
    net.auto = on;
  },
  debug: async (): Promise<unknown> => (net.session ? await net.session.transport.debugInfo?.() : null),
  loadPeerJs: (): Promise<typeof import('peerjs')> => import('peerjs'),
  params: netParams(),
};
(window as unknown as { __net: typeof net }).__net = net;

const remotes = new Map<number, Remote>();
const keys = new Set<string>();
const lerpDot = (a: Dot, b: Dot, t: number, out: Dot): Dot => {
  out.x = a.x + (b.x - a.x) * t;
  out.y = a.y + (b.y - a.y) * t;
  return out;
};
const stateBytes = new Uint8Array(8);
const stateView = new DataView(stateBytes.buffer);
const encode = (d: Dot): Uint8Array => {
  stateView.setFloat32(0, d.x, true);
  stateView.setFloat32(4, d.y, true);
  return stateBytes;
};
const decode = (bytes: Uint8Array): Dot => {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { x: v.getFloat32(0, true), y: v.getFloat32(4, true) };
};

const remoteFor = (id: number): Remote => {
  let r = remotes.get(id);
  if (!r) {
    r = { buffer: new SnapshotBuffer<Dot>(), clock: new PlaybackClock(), shown: { x: 0, y: 0 }, samples: 0, lastTime: 0 };
    remotes.set(id, r);
  }
  return r;
};

const pairs = (m: ReadonlyMap<number, number>): Array<[number, number]> => [...m.entries()].sort((a, b) => a[0] - b[0]);

const wire = (s: Session): void => {
  const on = <K extends keyof SessionEvents>(name: K, fn: (p: SessionEvents[K]) => void): void => {
    s.on(name, fn);
  };
  on('event', ({ ev, from, to }) => {
    net.events.push({ t: ev.t, n: ev.n ?? null, from, to });
    if (net.events.length > 5000) net.events.splice(0, 1000);
    if (ev.t !== 'seq') log(`event "${ev.t}" from ${nameOf(from)} to ${String(to)} ${JSON.stringify(ev)}`, 'ev');
  });
  on('state', ({ playerId, time, bytes }) => {
    if (bytes.length < 8) return;
    const r = remoteFor(playerId);
    r.buffer.push(time, decode(bytes));
    r.clock.observe(time, s.now());
    r.samples++;
    r.lastTime = time;
    net.stateCount[playerId] = (net.stateCount[playerId] ?? 0) + 1;
  });
  on('playerJoin', ({ player }) => log(`+ ${player.name} joined as #${player.id}${player.isBot ? ' (bot)' : ''}`, 'good'));
  on('playerLeave', ({ player, reason }) => {
    log(`- ${player.name} #${player.id} left (${reason})`);
    remotes.delete(player.id);
    delete net.stateCount[player.id];
  });
  on('playerUpdate', ({ player, patch }) => log(`~ #${player.id} ${JSON.stringify(patch)}`));
  on('room', ({ patch, full }) => log(`room ${full ? 'resync' : 'patch'} ${JSON.stringify(patch)}`));
  on('welcome', ({ extra, rejoin }) => log(`welcome${rejoin ? ' (rejoin)' : ''} ${JSON.stringify(extra)}`, 'good'));
  on('hostLost', ({ reason }) => {
    net.hostLost.push(reason);
    log(`host lost (${reason}); recovering…`, 'warn');
  });
  on('becameHost', ({ idMap, previous }) => {
    net.becameHost.push(pairs(idMap));
    log(`this tab is now the host (was ${previous.length} players)`, 'good');
  });
  on('rejoined', ({ idMap }) => {
    net.rejoined.push(pairs(idMap));
    log(`rejoined the new host; id map ${JSON.stringify(pairs(idMap))}`, 'good');
    // Ids normally survive a migration, but honour the map if one changed.
    for (const [from, to] of idMap) {
      if (from === to) continue;
      const r = remotes.get(from);
      if (r) {
        remotes.delete(from);
        remotes.set(to, r);
      }
    }
  });
  on('closed', ({ code, text }) => {
    net.closed.push(code);
    log(`closed: ${code} — ${text}`, 'bad');
  });
  on('warning', ({ text }) => {
    net.warnings.push(text);
    log(`warning: ${text}`, 'warn');
  });
};

const nameOf = (id: number): string => net.session?.players.get(id)?.name ?? `#${id}`;

// ---------------------------------------------------------------------------------------------------------
// Frame loop: input -> setState -> tick -> sample remotes -> draw.
// ---------------------------------------------------------------------------------------------------------

let lastFrame = performance.now();
let botPhase = 0;

const frame = (draw: boolean): void => {
  const t = performance.now();
  const dt = Math.min(0.1, (t - lastFrame) / 1000);
  lastFrame = t;
  const s = net.session;
  if (!s || s.status === 'closed') {
    if (draw) render();
    return;
  }

  // Own dot.
  let dx = 0;
  let dy = 0;
  if (keys.has('ArrowLeft') || keys.has('KeyA')) dx -= 1;
  if (keys.has('ArrowRight') || keys.has('KeyD')) dx += 1;
  if (keys.has('ArrowUp') || keys.has('KeyW')) dy -= 1;
  if (keys.has('ArrowDown') || keys.has('KeyS')) dy += 1;
  if (net.auto) {
    // A circle whose phase depends on the player id, so every tab draws a different one.
    const a = s.now() * 1.3 + s.myId * 1.7;
    net.self.x = WORLD_W / 2 + Math.cos(a) * (90 + s.myId * 22);
    net.self.y = WORLD_H / 2 + Math.sin(a) * (60 + s.myId * 14);
  } else if (dx !== 0 || dy !== 0) {
    const l = Math.hypot(dx, dy);
    net.move((dx / l) * SPEED * dt, (dy / l) * SPEED * dt);
  }
  if (s.myId >= 0) s.setState(s.myId, encode(net.self));

  // The host simulates its bots.
  if (s.isHost) {
    botPhase += dt;
    for (const p of s.players.values()) {
      if (!p.isBot) continue;
      const a = botPhase * 0.9 + p.id;
      s.setState(p.id, encode({ x: WORLD_W / 2 + Math.cos(a) * 240, y: WORLD_H / 2 + Math.sin(a * 2) * 120 }));
    }
  }

  s.tick(dt);

  const now = s.now();
  for (const [id, r] of remotes) {
    if (!s.players.has(id)) continue;
    r.buffer.sample(r.clock.advance(now, dt), lerpDot, r.shown);
  }
  if (draw) render();
};

const canvas = $<HTMLCanvasElement>('view');
const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;

const render = (): void => {
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.max(1, Math.round(rect.width * dpr));
  const h = Math.max(1, Math.round(rect.height * dpr));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const scale = Math.min(w / WORLD_W, h / WORLD_H);
  const ox = (w - WORLD_W * scale) / 2;
  const oy = (h - WORLD_H * scale) / 2;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.setTransform(scale, 0, 0, scale, ox, oy);
  ctx.strokeStyle = '#243140';
  ctx.lineWidth = 1;
  ctx.strokeRect(0.5, 0.5, WORLD_W - 1, WORLD_H - 1);
  ctx.font = '11px ui-monospace, monospace';
  ctx.textAlign = 'center';

  const s = net.session;
  if (!s) return;
  for (const p of s.players.values()) {
    const color = COLORS[p.id % COLORS.length];
    if (p.id === s.myId) {
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(net.self.x, net.self.y, 11, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.fillText(`${p.name} (you)`, net.self.x, net.self.y - 17);
      continue;
    }
    const r = remotes.get(p.id);
    if (!r || r.samples === 0) continue;
    ctx.globalAlpha = r.buffer.lastMode === 'held' ? 0.55 : 1;
    ctx.fillStyle = color;
    ctx.beginPath();
    if (p.isBot) ctx.rect(r.shown.x - 8, r.shown.y - 8, 16, 16);
    else ctx.arc(r.shown.x, r.shown.y, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.fillText(p.name, r.shown.x, r.shown.y - 15);
  }
};

let lastPanel = 0;
const refreshPanel = (): void => {
  const t = performance.now();
  if (t - lastPanel < 250) return;
  lastPanel = t;
  const s = net.session;
  const status = $('status');
  const label = net.error ? `failed: ${net.error.code}` : s ? s.status : 'connecting';
  status.className = `pill ${s?.status ?? 'connecting'}`;
  (status.querySelector('b') as HTMLElement).textContent = label;
  if (!s) return;
  $('rtt').textContent = s.isHost ? 'host' : `${s.rtt.toFixed(0)} ms`;
  $('clock').textContent = `${s.now().toFixed(2)} s`;
  const rows: string[] = [];
  for (const p of [...s.players.values()].sort((a, b) => a.id - b.id)) {
    const tagsHtml = [p.id === s.hostId ? 'host' : '', p.id === s.myId ? 'you' : '', p.isBot ? 'bot' : ''].filter(Boolean).join(' · ');
    const action = s.isHost && p.id !== s.myId ? `<button data-kick="${p.id}">${p.isBot ? 'Remove' : 'Kick'}</button>` : '';
    rows.push(
      `<tr><td>${p.id}</td><td><span class="dot" style="background:${COLORS[p.id % COLORS.length]}"></span>${escapeHtml(p.name)}<span class="tag">${tagsHtml}</span></td><td>${p.team}</td><td class="num">${p.isBot || p.id === s.hostId ? '–' : `${p.ping} ms`}</td><td>${action}</td></tr>`,
    );
  }
  $('roster').innerHTML = rows.join('');
  $<HTMLButtonElement>('addbot').disabled = !s.isHost;
  const st = s.stats;
  const remote = [...remotes.entries()]
    .filter(([id]) => s.players.has(id))
    .map(([id, r]) => `#${id} ${(r.clock.delay * 1000).toFixed(0)}ms ${r.buffer.lastMode}`)
    .join('  ');
  $('stats').textContent = `reliable ${st.relIn} in / ${st.relOut} out · unreliable ${st.unrelIn} in / ${st.unrelOut} out · dropped ${st.dropped} · playback delay: ${remote || '–'}`;
};

const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const loop = (): void => {
  frame(true);
  refreshPanel();
  requestAnimationFrame(loop);
};

// ---------------------------------------------------------------------------------------------------------
// Start-up and controls.
// ---------------------------------------------------------------------------------------------------------

const start = async (): Promise<void> => {
  const params = netParams();
  $('kind').textContent = params.kind;
  const me = { name: myName, fighter: 'dot' };
  try {
    let session: Session;
    if (query.get('quick') === '1') {
      log('quick play: looking for a public room…');
      session = await quickPlay(me);
    } else {
      const room = roomFromUrl() ?? makeRoomCode();
      log(`connecting to room ${room} as ${myName} over ${params.kind}…`);
      session = await Session.hostOrJoin(room, me, createTransport());
    }
    net.session = session;
    wire(session);
    net.self = { x: 120 + ((session.myId * 97) % 400), y: 80 + ((session.myId * 61) % 200) };
    $('room').textContent = session.room;
    $<HTMLInputElement>('link').value = urlForRoom(session.room);
    if (session.isHost) {
      session.patchRoom({ createdBy: myName, mode: 'demo' });
      session.welcomeProvider = () => ({ note: `welcome from ${myName}`, at: Number(session.now().toFixed(3)) });
    }
    log(session.isHost ? `hosting room ${session.room} as #${session.myId}` : `joined room ${session.room} as #${session.myId}`, 'good');
    net.ready = true;
  } catch (e) {
    const err = e instanceof NetError ? e : new NetError('closed', e instanceof Error ? e.message : String(e));
    net.error = { code: err.code, text: err.message };
    log(`could not connect: ${err.code} — ${err.message}`, 'bad');
  }
};

window.addEventListener('keydown', (e) => {
  if (e.code.startsWith('Arrow')) e.preventDefault();
  keys.add(e.code);
});
window.addEventListener('keyup', (e) => keys.delete(e.code));
window.addEventListener('blur', () => keys.clear());

$('copy').addEventListener('click', () => {
  const input = $<HTMLInputElement>('link');
  input.select();
  void navigator.clipboard?.writeText(input.value).then(
    () => log('link copied'),
    () => log('copy failed; select the link and copy it by hand', 'warn'),
  );
});
$('addbot').addEventListener('click', () => {
  const s = net.session;
  if (!s) return;
  const id = s.addBot({ name: `Bot ${s.players.size}`, fighter: 'square', team: 1 });
  if (id < 0) log('could not add a bot', 'warn');
});
let helloCount = 0;
$('hello').addEventListener('click', () => net.session?.send({ t: 'hello', n: ++helloCount, text: `hi from ${myName}` }, 'all'));
$('tohost').addEventListener('click', () => net.session?.send({ t: 'to-host', n: ++helloCount }, 'host'));
$('auto').addEventListener('click', () => {
  net.auto = !net.auto;
  log(`autopilot ${net.auto ? 'on' : 'off'}`);
});
$('leave').addEventListener('click', () => net.session?.leave());
$('roster').addEventListener('click', (e) => {
  const id = (e.target as HTMLElement).dataset?.kick;
  if (id !== undefined) net.session?.kick(Number(id));
});

// rAF stops in a hidden tab; keep producing state from the background ticker so others still see this dot move.
startBackgroundTicker(() => {
  if (document.hidden) frame(false);
}, 33);

requestAnimationFrame(loop);
void start();
