// Award ceremony: one card per player revealed in turn, then the final
// standings and a button that copies a shareable result card.

import type { AwardsData } from '../api';
import { button, h, markup, setText } from '../dom';
import { fighterEmblem, fighterTextColor } from '../emblem';
import type { ScreenView, UiHost } from '../host';
import { uiIcon } from '../icons';
import { renderResultCard, shareResultCard } from '../resultcard';

const FIRST = 0.7;
const STEP = 1.2;

export class AwardsScreen implements ScreenView {
  readonly el: HTMLElement;
  private eyebrow: HTMLElement;
  private headline: HTMLElement;
  private highlight: HTMLElement;
  private cardsEl: HTMLElement;
  private stand: HTMLElement;
  private rows: HTMLElement;
  private cont: HTMLElement;
  private cards: HTMLElement[] = [];
  private data: AwardsData | null = null;
  private t = 0;
  private revealed = 0;
  private standShown = false;
  private step = STEP;
  private left = -1;

  constructor(private host: UiHost) {
    this.eyebrow = h('div', 'ff-eyebrow', '');
    this.headline = h('h1', 'ff-display', '');
    this.highlight = h('p', 'ff-awards__hl', '');
    this.cardsEl = h('div', 'ff-awards__cards');
    this.rows = h('div', 'ff-awards__rows');
    this.cont = h('span', null, 'Continue');
    const copy = button('ff-btn', [markup('span', 'ff-i', uiIcon('copy')), 'Copy result card'], () => { void this.copy(); });
    const go = button('ff-btn ff-btn--primary', this.cont, () => host.back());
    this.stand = h('div', 'ff-panel ff-awards__stand',
      h('h3', 'ff-eyebrow', 'Final standings'),
      h('div', 'ff-arow ff-arow--head', h('span'), h('span'), h('span', null, 'Fighter'), h('span', 'n', 'Score'), h('span', 'n', 'KOs'), h('span', 'n', 'Downs')),
      this.rows,
      h('div', 'ff-awards__btns', copy, go));
    this.el = h('div', 'ff-screen ff-awards',
      h('div', 'ff-awards__head', this.eyebrow, this.headline, this.highlight),
      h('div', 'ff-awards__body', this.cardsEl, this.stand));
    // A click anywhere skips the reveal.
    this.el.addEventListener('mousedown', () => { if (this.data && !this.standShown) this.t = 1e6; });
  }

  set(data: AwardsData): void {
    this.data = data;
    const ctx = this.host.ctx;
    setText(this.eyebrow, `${data.modeName} · results`);
    setText(this.headline, data.headline);
    setText(this.highlight, data.highlight ?? '');
    this.highlight.hidden = !data.highlight;

    this.cards = data.awards.slice(0, 8).map((a) => {
      const def = ctx.fighters.get(a.fighterId);
      const name = h('span', 'ff-award__name', a.name);
      if (def) name.style.color = fighterTextColor(def.colors);
      return h('div', a.me ? 'ff-award is-me' : 'ff-award',
        markup('div', 'ff-award__emblem', def ? fighterEmblem(def) : ''),
        h('div', 'ff-award__title', a.title),
        h('div', 'ff-award__stat', a.stat),
        h('div', 'ff-award__who', name, a.me ? h('span', 'ff-tag', 'You') : null));
    });
    this.cardsEl.replaceChildren(...this.cards);
    this.cardsEl.dataset.n = String(this.cards.length);

    this.rows.replaceChildren(...data.standings.slice(0, 8).map((r) => {
      const def = ctx.fighters.get(r.fighterId);
      const name = h('b', null, r.name);
      if (def) name.style.color = fighterTextColor(def.colors);
      return h('div', `ff-arow${r.me ? ' is-me' : ''}${r.place === 1 ? ' is-first' : ''}`,
        h('span', 'ff-arow__place', r.place === 1 ? markup('span', 'ff-i', uiIcon('crown')) : String(r.place)),
        markup('span', 'ff-arow__emblem', def ? fighterEmblem(def) : ''),
        name,
        h('span', 'n ff-arow__score', String(r.score)),
        h('span', 'n', String(r.kos)),
        h('span', 'n is-dim', String(r.deaths)));
    }));

    // Fit every reveal into the first two thirds of the ceremony.
    const total = data.seconds ?? 20;
    this.step = Math.min(STEP, Math.max(0.45, (total * 0.62 - FIRST) / Math.max(1, this.cards.length)));
    this.restart();
  }

  private restart(): void {
    this.t = 0;
    this.revealed = 0;
    this.standShown = false;
    this.left = -1;
    for (const c of this.cards) c.classList.remove('is-in');
    this.stand.classList.remove('is-in');
    setText(this.cont, 'Continue');
  }

  enter(): void {
    if (this.data) this.restart();
  }

  update(dt: number): void {
    if (!this.data) return;
    this.t += dt;
    const want = Math.min(this.cards.length, this.t < FIRST ? 0 : 1 + Math.floor((this.t - FIRST) / this.step));
    while (this.revealed < want) this.cards[this.revealed++].classList.add('is-in');
    if (!this.standShown && this.revealed >= this.cards.length && this.t >= FIRST + this.cards.length * this.step - this.step * 0.3) {
      this.standShown = true;
      this.stand.classList.add('is-in');
      // The skip click may have jumped the clock: carry on counting from the natural end.
      if (this.t > 1e5) this.t = FIRST + this.cards.length * this.step;
    }
    const left = Math.max(0, Math.ceil((this.data.seconds ?? 20) - Math.min(this.t, 1e5)));
    if (left !== this.left) {
      this.left = left;
      setText(this.cont, left > 0 ? `Continue · ${left}` : 'Continue');
    }
  }

  private async copy(): Promise<void> {
    if (!this.data) return;
    const canvas = renderResultCard(this.data, this.host.ctx.fighters);
    const how = await shareResultCard(canvas);
    if (how === 'copied') this.host.toast('Result card copied — paste it anywhere', 'good');
    else if (how === 'downloaded') this.host.toast('Result card saved as a PNG', 'good');
    else this.host.toast('Could not make the result card', 'warn');
  }
}
