// The Songbook: the player's journal of the island. Discovered places, the
// four Voices, waystone inscriptions and personal records. What has not been
// found yet is shown as a silhouette.

import type { SongbookData, SongbookWaystone } from '../api';
import { button, h, markup } from '../dom';
import { ELEMENT_COLOR } from '../emblem';
import type { ScreenView, UiHost } from '../host';
import { abilityIcon, uiIcon } from '../icons';

const EMPTY: SongbookData = { places: [], voices: [], waystones: [], records: [], seeds: { found: 0, total: 0 } };

export class SongbookScreen implements ScreenView {
  readonly el: HTMLElement;
  private summary: HTMLElement;
  private places: HTMLElement;
  private voices: HTMLElement;
  private stones: HTMLElement;
  private reading: HTMLElement;
  private records: HTMLElement;
  private data: SongbookData = EMPTY;
  private dirty = true;
  private picked = '';

  constructor(private host: UiHost) {
    this.summary = h('p', null, '');
    this.places = h('div', 'ff-places');
    this.voices = h('div', 'ff-voices');
    this.stones = h('div', 'ff-stones');
    this.reading = h('div', 'ff-reading');
    this.records = h('div', 'ff-records');
    const back = button('ff-btn ff-btn--quiet', [markup('span', 'ff-i', uiIcon('back')), 'Back'], () => host.back());
    this.el = h('div', 'ff-screen ff-songbook',
      h('div', 'ff-page',
        h('div', 'ff-page__head', back, h('div', 'ff-page__title', h('h1', 'ff-display', 'Songbook'), this.summary)),
        h('div', 'ff-song__body',
          h('section', 'ff-panel ff-song__card ff-song__card--places', h('h3', 'ff-eyebrow', 'Places'), h('div', 'ff-scroll ff-song__scroll', this.places)),
          h('div', 'ff-song__right',
            h('section', 'ff-panel ff-song__card', h('h3', 'ff-eyebrow', 'The Voices'), this.voices),
            h('section', 'ff-panel ff-song__card ff-song__card--stones', h('h3', 'ff-eyebrow', 'Waystones'), this.stones, this.reading),
            h('section', 'ff-panel ff-song__card ff-song__card--records', h('h3', 'ff-eyebrow', 'Personal records'), h('div', 'ff-scroll ff-song__scroll', this.records))))));
  }

  set(data: SongbookData): void {
    this.data = data;
    this.dirty = true;
    if (this.el.classList.contains('is-open')) this.render();
  }

  enter(): void {
    if (this.dirty) this.render();
  }

  private render(): void {
    this.dirty = false;
    const d = this.data;
    const count = (list: { found: boolean }[]): number => list.filter((x) => x.found).length;
    this.summary.textContent =
      `${count(d.places)} of ${d.places.length} places · ${count(d.voices)} of ${d.voices.length} Voices · ` +
      `${count(d.waystones)} of ${d.waystones.length} waystones · ${d.seeds.found} of ${d.seeds.total} chime-seeds`;

    this.places.replaceChildren(...d.places.map((p) =>
      h('div', p.found ? 'ff-place-card' : 'ff-place-card is-unknown',
        markup('span', 'ff-place-card__ico', uiIcon(p.found ? 'pin' : 'help')),
        h('div', null,
          h('b', null, p.found ? p.name : 'Somewhere unvisited'),
          h('small', null, p.region),
          h('p', null, p.found ? p.note : 'Walk the island. The book fills itself in.')))));

    this.voices.replaceChildren(...d.voices.map((v) => {
      const el = h('div', `ff-voice${v.found ? '' : ' is-unknown'}${v.rung ? ' is-rung' : ''}`,
        markup('span', 'ff-voice__bell', abilityIcon('bell')),
        h('b', null, v.found ? v.name : 'Unheard'),
        h('small', null, v.found ? v.place : '— — —'),
        h('span', 'ff-voice__state', !v.found ? 'Not found' : v.rung ? 'Rung' : 'Silent'));
      el.style.setProperty('--c', ELEMENT_COLOR[v.element]);
      return el;
    }));

    const found = d.waystones.filter((w) => w.found);
    if (!found.some((w) => w.id === this.picked)) this.picked = found.length ? found[found.length - 1].id : '';
    this.stones.replaceChildren(...d.waystones.map((w) => {
      const b = button(`ff-wstone${w.found ? '' : ' is-unknown'}`, [markup('span', 'ff-wstone__ico', uiIcon('stone')), h('span', null, w.found ? String(w.index) : '?')], () => {
        if (!w.found) return;
        this.picked = w.id;
        this.renderReading();
      });
      b.disabled = !w.found;
      b.dataset.id = w.id;
      b.setAttribute('aria-label', w.found ? `Waystone ${w.index}, ${w.place}` : 'Undiscovered waystone');
      return b;
    }));
    this.renderReading();

    this.records.replaceChildren(...d.records.map((r) =>
      h('div', r.set ? 'ff-record' : 'ff-record is-unset',
        h('span', null, r.label),
        h('b', null, r.set ? r.value : '—'),
        h('small', null, r.set ? (r.detail ?? '') : 'Not set yet'))));
  }

  private renderReading(): void {
    const w: SongbookWaystone | undefined = this.data.waystones.find((x) => x.id === this.picked);
    for (const el of Array.from(this.stones.children)) el.setAttribute('aria-pressed', String((el as HTMLElement).dataset.id === this.picked));
    if (!w) {
      this.reading.replaceChildren(h('p', 'ff-reading__empty', 'Twelve waystones carry what the Tuners left behind. Find one and it is copied here.'));
      return;
    }
    this.reading.replaceChildren(
      h('small', null, `Waystone ${w.index} · ${w.place}`),
      h('blockquote', null, w.text));
  }
}
