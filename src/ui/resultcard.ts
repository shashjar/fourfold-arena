// The shareable result card: a 1200×630 PNG drawn with the 2D canvas API
// (no external images or fonts), copied to the clipboard or downloaded.

import type { FighterDef } from '../sim/types';
import type { AwardsData } from './api';
import { hex, mixRgb, rgbCss, rgbOf } from './dom';
import { ELEMENT_COLOR } from './emblem';
import { BELL_CLAPPER_PATH, BELL_PATH } from './icons';

const W = 1200;
const H = 630;
const SERIF = '"Iowan Old Style", "Palatino Linotype", Palatino, "Book Antiqua", Charter, "Bitstream Charter", Georgia, "DejaVu Serif", serif';
const SANS = '"Avenir Next", "Segoe UI", Inter, "Helvetica Neue", "Noto Sans", "Liberation Sans", Arial, sans-serif';
const CREAM = '#f6ecd8';
const CREAM_DIM = 'rgba(246,236,216,0.68)';
const BRONZE = '#f3d49a';

function fit(g: CanvasRenderingContext2D, text: string, max: number): string {
  if (g.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 1 && g.measureText(t + '…').width > max) t = t.slice(0, -1);
  return t + '…';
}

function emblem(g: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
  const quarters: [number, string][] = [[0, ELEMENT_COLOR.air], [90, ELEMENT_COLOR.fire], [180, ELEMENT_COLOR.water], [270, ELEMENT_COLOR.earth]];
  const rings: [number, number, number, number][] = [[0.48, 0.095, 31, 1], [0.66, 0.078, 34, 0.86], [0.84, 0.06, 36, 0.7]];
  g.save();
  g.lineCap = 'round';
  for (const [rr, w, half, o] of rings) {
    g.globalAlpha = o;
    g.lineWidth = r * w;
    for (const [mid, color] of quarters) {
      // Canvas angles start at +X and run clockwise; ours start at north.
      const a0 = ((mid - half - 90) * Math.PI) / 180, a1 = ((mid + half - 90) * Math.PI) / 180;
      g.strokeStyle = color;
      g.beginPath();
      g.arc(cx, cy, r * rr, a0, a1);
      g.stroke();
    }
  }
  g.globalAlpha = 0.9;
  g.strokeStyle = '#cf9a52';
  g.lineWidth = Math.max(1.5, r * 0.03);
  g.beginPath();
  g.arc(cx, cy, r, 0, Math.PI * 2);
  g.stroke();
  g.globalAlpha = 1;
  const s = (r * 0.56) / 20;
  g.translate(cx - 12 * s, cy - 12.6 * s);
  g.scale(s, s);
  const grad = g.createLinearGradient(0, 2, 0, 23);
  grad.addColorStop(0, '#f6d79c');
  grad.addColorStop(1, '#93622f');
  g.fillStyle = grad;
  g.fill(new Path2D(BELL_PATH));
  g.fill(new Path2D(BELL_CLAPPER_PATH));
  g.restore();
}

function roundel(g: CanvasRenderingContext2D, cx: number, cy: number, r: number, def: FighterDef | undefined): void {
  const main = rgbOf(def ? def.colors[0] : 0x6b7680);
  const grad = g.createRadialGradient(cx - r * 0.3, cy - r * 0.4, r * 0.1, cx, cy, r);
  grad.addColorStop(0, rgbCss(mixRgb(main, { r: 255, g: 255, b: 255 }, 0.22)));
  grad.addColorStop(1, rgbCss(mixRgb(main, { r: 8, g: 14, b: 22 }, 0.42)));
  g.fillStyle = grad;
  g.beginPath();
  g.arc(cx, cy, r, 0, Math.PI * 2);
  g.fill();
  g.lineWidth = Math.max(1.5, r * 0.1);
  g.strokeStyle = def ? hex(def.colors[1]) : '#aab4bc';
  g.beginPath();
  g.arc(cx, cy, r * 0.78, 0, Math.PI * 2);
  g.stroke();
  g.fillStyle = def ? hex(def.colors[2]) : CREAM;
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    g.beginPath();
    g.arc(cx + Math.sin(a) * r * 0.78, cy - Math.cos(a) * r * 0.78, r * 0.11, 0, Math.PI * 2);
    g.fill();
  }
}

/** Draws the result card for a finished match. */
export function renderResultCard(data: AwardsData, fighters: ReadonlyMap<string, FighterDef>): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext('2d');
  if (!g) return canvas;

  // Ground: deep indigo-teal with four faint element glows, air north, fire east, water south, earth west.
  const bg = g.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#173244');
  bg.addColorStop(1, '#0b1722');
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);
  const glows: [number, number, string][] = [[W / 2, -80, ELEMENT_COLOR.air], [W + 60, H / 2, ELEMENT_COLOR.fire], [W / 2, H + 80, ELEMENT_COLOR.water], [-60, H / 2, ELEMENT_COLOR.earth]];
  for (const [x, y, c] of glows) {
    const rg = g.createRadialGradient(x, y, 0, x, y, 420);
    rg.addColorStop(0, c + '38');
    rg.addColorStop(1, c + '00');
    g.fillStyle = rg;
    g.fillRect(0, 0, W, H);
  }
  g.strokeStyle = 'rgba(214,170,104,0.45)';
  g.lineWidth = 2;
  g.strokeRect(18, 18, W - 36, H - 36);

  // Masthead
  emblem(g, 86, 88, 46);
  g.textBaseline = 'alphabetic';
  g.fillStyle = CREAM;
  g.font = `600 34px ${SERIF}`;
  g.fillText('FOURFOLD', 150, 86);
  g.fillStyle = BRONZE;
  g.font = `700 15px ${SANS}`;
  g.fillText('A  R  E  N  A', 152, 112);
  g.textAlign = 'right';
  g.fillStyle = CREAM_DIM;
  g.font = `600 18px ${SANS}`;
  g.fillText([data.modeName, data.roomCode ? `Room ${data.roomCode}` : ''].filter(Boolean).join('  ·  '), W - 56, 86);
  g.textAlign = 'left';

  // Headline
  g.fillStyle = CREAM;
  g.font = `600 52px ${SERIF}`;
  g.fillText(fit(g, data.headline, W - 112), 56, 198);
  if (data.highlight) {
    g.fillStyle = BRONZE;
    g.font = `600 20px ${SANS}`;
    g.fillText(fit(g, data.highlight, W - 112), 58, 234);
  }

  // Standings (left)
  const top = 286;
  g.fillStyle = CREAM_DIM;
  g.font = `700 14px ${SANS}`;
  g.fillText('FINAL STANDINGS', 58, top - 18);
  g.fillText('AWARDS', 640, top - 18);
  const rows = data.standings.slice(0, 8);
  const rowH = Math.min(44, (H - top - 56) / Math.max(1, rows.length));
  // Columns from the right: the KO line, then the score, each as wide as its longest entry.
  const statOf = (r: (typeof rows)[number]): string => `${r.kos} KO · ${r.deaths} down`;
  g.font = `600 ${Math.round(rowH * 0.34)}px ${SANS}`;
  const statW = rows.reduce((w, r) => Math.max(w, g.measureText(statOf(r)).width), 0);
  g.font = `800 ${Math.round(rowH * 0.5)}px ${SANS}`;
  const scoreW = rows.reduce((w, r) => Math.max(w, g.measureText(String(r.score)).width), 0);
  const scoreX = 578 - statW - 22;
  const nameMax = scoreX - scoreW - 18 - 140;
  rows.forEach((r, i) => {
    const y = top + i * rowH;
    if (r.me) {
      g.fillStyle = 'rgba(207,154,82,0.2)';
      g.fillRect(50, y, 540, rowH - 4);
    } else if (i % 2 === 0) {
      g.fillStyle = 'rgba(246,236,216,0.045)';
      g.fillRect(50, y, 540, rowH - 4);
    }
    const mid = y + (rowH - 4) / 2;
    g.textBaseline = 'middle';
    g.fillStyle = i === 0 ? BRONZE : CREAM_DIM;
    g.font = `800 ${Math.round(rowH * 0.45)}px ${SANS}`;
    g.fillText(String(r.place), 64, mid + 1);
    roundel(g, 112, mid, rowH * 0.36, fighters.get(r.fighterId));
    g.fillStyle = CREAM;
    g.font = `700 ${Math.round(rowH * 0.45)}px ${SANS}`;
    g.fillText(fit(g, r.name, nameMax), 140, mid + 1);
    g.textAlign = 'right';
    g.font = `800 ${Math.round(rowH * 0.5)}px ${SANS}`;
    g.fillText(String(r.score), scoreX, mid + 1);
    g.fillStyle = CREAM_DIM;
    g.font = `600 ${Math.round(rowH * 0.34)}px ${SANS}`;
    g.fillText(statOf(r), 578, mid + 1);
    g.textAlign = 'left';
  });

  // Awards (right)
  const awards = data.awards.slice(0, 8);
  const aH = Math.min(62, (H - top - 56) / Math.max(1, awards.length));
  awards.forEach((a, i) => {
    const y = top + i * aH;
    const mid = y + aH / 2 - 2;
    roundel(g, 664, mid, Math.min(20, aH * 0.34), fighters.get(a.fighterId));
    g.textBaseline = 'alphabetic';
    g.fillStyle = BRONZE;
    g.font = `600 ${Math.round(Math.min(26, aH * 0.44))}px ${SERIF}`;
    g.fillText(fit(g, a.title, 440), 700, mid - 1);
    g.fillStyle = CREAM_DIM;
    g.font = `600 ${Math.round(Math.min(16, aH * 0.28))}px ${SANS}`;
    g.fillText(fit(g, `${a.name} — ${a.stat}`, 440), 700, mid + Math.min(20, aH * 0.34));
  });

  g.textBaseline = 'alphabetic';
  g.fillStyle = 'rgba(246,236,216,0.45)';
  g.font = `600 14px ${SANS}`;
  g.fillText('Sparring on the Isle of Quire', 58, H - 36);
  return canvas;
}

/**
 * Puts the card on the clipboard as a PNG. Where the browser will not allow an
 * image on the clipboard the file is downloaded instead.
 */
export function shareResultCard(canvas: HTMLCanvasElement): Promise<'copied' | 'downloaded' | 'failed'> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => {
      if (!blob) { resolve('failed'); return; }
      const download = (): void => {
        try {
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = 'fourfold-arena-result.png';
          document.body.append(a);
          a.click();
          a.remove();
          window.setTimeout(() => URL.revokeObjectURL(url), 4000);
          resolve('downloaded');
        } catch {
          resolve('failed');
        }
      };
      const Item = (window as { ClipboardItem?: typeof ClipboardItem }).ClipboardItem;
      if (Item && navigator.clipboard && typeof navigator.clipboard.write === 'function' && window.isSecureContext) {
        navigator.clipboard.write([new Item({ 'image/png': blob })]).then(() => resolve('copied'), download);
      } else {
        download();
      }
    }, 'image/png');
  });
}
