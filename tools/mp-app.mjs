// Two-player smoke test of the real app in one headless browser (BroadcastChannel transport).
// Usage: node tools/mp-app.mjs [baseUrl] [extraQuery]
//   node tools/mp-app.mjs http://127.0.0.1:5300 "testkit=1&fighter=test.brawler"
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const base = process.argv[2] ?? 'http://127.0.0.1:5173';
const extra = process.argv[3] ? `&${process.argv[3]}` : '';
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--use-gl=angle', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'] });
const ctx = await browser.newContext({ viewport: { width: 960, height: 540 } });
const open = async (label, query) => {
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log(`[${label} pageerror]`, String(e.stack || e).slice(0, 800)));
  page.on('console', (m) => { if (m.type() === 'error') console.log(`[${label} error]`, m.text().slice(0, 400)); });
  await page.goto(`${base}/?${process.env.FA_NET === "peer" ? "" : "net=bc&"}nolock=1&lite=1&bots=0${extra}&${query}`);
  await page.waitForFunction('window.__game && window.__game.match && window.__game.match.me', null, { timeout: 120000 });
  return page;
};
const state = (page) => page.evaluate(() => {
  const g = window.__game, m = g.match;
  return {
    room: g.session.room, host: g.session.isHost, me: m.myId,
    fighters: [...m.sim.fighters.values()].filter((f) => f.def.id !== 'dummy').map((f) => ({ id: f.id, name: f.name, def: f.def.id, local: f.local, hp: Math.round(f.hp), x: +f.body.pos.x.toFixed(1), z: +f.body.pos.z.toFixed(1) })),
    mode: m.mode.id, day: +m.dayFraction().toFixed(3),
  };
});

let failed = false;
const check = (ok, text) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`); if (!ok) failed = true; };

const a = await open('A', 'auto=create&name=Ada');
const sa = await state(a);
console.log('A', JSON.stringify(sa));
const b = await open('B', `auto=join&room=${sa.room}`);
await b.waitForTimeout(6000);
const [s1, s2] = [await state(a), await state(b)];
console.log('A', JSON.stringify(s1));
console.log('B', JSON.stringify(s2));
check(s1.fighters.length === 2 && s2.fighters.length === 2, 'both clients see two fighters');
check(s1.host && !s2.host, 'A hosts, B is a client');
check(Math.abs(s1.day - s2.day) < 0.01, 'the island clock agrees');

// A walks forward for a while; B should see A move
await a.evaluate(() => { window.__game.input.setSynthetic('forward', true); });
await a.waitForTimeout(8000);
await a.evaluate(() => { window.__game.input.setSynthetic('forward', false); });
await a.waitForTimeout(3000);
const [m1, m2] = [await state(a), await state(b)];
const aOnA = m1.fighters.find((f) => f.id === m1.me), aOnB = m2.fighters.find((f) => f.id === m1.me);
const before = s1.fighters.find((f) => f.id === s1.me);
console.log('A moved', JSON.stringify(before), '->', JSON.stringify(aOnA), 'seen by B as', JSON.stringify(aOnB));
check(Math.hypot(aOnA.x - before.x, aOnA.z - before.z) > 2, 'A moved on its own client');
check(Math.hypot(aOnA.x - aOnB.x, aOnA.z - aOnB.z) < 1.5, 'B sees A where A is');

// chat from B reaches A
await a.evaluate(() => { window.__heard = []; window.__game.match.events.on('chat', (e) => window.__heard.push(e.text)); });
await b.evaluate(() => window.__game.match.chat('hello from B'));
await a.waitForTimeout(2500);
check((await a.evaluate(() => window.__heard)).includes('hello from B'), 'chat crosses the room');

// the host leaves; B takes over
await a.close();
await b.waitForTimeout(20000);
const s3 = await state(b);
console.log('B after host left', JSON.stringify(s3));
check(s3.host === true, 'B became the host');
check(s3.fighters.length === 1 && s3.fighters[0].local, 'B is alone with its own fighter');

await browser.close();
console.log(failed ? 'FAILED' : 'ALL OK');
process.exit(failed ? 1 : 0);
