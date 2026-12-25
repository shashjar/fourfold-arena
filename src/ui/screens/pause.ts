// Pause menu.

import { button, h, markup, setText } from '../dom';
import { gameEmblem } from '../emblem';
import type { ScreenView, UiHost } from '../host';
import { uiIcon, type UiIconId } from '../icons';

export class PauseScreen implements ScreenView {
  readonly el: HTMLElement;
  private room: HTMLElement;
  private copy: HTMLButtonElement;
  private leaveLabel: HTMLElement;

  constructor(private host: UiHost) {
    const item = (cls: string, icon: UiIconId, label: string | HTMLElement, fn: () => void): HTMLButtonElement =>
      button(`ff-btn ff-btn--wide ${cls}`, [markup('span', 'ff-i', uiIcon(icon)), label], fn);

    this.room = h('div', 'ff-pause__room', '');
    this.copy = item('', 'link', 'Copy invite link', () => host.copyInvite());
    this.leaveLabel = h('span', null, 'Leave');
    this.el = h('div', 'ff-screen ff-pause',
      h('div', 'ff-panel ff-pause__card',
        markup('div', 'ff-pause__emblem', gameEmblem()),
        h('h1', 'ff-display', 'Paused'),
        this.room,
        h('div', 'ff-pause__list',
          item('ff-btn--primary ff-btn--big', 'play', 'Resume', () => { host.back(); }),
          item('', 'trophy', 'Game modes', () => host.openModes()),
          item('', 'people', 'Fighter', () => host.open('fighters')),
          item('', 'gear', 'Settings', () => host.open('settings')),
          item('', 'help', 'How to play', () => host.open('help')),
          item('', 'book', 'Songbook', () => host.open('songbook')),
          this.copy,
          item('ff-btn--danger', 'door', this.leaveLabel, () => { void this.confirmLeave(); }))));
  }

  private async confirmLeave(): Promise<void> {
    const hosting = this.host.isHost && this.host.roster.filter((r) => !r.isBot).length > 1;
    const ok = await this.host.confirm({
      title: this.host.room ? 'Leave the room?' : 'Leave practice?',
      text: hosting
        ? 'You are the host. The room carries on with someone else in charge, and the current match is reset.'
        : 'You go back to the title screen. The invite link still works if you want to return.',
      confirmLabel: 'Leave',
      danger: true,
    });
    if (ok) this.host.emit('leave', undefined);
  }

  enter(): void {
    const room = this.host.room;
    setText(this.room, room ? (room.isPublic ? 'Public room · the fight goes on without you' : `Room ${room.code} · the fight goes on without you`) : 'Solo practice');
    this.copy.hidden = !room;
    setText(this.leaveLabel, room ? 'Leave room' : 'Leave practice');
  }
}
