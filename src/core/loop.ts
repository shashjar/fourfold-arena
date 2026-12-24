// Frame loop with a fixed simulation step and a variable render step.
//
// requestAnimationFrame stops when the tab is hidden. A lobby host must keep
// simulating (bots, match clock, relaying), so while hidden we fall back to a
// Web Worker timer, which browsers throttle far less than main-thread timers.

export interface LoopCallbacks {
  /** Fixed-rate simulation step. `dt` is always `1 / simHz`. */
  fixedUpdate(dt: number, simTime: number): void;
  /** Once per rendered frame. `alpha` is the interpolation factor between sim steps. */
  render(frameDt: number, alpha: number, now: number): void;
}

export class GameLoop {
  readonly simHz: number;
  readonly simDt: number;
  /** Seconds of simulated time. */
  simTime = 0;
  /** Smoothed frames per second. */
  fps = 60;
  running = false;

  private acc = 0;
  private last = 0;
  private raf = 0;
  private worker: Worker | null = null;
  private workerUrl: string | null = null;

  constructor(private cb: LoopCallbacks, simHz = 60) {
    this.simHz = simHz;
    this.simDt = 1 / simHz;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
    document.addEventListener('visibilitychange', this.onVisibility);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.stopWorker();
  }

  private step(nowMs: number, doRender: boolean): void {
    let frameDt = (nowMs - this.last) / 1000;
    this.last = nowMs;
    if (frameDt <= 0) return;
    // After a long stall (tab switch, breakpoint) do not try to catch up forever.
    if (frameDt > 0.25) frameDt = 0.25;
    this.acc += frameDt;
    let steps = 0;
    while (this.acc >= this.simDt && steps < 8) {
      this.cb.fixedUpdate(this.simDt, this.simTime);
      this.simTime += this.simDt;
      this.acc -= this.simDt;
      steps++;
    }
    if (steps === 8) this.acc = 0;
    if (doRender) {
      this.fps += (1 / frameDt - this.fps) * 0.05;
      this.cb.render(frameDt, this.acc / this.simDt, nowMs / 1000);
    }
  }

  private frame = (now: number): void => {
    if (!this.running) return;
    this.step(now, true);
    this.raf = requestAnimationFrame(this.frame);
  };

  private onVisibility = (): void => {
    if (document.hidden) this.startWorker(); else this.stopWorker();
  };

  private startWorker(): void {
    if (this.worker) return;
    try {
      const src = 'let t=setInterval(()=>postMessage(0),33);onmessage=()=>{clearInterval(t);close();};';
      this.workerUrl = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
      this.worker = new Worker(this.workerUrl);
      this.worker.onmessage = () => {
        if (this.running && document.hidden) this.step(performance.now(), false);
      };
    } catch {
      this.worker = null;
    }
  }

  private stopWorker(): void {
    if (this.worker) {
      this.worker.postMessage(0);
      this.worker = null;
    }
    if (this.workerUrl) {
      URL.revokeObjectURL(this.workerUrl);
      this.workerUrl = null;
    }
    this.last = performance.now();
  }
}
