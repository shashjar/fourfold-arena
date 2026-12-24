// The four Voices: bell shrines of air, fire, water and earth.

import { TAU } from '../../core/math';
import { SEA_LEVEL, Surface } from '../api';
import { yawToward, type Kit, type Mat, type Site } from './kit';
import { VOICES } from './layout';
import { WIND_YAW } from './struct-plan';

export type VoiceElement = 'air' | 'fire' | 'water' | 'earth';

interface VoiceStyle {
  element: VoiceElement;
  name: string;
  cloth: Mat;
  glow: Mat;
  /** Stone of the drum and of the pillars. */
  drum: Mat;
  pillar: Mat;
  /** Pillar thickness and height. */
  pillarD: number;
  pillarH: number;
}

const STYLES: Record<VoiceElement, VoiceStyle> = {
  air: { element: 'air', name: 'Reedcrown Voice', cloth: 'clothWhite', glow: 'glowWhite', drum: 'drystone', pillar: 'limestone', pillarD: 0.62, pillarH: 4.5 },
  fire: { element: 'fire', name: 'Kiln Voice', cloth: 'clothRed', glow: 'glowAmber', drum: 'drystoneDark', pillar: 'basalt', pillarD: 0.86, pillarH: 3.7 },
  water: { element: 'water', name: 'Terrace Voice', cloth: 'clothBlue', glow: 'glowTeal', drum: 'drystone', pillar: 'drystone', pillarD: 0.8, pillarH: 4.0 },
  earth: { element: 'earth', name: 'Drumhead Voice', cloth: 'clothGold', glow: 'glowOchre', drum: 'drystone', pillar: 'limestone', pillarD: 1.12, pillarH: 3.6 },
};

const R0 = 4.4;
const FLOOR = 0.7;

/** Element accents: what makes each Voice its own. */
const accents = (k: Kit, st: VoiceStyle, beamY: number, rp: number): void => {
  const wind = WIND_YAW - k.yaw;
  switch (st.element) {
    case 'air': {
      // Wind-socks either side, and a ring of small chimes under the eave.
      k.windsock(R0 - 0.5, 0.35, 0, 6.6, wind, ['clothWhite', 'clothBlue', 'clothWhite', 'clothBlue'], 1.15);
      k.windsock(-(R0 - 0.5), 0.35, 0, 5.6, wind, ['clothWhite', 'clothGold', 'clothWhite', 'clothGold'], 1.0);
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * TAU + 0.2;
        k.bell(Math.sin(a) * (rp + 0.5), beamY - 0.62, Math.cos(a) * (rp + 0.5), 0.3, 0.42, 'bronze', { segments: 6 });
        k.cyl(Math.sin(a) * (rp + 0.5), beamY - 0.22, Math.cos(a) * (rp + 0.5), 0.04, 0.24, 'woodDark', { segments: 4 });
      }
      break;
    }
    case 'fire': {
      // Bronze braziers between the pillars, burning low.
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * TAU;
        const bx = Math.sin(a) * (R0 - 0.75), bz = Math.cos(a) * (R0 - 0.75);
        if (i === 0) continue; // keep the front step clear
        k.cyl(bx, 0.35, bz, 0.3, 0.75, 'bronze', { segments: 6, taper: 0.7 });
        k.cyl(bx, 1.1, bz, 0.5, 0.34, 'bronze', { segments: 8, taper: 1.9 });
        k.cone(bx, 1.4, bz, 0.7, 0.62, 'glowAmber', { segments: 6 });
        k.colCyl(bx, 0.35, bz, 0.42, 1.1, Surface.Bronze);
      }
      k.cyl(0, FLOOR - 0.02, 0, (R0 - 0.74) * 2, 0.05, 'basalt', { segments: 16 });
      break;
    }
    case 'water': {
      // A band of teal and cream tiles around the drum.
      k.tileBand(0, 0.06, 0, R0 + 0.02, 0.26, 24, ['tile', 'plaster'], 0);
      k.tileBand(0, 0.4, 0, R0 - 0.68, 0.26, 20, ['plaster', 'tile'], 0.1);
      break;
    }
    case 'earth': {
      // Rough boulders heaped against the drum, and a heavy bronze collar on each pillar.
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * TAU + 0.9;
        const d = 1.2 + ((i * 7) % 3) * 0.35;
        k.part('sphere', Math.sin(a) * (R0 + 0.35), -0.45, Math.cos(a) * (R0 + 0.35), d * 1.25, d, d, 'limestone', { segments: 6, yaw: a * 2.1 });
        k.colSphere(Math.sin(a) * (R0 + 0.35), -0.45 + d / 2, Math.cos(a) * (R0 + 0.35), d * 0.52, Surface.Rock);
      }
      break;
    }
  }
};

/** One Voice. The front step faces `face`. */
export function buildVoice(site: Site, element: VoiceElement, face: { x: number; z: number }): void {
  const st = STYLES[element];
  const { x, z } = VOICES[element];
  let ground = site.ground(x, z);
  const fluid = site.fluid(x, z);
  const minBase = fluid ? fluid.level + 0.6 : SEA_LEVEL + 1.2;
  const baseY = Math.max(ground, minBase);
  const k = site.struct(`voice:${element}`, 'bellShrine', x, z, { y: baseY, yaw: yawToward(face.x - x, face.z - z), name: st.name });
  if (baseY > ground + 0.05) {
    k.cyl(0, ground - baseY - 1.5, 0, R0 * 2.9, baseY - ground + 1.4, 'drystoneDark', { segments: 10, taper: 0.76 });
    k.colCyl(0, ground - baseY - 1.5, 0, R0 * 1.25, baseY - ground + 1.4, Surface.Stone);
    ground = baseY;
  }

  // Drum: two shallow rings you can walk up.
  k.cyl(0, -1.8, 0, R0 * 2, 2.15, st.drum, { segments: 16, taper: 0.985 });
  k.cyl(0, 0.35, 0, (R0 - 0.7) * 2, 0.35, st.drum, { segments: 16 });
  k.colCyl(0, -1.8, 0, R0, 2.15, Surface.Stone);
  k.colCyl(0, 0.35, 0, R0 - 0.7, 0.35, Surface.Stone);
  // Glow inlaid in the floor around the bell.
  k.ring(0, FLOOR - 0.03, 0, 4.0, 0.07, 0.8, st.glow, { segments: 16 });
  k.ring(0, FLOOR - 0.03, 0, 4.5, 0.06, 0.9, 'bronze', { segments: 16 });

  // Four pillars carrying a ring beam.
  const rp = R0 - 1.42;
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU + TAU / 8;
    const px = Math.sin(a) * rp, pz = Math.cos(a) * rp;
    k.cyl(px, FLOOR, pz, st.pillarD * 1.5, 0.32, 'drystoneDark', { segments: 6 });
    k.cyl(px, FLOOR + 0.32, pz, st.pillarD, st.pillarH - 0.32, st.pillar, { segments: 8, taper: 0.78 });
    k.cyl(px, FLOOR + st.pillarH * 0.62, pz, st.pillarD * 0.98, 0.16, 'bronze', { segments: 8 });
    k.cyl(px, FLOOR + st.pillarH - 0.24, pz, st.pillarD * 0.8, 0.24, 'bronze', { segments: 6, taper: 1.5 });
    k.colCyl(px, FLOOR, pz, st.pillarD * 0.5, st.pillarH, Surface.Stone);
  }
  const beamY = FLOOR + st.pillarH;
  k.ring(0, beamY, 0, (rp + 0.72) * 2, 0.5, 0.62, 'drystoneDark', { segments: 16 });
  k.ring(0, beamY + 0.14, 0, (rp + 0.78) * 2, 0.16, 0.9, st.glow, { segments: 16 });

  // Dome and finial.
  const rd = rp + 0.55;
  const top = k.domeCap(0, beamY + 0.5, 0, rd, rd * 0.78, { yaw: 0.5, segments: 12 });
  k.colCyl(0, beamY, 0, rd, 0.5 + rd * 0.5, Surface.Bronze);
  k.pennant(0, top - 0.75, 0, WIND_YAW - k.yaw, 1.5, 0.55, st.cloth);

  // The bell, with a clapper that glows in the element's colour.
  const d = 2.0, h = 2.15, lip = FLOOR + 1.2;
  k.hangBell(0, lip, 0, d, h, beamY + 0.9, { clapper: st.glow, segments: 12 });
  k.colCyl(0, lip, 0, d * 0.38, h, Surface.Bronze, { tag: `bell:${element}` });

  // Cloth: long banners hung from the beam on the two flanks.
  for (const side of [-1, 1]) {
    const bx = side * (rp + 0.74);
    k.box(bx, beamY - 2.0, 0, 0.06, 2.0, 1.1, st.cloth, { roll: side * -0.05 });
    k.prism(bx, beamY - 2.44, 0, 0.06, 0.45, 1.1, st.cloth, { roll: Math.PI + side * -0.05 });
    k.box(bx, beamY - 0.04, 0, 0.14, 0.1, 1.3, 'bronze');
  }
  // A front step.
  k.box(0, -0.9, R0 + 0.3, 2.4, 1.08, 1.0, 'drystoneDark', { col: Surface.Stone });

  accents(k, st, beamY, rp);

  site.poi('bellShrine', `voice:${element}`, st.name, x, k.oy + FLOOR, z, 7, { element, bell: `bell:${element}` });
}

export function buildVoices(site: Site, faces: Record<VoiceElement, { x: number; z: number }>): void {
  (['air', 'fire', 'water', 'earth'] as VoiceElement[]).forEach((e) => buildVoice(site, e, faces[e]));
}
