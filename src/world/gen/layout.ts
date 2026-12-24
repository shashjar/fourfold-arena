// Hand-authored layout template for the Isle of Quire.
//
// The seed only varies detail (noise, prop scatter, small offsets). The big
// shapes — where the lake is, where each landmark stands — are fixed here so
// that the world is designed rather than random, and so that terrain,
// structures, gameplay and bots can all agree on where things are.
//
// Coordinates: metres, +X east, +Z south (north is -Z), +Y up.

import { LAKE_LEVEL } from '../api';

export interface P2 { x: number; z: number }

/** Polar helper: bearing in degrees clockwise from north, distance from the island centre. */
export const polar = (bearingDeg: number, r: number): P2 => {
  const a = (bearingDeg * Math.PI) / 180;
  return { x: Math.sin(a) * r, z: -Math.cos(a) * r };
};

// ---- Island outline ---------------------------------------------------------

/** Mean radius of the coastline (noise makes coves and capes of about ±28 m). */
export const ISLAND_RADIUS = 352;
/** Mean radius of the crater lake shore. */
export const LAKE_RADIUS = 96;
/** Deepest lake bed height. Draining the lake by 12 m exposes the bed outside this central pit. */
export const LAKE_BED = LAKE_LEVEL - 20;
/** Radius of the crest of the caldera rim. */
export const RIM_RADIUS = 208;
/** Typical crest height of the rim (varies by region). */
export const RIM_HEIGHT = 54;
/** The Round: ring road between the lake shore and the rim. */
export const ROUND_RADIUS = 150;
export const ROUND_WIDTH = 5;
/** Coastal loop path radius (follows the coast loosely). */
export const COAST_PATH_RADIUS = 305;

// ---- The Rest (central needle) ----------------------------------------------

export const REST = {
  x: 0, z: 0,
  /** Islet the needle stands on. */
  isletRadius: 17,
  isletTop: LAKE_LEVEL + 4,
  /** Needle height above the islet top. */
  needleHeight: 90,
  needleBaseRadius: 8.5,
  needleTopRadius: 4.2,
  /** Sunken chamber on the lake bed, exposed when the lake drains. */
  sunken: { x: 34, z: 22, r: 9 },
};

// ---- Rivers ("the Strings") -------------------------------------------------
// Each leaves the lake through a notch in the rim and descends to the sea.
// Points are (x, z) centre-line vertices from lake shore to coast.

export interface RiverSpec {
  id: string;
  name: string;
  width: number;
  /** Water depth in the channel. */
  depth: number;
  points: P2[];
}

export const RIVERS: RiverSpec[] = [
  {
    id: 'north', name: 'North String', width: 7, depth: 0.7,
    // Cuts a gorge through Reedcrown; Tremolo Falls is the drop near (22, -214).
    points: [polar(6, 92), polar(9, 140), polar(5, 190), polar(7, 216), polar(12, 262), polar(8, 310), polar(10, 362)],
  },
  {
    id: 'east', name: 'East String', width: 6, depth: 0.6,
    // Runs along the north edge of Kiln Chorus and meets the tip of the lava rift (steam).
    points: [polar(72, 92), polar(70, 150), polar(64, 205), polar(60, 250), polar(66, 300), polar(70, 362)],
  },
  {
    id: 'south', name: 'South String', width: 9, depth: 0.8,
    // Feeds the Scale Terraces: eight stepped pools down to the sea.
    points: [polar(180, 92), polar(180, 122), polar(178, 340), polar(180, 364)],
  },
  {
    id: 'west', name: 'West String', width: 6, depth: 0.6,
    // Winds through the Drumhead canyon maze.
    points: [polar(262, 92), polar(258, 150), polar(266, 200), polar(259, 250), polar(268, 300), polar(264, 362)],
  },
];

// ---- Scale Terraces ---------------------------------------------------------

export interface TerracePool { x: number; z: number; level: number; halfWidth: number; halfLength: number }
/** Eight crescent pools stepping down from just below the lake to just above the sea. */
export const TERRACE_POOLS: TerracePool[] = Array.from({ length: 8 }, (_, i) => {
  const z = 128 + i * 26.5;
  const wobble = [0, 6, -5, 8, -7, 4, -6, 2][i];
  return { x: wobble, z, level: LAKE_LEVEL - 3.5 * (i + 1), halfWidth: 20 + (i % 3) * 5 + (i === 7 ? 8 : 0), halfLength: 10.5 };
});

// ---- Regions and landmarks ---------------------------------------------------

export const HUB = {
  // Tuning Green: a walled meadow on the south-west shelf inside the caldera.
  center: polar(225, 142),
  radius: 40,
  height: LAKE_LEVEL + 3,
  gong: polar(222, 118),
  duelRing: { ...polar(232, 166), r: 11 },
  /** Eight lesson stones stand on an arc of this radius around the centre. */
  lessonArcRadius: 21,
  dummies: [polar(214, 148), polar(217, 156), polar(211, 158)],
  pierStart: polar(225, 108),
};

export const REEDCROWN = {
  // North. Karst pinnacles. The crown: a ring of spires around the summit.
  summit: { ...polar(0, 258), height: 142 },
  fieldInner: 172, fieldOuter: 338, bearingFrom: -42, bearingTo: 42,
  baseHeight: 58,
  /** Flat-topped spire carrying the Reedcrown Voice. */
  voiceSpire: { ...polar(9, 292), top: 118, r: 6 },
  hotSprings: [{ ...polar(-22, 232), r: 6 }, { ...polar(-27, 246), r: 4.5 }, { ...polar(-18, 250), r: 5 }],
  trebleStair: polar(-6, 178),
  tremoloFalls: polar(6, 214),
};

export const BELLOWS = {
  // North-east border gorge with a periodic updraft.
  ...polar(47, 252),
  gorgeLength: 70, gorgeWidth: 14, floor: 30,
  updraft: { r: 9, h: 85, lift: 46, period: 20, active: 6 },
};

export const KILN = {
  // East. Black basalt terraces and the lava rift.
  center: polar(92, 262),
  terraceBase: 46, terraceStep: 6,
  /** Centre-line of the lava rift, north to south. */
  rift: [{ x: 214, z: -96 }, { x: 236, z: -34 }, { x: 226, z: 34 }, { x: 246, z: 104 }] as P2[],
  riftWidth: 15,
  /** Lava surface sits this far below the surrounding terrace. */
  riftDepth: 7,
  /** Vents that flare in sequence (the Chorus). */
  vents: [{ x: 272, z: -58 }, { x: 284, z: -30 }, { x: 290, z: 0 }, { x: 284, z: 30 }, { x: 272, z: 58 }] as P2[],
  ventPeriod: 10, ventActive: 1.6,
  /** Obsidian bridges across the rift (z positions along it). */
  glasswalk: [-62, 2, 70],
  /** Lava pool with a central islet carrying the Kiln Voice. */
  crucible: { x: 302, z: 86, r: 23, isletR: 6.5 },
  steamVent: { x: 210, z: -104 },
};

export const FEN = {
  // South-east lowland marsh.
  ...polar(141, 276), r: 62, height: 2.4,
};

export const TINES = {
  // Twin sea stacks off the south coast with a causeway exposed at low tide.
  a: { x: 92, z: 371, r: 9, top: 34 },
  b: { x: 117, z: 379, r: 8, top: 30 },
  causewayFrom: { x: 96, z: 338 },
  causewayHeight: -0.55,
};

export const DRUMHEAD = {
  // West. Ochre mesas and a canyon maze.
  mesa: { x: -262, z: -8, r: 32, top: 80 },
  canyonFloor: 38,
  /** Other mesas: centre, radii, top height, rotation. */
  mesas: [
    { x: -214, z: 42, rx: 30, rz: 22, top: 70, rot: 0.5 },
    { x: -296, z: 52, rx: 26, rz: 34, top: 74, rot: -0.3 },
    { x: -318, z: -48, rx: 24, rz: 30, top: 66, rot: 0.9 },
    { x: -228, z: -62, rx: 20, rz: 28, top: 72, rot: -0.7 },
    { x: -196, z: -10, rx: 16, rz: 20, top: 64, rot: 0.2 },
    { x: -272, z: 104, rx: 28, rz: 20, top: 62, rot: 1.2 },
  ],
  knuckles: { ...polar(294, 236), r: 44 },
  quarry: { x: -300, z: 96, r: 30, floor: 24 },
  sinkholes: [{ x: -236, z: 76, r: 9 }, { x: -326, z: -6, r: 7 }],
  voice: { x: -338, z: -92 },
  fretstones: { x: -172, z: 22 },
};

export const HUSH_GROVE = { ...polar(315, 236), r: 52, height: 50 };
export const LOWING_COVE = { ...polar(226, 322), r: 46 };
export const CODA_POINT = { ...polar(46, 340) };
export const CLAPPER_ROCK = { ...polar(316, 336) };
export const DESCANT_RIDGE = { ...polar(32, 232) };

/** Floating arena for the Ledgefall mode, above the lake east of the needle. */
export const LEDGEFALL = { x: 52, z: -34, y: LAKE_LEVEL + 44, r: 15 };

/** The four Voices (bell shrines), one per element. */
export const VOICES = {
  air: { x: REEDCROWN.voiceSpire.x, z: REEDCROWN.voiceSpire.z },
  fire: { x: KILN.crucible.x, z: KILN.crucible.z },
  water: { x: -30, z: 262 },
  earth: { x: DRUMHEAD.voice.x, z: DRUMHEAD.voice.z },
};

/** Tide: the sea level oscillates by this amplitude with this period (seconds). */
export const TIDE_AMPLITUDE = 1.2;
export const TIDE_PERIOD = 240;
/** How far the lake drains when the fifth Voice sounds, and for how long. */
export const LAKE_DRAIN = 12;
export const LAKE_DRAIN_SECONDS = 180;

/** Inscriptions for waystones. Short original flavour text; the mystery of what the island's music is for. */
export const INSCRIPTIONS: string[] = [
  'Four to sing. One to keep silent. Do not ask which.',
  'We tuned the stone until the stone tuned us.',
  'When the Bowl empties, listen with your feet.',
  'A bell is a question. The echo is not the answer.',
  'The wind was the first of us to learn the song.',
  'Strike nothing in anger that you cannot stop from ringing.',
  'Every generation the island drifts flat. Every generation someone must hit it.',
  'The Kiln keeps time. Count the flares before you cross.',
  'Water remembers the order. Ask it when it rains.',
  'The Rest is not broken. It is waiting.',
  'Lullaby or alarm? The founders argued until the bronze cooled.',
  'What sleeps under the Bowl has never heard silence.',
];
