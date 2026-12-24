// Small DOM helpers shared by every widget. No framework: widgets build their
// nodes once and afterwards only touch what changed.

export type Child = Node | string | null | undefined | false;

/** Create an element with a class and children. Strings become text nodes (never HTML). */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string | null, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  for (const k of kids) {
    if (k === null || k === undefined || k === false) continue;
    el.append(k);
  }
  return el;
}

/** Element whose content is trusted, static markup (icons, emblems). Never pass game text here. */
export function markup<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, html: string): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.className = cls;
  el.innerHTML = html;
  return el;
}

export function button(cls: string, label: Child | Child[], onClick: () => void): HTMLButtonElement {
  const b = h('button', cls);
  b.type = 'button';
  if (Array.isArray(label)) for (const l of label) { if (l) b.append(l); } else if (label) b.append(label);
  b.addEventListener('click', (e) => {
    e.preventDefault();
    if (!b.disabled) onClick();
  });
  return b;
}

export const clamp = (x: number, a: number, b: number): number => (x < a ? a : x > b ? b : x);
export const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);

/** Sets text only when it differs from what the node shows (cheap per-frame updates). */
export function setText(el: HTMLElement, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}

export function toggle(el: Element, cls: string, on: boolean): void {
  el.classList.toggle(cls, on);
}

/** m:ss for clocks; values under ten seconds keep one decimal when `tenths` is set. */
export function clock(seconds: number, tenths = false): string {
  const s = Math.max(0, seconds);
  if (tenths && s < 10) return s.toFixed(1);
  const whole = Math.ceil(s - 1e-6);
  const m = Math.floor(whole / 60);
  const r = whole % 60;
  return `${m}:${r < 10 ? '0' : ''}${r}`;
}

/** 0xRRGGBB to "#rrggbb". */
export const hex = (n: number): string => '#' + (n & 0xffffff).toString(16).padStart(6, '0');

export interface Rgb { r: number; g: number; b: number }
export const rgbOf = (n: number): Rgb => ({ r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 });
export const rgbCss = (c: Rgb, a = 1): string => (a >= 1 ? `rgb(${c.r | 0},${c.g | 0},${c.b | 0})` : `rgba(${c.r | 0},${c.g | 0},${c.b | 0},${a})`);
export const mixRgb = (a: Rgb, b: Rgb, t: number): Rgb => ({ r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t });
/** Relative luminance (sRGB), 0–1. */
export function luminance(c: Rgb): number {
  const f = (v: number): number => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
}
export function contrast(a: Rgb, b: Rgb): number {
  const la = luminance(a), lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** True when the player asked the system for less motion. */
export const reducedMotion = (): boolean =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Plays a short one-shot animation that can be retriggered at any time without
 * touching layout. Skipped entirely when the player prefers reduced motion.
 */
export function play(el: Element, frames: Keyframe[], ms: number, easing = 'cubic-bezier(0.2, 0.7, 0.2, 1)'): void {
  if (reducedMotion() || typeof el.animate !== 'function') return;
  el.animate(frames, { duration: ms, easing });
}

/** Deterministic small hash of a string (for generated visuals). */
export function hashStr(s: string): number {
  let x = 2166136261;
  for (let i = 0; i < s.length; i++) {
    x ^= s.charCodeAt(i);
    x = Math.imul(x, 16777619);
  }
  return x >>> 0;
}

/** Writes text to the clipboard; resolves false when the browser refuses. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* fall through to the legacy path */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}
