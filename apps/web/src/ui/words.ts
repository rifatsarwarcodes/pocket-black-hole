import type { Status } from "../stage.ts";

export interface Known {
  touch: boolean;
  /** They have held a hole before. */
  held: boolean;
  /** They have merged two before. */
  merged: boolean;
}

/** Two significant figures, as people say numbers. */
export function amount(value: number): string {
  if (value >= 10) return Math.round(value).toLocaleString("en");
  return Number(value.toPrecision(2)).toString();
}

export function mass(earths: number): string {
  if (earths < 0.1) return `${amount(earths * 81.3)} Moons`;
  const n = amount(earths);
  return `${n} ${n === "1" ? "Earth" : "Earths"}`;
}

function times(value: number): string {
  if (value >= 1e9) return `${amount(value / 1e9)} billion`;
  return `${amount(value / 1e6)} million`;
}

/** The one sentence under the view. */
export function sentence(s: Status, known: Known): string {
  if (s.merged) {
    return `Merged. ${mass(s.merged.lost)} of mass left as gravitational waves. Shown ${times(s.merged.slower)} times slower than real.`;
  }
  if (s.merging) return "Too close. They can no longer be pulled apart.";
  const weight = mass(s.earths);
  if (s.mode === "demo") {
    if (s.holes === 0) return "Move over the room to bring the black hole back.";
    if (s.dropped) return "Now move yours close to the other one.";
    if (known.touch) return `This one weighs ${weight}. Drag it, or use two fingers for two.`;
    return known.merged
      ? `This one weighs ${weight}. Scroll to change that.`
      : `This one weighs ${weight}. Click to leave it there and pick up another.`;
  }
  if (s.holes === 0) {
    return s.hands > 0 ? "Open your fingers." : "Hold up an open hand, palm towards the camera.";
  }
  if (s.holes === 2) return `${weight} in two hands. Bring them together.`;
  if (!known.merged) {
    return `You are holding ${weight}. Close your fingers to shrink it, or raise your other hand for a second one.`;
  }
  return `You are holding ${weight}.`;
}
