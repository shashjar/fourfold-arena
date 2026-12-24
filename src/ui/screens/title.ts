// Title screen. Drawn over the live world: only a soft scrim on the left keeps
// the column readable.

import type { StatusKind } from '../api';
import { button, h, markup, setText, toggle } from '../dom';
import { fighterEmblem, gameEmblem } from '../emblem';
import type { ScreenView, UiHost } from '../host';
import { uiIcon } from '../icons';

const NAME_A = ['Brass', 'Quiet', 'Salt', 'Humming', 'Copper', 'Mossy', 'Lantern', 'Drifting', 'Ember', 'Pebble', 'Tidal', 'Gusty', 'Hollow', 'Amber', 'Thistle', 'Barefoot', 'Second', 'Borrowed', 'Sudden', 'Patient'];
const NAME_B = ['Heron', 'Kettle', 'Bell', 'Finch', 'Anvil', 'Otter', 'Reed', 'Gong', 'Marten', 'Clapper', 'Wren', 'Pillar', 'Ferry', 'Kite', 'Badger', 'Chime', 'Sparrow', 'Mason', 'Tide', 'Echo'];
const MAX_NAME = 16;
const IDLE_HINT = 'Private rooms hold up to eight. Only people with your link can join.';

export const randomName = (): string =>
  `${NAME_A[Math.floor(Math.random() * NAME_A.length)]} ${NAME_B[Math.floor(Math.random() * NAME_B.length)]}`;

const cleanName = (s: string): string => s.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);
/** Room codes are five letters or digits; a pasted invite link gives up the code after `room=`. */
function cleanCode(s: string): string {
  const fromLink = /[?&#]room=([A-Za-z0-9]+)/.exec(s);
  return (fromLink ? fromLink[1] : s).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
}

export class TitleScreen implements ScreenView {
  readonly el: HTMLElement;
  readonly closable = false;
  private name: HTMLInputElement;
  private joinBtn: HTMLButtonElement;
  private createBtn: HTMLButtonElement;
  private joinLabel: HTMLElement;
  private joinRow: HTMLElement;
  private codeInput: HTMLInputElement;
  private status: HTMLElement;
  private statusText: HTMLElement;
  private fighterBtn: HTMLButtonElement;
  private fighterEmblemEl: HTMLElement;
  private fighterName: HTMLElement;
  private fighterSub: HTMLElement;
  private playButtons: HTMLButtonElement[] = [];
  private joinCode: string | null = null;
  private fighterShown = '';
  private busy = false;

  constructor(private host: UiHost) {
    const settings = host.ctx.settings;

    const wordmark = h('div', 'ff-wordmark',
      markup('div', 'ff-wordmark__emblem', gameEmblem('ff-emblem ff-emblem--live')),
      h('div', 'ff-wordmark__text',
        h('div', 'ff-wordmark__top', 'Fourfold'),
        h('div', 'ff-wordmark__bottom', h('i'), h('span', null, 'Arena'), h('i'))));
    wordmark.setAttribute('role', 'img');
    wordmark.setAttribute('aria-label', 'Fourfold Arena');

    this.name = h('input', 'ff-input ff-title__name');
    this.name.type = 'text';
    this.name.maxLength = MAX_NAME;
    this.name.autocomplete = 'off';
    this.name.spellcheck = false;
    this.name.setAttribute('aria-label', 'Your name');
    this.name.value = cleanName(settings.get('playerName')) || randomName();
    this.name.addEventListener('change', () => this.commitName());
    const dice = button('ff-btn ff-btn--icon ff-title__dice', markup('span', 'ff-i', uiIcon('dice')), () => {
      this.name.value = randomName();
      this.commitName();
    });
    dice.title = 'Another name';
    dice.setAttribute('aria-label', 'Pick another random name');

    this.fighterEmblemEl = h('span', 'ff-title__femblem');
    this.fighterName = h('b', null, '');
    this.fighterSub = h('small', null, '');
    this.fighterBtn = button('ff-title__fighter', [
      this.fighterEmblemEl,
      h('span', 'ff-title__ftext', h('small', 'ff-eyebrow', 'Fighting as'), this.fighterName, this.fighterSub),
      markup('span', 'ff-i', uiIcon('forward')),
    ], () => host.open('fighters'));

    const create = this.playButton('ff-btn ff-btn--primary ff-btn--big ff-btn--wide', 'people', 'Play with friends', () => this.play('create'));
    this.createBtn = create;
    this.joinLabel = h('span', null, 'Join a room');
    this.joinBtn = button('ff-btn ff-btn--wide', [markup('span', 'ff-i', uiIcon('door')), this.joinLabel], () => this.onJoin());
    this.playButtons.push(this.joinBtn);
    this.codeInput = h('input', 'ff-input ff-title__code');
    this.codeInput.type = 'text';
    // Longer than a code so that a pasted "QU-1RE" or a whole link tail survives until it is cleaned.
    this.codeInput.maxLength = 64;
    this.codeInput.placeholder = 'CODE';
    this.codeInput.autocomplete = 'off';
    this.codeInput.spellcheck = false;
    this.codeInput.setAttribute('aria-label', 'Room code');
    this.codeInput.addEventListener('input', () => { this.codeInput.value = cleanCode(this.codeInput.value); });
    const go = button('ff-btn ff-btn--primary', 'Join', () => this.submitCode());
    this.playButtons.push(go);
    this.joinRow = h('div', 'ff-title__joinrow', this.codeInput, go);
    this.joinRow.hidden = true;
    const quick = this.playButton('ff-btn', 'globe', 'Quick play', () => this.play('quick'));
    const solo = this.playButton('ff-btn', 'solo', 'Solo practice', () => this.play('solo'));

    this.statusText = h('span', null, '');
    this.status = h('div', 'ff-title__status', h('i'), this.statusText);
    this.status.setAttribute('role', 'status');
    this.status.setAttribute('aria-live', 'polite');

    const link = (icon: Parameters<typeof uiIcon>[0], label: string, fn: () => void): HTMLButtonElement =>
      button('ff-btn ff-btn--quiet ff-btn--small', [markup('span', 'ff-i', uiIcon(icon)), label], fn);

    this.el = h('div', 'ff-screen ff-title',
      h('div', 'ff-title__col',
        wordmark,
        h('div', 'ff-title__tag', 'Elemental sparring on the Isle of Quire'),
        h('div', 'ff-panel ff-title__card',
          h('div', 'ff-title__namerow', h('label', 'ff-eyebrow', 'Your name'), h('div', 'ff-title__namefield', this.name, dice)),
          this.fighterBtn,
          create,
          this.joinBtn,
          this.joinRow,
          h('div', 'ff-title__pair', quick, solo),
          this.status),
        h('div', 'ff-title__links',
          link('people', 'Fighter', () => host.open('fighters')),
          link('gear', 'Settings', () => host.open('settings')),
          link('help', 'How to play', () => host.open('help')),
          link('book', 'Songbook', () => host.open('songbook')))),
      h('div', 'ff-title__foot', 'No account. No download. Share a link and spar.'));
    this.setStatus('', 'info');
  }

  private playButton(cls: string, icon: Parameters<typeof uiIcon>[0], label: string, fn: () => void): HTMLButtonElement {
    const b = button(cls, [markup('span', 'ff-i', uiIcon(icon)), label], fn);
    this.playButtons.push(b);
    return b;
  }

  private commitName(): string {
    const name = cleanName(this.name.value) || randomName();
    this.name.value = name;
    this.host.ctx.settings.set('playerName', name);
    return name;
  }

  private play(how: 'create' | 'quick' | 'solo'): void {
    this.host.emit('play', { how, name: this.commitName() });
  }

  private onJoin(): void {
    if (this.joinCode) {
      this.host.emit('play', { how: 'join', name: this.commitName(), code: this.joinCode });
      return;
    }
    this.joinRow.hidden = !this.joinRow.hidden;
    if (!this.joinRow.hidden) this.codeInput.focus({ preventScroll: true });
  }

  private submitCode(): void {
    const code = cleanCode(this.codeInput.value);
    if (code.length < 5) {
      this.setStatus('Room codes are five letters or digits.', 'error');
      this.codeInput.focus({ preventScroll: true });
      return;
    }
    this.host.emit('play', { how: 'join', name: this.commitName(), code });
  }

  /** Keys reach a screen only through here: Enter sends the room code, or settles the name. */
  key(e: KeyboardEvent): boolean {
    if (e.code !== 'Enter' && e.code !== 'NumpadEnter') return false;
    if (e.target === this.codeInput) {
      this.submitCode();
      return true;
    }
    if (e.target === this.name) {
      this.commitName();
      this.name.blur();
      return true;
    }
    return false;
  }

  setJoinCode(code: string | null): void {
    this.joinCode = code ? cleanCode(code) || null : null;
    setText(this.joinLabel, this.joinCode ? `Join ${this.joinCode}` : 'Join a room');
    // A link with a room in it makes joining the one main action: it moves to the top and
    // takes the emphasis from "Play with friends".
    const joining = this.joinCode !== null;
    toggle(this.joinBtn, 'ff-btn--primary', joining);
    toggle(this.joinBtn, 'ff-btn--big', joining);
    toggle(this.createBtn, 'ff-btn--primary', !joining);
    toggle(this.createBtn, 'ff-btn--big', !joining);
    if (joining) {
      this.joinRow.hidden = true;
      this.createBtn.before(this.joinBtn);
    } else {
      this.joinBtn.before(this.createBtn);
    }
    this.joinBtn.after(this.joinRow);
  }

  setStatus(text: string, kind: StatusKind): void {
    // With nothing to report the line carries a standing hint instead of sitting empty.
    setText(this.statusText, text || IDLE_HINT);
    this.status.className = text ? `ff-title__status is-${kind}` : 'ff-title__status is-hint';
    const busy = kind === 'busy';
    if (busy !== this.busy) {
      this.busy = busy;
      for (const b of this.playButtons) b.disabled = busy;
    }
  }

  enter(): void {
    const id = this.host.selectedFighter;
    if (id !== this.fighterShown) {
      this.fighterShown = id;
      const def = this.host.ctx.fighters.get(id);
      this.fighterBtn.hidden = !def;
      if (def) {
        this.fighterEmblemEl.innerHTML = fighterEmblem(def);
        this.fighterName.textContent = def.name;
        this.fighterSub.textContent = `${def.title} · ${def.role}`;
      }
    }
  }

  /** Fighter list or selection changed while the title may be showing. */
  refresh(): void {
    this.fighterShown = '';
    this.enter();
  }
}
