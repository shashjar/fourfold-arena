// Turns the player's input into a FighterIntent for the simulation.

import type { Action, Input } from '../core/input';
import { clamp } from '../core/math';
import type { FighterIntent } from '../sim/types';

const PITCH_LIMIT = Math.PI / 2 - 0.02;

export function emptyIntent(): FighterIntent {
  return {
    move: { moveX: 0, moveY: 0, yaw: 0, pitch: 0, jump: false, jumpPressed: false, crouch: false, sprint: false },
    strike: false, guard: false, signature: false, tech1: false, tech2: false, mobility: false, ultimate: false,
  };
}

/** Holds the look angles and fills an intent each simulation tick. */
export class PlayerIntent {
  yaw = 0;
  pitch = 0;
  private jumpWasDown = false;
  /** Presses since the last tick: a click shorter than a tick must still count as a press. */
  private readonly tapped = new Set<Action>();
  private readonly off: () => void;

  constructor(private input: Input) {
    this.off = input.on('action', ({ action, down, captured }) => {
      if (down && !captured) this.tapped.add(action);
    });
  }

  dispose(): void { this.off(); }

  /**
   * Apply mouse movement. Call once per rendered frame so looking is as smooth as the display.
   * `sensitivity` is the player's setting (1 = default); `scale` slows the view (aiming a charge, for example).
   */
  look(sensitivity: number, scale = 1): void {
    const d = this.input.consumeLook(); // radians at sensitivity 1; right and down are negative
    const k = sensitivity * scale;
    this.yaw += d.yaw * k;
    this.pitch = clamp(this.pitch + d.pitch * k, -PITCH_LIMIT, PITCH_LIMIT);
    if (this.yaw > Math.PI) this.yaw -= Math.PI * 2;
    else if (this.yaw < -Math.PI) this.yaw += Math.PI * 2;
  }

  private held(action: Action): boolean {
    return this.input.isDown(action) || this.tapped.has(action);
  }

  /** Fill `out` for one simulation tick. `active` is false while a menu has the mouse. */
  fill(out: FighterIntent, active: boolean): void {
    const i = this.input;
    const m = out.move;
    m.yaw = this.yaw;
    m.pitch = this.pitch;
    if (!active) {
      m.moveX = 0; m.moveY = 0; m.jump = false; m.jumpPressed = false; m.crouch = false; m.sprint = false;
      out.strike = out.guard = out.signature = out.tech1 = out.tech2 = out.mobility = out.ultimate = false;
      this.jumpWasDown = false;
      this.tapped.clear();
      return;
    }
    const a = i.moveAxes();
    m.moveX = a.x;
    m.moveY = a.y;
    const jump = this.held('jump');
    m.jump = jump;
    m.jumpPressed = jump && !this.jumpWasDown;
    // a tap shorter than a tick: the next tick sees the key up again, so the next press registers
    this.jumpWasDown = i.isDown('jump');
    m.crouch = i.isDown('crouch');
    m.sprint = i.isDown('sprint');
    out.strike = this.held('primary');
    out.guard = this.held('guard');
    out.signature = this.held('secondary');
    out.tech1 = this.held('ability1');
    out.tech2 = this.held('ability2');
    out.mobility = this.held('mobility');
    out.ultimate = this.held('ultimate');
    this.tapped.clear();
  }
}
