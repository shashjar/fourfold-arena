// Turns the player's input into a FighterIntent for the simulation.

import type { Input } from '../core/input';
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
  /** Radians per pixel at sensitivity 1. */
  private static readonly LOOK = 0.0022;
  private jumpWasDown = false;

  constructor(private input: Input) {}

  /** Apply mouse movement. Call once per rendered frame so looking is as smooth as the display. */
  look(sensitivity: number, scale = 1): void {
    const d = this.input.consumeLook();
    const k = PlayerIntent.LOOK * sensitivity * scale;
    this.yaw -= d.yaw * k;
    this.pitch = clamp(this.pitch - d.pitch * k, -PITCH_LIMIT, PITCH_LIMIT);
    if (this.yaw > Math.PI) this.yaw -= Math.PI * 2;
    else if (this.yaw < -Math.PI) this.yaw += Math.PI * 2;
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
      return;
    }
    const a = i.moveAxes();
    m.moveX = a.x;
    m.moveY = a.y;
    const jump = i.isDown('jump');
    m.jump = jump;
    m.jumpPressed = jump && !this.jumpWasDown;
    this.jumpWasDown = jump;
    m.crouch = i.isDown('crouch');
    m.sprint = i.isDown('sprint');
    out.strike = i.isDown('primary');
    out.guard = i.isDown('guard');
    out.signature = i.isDown('secondary');
    out.tech1 = i.isDown('ability1');
    out.tech2 = i.isDown('ability2');
    out.mobility = i.isDown('mobility');
    out.ultimate = i.isDown('ultimate');
  }
}
