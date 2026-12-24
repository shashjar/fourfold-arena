// Drives the real interface with real mouse and keyboard events: title -> Solo practice -> pointer lock ->
// look, move, attack -> pause -> resume. Usage: node tools/play-flow.mjs [baseUrl] [extraQuery]
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const base = process.argv[2] ?? 'http://127.0.0.1:5173';
const extra = process.argv[3] ? `&${process.argv[3]}` : '';
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--use-gl=angle', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('pageerror', (e) => console.log('[pageerror]', String(e.stack || e).slice(0, 800)));
page.on('console', (m) => { if (m.type() === 'error') console.log('[error]', m.text().slice(0, 400)); });

let failed = false;
const check = (ok, text) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`); if (!ok) failed = true; };
const st = () => page.evaluate(() => {
  const g = window.__game, m = g.match, me = m && m.me;
  return {
    screen: g.ui.screen, locked: !!document.pointerLockElement, inputLocked: g.input.locked, wantsPointer: g.ui.wantsPointer,
    yaw: +g.intent.yaw.toFixed(3), pitch: +g.intent.pitch.toFixed(3),
    pos: me ? [+me.body.pos.x.toFixed(1), +me.body.pos.z.toFixed(1)] : null,
    action: me && me.action ? me.action.ability.id : null, fighter: me ? me.def.id : null,
  };
});

await page.goto(`${base}/?lite=1&bots=0${extra}`);
await page.waitForFunction('window.__game && window.__game.ui.screen === "title"', null, { timeout: 120000 });
check(true, 'title screen is up');

await page.getByText('Solo practice').click();
await page.waitForFunction('window.__game.match && window.__game.match.me', null, { timeout: 60000 });
await page.waitForTimeout(1500);
let s = await st();
console.log('after Solo practice', JSON.stringify(s));
check(s.screen === null, 'the title closed and the game is showing');
if (!s.locked) {
  await page.mouse.click(640, 360);
  await page.waitForTimeout(800);
  s = await st();
  console.log('after clicking the view', JSON.stringify(s));
}
check(s.locked && s.inputLocked, 'the pointer is captured');

// (a headless browser reports no usable mouse movement while the pointer is captured, so feed the deltas in)
const yaw0 = s.yaw, pitch0 = s.pitch;
await page.evaluate(() => window.__game.input.addLook(200, 50));
await page.waitForTimeout(2500);
s = await st();
console.log('after moving the mouse right and down', JSON.stringify(s));
check(s.yaw < yaw0 - 0.2, 'moving the mouse right turns the view right');
check(s.pitch < pitch0 - 0.05, 'moving the mouse down tilts the view down');

const pos0 = s.pos;
await page.keyboard.down('KeyW');
await page.waitForTimeout(5000);
await page.keyboard.up('KeyW');
await page.waitForTimeout(1200);
s = await st();
console.log('after holding W', JSON.stringify(s));
check(Math.hypot(s.pos[0] - pos0[0], s.pos[1] - pos0[1]) > 1, 'W walks forward');

await page.mouse.down();
await page.waitForTimeout(60);
await page.mouse.up();
let sawAction = null;
for (let i = 0; i < 12 && !sawAction; i++) { await page.waitForTimeout(250); sawAction = (await st()).action; }
console.log('after a click, action =', sawAction);
check(!!sawAction, 'left click starts an attack');

await page.keyboard.press('Escape');
await page.waitForTimeout(2500);
s = await st();
console.log('after Escape', JSON.stringify(s));
check(s.screen === 'pause', 'Escape opens the pause menu');
check(!s.locked, 'the pointer is released in the menu');
await page.screenshot({ path: 'shots/flow-pause.png', timeout: 90000 }).catch(() => {});

await page.locator('.ff-btn--primary', { hasText: 'Resume' }).first().click();
await page.waitForTimeout(2000);
s = await st();
console.log('after Resume', JSON.stringify(s));
check(s.screen === null, 'Resume closes the menu');
check(s.locked, 'Resume captures the pointer again');

await page.keyboard.press('KeyH');
await page.waitForTimeout(2500);
s = await st();
console.log('after H', JSON.stringify(s));
check(s.screen === 'fighters' || s.screen === 'select' || (s.screen !== null && s.screen !== 'pause'), 'H opens the fighter picker');
await page.screenshot({ path: 'shots/flow-fighters.png', timeout: 90000 }).catch(() => {});

await browser.close();
console.log(failed ? 'FAILED' : 'ALL OK');
process.exit(failed ? 1 : 0);
