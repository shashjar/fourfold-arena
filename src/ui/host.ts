// What screens and overlays may ask of the GameUi that owns them.

import type { FighterDef } from '../sim/types';
import type { ConfirmOptions, ModeHud, RoomInfo, RosterRow, ScreenId, ToastKind, UiEvents } from './api';
import type { UiCtx } from './ctx';

export interface UiHost {
  readonly ctx: UiCtx;
  emit<K extends keyof UiEvents>(type: K, payload: UiEvents[K]): void;
  /** Open a screen on top of the current one (Back returns). */
  open(screen: ScreenId): void;
  /** Leave the current screen: back to the one beneath, or to the HUD. */
  back(): void;
  toast(text: string, kind?: ToastKind): void;
  confirm(opts: ConfirmOptions): Promise<boolean>;
  /** Copy the invite link, toast, and emit `copyLink`. */
  copyInvite(): void;
  /** Close the menus and show the scoreboard pinned open, with its mode launcher and the mouse free. */
  openModes(): void;
  /** Key bindings were changed by the settings screen. */
  keysChanged(): void;
  readonly room: RoomInfo | null;
  readonly mode: ModeHud | null;
  readonly roster: readonly RosterRow[];
  readonly me: number;
  readonly isHost: boolean;
  /** Fighters offered at fighter select, in the order given. */
  readonly playable: readonly FighterDef[];
  readonly selectedFighter: string;
  /** True when the screen stack sits on the title screen (not in a match). */
  readonly onTitle: boolean;
}

/** A full-screen page managed by the screen stack. */
export interface ScreenView {
  readonly el: HTMLElement;
  /** Called each time the screen becomes the visible one. */
  enter?(): void;
  leave?(): void;
  update?(dt: number): void;
  /** A key went down while this screen is on top. Return true if the screen used it (Escape then does not go back). */
  key?(e: KeyboardEvent): boolean;
  /** Whether the player may leave with Escape / Back (default true). */
  readonly closable?: boolean;
}
