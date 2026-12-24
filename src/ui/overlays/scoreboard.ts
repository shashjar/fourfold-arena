// Scoreboard: players and scores for everyone; for the host also kick, bot
// controls and the mode launcher. Holding the key peeks; a quick tap pins it
// open so the mouse can be used.

import { MODES, type ModeId, type RosterRow } from '../api';
import { keyCap } from '../ctx';
import { button, h, markup, setText, toggle } from '../dom';
import { fighterEmblem, fighterTextColor, gameEmblem } from '../emblem';
import type { UiHost } from '../host';
import { abilityIcon, uiIcon } from '../icons';

interface RowView {
  el: HTMLElement;
  place: HTMLElement; emblem: HTMLElement; name: HTMLElement;
  host: HTMLElement; bot: HTMLElement; you: HTMLElement; sub: HTMLElement;
  score: HTMLElement; kos: HTMLElement; deaths: HTMLElement; ping: HTMLElement;
  kick: HTMLButtonElement;
  fighterId: string;
  data: RosterRow | null;
}

export class Scoreboard {
  readonly el: HTMLElement;
  private title: HTMLElement;
  private sub: HTMLElement;
  private invite: HTMLElement;
  private linkText: HTMLElement;
  private rows: HTMLElement;
  private side: HTMLElement;
  private foot: HTMLElement;
  private _open = false;
  private _pinned = false;
  private dirty = true;
  private rosterSig = '';
  private sideSig = '';
  private picked: ModeId | null = null;
  private rowViews = new Map<number, RowView>();

  constructor(private host: UiHost) {
    this.title = h('b', null, '');
    this.sub = h('span', null, '');
    this.linkText = h('span', null, '');
    this.invite = h('div', 'ff-invite',
      h('div', 'ff-invite__link', markup('span', 'ff-i', uiIcon('link')), this.linkText),
      button('ff-btn', [markup('span', 'ff-i', uiIcon('copy')), 'Copy invite'], () => host.copyInvite()));
    this.rows = h('div', 'ff-score__rows');
    this.side = h('div', 'ff-score__side');
    this.foot = h('div', 'ff-score__foot');
    const head = h('div', 'ff-srow ff-srow--head',
      h('span', null, '#'), h('span'), h('span', null, 'Fighter'),
      h('span', 'n', 'Score'), h('span', 'n', 'KOs'), h('span', 'n', 'Downs'), h('span', 'n', 'Ping'), h('span'));
    const panel = h('div', 'ff-panel ff-score__panel',
      h('div', 'ff-score__head', markup('div', 'ff-score__emblem', gameEmblem()), h('div', 'ff-score__title', this.title, this.sub), this.invite),
      h('div', 'ff-score__body', h('div', 'ff-score__table ff-scroll', head, this.rows), this.side),
      this.foot);
    this.el = h('div', 'ff-score', panel);
    this.el.addEventListener('mousedown', (e) => { if (e.target === this.el && this._pinned) this.hide(); });
  }

  get isOpen(): boolean { return this._open; }
  get pinned(): boolean { return this._pinned; }

  show(pinned: boolean): void {
    const changed = !this._open || pinned !== this._pinned;
    this._open = true;
    this._pinned = pinned;
    if (changed) {
      this.el.classList.add('is-on');
      toggle(this.el, 'is-pinned', pinned);
      this.renderFoot();
    }
    this.refresh();
  }

  hide(): void {
    if (!this._open) return;
    this._open = false;
    this._pinned = false;
    this.el.classList.remove('is-on', 'is-pinned');
  }

  /** The fighter definitions changed: emblems and name colours are drawn again. */
  fightersChanged(): void {
    for (const v of this.rowViews.values()) v.fighterId = '\u0000';
    this.rosterSig = '';
    this.invalidate();
  }

  /** Roster, room, mode or key bindings changed. */
  invalidate(): void {
    this.dirty = true;
    if (this._open) this.refresh();
  }

  private refresh(): void {
    if (!this.dirty && this.rosterSig !== '') return;
    this.dirty = false;
    const { room, mode, roster, isHost } = this.host;

    setText(this.title, room ? (room.isPublic ? 'Public room' : `Private room · ${room.code}`) : 'Solo practice');
    const people = roster.filter((r) => !r.isBot).length, bots = roster.length - people;
    const modeName = mode && mode.phase !== 'ended' ? mode.name : 'Free roam';
    setText(this.sub, `${people} ${people === 1 ? 'fighter' : 'fighters'}${bots ? ` · ${bots} ${bots === 1 ? 'bot' : 'bots'}` : ''} · ${modeName}`);
    this.invite.hidden = !room;
    if (room) setText(this.linkText, room.link.replace(/^https?:\/\//, ''));

    const sig = JSON.stringify(roster) + this.host.me + isHost;
    if (sig !== this.rosterSig) {
      this.rosterSig = sig;
      this.renderRows(roster);
    }
    this.renderSide();
  }

  /**
   * Rows are kept per player and updated in place, so a button under the cursor survives the
   * score and ping changes that arrive while the board is open.
   */
  private renderRows(roster: readonly RosterRow[]): void {
    const { me, isHost, ctx } = this.host;
    const sorted = [...roster].sort((a, b) => b.score - a.score || b.kos - a.kos || a.deaths - b.deaths || a.id - b.id);
    const seen = new Set<number>();
    sorted.forEach((r, i) => {
      let v = this.rowViews.get(r.id);
      if (!v) {
        v = this.makeRow();
        this.rowViews.set(r.id, v);
      }
      seen.add(r.id);
      v.data = r;
      const def = ctx.fighters.get(r.fighterId);
      if (r.fighterId !== v.fighterId) {
        v.fighterId = r.fighterId;
        v.emblem.innerHTML = def ? fighterEmblem(def) : '';
        v.name.style.color = def ? fighterTextColor(def.colors) : '';
      }
      toggle(v.el, 'is-me', r.id === me);
      setText(v.place, String(i + 1));
      setText(v.name, r.name);
      v.host.hidden = !r.isHost;
      v.bot.hidden = !r.isBot;
      v.you.hidden = r.id !== me;
      const sub = [def ? def.name : '', r.tag ?? ''].filter(Boolean).join(' · ');
      setText(v.sub, sub);
      v.sub.hidden = sub === '';
      setText(v.score, String(r.score));
      setText(v.kos, String(r.kos));
      setText(v.deaths, String(r.deaths));
      setText(v.ping, r.ping < 0 ? '—' : String(Math.round(r.ping)));
      const pingCls = r.ping < 0 ? 'n is-dim' : r.ping > 180 ? 'n is-bad' : r.ping > 110 ? 'n is-mid' : 'n';
      if (v.ping.className !== pingCls) v.ping.className = pingCls;
      const canKick = isHost && r.id !== me && !r.isBot;
      v.kick.hidden = !canKick;
      if (canKick && v.kick.title !== `Remove ${r.name}`) {
        v.kick.title = `Remove ${r.name}`;
        v.kick.setAttribute('aria-label', `Remove ${r.name}`);
      }
    });
    for (const [id, v] of this.rowViews) {
      if (!seen.has(id)) {
        v.el.remove();
        this.rowViews.delete(id);
      }
    }
    // Put the rows in standing order, moving only those that are out of place.
    let at = this.rows.firstElementChild;
    for (const r of sorted) {
      const el = (this.rowViews.get(r.id) as RowView).el;
      if (el === at) at = at.nextElementSibling;
      else this.rows.insertBefore(el, at);
    }
  }

  private makeRow(): RowView {
    const place = h('span', 'ff-srow__place');
    const emblem = h('span', 'ff-srow__emblem');
    const name = h('b');
    const host = h('span', 'ff-tag ff-tag--host', 'Host');
    const bot = h('span', 'ff-tag', 'Bot');
    const you = h('span', 'ff-tag', 'You');
    const sub = h('span', 'ff-srow__sub');
    const score = h('span', 'n ff-srow__score');
    const kos = h('span', 'n');
    const deaths = h('span', 'n is-dim');
    const ping = h('span', 'n');
    const kick = button('ff-btn ff-btn--icon ff-btn--danger', markup('span', 'ff-i', uiIcon('kick')), () => { if (view.data) void this.kick(view.data); });
    const el = h('div', 'ff-srow', place, emblem, h('div', 'ff-srow__who', h('div', 'ff-srow__name', name, host, bot, you), sub), score, kos, deaths, ping,
      h('span', 'ff-srow__act', kick));
    const view: RowView = { el, place, emblem, name, host, bot, you, sub, score, kos, deaths, ping, kick, fighterId: '\u0000', data: null };
    return view;
  }

  private async kick(r: RosterRow): Promise<void> {
    const ok = await this.host.confirm({
      title: `Remove ${r.name}?`,
      text: 'They are dropped from the room straight away. They can come back with the invite link.',
      confirmLabel: 'Remove',
      danger: true,
    });
    if (ok) this.host.emit('kick', { id: r.id });
  }

  private renderSide(): void {
    const { mode, isHost, roster } = this.host;
    const live: ModeId = mode && mode.phase !== 'ended' ? mode.mode : 'roam';
    if (this.picked === null) this.picked = live === 'roam' ? 'scramble' : live;
    const bots = roster.filter((r) => r.isBot).length;
    const sig = `${isHost}|${live}|${this.picked}|${bots}|${roster.length}`;
    if (sig === this.sideSig) return;
    this.sideSig = sig;

    const info = (id: ModeId): HTMLElement => {
      const m = MODES.find((x) => x.id === id) ?? MODES[0];
      return h('div', 'ff-modeinfo', h('b', null, m.name), h('p', null, m.blurb), h('small', null, m.facts));
    };

    if (!isHost) {
      this.side.replaceChildren(
        h('div', 'ff-eyebrow', 'Now playing'),
        info(live),
        h('p', 'ff-dim', 'The host picks the mode, from here or by striking the gong on Tuning Green. Everyone gets a fifteen-second banner first.'));
      (this.side.lastElementChild as HTMLElement).style.cssText = 'margin:0;font-size:var(--t-sm);line-height:1.45';
      return;
    }

    const grid = h('div', 'ff-modes');
    for (const m of MODES) {
      const b = button(`ff-modebtn${m.id === live ? ' is-live' : ''}`, [markup('span', 'ff-i', abilityIcon(m.icon)), m.name], () => {
        this.picked = m.id;
        this.sideSig = '';
        this.renderSide();
      });
      b.setAttribute('aria-pressed', String(m.id === this.picked));
      grid.append(b);
    }
    const picked = this.picked;
    const pickedInfo = MODES.find((x) => x.id === picked) ?? MODES[0];
    const start = button('ff-btn ff-btn--primary', picked === live ? `${pickedInfo.name} is running` : `Start ${pickedInfo.name}`, () => {
      this.host.emit('startMode', { mode: picked });
      if (this._pinned) this.hide();
    });
    start.disabled = picked === live;
    const actions = h('div', 'ff-score__actions', start);
    if (live !== 'roam') {
      actions.append(button('ff-btn ff-btn--danger', 'End match', () => this.host.emit('stopMode', undefined)));
    }
    const minus = button('ff-btn ff-btn--icon', markup('span', 'ff-i', uiIcon('minus')), () => this.host.emit('removeBot', undefined));
    minus.disabled = bots === 0;
    minus.setAttribute('aria-label', 'Remove a bot');
    const plus = button('ff-btn ff-btn--icon', markup('span', 'ff-i', uiIcon('plus')), () => this.host.emit('addBot', undefined));
    plus.disabled = roster.length >= 8;
    plus.setAttribute('aria-label', 'Add a bot');
    this.side.replaceChildren(
      h('div', 'ff-eyebrow', 'Start a mode'),
      grid, info(picked), actions,
      h('div', 'ff-bots', markup('span', 'ff-i', uiIcon('bot')), h('span', null, 'Bots fill the room to four'), h('b', null, String(bots)), minus, plus));
  }

  private renderFoot(): void {
    const key = this.host.ctx.input.label('scoreboard');
    if (this._pinned) {
      this.foot.replaceChildren(
        h('span', null, keyCap(key), 'or', keyCap('Esc'), 'close'),
        h('span', null, 'Pinned: the mouse is free'));
    } else {
      this.foot.replaceChildren(
        h('span', null, 'Hold', keyCap(key), 'to peek'),
        h('span', null, 'Tap', keyCap(key), 'to pin it open and use the mouse'));
    }
  }
}
