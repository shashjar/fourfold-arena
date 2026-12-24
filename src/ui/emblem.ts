// Generated heraldry: the game's four-part bell-and-ripple emblem and one
// roundel per fighter, built from the fighter's own colours and ultimate glyph.

import type { ElementId, FighterDef } from '../sim/types';
import { contrast, hex, mixRgb, rgbCss, rgbOf, type Rgb } from './dom';
import { abilityGlyph, BELL_CLAPPER_PATH, BELL_PATH } from './icons';

/** Element colours. Used only for element-specific things. */
export const ELEMENT_COLOR: Record<ElementId, string> = {
  fire: '#ff7a1a',
  water: '#2ea6c8',
  earth: '#b5651d',
  air: '#7fe3c4',
  lightning: '#f4e04d',
  ice: '#bfe9f5',
  steam: '#d5e0e4',
  neutral: '#c9b79a',
};

export type ElementFamily = 'water' | 'earth' | 'fire' | 'air' | 'unbound';
export const FAMILY_ORDER: readonly ElementFamily[] = ['water', 'earth', 'fire', 'air', 'unbound'];
export const FAMILY_LABEL: Record<ElementFamily, string> = {
  water: 'Tide', earth: 'Stone', fire: 'Ember', air: 'Gale', unbound: 'Unbound',
};
export const FAMILY_COLOR: Record<ElementFamily, string> = {
  water: ELEMENT_COLOR.water, earth: ELEMENT_COLOR.earth, fire: ELEMENT_COLOR.fire, air: ELEMENT_COLOR.air, unbound: ELEMENT_COLOR.neutral,
};

/** Which of the four schools (or none) a fighter belongs to, from its school name and element. */
export function familyOf(def: Pick<FighterDef, 'element' | 'school'>): ElementFamily {
  const s = def.school.toLowerCase();
  if (s.includes('tide')) return 'water';
  if (s.includes('stone')) return 'earth';
  if (s.includes('ember')) return 'fire';
  if (s.includes('gale')) return 'air';
  switch (def.element) {
    case 'water': case 'ice': return 'water';
    case 'earth': return 'earth';
    case 'fire': case 'lightning': return 'fire';
    case 'air': return 'air';
    default: return 'unbound';
  }
}

let uid = 0;

// ---- game emblem ------------------------------------------------------------

const P = (r: number, deg: number): string => {
  const a = (deg * Math.PI) / 180;
  return `${(60 + r * Math.sin(a)).toFixed(2)} ${(60 - r * Math.cos(a)).toFixed(2)}`;
};
const arc = (r: number, from: number, to: number): string => `M${P(r, from)}A${r} ${r} 0 0 1 ${P(r, to)}`;

/**
 * The emblem: a bronze bell at the centre of three ripples, each ripple cut in
 * four. The quarters carry the element colours in the positions of the island's
 * four regions: air to the north, fire east, water south, earth west.
 */
export function gameEmblem(cls = 'ff-emblem'): string {
  const id = `ffe${++uid}`;
  const quarters: [number, string][] = [[0, ELEMENT_COLOR.air], [90, ELEMENT_COLOR.fire], [180, ELEMENT_COLOR.water], [270, ELEMENT_COLOR.earth]];
  const rings: [number, number, number, number][] = [[27, 5.4, 31, 1], [37, 4.4, 34, 0.86], [47, 3.4, 36, 0.7]];
  let ripples = '';
  rings.forEach(([r, w, half, o], i) => {
    let g = '';
    for (const [mid, color] of quarters) g += `<path d="${arc(r, mid - half, mid + half)}" stroke="${color}"/>`;
    ripples += `<g class="ff-emblem__ring ff-emblem__ring--${i + 1}" fill="none" stroke-width="${w}" stroke-linecap="round" opacity="${o}">${g}</g>`;
  });
  let studs = '';
  for (const d of [45, 135, 225, 315]) {
    const [x, y] = P(56, d).split(' ');
    studs += `<rect x="${Number(x) - 2.1}" y="${Number(y) - 2.1}" width="4.2" height="4.2" transform="rotate(45 ${x} ${y})" fill="url(#${id})"/>`;
  }
  return (
    `<svg class="${cls}" viewBox="0 0 120 120" aria-hidden="true" focusable="false">` +
    `<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f6d79c"/><stop offset=".55" stop-color="#cf9a52"/><stop offset="1" stop-color="#93622f"/></linearGradient></defs>` +
    `<circle cx="60" cy="60" r="56" fill="none" stroke="url(#${id})" stroke-width="1.6" opacity=".9"/>` +
    studs + ripples +
    `<g transform="translate(44.4 43.6) scale(1.3)" fill="url(#${id})"><path d="${BELL_PATH}"/><path d="${BELL_CLAPPER_PATH}"/></g>` +
    `</svg>`
  );
}

// ---- fighter emblems --------------------------------------------------------

const CREAM: Rgb = { r: 246, g: 236, b: 216 };
const INK: Rgb = { r: 16, g: 26, b: 36 };

export interface EmblemSource {
  colors: FighterDef['colors'];
  abilities: { ultimate: { icon: FighterDef['abilities']['ultimate']['icon'] } };
}

/**
 * A roundel in the fighter's colours: main colour field, secondary ring, four
 * accent studs, and the ultimate's glyph in whichever of the fighter's colours
 * reads best on the field.
 */
export function fighterEmblem(def: EmblemSource, cls = 'ff-roundel'): string {
  const id = `ffr${++uid}`;
  const main = rgbOf(def.colors[0]);
  const second = rgbOf(def.colors[1]);
  const accent = rgbOf(def.colors[2]);
  const light = mixRgb(main, { r: 255, g: 255, b: 255 }, 0.2);
  const dark = mixRgb(main, { r: 8, g: 14, b: 22 }, 0.42);
  const field = mixRgb(light, dark, 0.45);
  // Glyph colour: best contrast against the field, preferring the fighter's own colours.
  let glyph = accent;
  let best = contrast(accent, field) * 1.15;
  for (const [c, bias] of [[second, 1.1], [CREAM, 1], [INK, 1]] as [Rgb, number][]) {
    const k = contrast(c, field) * bias;
    if (k > best) { best = k; glyph = c; }
  }
  const ring = contrast(second, field) > 1.35 ? second : mixRgb(second, CREAM, 0.5);
  const stud = contrast(accent, field) > 1.6 ? accent : glyph;
  return (
    `<svg class="${cls}" viewBox="0 0 64 64" aria-hidden="true" focusable="false">` +
    `<defs><radialGradient id="${id}" cx=".38" cy=".3" r=".85"><stop offset="0" stop-color="${rgbCss(light)}"/><stop offset="1" stop-color="${rgbCss(dark)}"/></radialGradient></defs>` +
    `<circle cx="32" cy="32" r="30.5" fill="url(#${id})"/>` +
    `<circle cx="32" cy="32" r="30.5" fill="none" stroke="${rgbCss(mixRgb(main, INK, 0.7))}" stroke-width="1.6"/>` +
    `<circle cx="32" cy="32" r="26" fill="none" stroke="${rgbCss(ring)}" stroke-width="2" opacity=".92"/>` +
    `<g fill="${rgbCss(stud)}"><circle cx="32" cy="6" r="2"/><circle cx="58" cy="32" r="2"/><circle cx="32" cy="58" r="2"/><circle cx="6" cy="32" r="2"/></g>` +
    `<g transform="translate(15.2 15.2) scale(1.4)" fill="${rgbCss(glyph)}" color="${rgbCss(glyph)}">${abilityGlyph(def.abilities.ultimate.icon)}</g>` +
    `</svg>`
  );
}

/** Main colour of a fighter as a CSS colour, lightened enough to read as text on dark panels. */
export function fighterTextColor(colors: FighterDef['colors']): string {
  let c = rgbOf(colors[0]);
  const bg: Rgb = { r: 18, g: 32, b: 44 };
  let guard = 0;
  while (contrast(c, bg) < 4.2 && guard++ < 8) c = mixRgb(c, CREAM, 0.22);
  return rgbCss(c);
}

export const fighterMainColor = (colors: FighterDef['colors']): string => hex(colors[0]);
