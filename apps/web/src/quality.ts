/**
 * Keeps the picture smooth by changing how many pixels are traced. Going down is quick, going
 * up is careful, and a level that turned out too heavy is not tried again for a while.
 */
const LEVELS = [1, 0.85, 0.72, 0.6, 0.5, 0.4];

export class Quality {
  private level: number;
  private readonly times: number[] = [];
  private calm = 0;
  private tooMuch = -1;
  private tooMuchUntil = 0;

  constructor(level = 1) {
    this.level = level;
  }

  get scale(): number {
    return LEVELS[this.level];
  }

  /** Share of the depth network to run per camera picture. */
  get share(): number {
    return this.level <= 1 ? 1 : this.level <= 3 ? 0.5 : 0.25;
  }

  /** Report one drawn frame: the time now and since the last one, in seconds. */
  tick(now: number, dt: number): void {
    // A background tab or a system dialog is not the renderer's fault.
    if (dt > 0.25) {
      this.times.length = 0;
      return;
    }
    this.times.push(dt);
    if (this.times.length < 40) return;
    const sorted = [...this.times].sort((a, b) => a - b);
    this.times.length = 0;
    const typical = sorted[28];
    if (typical > 0.024 && this.level < LEVELS.length - 1) {
      this.tooMuch = this.level;
      this.tooMuchUntil = now + 20;
      this.level++;
      this.calm = 0;
    } else if (typical < 0.0178 && this.level > 0) {
      const next = this.level - 1;
      if (++this.calm >= 4 && !(next === this.tooMuch && now < this.tooMuchUntil)) {
        this.level = next;
        this.calm = 0;
      }
    } else {
      this.calm = 0;
    }
  }
}
