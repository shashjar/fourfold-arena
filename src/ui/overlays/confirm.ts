// Generic confirm dialog. One at a time; a second request cancels the first.

import type { ConfirmOptions } from '../api';
import { button, h } from '../dom';

export class ConfirmDialog {
  readonly el: HTMLElement;
  private title: HTMLElement;
  private text: HTMLElement;
  private row: HTMLElement;
  private resolve: ((ok: boolean) => void) | null = null;
  private restoreFocus: HTMLElement | null = null;

  constructor(private onToggle: () => void) {
    this.title = h('div', 'ff-dialog__title');
    this.text = h('div', 'ff-dialog__text');
    this.row = h('div', 'ff-dialog__row');
    const dialog = h('div', 'ff-panel ff-dialog', this.title, this.text, this.row);
    dialog.setAttribute('role', 'alertdialog');
    dialog.setAttribute('aria-modal', 'true');
    this.el = h('div', 'ff-modal', dialog);
    this.el.addEventListener('mousedown', (e) => { if (e.target === this.el) this.settle(false); });
  }

  get isOpen(): boolean { return this.resolve !== null; }

  ask(opts: ConfirmOptions): Promise<boolean> {
    this.settle(false);
    this.title.textContent = opts.title;
    this.text.textContent = opts.text;
    const cancel = button('ff-btn ff-btn--quiet', opts.cancelLabel ?? 'Cancel', () => this.settle(false));
    const ok = button(opts.danger ? 'ff-btn ff-btn--danger' : 'ff-btn ff-btn--primary', opts.confirmLabel ?? 'Confirm', () => this.settle(true));
    this.row.replaceChildren(cancel, ok);
    this.restoreFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.el.classList.add('is-on');
    const p = new Promise<boolean>((res) => { this.resolve = res; });
    window.setTimeout(() => { if (this.resolve) ok.focus({ preventScroll: true }); }, 0);
    this.onToggle();
    return p;
  }

  /** Escape / Enter handling while open. Returns true if the key was used. */
  key(code: string): boolean {
    if (!this.resolve) return false;
    if (code === 'Escape') { this.settle(false); return true; }
    return false;
  }

  private settle(ok: boolean): void {
    const res = this.resolve;
    if (!res) return;
    this.resolve = null;
    this.el.classList.remove('is-on');
    this.restoreFocus?.focus?.({ preventScroll: true });
    this.restoreFocus = null;
    this.onToggle();
    res(ok);
  }
}
