// Multiplayer harness: drives several copies of dev/net.html in one headless browser and checks that the
// networking layer really works between them.
//
//   node tools/mp.mjs                      BroadcastChannel run, then the real PeerJS/WebRTC run, then peerjs facts
//   node tools/mp.mjs --mode bc            only the BroadcastChannel run (no network needed)
//   node tools/mp.mjs --mode peerjs        only the real run against the PeerJS broker
//   node tools/mp.mjs --mode facts         only the checks of how the installed peerjs behaves
//   node tools/mp.mjs --mode bc-freeze     only the frozen-host run (also peerjs-freeze; --no-freeze skips them)
//
// Options: --n 3 (pages)  --base http://127.0.0.1:5207  --room CODE  --ice none|stun|default  --broker host:port
//          --freeze MS (frozen-host runs)  --lag MS (BroadcastChannel only)  --shots (save shots/mp-<mode>-<i>.png)  --verbose (page consoles)
//
// Needs the dev server:  npx vite --port 5207 --strictPort
// Exit code 0 only when every check of every requested run passed.

import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf('--' + name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : def;
};
const flag = (name) => args.includes('--' + name);

const N = Math.max(2, Math.min(8, Number(opt('n', 3)) || 3));
const BASE = String(opt('base', 'http://127.0.0.1:5207')).replace(/\/$/, '');
const MODE = String(opt('mode', 'all'));
const ICE = String(opt('ice', 'none'));
const BROKER = opt('broker', '');
const LAG = opt('lag', '');
const SHOTS = flag('shots');
const VERBOSE = flag('verbose');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const randomCode = () => {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 5; i++) s += alphabet[Math.floor(Math.random() * alphabet.length)];
  return s;
};

const results = [];
let section = '';
const check = (name, ok, detail = '') => {
  results.push({ section, name, ok: !!ok });
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
  return !!ok;
};
const note = (text) => console.log(`        ${text}`);

/** Poll `fn` until it returns something truthy; returns that value, or null on timeout. */
const waitFor = async (fn, timeout, interval = 100) => {
  const t0 = Date.now();
  for (;;) {
    let v = null;
    try {
      v = await fn();
    } catch {
      v = null;
    }
    if (v) return v;
    if (Date.now() - t0 > timeout) return null;
    await sleep(interval);
  }
};

const launch = () =>
  chromium.launch({
    args: [
      // Let two pages of one browser reach each other without STUN: allow loopback candidates and
      // real (not mDNS-obfuscated) local addresses.
      '--allow-loopback-in-peer-connection',
      '--disable-features=WebRtcHideLocalIpsWithMdns',
      // Hidden pages must keep their timers, exactly like a visible game tab would.
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
    ],
  });

const openPage = async (context, url, label, logs) => {
  const page = await context.newPage();
  page.on('console', (m) => {
    const line = `[${label}] [${m.type()}] ${m.text()}`;
    logs.push(line);
    if (VERBOSE) console.log(line);
  });
  page.on('pageerror', (e) => {
    const line = `[${label}] [pageerror] ${e.message}`;
    logs.push(line);
    console.log(line);
  });
  await page.goto(url, { waitUntil: 'load' });
  return page;
};

const summary = (page) => page.evaluate(() => window.__net.summary());
const roster = (page) => page.evaluate(() => window.__net.roster());
const mpEvents = (page) => page.evaluate(() => window.__net.events.filter((e) => e.t === 'mp').map((e) => `${e.from}>${e.to}:${e.n}`));
const send = (page, ev, target) => page.evaluate(([e, t]) => window.__net.send(e, t), [ev, target]);

// -----------------------------------------------------------------------------------------------------------
// One full scenario over a given transport.
// -----------------------------------------------------------------------------------------------------------

const scenario = async (kind) => {
  const real = kind === 'peerjs';
  section = real ? 'peerjs' : 'bc';
  const room = String(opt('room', real ? randomCode() : 'TEST1')).toUpperCase();
  const extra = real ? `&ice=${encodeURIComponent(ICE)}${BROKER ? `&broker=${encodeURIComponent(BROKER)}` : ''}` : LAG ? `&lag=${encodeURIComponent(LAG)}` : '';
  const url = (i) => `${BASE}/dev/net.html?net=${real ? 'peerjs' : 'bc'}&room=${room}&name=P${i}&auto=1${extra}`;
  const connectTimeout = real ? 45000 : 8000;

  console.log(`\n=== ${real ? 'REAL PeerJS / WebRTC' : 'BroadcastChannel'} run: ${N} pages, room ${room} ===`);
  console.log(`    ${url(0)}`);

  const browser = await launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const logs = [];
  const pages = [];
  try {
    // --- 1. Everyone gets in ------------------------------------------------------------------------------
    for (let i = 0; i < N; i++) {
      const t0 = Date.now();
      const page = await openPage(context, url(i), `P${i}`, logs);
      pages.push(page);
      const state = await waitFor(() => page.evaluate(() => (window.__net && (window.__net.ready || window.__net.error) ? window.__net.summary() : null)), connectTimeout);
      if (!state || state.error) {
        check(`page P${i} connects`, false, state ? `${state.error.code}: ${state.error.text}` : `no result after ${connectTimeout} ms`);
        return;
      }
      check(`page P${i} connects`, true, `${state.isHost ? 'host' : 'client'} id ${state.myId} after ${Date.now() - t0} ms`);
    }

    const allSee = await waitFor(async () => (await Promise.all(pages.map(summary))).every((s) => s.players === N), 10000);
    const sums = await Promise.all(pages.map(summary));
    check(`every page sees ${N} players`, !!allSee, sums.map((s) => s.players).join(', '));
    check('exactly one host, and it is the first page', sums.filter((s) => s.isHost).length === 1 && sums[0].isHost);
    const ids = sums.map((s) => s.myId);
    check('player ids are unique small integers', new Set(ids).size === N && ids.every((id) => Number.isInteger(id) && id >= 0 && id < 32), ids.join(', '));
    const rosters = await Promise.all(pages.map(roster));
    const flat = (r) => JSON.stringify(r.map((p) => [p.id, p.name, p.fighter, p.team, p.isBot, p.joinOrder, p.clientKey]));
    check('rosters are identical on every page', rosters.every((r) => flat(r) === flat(rosters[0])), rosters[0].map((p) => `${p.id}:${p.name}`).join(' '));
    check('every page agrees who the host is', sums.every((s) => s.hostId === sums[0].myId));
    check('room state reached every page', sums.every((s) => s.roomState && s.roomState.mode === 'demo' && s.roomState.createdBy === 'P0'), JSON.stringify(sums[N - 1].roomState));

    // --- 2. Events route by target ------------------------------------------------------------------------
    const hostId = ids[0];
    const a = 1; // a client page
    const b = N > 2 ? 2 : 0; // another page (the host when there are only two)
    await send(pages[a], { t: 'mp', n: 'c-all' }, 'all');
    await send(pages[a], { t: 'mp', n: 'c-host' }, 'host');
    await send(pages[a], { t: 'mp', n: 'c-one' }, ids[b]);
    await send(pages[0], { t: 'mp', n: 'h-all' }, 'all');
    await send(pages[0], { t: 'mp', n: 'h-one' }, ids[a]);
    await send(pages[0], { t: 'mp', n: 'h-host' }, 'host');
    const expected = pages.map((_, i) => {
      const want = [];
      if (i !== a) want.push(`${ids[a]}>all:c-all`);
      if (i === 0) want.push(`${ids[a]}>host:c-host`);
      if (i === b) want.push(`${ids[a]}>${ids[b]}:c-one`);
      if (i !== 0) want.push(`${hostId}>all:h-all`);
      if (i === a) want.push(`${hostId}>${ids[a]}:h-one`);
      if (i === 0) want.push(`${hostId}>host:h-host`);
      return want.sort();
    });
    const routed = await waitFor(async () => {
      const got = await Promise.all(pages.map(mpEvents));
      return got.every((g, i) => JSON.stringify([...g].sort()) === JSON.stringify(expected[i]));
    }, 5000);
    await sleep(300); // anything misrouted would have arrived by now
    const got = await Promise.all(pages.map(mpEvents));
    check(
      "events reach exactly the right pages for 'all', 'host' and a player id, stamped with the sender",
      !!routed && got.every((g, i) => JSON.stringify([...g].sort()) === JSON.stringify(expected[i])),
      got.map((g, i) => `P${i}: ${g.length}/${expected[i].length}`).join('  '),
    );

    // --- 3. Relayed events keep their order ---------------------------------------------------------------
    const COUNT = 200;
    await pages[a].evaluate((count) => {
      for (let i = 0; i < count; i++) window.__net.send({ t: 'seq', n: i }, 'all');
    }, COUNT);
    const seqOf = (page) => page.evaluate((from) => window.__net.events.filter((e) => e.t === 'seq' && e.from === from).map((e) => e.n), ids[a]);
    const others = pages.filter((_, i) => i !== a);
    await waitFor(async () => (await Promise.all(others.map(seqOf))).every((s) => s.length >= COUNT), 8000);
    const seqs = await Promise.all(others.map(seqOf));
    check(
      `${COUNT} relayed events arrive complete and in order`,
      seqs.every((s) => s.length === COUNT && s.every((n, i) => n === i)),
      seqs.map((s) => s.length).join(', '),
    );

    // --- 4. State flows at about 30 Hz and carries the right data -----------------------------------------
    const counts0 = await Promise.all(pages.map((p) => p.evaluate(() => ({ ...window.__net.stateCount }))));
    await sleep(2000);
    const counts1 = await Promise.all(pages.map((p) => p.evaluate(() => ({ ...window.__net.stateCount }))));
    const rates = [];
    let rateOk = true;
    for (let i = 0; i < N; i++) {
      for (let j = 0; j < N; j++) {
        if (i === j) continue;
        const rate = ((counts1[i][ids[j]] ?? 0) - (counts0[i][ids[j]] ?? 0)) / 2;
        rates.push(rate);
        if (rate < 20 || rate > 36) rateOk = false;
      }
      if (counts1[i][ids[i]] !== undefined) rateOk = false; // never your own state back
    }
    check('every page receives every other player\'s state at about 30 Hz (and never its own)', rateOk, `${Math.min(...rates).toFixed(1)}–${Math.max(...rates).toFixed(1)} per second`);

    // Autopilot draws an ellipse that depends only on the player id, so a replicated position is correct
    // exactly when it lies on that player's ellipse.
    const positions = await Promise.all(pages.map((p) => p.evaluate(() => window.__net.positions())));
    let worst = 0;
    let seen = 0;
    for (let i = 0; i < N; i++) {
      for (let j = 0; j < N; j++) {
        if (i === j) continue;
        const pos = positions[i][ids[j]];
        if (!pos) {
          worst = Infinity;
          continue;
        }
        seen++;
        const rx = 90 + ids[j] * 22;
        const ry = 60 + ids[j] * 14;
        const r = Math.hypot((pos.x - 320) / rx, (pos.y - 180) / ry);
        worst = Math.max(worst, Math.abs(r - 1));
      }
    }
    check('replicated positions are the ones the owners produced (interpolated)', seen === N * (N - 1) && worst < 0.03, `worst radial error ${(worst * 100).toFixed(2)} %`);

    // --- 5. One shared clock ------------------------------------------------------------------------------
    // All pages live on one machine, so (session clock − wall clock) must be the same number everywhere.
    await sleep(real ? 1500 : 500);
    const skew = await Promise.all(pages.map((p) => p.evaluate(() => window.__net.session.now() * 1000 - (performance.timeOrigin + performance.now()))));
    const spread = Math.max(...skew) - Math.min(...skew);
    check('session clocks agree across pages', spread < 12, `spread ${spread.toFixed(2)} ms`);
    const rtts = await Promise.all(pages.map((p) => p.evaluate(() => window.__net.session.rtt)));
    note(`round trip to host per page: ${rtts.map((r) => `${r.toFixed(1)} ms`).join(', ')}`);
    const pingsShown = await waitFor(async () => {
      const r = await roster(pages[N - 1]);
      return r.filter((p) => !p.isBot && p.id !== hostId).every((p) => p.ping > 0 || !real) ? r : null;
    }, 4000);
    check('host-measured pings are published in the roster', !!pingsShown, pingsShown ? pingsShown.map((p) => `${p.name}=${p.ping}`).join(' ') : 'missing');

    // --- 6. Evidence about the transport itself -----------------------------------------------------------
    if (real) await evidence(pages, ids);

    // --- 7. Bots and a late change ------------------------------------------------------------------------
    const botId = await pages[0].evaluate(() => window.__net.session.addBot({ name: 'Bot', fighter: 'square', team: 1 }));
    const botSeen = await waitFor(async () => (await Promise.all(pages.map(summary))).every((s) => s.players === N + 1), 4000);
    check('a host bot appears on every page', !!botSeen && botId >= 0, `bot id ${botId}`);
    await sleep(700);
    const botStates = await Promise.all(pages.slice(1).map((p) => p.evaluate((id) => window.__net.stateCount[id] ?? 0, botId)));
    check('the bot\'s state is replicated to the clients', botStates.every((c) => c > 10), botStates.join(', '));

    if (SHOTS) for (let i = 0; i < pages.length; i++) await pages[i].screenshot({ path: `shots/mp-${section}-${i}.png` });

    // --- 8. The host page closes --------------------------------------------------------------------------
    await hostLoss(pages, ids, botId, 'the host page is closed', async () => pages[0].close(), real);

    // --- 9. And again, by navigating away -----------------------------------------------------------------
    if (pages.length >= 3) {
      const hostIndex = (await Promise.all(pages.slice(1).map(summary))).findIndex((s) => s.isHost) + 1;
      const rest = [pages[hostIndex], ...pages.filter((_, i) => i !== 0 && i !== hostIndex)];
      const restIds = [ids[hostIndex], ...ids.filter((_, i) => i !== 0 && i !== hostIndex)];
      await hostLoss(rest, restIds, botId, 'the new host navigates away', async () => rest[0].goto('about:blank'), real);
    }

    const errors = logs.filter((l) => l.includes('[pageerror]') || l.includes('[error]'));
    check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  } finally {
    await browser.close();
  }
};

/**
 * The host's page freezes for a while (a suspended tab, a laptop lid). To everyone else it has vanished, yet
 * its tab and its claim on the room id are still there. The others must carry on under a new host, and the
 * old one, once it wakes, must notice and join them instead of running a second copy of the room.
 */
const freezeScenario = async (kind, freezeMs) => {
  const real = kind === 'peerjs';
  section = `${real ? 'peerjs' : 'bc'}-freeze`;
  const room = real ? randomCode() : `TEST${Math.floor(Math.random() * 90 + 10)}`;
  const extra = real ? `&ice=${encodeURIComponent(ICE)}${BROKER ? `&broker=${encodeURIComponent(BROKER)}` : ''}` : LAG ? `&lag=${encodeURIComponent(LAG)}` : '';
  const url = (i) => `${BASE}/dev/net.html?net=${real ? 'peerjs' : 'bc'}&room=${room}&name=P${i}&auto=1${extra}`;
  const label = `host frozen ${freezeMs} ms`;
  console.log(`\n=== ${real ? 'REAL PeerJS / WebRTC' : 'BroadcastChannel'} frozen-host run (${freezeMs} ms): ${N} pages, room ${room} ===`);

  const browser = await launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const logs = [];
  const pages = [];
  try {
    for (let i = 0; i < N; i++) {
      const page = await openPage(context, url(i), `P${i}`, logs);
      pages.push(page);
      const state = await waitFor(() => page.evaluate(() => (window.__net && (window.__net.ready || window.__net.error) ? window.__net.summary() : null)), real ? 45000 : 8000);
      if (!state || state.error) {
        check(`${label}: page P${i} connects`, false, state ? `${state.error.code}: ${state.error.text}` : 'no result');
        return;
      }
    }
    const allSee = await waitFor(async () => (await Promise.all(pages.map(summary))).every((s) => s.players === N), 10000);
    check(`${label}: ${N} pages are in one room`, !!allSee);
    if (!allSee) return;
    const idsBefore = (await Promise.all(pages.map(summary))).map((s) => s.myId);
    await sleep(1500);

    const t0 = Date.now();
    await pages[0]
      .evaluate((ms) => {
        const end = Date.now() + ms;
        while (Date.now() < end) {
          // busy: nothing on this page runs, not even its timers
        }
        return true;
      }, freezeMs)
      .catch(() => false);
    const during = await Promise.all(pages.slice(1).map(summary));
    note(`at thaw the others were: ${during.map((x) => `${x.status}${x.isHost ? '(host)' : ''}`).join(', ')}`);

    // Whatever happened in between, it has to end as ONE room with ONE host and everybody in it.
    const merged = await waitFor(
      async () => {
        const s = await Promise.all(pages.map(summary));
        const lost = await Promise.all(pages.slice(1).map((p) => p.evaluate(() => window.__net.hostLost.length)));
        return lost.every((n) => n > 0) && s.filter((x) => x.isHost).length === 1 && s.every((x) => (x.status === 'host' || x.status === 'client') && x.players === N) ? s : null;
      },
      real ? 80000 : 30000,
      200,
    );
    const now = await Promise.all(pages.map(summary));
    if (!check(`${label}: ends as one room with one host and everyone present`, !!merged, merged ? `${Date.now() - t0} ms after the freeze began` : now.map((x) => `${x.status}${x.isHost ? '(host)' : ''}/${x.players}`).join('  '))) return;
    await sleep(1200); // a second host would show up here as a roster that falls apart again
    const settled = await Promise.all(pages.map(summary));
    check(`${label}: and stays that way`, settled.filter((x) => x.isHost).length === 1 && settled.every((x) => x.players === N));

    const marks = await Promise.all(pages.map((p) => p.evaluate(() => ({ lost: window.__net.hostLost.slice(), became: window.__net.becameHost.length, rejoined: window.__net.rejoined.slice(), closed: window.__net.closed.slice() }))));
    const hostIndex = settled.findIndex((x) => x.isHost);
    const ids = settled.map((x) => x.myId);
    if (hostIndex === 0) {
      note('outcome: the old host thawed in time and the others came back to it');
      check(`${label}: the old host never left its role and kept everyone's seat`, marks[0].lost.length === 0 && marks[0].became === 0 && JSON.stringify(ids) === JSON.stringify(idsBefore), `ids ${ids.join(', ')}`);
      check(`${label}: every client reported 'rejoined'`, marks.slice(1).every((m) => m.rejoined.length === 1 && m.closed.length === 0));
    } else {
      note(`outcome: P${hostIndex} took over; the old host stepped down and rejoined as a client`);
      check(`${label}: the old host saw 'hostLost' then 'rejoined', and was never closed`, marks[0].lost.length === 1 && marks[0].rejoined.length === 1 && marks[0].became === 0 && marks[0].closed.length === 0, JSON.stringify(marks[0]));
      check(`${label}: the survivors kept their ids`, JSON.stringify(ids.slice(1)) === JSON.stringify(idsBefore.slice(1)), `ids ${ids.join(', ')}`);
    }
    check(`${label}: everyone agrees on the host`, settled.every((x) => x.hostId === settled[hostIndex].myId));
    check(`${label}: player ids are unique`, new Set(ids).size === N, ids.join(', '));
    const rosters = await Promise.all(pages.map(roster));
    const flat = (r) => JSON.stringify(r.map((p) => [p.id, p.name, p.isBot, p.clientKey]));
    check(`${label}: rosters are identical on every page`, rosters.every((r) => flat(r) === flat(rosters[0])), rosters[0].map((p) => `${p.id}:${p.name}`).join(' '));

    const tag = `thaw-${Date.now() % 100000}`;
    await send(pages[0], { t: 'mp', n: tag }, 'all');
    const routed = await waitFor(async () => (await Promise.all(pages.slice(1).map(mpEvents))).every((g) => g.includes(`${ids[0]}>all:${tag}`)), 5000);
    check(`${label}: events from the old host reach everyone`, !!routed);
    const c0 = await Promise.all(pages.map((p) => p.evaluate(() => ({ ...window.__net.stateCount }))));
    await sleep(1500);
    const c1 = await Promise.all(pages.map((p) => p.evaluate(() => ({ ...window.__net.stateCount }))));
    const rates = [];
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) if (i !== j) rates.push(((c1[i][ids[j]] ?? 0) - (c0[i][ids[j]] ?? 0)) / 1.5);
    check(`${label}: state flows between all pages again`, rates.every((r) => r > 18), `${Math.min(...rates).toFixed(1)}–${Math.max(...rates).toFixed(1)} per second`);
    if (real) await evidence(pages, ids);
    const errors = logs.filter((l) => l.includes('[pageerror]') || l.includes('[error]'));
    check(`${label}: no page errors`, errors.length === 0, errors.slice(0, 3).join(' | '));
  } finally {
    await browser.close();
  }
};

/** Remove pages[0] (the host) with `act` and check the rest recover into one working session. */
const hostLoss = async (pages, ids, botId, label, act, real) => {
  const survivors = pages.slice(1);
  const survivorIds = ids.slice(1);
  const before = await Promise.all(survivors.map((p) => p.evaluate(() => ({ lost: window.__net.hostLost.length, became: window.__net.becameHost.length, rejoined: window.__net.rejoined.length }))));
  const t0 = Date.now();
  await act();
  const want = survivors.length + 1; // the survivors plus the bot
  const recovered = await waitFor(
    async () => {
      const s = await Promise.all(survivors.map(summary));
      const lost = await Promise.all(survivors.map((p) => p.evaluate(() => window.__net.hostLost.length)));
      return s.every((x, i) => lost[i] > before[i].lost && (x.status === 'host' || x.status === 'client') && x.players === want) && s.filter((x) => x.isHost).length === 1 ? s : null;
    },
    real ? 60000 : 30000,
    150,
  );
  const took = Date.now() - t0;
  if (!check(`${label}: the others recover into one session`, !!recovered, recovered ? `${took} ms` : (await Promise.all(survivors.map(summary))).map((s) => `${s.status}/${s.players}`).join(' '))) return;

  const after = await Promise.all(
    survivors.map((p) =>
      p.evaluate(() => ({
        lost: window.__net.hostLost.slice(),
        became: window.__net.becameHost.slice(),
        rejoined: window.__net.rejoined.slice(),
        closed: window.__net.closed.slice(),
      })),
    ),
  );
  note(`host loss seen as: ${after.map((x) => x.lost[x.lost.length - 1]).join(', ')}`);
  const newHost = recovered.findIndex((s) => s.isHost);
  check(`${label}: the new host is the survivor that joined first`, newHost === 0, `P-index ${newHost}, id ${recovered[newHost].myId}`);
  check(
    `${label}: exactly one 'becameHost', and 'rejoined' on every other survivor`,
    after.every((x, i) => (i === newHost ? x.became.length === before[i].became + 1 && x.rejoined.length === before[i].rejoined : x.became.length === before[i].became && x.rejoined.length === before[i].rejoined + 1)),
  );
  check(`${label}: nobody was closed`, after.every((x) => x.closed.length === 0));
  check(`${label}: everyone kept their player id`, recovered.every((s, i) => s.myId === survivorIds[i]), recovered.map((s) => s.myId).join(', '));
  const wantMap = JSON.stringify([...survivorIds, botId].sort((x, y) => x - y).map((id) => [id, id]));
  const maps = after.map((x, i) => JSON.stringify(i === newHost ? x.became[x.became.length - 1] : x.rejoined[x.rejoined.length - 1]));
  check(`${label}: the id map covers every survivor and the bot, and not the old host`, maps.every((m) => m === wantMap), maps[maps.length - 1]);
  check(`${label}: everyone agrees on the new host`, recovered.every((s) => s.hostId === recovered[newHost].myId));
  check(`${label}: room state survived`, recovered.every((s) => s.roomState && s.roomState.mode === 'demo'));
  const rosters = await Promise.all(survivors.map(roster));
  const flat = (r) => JSON.stringify(r.map((p) => [p.id, p.name, p.isBot, p.clientKey]));
  check(`${label}: rosters match and still hold the bot`, rosters.every((r) => flat(r) === flat(rosters[0]) && r.some((p) => p.id === botId && p.isBot)), rosters[0].map((p) => `${p.id}:${p.name}`).join(' '));

  // The recovered session must actually carry traffic.
  const tag = `after-${Date.now() % 100000}`;
  const sender = survivors.length > 1 ? 1 : 0;
  await send(survivors[sender], { t: 'mp', n: tag }, 'all');
  await send(survivors[sender], { t: 'mp', n: `${tag}-host` }, 'host');
  const routed = await waitFor(async () => {
    const got = await Promise.all(survivors.map(mpEvents));
    return got.every((g, i) => (i === sender ? true : g.includes(`${survivorIds[sender]}>all:${tag}`))) && got[newHost].includes(`${survivorIds[sender]}>host:${tag}-host`);
  }, 5000);
  check(`${label}: events route through the new host`, !!routed);
  const c0 = await Promise.all(survivors.map((p) => p.evaluate(() => ({ ...window.__net.stateCount }))));
  await sleep(1500);
  const c1 = await Promise.all(survivors.map((p) => p.evaluate(() => ({ ...window.__net.stateCount }))));
  let ok = true;
  const rates = [];
  for (let i = 0; i < survivors.length; i++) {
    const sources = [...survivorIds.filter((_, j) => j !== i), ...(i === newHost ? [] : [botId])];
    for (const id of sources) {
      const rate = ((c1[i][id] ?? 0) - (c0[i][id] ?? 0)) / 1.5;
      rates.push(rate);
      if (rate < 18) ok = false;
    }
  }
  check(`${label}: state flows again, including the adopted bot`, ok, rates.length ? `${Math.min(...rates).toFixed(1)}–${Math.max(...rates).toFixed(1)} per second` : 'one page left');
  if (real) await evidence(survivors, survivorIds);
  if (SHOTS) for (let i = 0; i < survivors.length; i++) await survivors[i].screenshot({ path: `shots/mp-${section}-after-${survivorIds[i]}.png` });
};

/** Print and check what the browser itself says about the WebRTC connections. */
const evidence = async (pages, ids) => {
  const infos = await Promise.all(pages.map((p) => p.evaluate(() => window.__net.debug())));
  let links = 0;
  let connected = 0;
  let unreliable = 0;
  let reliable = 0;
  for (let i = 0; i < infos.length; i++) {
    const info = infos[i];
    if (!info) continue;
    note(`P(id ${ids[i]}) ${info.role} peer "${info.peerId}" broker ${info.brokerConnected ? 'connected' : 'DISCONNECTED'} iceServers ${JSON.stringify(info.iceServers)}`);
    for (const l of info.links) {
      links++;
      if (l.ice === 'connected' || l.ice === 'completed') connected++;
      if (l.state && l.state.state === 'open' && l.state.ordered === false && l.state.maxRetransmits === 0) unreliable++;
      if (l.reliable && l.reliable.state === 'open' && l.reliable.ordered === true && l.reliable.maxRetransmits === null) reliable++;
      note(`   link ${l.conn} -> ${l.remote}: ice=${l.ice} pair=${l.pair ? `${l.pair.local} <-> ${l.pair.remote} rtt=${l.pair.rttMs}ms sent=${l.pair.bytesSent}B recv=${l.pair.bytesReceived}B` : 'n/a'}`);
      note(`      reliable channel ${JSON.stringify(l.reliable)}`);
      note(`      state channel    ${JSON.stringify(l.state)}`);
    }
  }
  const want = (pages.length - 1) * 2; // each client<->host link is reported from both ends
  check('WebRTC: every host<->client link has a connected ICE transport', links === want && connected === links, `${connected}/${links} links connected (expected ${want})`);
  check('WebRTC: reliable channel is ordered with unlimited retransmits', reliable === links, `${reliable}/${links}`);
  check('WebRTC: state channel is unordered with maxRetransmits 0 and open', unreliable === links, `${unreliable}/${links}`);
};

// -----------------------------------------------------------------------------------------------------------
// How the installed peerjs behaves (the assumptions the transport is built on).
// -----------------------------------------------------------------------------------------------------------

const facts = async () => {
  section = 'facts';
  console.log('\n=== peerjs facts, measured in the browser against the broker ===');
  const browser = await launch();
  const context = await browser.newContext();
  const logs = [];
  try {
    const page = await openPage(context, `${BASE}/dev/net.html?net=bc&room=FACTS${Math.floor(Math.random() * 1e6)}&name=facts`, 'facts', logs);
    await waitFor(() => page.evaluate(() => !!window.__net), 5000);
    const brokerArg = BROKER || '';
    const out = await page.evaluate(
      async ([iceMode, broker]) => {
        const mod = await window.__net.loadPeerJs();
        const Peer = mod.Peer ?? mod.default;
        const res = { defaultConfig: mod.util?.defaultConfig ?? null, cloud: [mod.util?.CLOUD_HOST ?? null, mod.util?.CLOUD_PORT ?? null] };
        const options = { debug: 0 };
        if (iceMode === 'none') options.config = { iceServers: [] };
        if (broker) {
          const m = /^(?:(wss?|https?):\/\/)?([^:/]+)(?::(\d+))?(\/.*)?$/.exec(broker);
          if (m) {
            options.host = m[2];
            options.secure = m[1] === 'wss' || m[1] === 'https';
            options.port = m[3] ? Number(m[3]) : options.secure ? 443 : 9000;
            options.path = m[4] ?? '/';
          }
        }
        const rand = () => Math.random().toString(36).slice(2, 10);
        const open = (id) =>
          new Promise((resolve) => {
            const t0 = performance.now();
            const peer = new Peer(id, options);
            const timer = setTimeout(() => resolve({ peer, ok: false, error: 'timeout', ms: Math.round(performance.now() - t0) }), 15000);
            peer.on('open', () => {
              clearTimeout(timer);
              resolve({ peer, ok: true, ms: Math.round(performance.now() - t0) });
            });
            peer.on('error', (e) => {
              clearTimeout(timer);
              resolve({ peer, ok: false, error: e.type, ms: Math.round(performance.now() - t0), destroyed: peer.destroyed });
            });
          });

        // 1. Claiming ids.
        const idA = `ffa1facts-${rand()}`;
        const a = await open(idA);
        res.openA = { ok: a.ok, ms: a.ms, error: a.error ?? null };
        if (!a.ok) return res;
        const dup = await open(idA);
        res.duplicateId = { ok: dup.ok, error: dup.error ?? null, ms: dup.ms, destroyed: dup.destroyed ?? null };
        const b = await open(`ffa1facts-${rand()}`);
        res.openB = { ok: b.ok, ms: b.ms, error: b.error ?? null };

        // 2. An unknown serializer name.
        try {
          const c = a.peer.connect(b.peer.id, { serialization: 'none' });
          res.serializationNone = { threw: false, serialization: c?.serialization ?? null };
          c?.close();
        } catch (e) {
          res.serializationNone = { threw: true, error: `${e.name}: ${e.message}` };
        }

        // 3. What `reliable: false` and `reliable: true` actually create.
        const channelOf = (label, opts) =>
          new Promise((resolve) => {
            const t0 = performance.now();
            let conn;
            try {
              conn = a.peer.connect(b.peer.id, { label, ...opts });
            } catch (e) {
              resolve({ error: `${e.name}: ${e.message}` });
              return;
            }
            const dc = conn.dataChannel;
            const base = { hasPeerConnectionAtOnce: !!conn.peerConnection, serialization: conn.serialization, ordered: dc?.ordered ?? null, maxRetransmits: dc?.maxRetransmits ?? null, maxPacketLifeTime: dc?.maxPacketLifeTime ?? null };
            const timer = setTimeout(() => resolve({ ...base, opened: false, ice: conn.peerConnection?.iceConnectionState }), 12000);
            conn.on('open', () => {
              clearTimeout(timer);
              resolve({ ...base, opened: true, ms: Math.round(performance.now() - t0), binaryType: conn.dataChannel.binaryType, ice: conn.peerConnection.iceConnectionState, conn });
            });
          });
        const incoming = [];
        b.peer.on('connection', (c) => {
          const rec = { label: c.label, serialization: c.serialization, reliable: c.reliable, data: [] };
          incoming.push(rec);
          c.on('data', (d) => rec.data.push(typeof d === 'string' ? d : d instanceof ArrayBuffer ? `ArrayBuffer(${d.byteLength})` : Object.prototype.toString.call(d)));
        });
        const unrel = await channelOf('facts-unrel', { serialization: 'raw', reliable: false });
        const rel = await channelOf('facts-rel', { serialization: 'raw', reliable: true });
        // 4. Raw serialisation passes strings and ArrayBuffers through untouched.
        if (rel.opened) {
          rel.conn.send('hello');
          rel.conn.send(new Uint8Array([1, 2, 3, 4, 5]).buffer);
          await new Promise((r) => setTimeout(r, 600));
        }
        res.rawDelivery = incoming.find((r) => r.label === 'facts-rel') ?? null;
        // 5. A second, negotiated channel on the same RTCPeerConnection.
        if (rel.opened) {
          const pc = rel.conn.peerConnection;
          const dc = pc.createDataChannel('facts-state', { negotiated: true, id: 100, ordered: false, maxRetransmits: 0 });
          res.negotiated = { ordered: dc.ordered, maxRetransmits: dc.maxRetransmits, id: dc.id, state: dc.readyState };
        }
        delete unrel.conn;
        delete rel.conn;
        res.reliableFalse = unrel;
        res.reliableTrue = rel;

        // 6. Connecting to an id nobody holds.
        res.peerUnavailable = await new Promise((resolve) => {
          const t0 = performance.now();
          const timer = setTimeout(() => resolve({ error: null, ms: Math.round(performance.now() - t0), note: 'no error within 15 s' }), 15000);
          const onError = (e) => {
            if (e.type !== 'peer-unavailable') return;
            clearTimeout(timer);
            a.peer.off('error', onError);
            resolve({ error: e.type, ms: Math.round(performance.now() - t0), message: e.message, peerDestroyed: a.peer.destroyed, peerDisconnected: a.peer.disconnected });
          };
          a.peer.on('error', onError);
          a.peer.connect(`ffa1facts-nobody-${rand()}`, { serialization: 'raw', reliable: true });
        });

        // 7. Releasing an id: disconnect() frees it for someone else straight away.
        a.peer.disconnect();
        await new Promise((r) => setTimeout(r, 400));
        const again = await open(idA);
        res.reclaimAfterDisconnect = { ok: again.ok, error: again.error ?? null, ms: again.ms };
        again.peer.destroy();
        a.peer.destroy();
        b.peer.destroy();
        dup.peer.destroy();
        return res;
      },
      [ICE, brokerArg],
    );

    console.log(JSON.stringify(out, null, 2).replace(/^/gm, '    '));
    check('broker: a fresh id opens', out.openA?.ok === true, `${out.openA?.ms} ms`);
    if (!out.openA?.ok) return;
    check("broker: a second claim on a held id fails with 'unavailable-id'", out.duplicateId?.ok === false && out.duplicateId?.error === 'unavailable-id', `after ${out.duplicateId?.ms} ms, peer destroyed: ${out.duplicateId?.destroyed}`);
    check("peerjs: serialization 'none' is not a silent fallback (it throws)", out.serializationNone?.threw === true, out.serializationNone?.error ?? `created with ${out.serializationNone?.serialization}`);
    check('peerjs: reliable:false gives ordered=false but leaves retransmits on (maxRetransmits null)', out.reliableFalse?.ordered === false && out.reliableFalse?.maxRetransmits === null, JSON.stringify(out.reliableFalse));
    check('peerjs: reliable:true gives an ordered, fully reliable channel', out.reliableTrue?.ordered === true && out.reliableTrue?.maxRetransmits === null, JSON.stringify(out.reliableTrue));
    check('peerjs: the RTCPeerConnection exists as soon as connect() returns', out.reliableTrue?.hasPeerConnectionAtOnce === true);
    check('webrtc: a data connection between two peers in this browser opens', out.reliableTrue?.opened === true, `ice ${out.reliableTrue?.ice}, ${out.reliableTrue?.ms ?? '-'} ms`);
    check("peerjs: 'raw' delivers strings and ArrayBuffers untouched", JSON.stringify(out.rawDelivery?.data) === JSON.stringify(['hello', 'ArrayBuffer(5)']), JSON.stringify(out.rawDelivery));
    check('webrtc: a negotiated unordered, no-retransmit channel can be added to the same connection', out.negotiated?.ordered === false && out.negotiated?.maxRetransmits === 0 && out.negotiated?.id === 100, JSON.stringify(out.negotiated));
    check("broker: connecting to an unknown id reports 'peer-unavailable' without destroying the peer", out.peerUnavailable?.error === 'peer-unavailable' && out.peerUnavailable?.peerDestroyed === false, `after ${out.peerUnavailable?.ms} ms`);
    check('broker: disconnect() frees the id for the next claimant', out.reclaimAfterDisconnect?.ok === true, `${out.reclaimAfterDisconnect?.ms} ms`);
    const ice = out.defaultConfig?.iceServers ?? [];
    check('peerjs: default config ships a STUN and a TURN entry', ice.some((s) => JSON.stringify(s.urls).includes('stun:')) && ice.some((s) => JSON.stringify(s.urls).includes('turn:')), JSON.stringify(ice.map((s) => s.urls)));
  } finally {
    await browser.close();
  }
};

// -----------------------------------------------------------------------------------------------------------

const reachable = await fetch(`${BASE}/dev/net.html`).then(
  (r) => r.ok,
  () => false,
);
if (!reachable) {
  console.error(`Cannot load ${BASE}/dev/net.html — start the dev server first: npx vite --port 5207 --strictPort`);
  process.exit(2);
}

// A short freeze ends with the others returning to the old host; a long one with a new host and the old one
// stepping down. Over PeerJS the boundary is near 11 s (6 s of silence plus the 4.5 s answer timeout).
const freezeRuns = async (kind) => {
  const custom = opt('freeze', '');
  const list = custom ? [Number(custom)] : kind === 'peerjs' ? [9000, 14000] : [9000];
  for (const ms of list) await freezeScenario(kind, ms);
};

const runs = MODE === 'all' ? ['bc', 'peerjs', 'facts'] : MODE === 'both' ? ['bc', 'peerjs'] : [MODE];
const steps = [];
for (const run of runs) {
  if (run === 'bc' || run === 'peerjs') {
    steps.push([run, () => scenario(run)]);
    if (!flag('no-freeze')) steps.push([`${run}-freeze`, () => freezeRuns(run)]);
  } else if (run === 'bc-freeze' || run === 'peerjs-freeze') {
    steps.push([run, () => freezeRuns(run.split('-')[0])]);
  } else if (run === 'facts') {
    steps.push([run, facts]);
  } else {
    console.error(`Unknown --mode ${run} (use bc, peerjs, bc-freeze, peerjs-freeze, facts, both or all)`);
    process.exit(2);
  }
}
for (const [name, fn] of steps) {
  try {
    await fn();
  } catch (e) {
    section = name;
    check(`${name} run completes`, false, e && e.stack ? e.stack.split('\n').slice(0, 3).join(' / ') : String(e));
  }
}

console.log('\n=== summary ===');
for (const [name] of steps) {
  const mine = results.filter((r) => r.section === name);
  const failed = mine.filter((r) => !r.ok);
  console.log(`  ${name}: ${mine.length - failed.length}/${mine.length} checks passed${failed.length ? `  FAILED: ${failed.map((f) => f.name).join('; ')}` : ''}`);
}
process.exit(results.length > 0 && results.every((r) => r.ok) ? 0 : 1);
