// Bottom-left: fighter roundel, health with shield overlay and trailing damage
// ghost, Breath with its winded state, the strain percentage for knockback
// modes, and the stack of status chips.

import type { HudBuffId, HudState, HudStatus } from '../api';
import type { Status } from '../../sim/types';
import { statusMeta, type UiCtx } from '../ctx';
import { clamp01, h, markup, play, setText, toggle } from '../dom';
import { fighterEmblem } from '../emblem';
import { abilityIcon, statusIcon } from '../icons';

interface Chip {
  el: HTMLElement;
  time: HTMLElement;
  bar: HTMLElement;
  text: string;
  frac: number;
  seen: boolean;
}

const GHOST_HOLD = 0.45;
const GHOST_SPEED = 0.85;

export class Vitals {
  readonly el: HTMLElement;
  private emblem: HTMLElement;
  private hpNum: HTMLElement;
  private hpMax: HTMLElement;
  private shieldNum: HTMLElement;
  private shieldVal: HTMLElement;
  private fill: HTMLElement;
  private ghost: HTMLElement;
  private shieldBar: HTMLElement;
  private ticks: HTMLElement;
  private breathFill: HTMLElement;
  private hpBar: HTMLElement;
  private strainNum: HTMLElement;
  private statusBox: HTMLElement;

  private fighterId = '';
  private hp = -1;
  private maxHp = -1;
  private shield = -1;
  private total = -1;
  private breathFrac = -1;
  private winded = false;
  private low = false;
  private strain: number | null | undefined = undefined;
  private strainShown = -1;
  private hpFrac = 1;
  private ghostFrac = 1;
  private ghostHold = 0;
  private ghostDrawn = -1;
  private chips = new Map<Status | HudBuffId, Chip>();

  constructor(private ctx: UiCtx) {
    this.statusBox = h('div', 'ff-statuses');
    this.emblem = h('div', 'ff-vitals__emblem');
    this.hpNum = h('span', 'ff-vitals__hp', '0');
    this.hpMax = h('span', 'ff-vitals__max', '');
    this.shieldVal = h('span', null, '');
    this.shieldNum = h('span', 'ff-vitals__shield', markup('span', 'ff-i', abilityIcon('shield')), this.shieldVal);
    this.shieldNum.hidden = true;
    const windedLabel = h('span', 'ff-vitals__label', 'WINDED');
    this.ghost = h('i', 'ff-bar__ghost');
    this.fill = h('i', 'ff-bar__fill');
    this.shieldBar = h('i', 'ff-bar__shield');
    this.ticks = h('i', 'ff-bar__ticks');
    this.breathFill = h('i', 'ff-bar__fill');
    this.strainNum = h('b', null, '0%');
    this.hpBar = h('div', 'ff-bar ff-bar--hp', this.ghost, this.fill, this.shieldBar, this.ticks);
    this.el = h('div', 'ff-vitals',
      this.statusBox,
      h('div', 'ff-vitals__row',
        this.emblem,
        h('div', 'ff-vitals__main',
          h('div', 'ff-vitals__strain', this.strainNum, h('span', null, 'Strain')),
          h('div', 'ff-vitals__top', this.hpNum, this.hpMax, this.shieldNum, windedLabel),
          this.hpBar,
          h('div', 'ff-bar ff-bar--breath', this.breathFill),
        ),
      ),
    );
  }

  /** Fighter definitions were replaced. */
  invalidate(): void { this.fighterId = '\u0000'; }

  set(s: HudState): void {
    if (s.fighterId !== this.fighterId) {
      this.fighterId = s.fighterId;
      const def = this.ctx.fighters.get(s.fighterId);
      this.emblem.innerHTML = def ? fighterEmblem(def) : '';
      // A new fighter is a new health pool: do not animate a ghost across the change.
      this.ghostFrac = -1;
    }

    const maxHp = Math.max(1, s.maxHp);
    const hp = Math.max(0, s.hp);
    const shield = Math.max(0, s.shield);
    const total = Math.max(maxHp, hp + shield);
    if (total !== this.total || maxHp !== this.maxHp) {
      this.ticks.style.setProperty('--seg', `${(25 / total) * 100}%`);
    }
    if (hp !== this.hp || total !== this.total) {
      const frac = hp / total;
      if (this.hp >= 0 && hp > this.hp + 2 && this.ghostFrac >= 0) {
        play(this.hpBar, [{ filter: 'brightness(1.7) drop-shadow(0 0 6px rgba(143,214,127,.9))' }, { filter: 'brightness(1) drop-shadow(0 0 0 rgba(143,214,127,0))' }], 480);
      }
      if (frac < this.hpFrac) this.ghostHold = GHOST_HOLD;
      this.hpFrac = frac;
      if (this.ghostFrac < 0) this.ghostFrac = frac;
      this.fill.style.transform = `scaleX(${frac.toFixed(4)})`;
      setText(this.hpNum, String(Math.ceil(hp)));
      const low = hp / maxHp < 0.3 && hp > 0;
      if (low !== this.low) { this.low = low; toggle(this.el, 'is-low', low); }
    }
    if (maxHp !== this.maxHp) setText(this.hpMax, `/ ${Math.round(maxHp)}`);
    if (shield !== this.shield || hp !== this.hp || total !== this.total) {
      const on = shield > 0.5;
      this.shieldNum.hidden = !on;
      if (on) setText(this.shieldVal, String(Math.ceil(shield)));
      this.shieldBar.style.transform = `translateX(${((hp / total) * 100).toFixed(2)}%) scaleX(${(shield / total).toFixed(4)})`;
    }
    this.hp = hp;
    this.maxHp = maxHp;
    this.shield = shield;
    this.total = total;

    const bf = clamp01(s.breath / Math.max(1, s.breathMax));
    if (Math.abs(bf - this.breathFrac) > 0.002) {
      this.breathFrac = bf;
      this.breathFill.style.transform = `scaleX(${bf.toFixed(3)})`;
    }
    if (s.winded !== this.winded) {
      this.winded = s.winded;
      toggle(this.el, 'is-winded', s.winded);
    }

    if (s.strain !== this.strain) {
      const was = this.strain;
      this.strain = s.strain;
      if ((s.strain === null) !== (was === null) || was === undefined) toggle(this.el, 'is-strain', s.strain !== null);
      if (s.strain !== null) {
        const shown = Math.round(s.strain);
        if (shown !== this.strainShown) {
          if (shown > this.strainShown && this.strainShown >= 0) {
            play(this.strainNum, [{ transform: 'scale(1.28)' }, { transform: 'scale(1)' }], 220);
          }
          this.strainShown = shown;
          setText(this.strainNum, `${shown}%`);
          // Cream at 0, amber by 100, coral from 180.
          const t = clamp01(shown / 100), t2 = clamp01((shown - 100) / 80);
          const r = 246 + (240 - 246) * t + (236 - 240) * t2;
          const g = 236 + (180 - 236) * t + (95 - 180) * t2;
          const b = 216 + (69 - 216) * t + (71 - 69) * t2;
          this.strainNum.style.setProperty('--strain', `rgb(${r | 0},${g | 0},${b | 0})`);
        }
      } else {
        this.strainShown = -1;
      }
    }

    this.setStatuses(s.statuses);
  }

  private setStatuses(list: HudStatus[]): void {
    for (const c of this.chips.values()) c.seen = false;
    for (let i = 0; i < list.length; i++) {
      const st = list[i];
      let chip = this.chips.get(st.id);
      if (!chip) {
        const meta = statusMeta(st.id);
        const time = h('span', 'ff-status__t', '');
        const bar = h('i', 'ff-status__bar');
        const el = h('div', meta.good ? 'ff-status is-good' : 'ff-status',
          markup('span', 'ff-status__ico', statusIcon(meta.key)),
          h('span', null, meta.name), time, bar);
        el.style.setProperty('--c', meta.color);
        chip = { el, time, bar, text: '', frac: -1, seen: true };
        this.chips.set(st.id, chip);
        this.statusBox.append(el);
      }
      chip.seen = true;
      const timed = st.remaining < 600;
      const text = !timed ? '' : st.remaining >= 9.95 ? String(Math.ceil(st.remaining)) : Math.max(0, st.remaining).toFixed(1);
      if (text !== chip.text) {
        chip.text = text;
        chip.time.textContent = text;
        chip.time.hidden = !timed;
      }
      const frac = timed && st.total > 0 ? clamp01(st.remaining / st.total) : -1;
      if (Math.abs(frac - chip.frac) > 0.01) {
        chip.frac = frac;
        chip.bar.hidden = frac < 0;
        if (frac >= 0) chip.bar.style.transform = `scaleX(${frac.toFixed(3)})`;
      }
    }
    for (const [id, c] of this.chips) {
      if (!c.seen) {
        c.el.remove();
        this.chips.delete(id);
      }
    }
  }

  update(dt: number): void {
    // Damage ghost: holds for a beat, then drains toward the real value.
    if (this.ghostFrac > this.hpFrac) {
      if (this.ghostHold > 0) this.ghostHold -= dt;
      else this.ghostFrac = Math.max(this.hpFrac, this.ghostFrac - Math.max(GHOST_SPEED * (this.ghostFrac - this.hpFrac) * 4, 0.25) * dt);
    } else if (this.ghostFrac >= 0) {
      this.ghostFrac = this.hpFrac;
    }
    if (Math.abs(this.ghostFrac - this.ghostDrawn) > 0.0015) {
      this.ghostDrawn = this.ghostFrac;
      this.ghost.style.transform = `scaleX(${Math.max(0, this.ghostFrac).toFixed(4)})`;
    }
  }
}
