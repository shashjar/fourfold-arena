// Every glyph the interface draws: the 48 ability icons (one per IconId),
// status icons and the small interface marks. All are single-colour inline SVG
// on a 24×24 grid, drawn in one style: solid silhouettes with 2 px round-capped
// strokes for motion and detail. They take their colour from `currentColor`.

import type { IconId } from '../sim/types';
import type { HudBuffId, PingKind, WeatherKind } from './api';

// ---- tiny path helpers ------------------------------------------------------

/** Filled shape. */
const F = (d: string): string => `<path d="${d}"/>`;
/** Filled shape with even-odd holes. */
const E = (d: string): string => `<path fill-rule="evenodd" d="${d}"/>`;
/** Stroked line. */
const S = (d: string, w = 2): string =>
  `<path d="${d}" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
/** Circle as a path. */
const C = (cx: number, cy: number, r: number): string =>
  `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`;
/** Rounded rectangle as a path. */
const R = (x: number, y: number, w: number, hh: number, r: number): string =>
  `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${hh - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${-(w - 2 * r)}a${r} ${r} 0 0 1 ${-r} ${-r}v${-(hh - 2 * r)}a${r} ${r} 0 0 1 ${r} ${-r}z`;
const G = (transform: string, inner: string): string => `<g transform="${transform}">${inner}</g>`;

const BOLT = 'M13.6 2 5 13.4h5.3L8.9 22l9.6-12.4h-5.6z';
const FLAME = 'M12.6 2.2c.5 3.6 5.6 6 5.6 11.6a6.2 6.2 0 0 1-12.4 0c0-2.4 1-4.3 2.4-5.8.1 1.7.8 2.8 1.9 3.3-.4-3.4.5-6.9 2.5-9.1zM12 20a2.9 2.9 0 0 1-2.9-2.9c0-1.6 1.3-2.5 2.2-3.9.5 1.3 3.6 2.1 3.6 4.2A2.9 2.9 0 0 1 12 20z';
const SHIELD = 'M12 2.4l8 3v6.1c0 5-3.4 8.7-8 10.1-4.6-1.4-8-5.1-8-10.1V5.4z';
const BELL = 'M12 2.4a1.7 1.7 0 0 1 1.7 1.7v.5c2.8.8 4.6 3.3 4.6 6.4v4.1l1.9 2.7v1.3H3.8v-1.3l1.9-2.7V11c0-3.1 1.8-5.6 4.6-6.4v-.5A1.7 1.7 0 0 1 12 2.4z';
const BELL_CLAPPER = 'M9.7 20.4h4.6a2.3 2.3 0 0 1-4.6 0z';
const DROP = 'M12 2.4c3.6 4.6 6.6 8.1 6.6 11.7a6.6 6.6 0 0 1-13.2 0c0-3.6 3-7.1 6.6-11.7z';
const CLOUD = 'M7 18.6a4.6 4.6 0 0 1-.7-9.15A5.6 5.6 0 0 1 17 8.7a5 5 0 0 1 .4 9.9z';
const STAR4 = 'M11 3l1.9 5.6 5.6 1.9-5.6 1.9L11 18l-1.9-5.6-5.6-1.9 5.6-1.9z';
const SNOW_ARM = 'M12 2.6v9.4M9.4 4.6 12 7.2l2.6-2.6';
const SNOW = [0, 60, 120, 180, 240, 300].map((a) => G(`rotate(${a} 12 12)`, S(SNOW_ARM, 1.8))).join('');
const WING = 'M11.2 9.2C8.4 5.4 5 4 2 4.4c.2 2.9 1.3 5 3.3 6.4-1.2.3-2.1.9-2.7 1.8 1.8 1.6 4 2 6.2 1.2-.5 1-.7 2.1-.5 3.2 1.7-.7 2.7-2 2.9-3.8z';

// ---- the 48 ability glyphs --------------------------------------------------

const ABILITY: Record<IconId, string> = {
  fist:
    F(R(4.4, 5.2, 3.5, 8.6, 1.75) + R(8.45, 3.8, 3.5, 10, 1.75) + R(12.5, 3.8, 3.5, 10, 1.75) + R(16.55, 5.2, 3.5, 8.6, 1.75)) +
    F('M4.4 14.6h15.65v1a5.2 5.2 0 0 1-5.2 5.2H9.6a5.2 5.2 0 0 1-5.2-5.2z'),
  palm:
    F(R(6.3, 4.6, 2.7, 9, 1.35) + R(9.5, 2.4, 2.7, 11, 1.35) + R(12.7, 2.9, 2.7, 10.5, 1.35) + R(15.9, 5, 2.7, 8.5, 1.35)) +
    F('M6.3 12.2h12.3v3.4a6 6 0 0 1-6 6h-.8a5.5 5.5 0 0 1-5.5-5.5z') +
    F('M7 17.6 3.3 13.9a1.45 1.45 0 0 1 2.05-2.05l3.2 3.1z'),
  kick:
    F('M9.2 3.5h5.2v8.7l5.4 2.3a2.3 2.3 0 0 1 1.4 2.1v2.9H9.2z') +
    S('M3.2 7.5h3M2 12h4.2M3.2 16.5h3'),
  whip:
    F('M2.8 19.3 5.6 16.5l1.9 1.9-2.8 2.8z') +
    S('M7.2 17c1.8-6.2 5-2.4 7-6.4s-1.2-7 2.8-7.2c2.6-.1 3.7 2 2.6 3.6'),
  jet:
    F('M2.3 8.8h3.2l2.3 1.6v3.2l-2.3 1.6H2.3z') +
    S('M10.5 8.6 20.5 6M10.5 12h11.2M10.5 15.4 20.5 18'),
  wave:
    F('M2 17.2c2.6 0 4.1-1.5 4.9-3.7C8.1 10 10.6 6.4 15.1 6.4c3 0 5.1 1.7 5.7 3.7-1.7-1-3.7-1-5 .1-1.5 1.3-1.4 3.7.2 5.1 1.3 1.1 3.3 1.5 6 1.3v3.6H2z'),
  orb:
    E(C(12, 12, 5.6) + C(10.1, 10.1, 1.4)) +
    S('M12 3.2a8.8 8.8 0 0 1 8.8 8.8M12 20.8A8.8 8.8 0 0 1 3.2 12', 1.8),
  bolt: F(BOLT),
  beam:
    F(C(5, 12, 3.2) + 'M9.8 9.8h12.4v4.4H9.8z') +
    S('M12 6.2h8M12 17.8h8', 1.8),
  lance:
    F('M21.5 2.5 19.3 11.6 12.4 4.7z') +
    S('M15.2 8.8 3.5 20.5', 2.4) + S('M10.4 9.4l4.2 4.2', 1.8),
  cone:
    F('M2.6 12 18.3 4.3a17.3 17.3 0 0 1 0 15.4z') +
    S('M21.6 6.5a15 15 0 0 1 0 11', 1.8),
  slice:
    F('M3.2 18.6C5.8 9.4 12.4 4.4 21 3.4 14.4 7 10.9 12.1 9.9 19.7c-2.1.3-4.4-.1-6.7-1.1z') +
    S('M14.2 20.2c.5-4 2.5-7.4 5.8-9.8', 1.8),
  dart:
    F('M22.2 12l-7.4 3.7V8.3z') + F('M9 12 5.4 8.2H2.2L4.8 12l-2.6 3.8h3.2z') +
    S('M14.8 12H9', 2.2),
  boulder:
    F('M7.6 4.8 3.8 8.6 3 15.3l5 4.5 2.2-8.3z') +
    F('M9.1 4.4l6.2-1 4.7 4.2-8.1 2.5z') +
    F('M11.7 11.7l8.7-2.6.8 5.7-4.5 5.4H9.5z'),
  slab:
    F('M5 12.6l4-3.6h11.2l-4 3.6z') + F('M4.4 14.1h11.9v5.4H4.4z') + F('M17.7 13.7 21.2 10.6v5.2l-3.5 3.1z') +
    S('M8 2.8v3M12.5 2.2v3.6M17 2.8v3', 1.8),
  pillar:
    F('M7 4h10v2.8H7z') + F('M8.6 8h6.8v11.2H8.6z') +
    S('M2.8 20.2h18.4') + S('M3.2 12.4l1.9-2.4 1.9 2.4M17 12.4l1.9-2.4 1.9 2.4', 1.8),
  wall:
    F('M3 4.3h8.2v4.2H3zM12.6 4.3H21v4.2h-8.4z') +
    F('M3 9.9h3.8v4.2H3zM8.2 9.9h7.6v4.2H8.2zM17.2 9.9H21v4.2h-3.8z') +
    F('M3 15.5h8.2v4.2H3zM12.6 15.5H21v4.2h-8.4z'),
  ring:
    F(C(12, 3.9, 2.1) + C(17.73, 6.27, 2.1) + C(20.1, 12, 2.1) + C(17.73, 17.73, 2.1) + C(12, 20.1, 2.1) + C(6.27, 17.73, 2.1) + C(3.9, 12, 2.1) + C(6.27, 6.27, 2.1)) +
    F(C(12, 12, 1.7)),
  pit:
    F('M7 14.2a5 2.5 0 1 0 10 0a5 2.5 0 1 0-10 0z') +
    S('M2.8 13.8a9.2 4.8 0 1 0 18.4 0a9.2 4.8 0 1 0-18.4 0', 1.8) +
    S('M12 2.2v5.2M9.7 5.2 12 7.6l2.3-2.4', 1.8),
  cloud: F(CLOUD),
  flame: E(FLAME),
  spark:
    F(STAR4) +
    F('M18.5 14.2l.9 2.4 2.4.9-2.4.9-.9 2.4-.9-2.4-2.4-.9 2.4-.9z') +
    F('M18.2 2.2l.7 1.7 1.7.7-1.7.7-.7 1.7-.7-1.7-1.7-.7 1.7-.7z'),
  snow: SNOW,
  shard:
    F('M12 1.8l3.1 9.2-3.1 11.2-3.1-11.2z') +
    F('M5.6 7.4l2.3 6-2.3 6.6-2.3-6.6z') + F('M18.4 7.4l2.3 6-2.3 6.6-2.3-6.6z'),
  sheet:
    E('M6.6 9.4h14.6l-3.8 8.4H2.8zM9.4 11.4l-.6 1.4h4.6l.6-1.4zM12.2 14.4l-.6 1.4h5.2l.6-1.4z') +
    S('M17.2 2.6v3.8M15.3 4.5h3.8', 1.8),
  heal: F('M9.4 3.4h5.2v6h6v5.2h-6v6H9.4v-6h-6V9.4h6z'),
  tonic:
    F('M9.8 2.3h4.4v2.2H9.8z') +
    E('M10.2 5.6h3.6v3.2l4 6a4 4 0 0 1-3.3 6.2H9.5a4 4 0 0 1-3.3-6.2l4-6zM11.2 12v2h-2v1.6h2v2h1.6v-2h2V14h-2v-2z'),
  shield: E(SHIELD + 'M12 5.2v13.4c3.2-1.2 5.4-3.8 5.4-7.4V7.2z'),
  veil:
    S('M3 4.4h18') +
    S('M6.2 4.4c0 5.2-2.1 7.2-2 15.2M10.6 4.4c0 5.2-1.6 8.2-1.2 15.2M15 4.4c0 6.2 1.5 9.2 1.1 15.2M19.2 4.4c0 5.2 1.5 8.2 1.2 15.2', 1.8),
  dash:
    F('M12.4 4.4 20 12l-7.6 7.6H8.2L15.8 12 8.2 4.4z') +
    F('M5.8 7l5 5-5 5H2.6l5-5-5-5z'),
  leap:
    F(C(4.2, 19.2, 1.7)) + F('M21.6 15l-6.2-.3 4.6-4.7z') +
    S('M4.6 15.2C6 8.6 12.4 5.4 17.8 11.2', 2),
  burrow:
    S('M2.4 9.8h5.4a4.2 4.2 0 0 1 8.4 0h5.4') +
    S('M12 12.6v7M8.8 16.4 12 19.8l3.2-3.4'),
  blink:
    S(C(6.2, 16.6, 3.2), 1.8) + F(C(11.3, 12.5, 1) + C(13.9, 10.3, 1)) +
    F('M18 2.4l1.3 3.5 3.5 1.3-3.5 1.3L18 12l-1.3-3.5-3.5-1.3 3.5-1.3z'),
  glide:
    E('M14.5 2.4l5.7 6.8-5.7 7.4-5.7-7.4zM14.5 5.6 11.4 9.3h6.2z') +
    S('M14.5 16.6c-.8 2.8-3.6 2-4.8 4.2-.7 1.2-2.4 1.2-3.6.6', 1.8) + S('M9.2 18.4l1.6 2.4', 1.8),
  fly: F(WING) + G('translate(24 0) scale(-1 1)', F(WING)) + F('M11.1 9h1.8v9.8a.9.9 0 0 1-1.8 0z'),
  pull:
    S(C(19.2, 4.8, 1.7), 1.8) +
    S('M18 6 10.2 13.8v3.4a3.9 3.9 0 0 1-7.8 0v-2.6') + S('M2.4 14.6l-1 2M2.4 14.6l2 1.4', 1.8),
  buff:
    F('M12 3.2l7.8 7.8v3.9L12 7.1l-7.8 7.8V11z') + F('M12 10.2l7.8 7.8v3.4L12 13.8 4.2 21.4V18z'),
  trap:
    F('M2.4 14.2h19.2v2.2a2.2 2.2 0 0 1-2.2 2.2H4.6a2.2 2.2 0 0 1-2.2-2.2z') +
    F('M3.6 13l1.8-4.4L7.2 13zM8 13l1.8-5.4 1.8 5.4zM12.4 13l1.8-5.4L16 13zM16.8 13l1.8-4.4 1.8 4.4z') +
    S('M9.4 21h5.2', 1.8),
  jar:
    F('M7.8 2.8h8.4v2.6H7.8z') +
    E('M7.6 6.6h8.8A2.6 2.6 0 0 1 19 9.2v9.4a2.6 2.6 0 0 1-2.6 2.6H7.6A2.6 2.6 0 0 1 5 18.6V9.2a2.6 2.6 0 0 1 2.6-2.6zM7.2 9v3.4c1.6.9 3.2.9 4.8 0s3.2-.9 4.8 0V9z'),
  bell: F(BELL) + F(BELL_CLAPPER),
  storm:
    F('M6.8 12.4a3.9 3.9 0 0 1-.5-7.77 4.9 4.9 0 0 1 9.5.9 3.7 3.7 0 0 1 1 7.07z') +
    F('M12.8 13.6 8.8 19.2h2.9l-1 3.3 4.7-5.6h-3l1.7-3.3z') +
    S('M5.2 15.6l-1 2.6M18.8 15.6l-1 2.6', 1.8),
  flood:
    F('M2 14.2c1.7-1.6 3.3-1.6 5 0s3.3 1.6 5 0 3.3-1.6 5 0 3.3 1.6 5 0v7.4H2z') +
    S('M12 9.8V2.6M8.8 5.8 12 2.4l3.2 3.4'),
  null: S(C(12, 12, 8.4), 2.2) + S('M6.2 17.8 17.8 6.2', 2.2),
  counter: F('M9.4 12.6l-6.2 4.3 6.2 4.3z') + S('M4.2 7h9.9a5 5 0 0 1 0 9.9H9', 2.2),
  target:
    S(C(12, 12, 7.6), 1.8) + F(C(12, 12, 2.3)) +
    S('M12 1.6v4.2M12 18.2v4.2M1.6 12h4.2M18.2 12h4.2', 1.8),
  clap:
    G('rotate(-18 9 16)', F(R(6.9, 8, 4.2, 12.6, 2.1))) + G('rotate(18 15 16)', F(R(12.9, 8, 4.2, 12.6, 2.1))) +
    S('M12 1.8v3.2M6.4 3.2l1.7 2.6M17.6 3.2l-1.7 2.6', 1.8),
  dome:
    E('M2.2 18.6a9.8 9.8 0 0 1 19.6 0zM5.2 16.6h13.6a7 7 0 0 0-13.6 0z') +
    S('M1.6 21.2h20.8', 1.8),
  umbrella:
    F('M12 3.2a9.6 9.6 0 0 1 9.6 9.6c-1.1-1-2.2-1.5-3.2-1.5s-2.1.5-3.2 1.5c-1.1-1-2.1-1.5-3.2-1.5s-2.1.5-3.2 1.5c-1.1-1-2.2-1.5-3.2-1.5s-2.1.5-3.2 1.5A9.6 9.6 0 0 1 12 3.2z') +
    S('M12 11.8v6.9a2.3 2.3 0 0 1-4.6 0') + S('M12 1.6v1.6'),
};

// ---- status glyphs ----------------------------------------------------------

const SLASH = S('M4.4 19.6 19.6 4.4', 2.2);

const STATUS: Record<string, string> = {
  Burning: E(FLAME),
  Soaked: F(DROP),
  Chilled: SNOW,
  Frozen: E('M12 2l8 4.6v10.8L12 22l-8-4.6V6.6zM12 5.4 7 8.3v2.5l5-2.9 5 2.9V8.3zM7 13.2v2.5l5 2.9 5-2.9v-2.5l-5 2.9z'),
  Rooted: S('M12 2.8v8.4M12 11.2c0 4.2-3.2 4.4-3.7 9.4M12 11.2c0 4.2 3.2 4.4 3.7 9.4M12 11.2c-3.2 0-5.4 1.2-7.4 4.4M12 11.2c3.2 0 5.4 1.2 7.4 4.4'),
  Shocked: F(BOLT),
  Blinded: S('M2.6 12s3.4-6 9.4-6 9.4 6 9.4 6-3.4 6-9.4 6-9.4-6-9.4-6z', 1.8) + F(C(12, 12, 2.6)) + SLASH,
  Slowed: S('M6.2 3h11.6M6.2 21h11.6M7.4 3c0 5 4.6 6 4.6 9s-4.6 4-4.6 9M16.6 3c0 5-4.6 6-4.6 9s4.6 4 4.6 9', 1.8) + F('M9.4 19.8 12 16.4l2.6 3.4z'),
  Hushed: F(BELL) + F(BELL_CLAPPER) + S('M3.6 3.6l16.8 16.8', 2.2),
  Launched: S('M12 15.4V3.4M6.8 8.4 12 3.2l5.2 5.2', 2.2) + S('M5 20.4h14', 2.2),
  Hasted: ABILITY.dash,
  Fortified: E(SHIELD + 'M10.9 7.4v3.3H7.6v2.4h3.3v3.3h2.2v-3.3h3.3v-2.4h-3.3V7.4z'),
  Invulnerable: S(C(12, 12, 9), 1.8) + F('M12 5.2l2 4.8 4.8 2-4.8 2-2 4.8-2-4.8-4.8-2 4.8-2z'),
  Empowered: ABILITY.buff,
  secondWind: S('M2.8 9h10.4a3 3 0 1 0-3-3M2.8 14.2h14.4a3 3 0 1 1-3 3M2.8 11.6h5.4', 1.9),
  sprout: S('M12 21v-9.2', 2) + F('M12 12C7.4 12.2 4.4 9.8 3.8 5.2 8.4 5 11.4 7.4 12 12z') + F('M12 9.4c.3-3.8 2.9-6.2 7.4-6.6-.2 4-2.8 6.4-7.4 6.6z'),
  bounty: F('M2.8 7.6 7.4 12 12 4.6 16.6 12l4.6-4.4-1.9 11.2H4.7z'),
  colossus: F(C(12, 5.2, 2.9)) + F('M5.2 21.4 8 9.6h8l2.8 11.8z'),
};

// ---- interface marks --------------------------------------------------------

export type UiIconId =
  | 'copy' | 'check' | 'close' | 'crown' | 'bot' | 'plus' | 'minus' | 'back' | 'forward' | 'play' | 'gear' | 'book' | 'dice' | 'link'
  | 'lock' | 'skull' | 'breath' | 'heart' | 'help' | 'door' | 'people' | 'wisp' | 'pin' | 'warn' | 'flag' | 'concord' | 'ashen'
  | 'water' | 'earth' | 'fire' | 'air' | 'unbound' | 'keyboard' | 'eye' | 'stone' | 'seed' | 'trophy' | 'solo' | 'globe' | 'kick'
  | 'emoteBow' | 'emoteCheer' | 'emoteLaugh' | 'emoteTaunt' | 'emoteSit' | 'emoteWave';

const UI: Record<UiIconId, string> = {
  copy: S(R(8.4, 8.4, 12, 12, 2.2), 1.8) + S('M15.6 5.2V4.8a2 2 0 0 0-2-2H5.2a2 2 0 0 0-2 2v8.4a2 2 0 0 0 2 2h.6', 1.8),
  check: S('M4.6 12.6l4.8 4.8L19.6 7', 2.6),
  close: S('M6 6l12 12M18 6 6 18', 2.4),
  crown: STATUS.bounty,
  bot: E(R(4.4, 8, 15.2, 11.6, 3) + C(9, 13.6, 1.7) + C(15, 13.6, 1.7)) + S('M12 7.6V4.2', 1.8) + F(C(12, 3.4, 1.5)) + S('M2 12.6v3.2M22 12.6v3.2', 1.8),
  plus: S('M12 5v14M5 12h14', 2.6),
  minus: S('M5 12h14', 2.6),
  back: S('M14.6 5.4 8 12l6.6 6.6', 2.6),
  forward: S('M9.4 5.4 16 12l-6.6 6.6', 2.6),
  play: F('M7.4 4.2 19.6 12 7.4 19.8z'),
  gear:
    E('M10.3 2.6h3.4l.5 2.5 1.7.7 2.2-1.4 2.4 2.4-1.4 2.2.7 1.7 2.5.5v3.4l-2.5.5-.7 1.7 1.4 2.2-2.4 2.4-2.2-1.4-1.7.7-.5 2.5h-3.4l-.5-2.5-1.7-.7-2.2 1.4-2.4-2.4 1.4-2.2-.7-1.7-2.5-.5v-3.4l2.5-.5.7-1.7-1.4-2.2 2.4-2.4 2.2 1.4 1.7-.7z' + C(12, 12, 3.2)),
  book:
    E('M3.4 4.4c3-.9 5.8-.5 8.6 1.2 2.8-1.7 5.6-2.1 8.6-1.2v14.2c-3-.9-5.8-.5-8.6 1.2-2.8-1.7-5.6-2.1-8.6-1.2zM11 7.4c-1.8-.9-3.6-1.3-5.6-1.1v10c2-.2 3.8.1 5.6 1zM13 7.4v9.9c1.8-.9 3.6-1.2 5.6-1V6.3c-2-.2-3.8.2-5.6 1.1z'),
  dice: E(R(3.4, 3.4, 17.2, 17.2, 3.6) + C(8.2, 8.2, 1.5) + C(15.8, 8.2, 1.5) + C(12, 12, 1.5) + C(8.2, 15.8, 1.5) + C(15.8, 15.8, 1.5)),
  link: S('M10.2 13.8a4.2 4.2 0 0 0 6 0l3.2-3.2a4.2 4.2 0 0 0-6-6l-1.2 1.2M13.8 10.2a4.2 4.2 0 0 0-6 0l-3.2 3.2a4.2 4.2 0 0 0 6 6l1.2-1.2', 2),
  lock: E(R(4.8, 10.2, 14.4, 11, 2.4) + C(12, 15.7, 1.7)) + S('M8 10.2V7.6a4 4 0 0 1 8 0v2.6', 2),
  skull:
    E('M12 2.8a8.2 8.2 0 0 0-8.2 8.2c0 2.7 1.3 5 3.3 6.5v3.3h9.8v-3.3a8.1 8.1 0 0 0 3.3-6.5A8.2 8.2 0 0 0 12 2.8z' + C(8.9, 11.6, 1.9) + C(15.1, 11.6, 1.9) + 'M10.9 16l1.1-1.9 1.1 1.9z'),
  breath: STATUS.secondWind,
  heart: F('M12 20.6C5.6 16.4 3 13 3 9.4A4.6 4.6 0 0 1 12 7.2a4.6 4.6 0 0 1 9 2.2c0 3.6-2.6 7-9 11.2z'),
  help: S(C(12, 12, 9), 1.8) + S('M9.2 9.4a2.9 2.9 0 1 1 4.3 2.5c-.9.5-1.5 1.1-1.5 2.3', 2) + F(C(12, 17.4, 1.25)),
  door: S('M13.4 4H6.6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h6.8', 2) + S('M10.4 12h10M16.8 8.2l3.8 3.8-3.8 3.8', 2),
  people: F(C(8.4, 8, 3.2) + 'M2.4 19.6a6 6 0 0 1 12 0z') + F(C(16.8, 8.8, 2.6) + 'M15.8 13.4a5.2 5.2 0 0 1 6 6.2h-5.2a8 8 0 0 0-2.2-5.4c.4-.4.9-.7 1.4-.8z'),
  wisp: F('M12 2.8c4 2.6 6.2 5.8 6.2 9.4a6.2 6.2 0 0 1-12.4 0c0-1.8.7-3.3 1.9-4.6.3 1.4 1 2.3 2 2.8-.3-2.8.5-5.4 2.3-7.6z') + S('M9.4 21.2h5.2', 1.8),
  pin: E('M12 2.4a7.4 7.4 0 0 1 7.4 7.4c0 4.6-4 8.4-7.4 11.8-3.4-3.4-7.4-7.2-7.4-11.8A7.4 7.4 0 0 1 12 2.4z' + C(12, 9.8, 2.7)),
  warn: E('M12 2.6 22.4 20.6H1.6zM11 9v6h2V9zM11 16.4v2h2v-2z'),
  flag: F('M6.4 3.6c4.4-1.6 6.8 1.8 11.8.2v8.8c-5 1.6-7.4-1.8-11.8-.2z') + S('M5.4 2.8v18.6', 2),
  concord: S(C(8.8, 12, 5.2), 2) + S(C(15.2, 12, 5.2), 2),
  ashen: F('M12 2.6l3.6 7 5.6-2.4-2.4 10.6H5.2L2.8 7.2l5.6 2.4z') + S('M5.8 20.8h12.4', 2),
  water: F(DROP),
  earth: ABILITY.boulder,
  fire: E(FLAME),
  air: S('M2.8 8.4h9.8a3 3 0 1 0-3-3M2.8 15.6h13.4a3 3 0 1 1-3 3M2.8 12h16.4', 1.9),
  unbound: S(C(12, 12, 8.2), 2) + F(C(12, 12, 2.6)),
  keyboard: E(R(2.4, 6, 19.2, 12, 2.4) + 'M5.4 9h2.2v2H5.4zM9 9h2.2v2H9zM12.8 9H15v2h-2.2zM16.4 9h2.2v2h-2.2zM5.4 12.6h2.2v2H5.4zM9 12.6h6v2H9zM16.4 12.6h2.2v2h-2.2z'),
  eye: S('M2.6 12s3.4-6 9.4-6 9.4 6 9.4 6-3.4 6-9.4 6-9.4-6-9.4-6z', 1.8) + F(C(12, 12, 2.8)),
  stone: F('M8.2 3.4h7.6l2.6 5v12.2H5.6V8.4z'),
  seed: F('M12 3c3.6 3 5.4 6.2 5.4 9.6a5.4 5.4 0 0 1-10.8 0C6.6 9.2 8.4 6 12 3z') + S('M12 18v3.4', 2),
  trophy: F('M7 3.2h10v5.6a5 5 0 0 1-10 0z') + S('M7 5.2H3.8c0 3 1.4 4.8 3.8 5M17 5.2h3.2c0 3-1.4 4.8-3.8 5', 1.8) + F('M11 13.4h2v3.8h-2zM7.6 17.8h8.8v2.8H7.6z'),
  solo: F(C(12, 7.4, 3.8) + 'M4.4 20.8a7.6 7.6 0 0 1 15.2 0z'),
  globe: S(C(12, 12, 9), 1.8) + S('M3 12h18M12 3c3 2.6 4.4 5.6 4.4 9s-1.4 6.4-4.4 9c-3-2.6-4.4-5.6-4.4-9s1.4-6.4 4.4-9z', 1.6),
  kick: S('M13.4 4H6.6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h6.8', 2) + S('M12.8 8.2l7.6 7.6M20.4 8.2l-7.6 7.6', 2.2),
  emoteBow: F(C(7.6, 6.8, 2.6)) + S('M9.2 10.2c3.8.4 6.6 2 8.4 5M12.8 11.8 11.4 20.6M17.6 15.2v5.4', 2.2),
  emoteCheer: F(C(12, 6.4, 2.6)) + S('M12 10.2v6.2M12 16.4l-3 4.6M12 16.4l3 4.6M12 11.4 6.6 5.6M12 11.4l5.4-5.8', 2.2),
  emoteLaugh: S(C(12, 12, 9), 1.8) + S('M7.4 9.8l2.2-1.3 2.2 1.3M12.8 9.8 15 8.5l2.2 1.3', 1.6) + F('M7 13.2h10a5 5 0 0 1-10 0z'),
  emoteTaunt: F(R(7.8, 9.6, 9.6, 10.4, 3.2)) + F(R(10.3, 2.8, 3, 9, 1.5)) + S('M4.2 7.2 2.8 5.8M19.8 7.2l1.4-1.4M4 11.8H2M20 11.8h2', 1.6),
  emoteSit: F(C(12, 5.6, 2.6)) + S('M12 9.4v5.4', 2.2) + S('M4.2 19.2c2.2-3.4 5-4.4 7.8-4.4s5.6 1 7.8 4.4', 2.2) + S('M7.4 12.2 12 10.6l4.6 1.6', 2),
  emoteWave: ABILITY.palm,
};

const PING: Record<PingKind, string> = {
  here: UI.pin,
  attack: ABILITY.fist,
  defend: ABILITY.shield,
  help: ABILITY.heal,
  danger: UI.warn,
  regroup: UI.flag,
};

const WEATHER: Record<WeatherKind, string> = {
  downpour:
    F('M7 13.6a4.2 4.2 0 0 1-.6-8.36A5.2 5.2 0 0 1 16.4 4.6a4.6 4.6 0 0 1 .6 9z') +
    S('M7.4 16.4l-1.4 4M12 16.4l-1.4 4M16.6 16.4l-1.4 4', 2),
  gale: UI.air,
  heatwave: F(C(12, 9.4, 4.2)) + S('M12 1.8v1.8M5.2 4.6l1.3 1.3M18.8 4.6l-1.3 1.3M2.8 10.4h1.8M19.4 10.4h1.8', 1.8) + S('M3 17.2c1.5-1.4 3-1.4 4.5 0s3 1.4 4.5 0 3-1.4 4.5 0 3 1.4 4.5 0M3 21c1.5-1.4 3-1.4 4.5 0s3 1.4 4.5 0 3-1.4 4.5 0 3 1.4 4.5 0', 1.6),
  fog: S('M3 6.4h13M7 10.2h14M3 14h15M6 17.8h15', 2.2),
  thunderhead: ABILITY.storm,
  hush: F('M15.4 2.8a9.4 9.4 0 1 0 5.8 15.8A8.2 8.2 0 0 1 15.4 2.8z'),
};

// ---- public API -------------------------------------------------------------

const wrap = (inner: string, cls = 'ff-ico'): string =>
  `<svg class="${cls}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">${inner}</svg>`;

/** Inner SVG markup (no <svg> wrapper) of an ability icon, for composing into larger drawings. */
export const abilityGlyph = (id: IconId): string => ABILITY[id] ?? ABILITY.orb;

/** Ability icon as an <svg> string. */
export const abilityIcon = (id: IconId): string => wrap(abilityGlyph(id));

/** Status icon by status name (STATUS_NAMES entry) or HUD buff id. */
export const statusIcon = (name: string | HudBuffId): string => wrap(STATUS[name] ?? UI.unbound);

export const uiIcon = (id: UiIconId): string => wrap(UI[id]);
export const pingIcon = (kind: PingKind): string => wrap(PING[kind]);
export const weatherIcon = (kind: WeatherKind): string => wrap(WEATHER[kind]);

/** Inner markup of an interface mark, for composing. */
export const uiGlyph = (id: UiIconId): string => UI[id];

/** The bell silhouette used by the game emblem. */
export const BELL_PATH = BELL;
export const BELL_CLAPPER_PATH = BELL_CLAPPER;

/** Every icon id of each set, for the icon sheet in the demo. */
export const UI_ICON_IDS = Object.keys(UI) as UiIconId[];
export const STATUS_ICON_IDS = Object.keys(STATUS);
export const PING_ICON_IDS = Object.keys(PING) as PingKind[];
export const WEATHER_ICON_IDS = Object.keys(WEATHER) as WeatherKind[];
