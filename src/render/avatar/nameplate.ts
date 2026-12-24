// Floating name tag: a camera-facing sprite with the fighter's name, a slim
// health bar and a team-coloured pip. The canvas is redrawn only when what it
// shows actually changes.

import * as THREE from 'three';

const W = 256, H = 64;
const BAR_X = 28, BAR_Y = 44, BAR_W = 200, BAR_H = 9;

const css = (hex: number): string => `#${(hex & 0xffffff).toString(16).padStart(6, '0')}`;

export interface NameplateOptions {
  /** Width of the plate in metres (default 1.5). */
  width?: number;
  /** CSS font family for the name. */
  font?: string;
}

export class Nameplate {
  readonly sprite: THREE.Sprite;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly texture: THREE.CanvasTexture;
  private readonly material: THREE.SpriteMaterial;
  private readonly width: number;
  private readonly font: string;
  private name = '';
  private team = 0xffffff;
  /** Health and shield as drawn, in bar pixels (-1 = never drawn). */
  private hpPx = -1;
  private shieldPx = 0;
  private dirty = true;

  constructor(opts: NameplateOptions = {}) {
    this.width = opts.width ?? 1.5;
    this.font = opts.font ?? '"Trebuchet MS", "Segoe UI", system-ui, sans-serif';
    this.canvas = document.createElement('canvas');
    this.canvas.width = W;
    this.canvas.height = H;
    this.ctx = this.canvas.getContext('2d')!;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.generateMipmaps = false;
    this.texture.minFilter = THREE.LinearFilter;
    this.material = new THREE.SpriteMaterial({ map: this.texture, transparent: true, depthWrite: false, fog: false, toneMapped: false });
    this.sprite = new THREE.Sprite(this.material);
    this.sprite.center.set(0.5, 0);
    this.sprite.scale.set(this.width, (this.width * H) / W, 1);
    this.sprite.renderOrder = 450;
    this.set('', 1, 0xffffff);
  }

  /**
   * Sets everything the plate shows. Cheap to call every frame: the texture is
   * redrawn only when the name, the team colour or the visible bar length change.
   * `health` and `shield` are fractions 0–1 of the fighter's maximum health.
   */
  set(name: string, health: number, teamColor: number, shield = 0): void {
    const hp = Math.round(Math.min(1, Math.max(0, health)) * BAR_W);
    const sh = Math.round(Math.min(1, Math.max(0, shield)) * BAR_W);
    if (name !== this.name || teamColor !== this.team || hp !== this.hpPx || sh !== this.shieldPx) {
      this.name = name;
      this.team = teamColor;
      this.hpPx = hp;
      this.shieldPx = sh;
      this.dirty = true;
    }
    if (this.dirty) this.draw();
  }

  setHealth(health: number, shield = 0): void {
    this.set(this.name, health, this.team, shield);
  }

  /** Places the plate (world space when unparented, otherwise in its parent's space). */
  setPosition(x: number, y: number, z: number): void {
    this.sprite.position.set(x, y, z);
  }

  /** Keeps the plate legible far away: grows it with distance beyond `near` metres, up to `maxScale`. */
  setDistance(distance: number, near = 10, maxScale = 3.5): void {
    const k = Math.min(maxScale, Math.max(1, distance / near));
    this.sprite.scale.set(this.width * k, ((this.width * H) / W) * k, 1);
  }

  setOpacity(opacity: number): void {
    this.material.opacity = opacity;
    this.sprite.visible = opacity > 0.01;
  }

  setVisible(visible: boolean): void {
    this.sprite.visible = visible;
  }

  dispose(): void {
    this.sprite.removeFromParent();
    this.texture.dispose();
    this.material.dispose();
  }

  private draw(): void {
    const c = this.ctx;
    this.dirty = false;
    c.clearRect(0, 0, W, H);
    const team = css(this.team);

    // Name with a dark outline so it reads over sky and ground alike.
    c.font = `700 26px ${this.font}`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.lineJoin = 'round';
    c.lineWidth = 6;
    c.strokeStyle = 'rgba(20, 16, 28, 0.85)';
    c.strokeText(this.name, W / 2, 21, W - 44);
    c.fillStyle = '#fff6e6';
    c.fillText(this.name, W / 2, 21, W - 44);

    // Bar frame.
    c.fillStyle = 'rgba(20, 16, 28, 0.85)';
    this.roundRect(BAR_X - 3, BAR_Y - 3, BAR_W + 6, BAR_H + 6, 5);
    c.fill();
    c.fillStyle = 'rgba(255, 246, 230, 0.16)';
    c.fillRect(BAR_X, BAR_Y, BAR_W, BAR_H);
    // Health in the team colour, shield as a pale cap on top of it.
    if (this.hpPx > 0) {
      c.fillStyle = team;
      c.fillRect(BAR_X, BAR_Y, this.hpPx, BAR_H);
      c.fillStyle = 'rgba(255, 255, 255, 0.28)';
      c.fillRect(BAR_X, BAR_Y, this.hpPx, 3);
    }
    if (this.shieldPx > 0) {
      c.fillStyle = '#e9f6ff';
      c.fillRect(BAR_X + Math.max(0, Math.min(this.hpPx, BAR_W - this.shieldPx)), BAR_Y, this.shieldPx, BAR_H);
    }
    // Team pip.
    c.fillStyle = 'rgba(20, 16, 28, 0.85)';
    c.beginPath();
    c.arc(BAR_X - 14, BAR_Y + BAR_H / 2, 8, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = team;
    c.beginPath();
    c.arc(BAR_X - 14, BAR_Y + BAR_H / 2, 5, 0, Math.PI * 2);
    c.fill();
    this.texture.needsUpdate = true;
  }

  private roundRect(x: number, y: number, w: number, h: number, r: number): void {
    const c = this.ctx;
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  }
}
