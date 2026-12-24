// Headless screenshot helper.
// Usage: node tools/shot.mjs <url> <out.png> [--w 1280] [--h 720] [--wait 1500] [--eval "js"] [--keys "KeyW:800,Space:100"] [--click] [--console]
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const args = process.argv.slice(2);
const url = args[0];
const out = args[1] ?? 'shot.png';
const opt = (name, def) => {
  const i = args.indexOf('--' + name);
  return i >= 0 ? args[i + 1] : def;
};
const flag = (name) => args.includes('--' + name);
const width = Number(opt('w', 1280));
const height = Number(opt('h', 720));
const wait = Number(opt('wait', 1500));

const browser = await chromium.launch({
  args: ['--use-angle=swiftshader', '--use-gl=angle', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl', '--autoplay-policy=no-user-gesture-required'],
});
const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
const logs = [];
page.on('console', (m) => logs.push(`[${m.type()}] ${m.text()}`));
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}\n${e.stack ?? ''}`));
await page.goto(url, { waitUntil: 'load' });
if (flag('click')) await page.mouse.click(width / 2, height / 2);
const keys = opt('keys', '');
if (keys) {
  for (const part of keys.split(',')) {
    const [k, ms] = part.split(':');
    await page.keyboard.down(k);
    await page.waitForTimeout(Number(ms ?? 100));
    await page.keyboard.up(k);
  }
}
await page.waitForTimeout(wait);
const ev = opt('eval', '');
if (ev) {
  try {
    const r = await page.evaluate(ev);
    console.log('eval ->', JSON.stringify(r));
  } catch (e) {
    console.log('eval error ->', e.message);
  }
}
await page.screenshot({ path: out });
if (flag('console') || logs.some((l) => l.startsWith('[pageerror]') || l.startsWith('[error]'))) console.log(logs.join('\n'));
await browser.close();
console.log('saved', out);
