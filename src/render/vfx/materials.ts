// Tuned starting points for the erosion uber-shader (`vfx.meshEffect({ material })`).
// Spread one and override what the effect animates:
//   material: { ...EFFECT_MATERIALS.flame, scroll: [0, -2.6] }
//
// Values assume ACES + bloom at threshold 1.0: bodies sit near 1, only cores go well above.

import { ELEMENT_COLORS as E } from '../shared';
import type { EffectParams } from './effectMaterial';

export const EFFECT_MATERIALS = {
  /** Flame body: yellow where it is dense, red where it tears. Scroll it along the flame. */
  flame: { element: 'fire', intensity: 1.5, opaque: 0.25, tile: [2, 1], softness: 0.28, fresnel: 0.35, heat: 1.6, heatBias: -0.12, displaceTile: 0.8 },
  /** Fireball shell for explosions: opens yellow-hot, cools to red as `erode` rises. */
  fireball: { element: 'fire', intensity: 1.9, opaque: 0.35, tile: [3, 2], scroll: [0.1, -0.7], softness: 0.22, fresnel: 0.5, heat: 1.5, heatBias: -0.28, displace: 0.3, displaceTile: 0.7, displaceSpeed: 1.2, edgeColor: E.fire.edge, edgeWidth: 2 },
  /** Small white-hot centre. Keep it small and brief. */
  fireCore: { element: 'fire', intensity: 2.2, opaque: 0.2, tile: [2, 2], scroll: [0.3, -1], softness: 0.4, fresnel: 0.8, heat: 2, heatBias: 0.3 },
  /** Glossy water volume (orbs, whips, blobs): teal body, pale rim, sky reflection. No glow. */
  water: { element: 'water', intensity: 0.95, opaque: 0.85, tile: [2, 2], scroll: [0.15, -0.3], softness: 0.1, erode: -0.4, heatMix: [0.2, 0.7, 0], heatBias: 0.26, gloss: 0.7 },
  /** Thin water sheet (crowns, fans, waves): double-sided, tears along its masked edge. */
  waterSheet: { element: 'water', intensity: 0.9, opaque: 0.8, side: 'double', tile: [6, 1.3], scroll: [0, 0.7], softness: 0.06, maskPower: 0.5, heatMix: [0.6, 0.45, 0], heatBias: 0.36, gloss: 0.5 },
  /** Faceted, glossy, faintly translucent ice. Pale but below the bloom threshold so the facets read. */
  ice: { element: 'ice', intensity: 0.8, opaque: 0.9, flat: true, gloss: 0.5, lit: 0.5, tile: [2, 2], scroll: [0, 0], softness: 0.05, heatMix: [0, 0.5, 0], heatBias: 0.34, edgeColor: 0x9adcf0, edgeWidth: 4 },
  /** Flat-shaded solid rock that writes depth. Vary `heatBias` (0.35–0.7) per chunk for tone. */
  rock: { element: 'earth', flat: true, lit: 1, solid: true, intensity: 1, tile: [2, 2], scroll: [0, 0], softness: 0.02, erode: -1, heat: 0, heatBias: 0.5 },
  /** Crisp bright wind line for swirl, crescent and vortex geometry. */
  airLine: { element: 'air', intensity: 2.0, tile: [3, 1], scroll: [-2.2, 0], softness: 0.06, heat: 4, heatBias: 0.35, maskPower: 0.8 },
  /** Barely-there pressure shell: only the rim shows. */
  airShell: { element: 'air', intensity: 1.0, alpha: 0.32, rim: 3.2, tile: [4, 2], scroll: [0.6, 0], softness: 0.5, heat: 3, heatBias: 0.4 },
  /** Crackling violet-white plasma. */
  plasma: { element: 'lightning', intensity: 2.6, tile: [3, 2], scroll: [0, -3], softness: 0.25, fresnel: 0.6, heat: 2.2, heatBias: 0.1, displace: 0.4, displaceSpeed: 4 },
  /** Soft sunlit vapour body. */
  steam: { element: 'steam', intensity: 1, opaque: 0.6, alpha: 0.55, lit: 0.8, tile: [2, 2], scroll: [0, -0.3], softness: 0.5, fresnel: 0.8, heat: 1, heatBias: 0.55, displace: 0.3, displaceSpeed: 0.8 },
  /** Neutral force burst. */
  force: { element: 'neutral', intensity: 1.35, tile: [3, 2], scroll: [0, -1], softness: 0.3, fresnel: 0.7, heat: 1.2, heatBias: -0.25, displace: 0.3, displaceSpeed: 2, opaque: 0.35 },
} as const satisfies Record<string, EffectParams>;

export type EffectMaterialName = keyof typeof EFFECT_MATERIALS;
