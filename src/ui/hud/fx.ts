// Full-screen effect layers the game drives by number (each 0–1). They sit
// under every other piece of interface and never take pointer events.

import type { HudFx } from '../api';
import { clamp01, h } from '../dom';

type Key = keyof HudFx;
const KEYS: Key[] = ['underwater', 'hush', 'frost', 'burn', 'blind', 'damage', 'lowHealth'];
const CLASS: Record<Key, string> = {
  damage: 'ff-fx__damage',
  lowHealth: 'ff-fx__low',
  blind: 'ff-fx__blind',
  frost: 'ff-fx__frost',
  burn: 'ff-fx__burn',
  underwater: 'ff-fx__water',
  hush: 'ff-fx__hush',
};

export class FxLayers {
  readonly el: HTMLElement;
  private layers = {} as Record<Key, HTMLElement>;
  private shown = {} as Record<Key, number>;

  constructor() {
    this.el = h('div', 'ff-fx');
    for (const k of KEYS) {
      const layer = h('i', CLASS[k]);
      this.layers[k] = layer;
      this.shown[k] = 0;
      this.el.append(layer);
    }
  }

  set(fx: HudFx): void {
    for (let i = 0; i < KEYS.length; i++) {
      const k = KEYS[i];
      const v = Math.round(clamp01(fx[k] ?? 0) * 50) / 50;
      if (v === this.shown[k]) continue;
      const was = this.shown[k];
      this.shown[k] = v;
      const el = this.layers[k];
      if ((v > 0) !== (was > 0)) el.classList.toggle('is-on', v > 0);
      if (k === 'hush') {
        el.style.setProperty('--sat', (1 - 0.85 * v).toFixed(2));
        el.style.setProperty('--bri', (1 - 0.12 * v).toFixed(2));
      } else if (k === 'blind') {
        // The clear hole shrinks from the whole screen to a small window around the crosshair.
        el.style.setProperty('--hole', `${(118 - 86 * v).toFixed(0)}%`);
        el.style.opacity = String(Math.min(1, v * 2.5));
      } else {
        el.style.opacity = String(v);
      }
    }
  }
}
