import { Merger } from "@pocket/spacetime";

/** The picture turns a few times a second. Sixteen times faster is where ears work. */
const RAISE = 16;

/**
 * What the merger would sound like: the gravitational wave itself, raised in pitch. The same
 * merger that moves the picture makes the sound, so the two cannot come apart.
 */
export function chirp(
  massA: number,
  massB: number,
  distance: number,
  pace: number,
  sampleRate: number,
): Float32Array<ArrayBuffer> {
  const merger = new Merger(massA, massB, distance);
  const samples: number[] = [];
  const dt = pace / sampleRate;
  while (!merger.settled && samples.length < sampleRate * 20) {
    merger.advance(dt);
    const phase = merger.phase * 2 * RAISE;
    // Small speakers cannot play the low notes, so add overtones the ear rebuilds them from.
    const tone = Math.sin(phase) + 0.5 * Math.sin(2 * phase) + 0.3 * Math.sin(3 * phase);
    const fadeIn = Math.min(1, samples.length / (sampleRate * 0.3));
    samples.push(0.5 * merger.loudness ** 0.8 * tone * fadeIn);
  }
  const fade = Math.min(samples.length, Math.round(sampleRate * 0.03));
  for (let i = 0; i < fade; i++) samples[samples.length - 1 - i] *= i / fade;
  return Float32Array.from(samples);
}

/** A sound that started at `at` seconds. */
export interface Sound {
  at: number;
  samples: Float32Array<ArrayBuffer>;
}

/** One track from `from` to `to` seconds with every sound that falls in it. */
export function mixTrack(
  sounds: readonly Sound[],
  from: number,
  to: number,
  sampleRate: number,
): Float32Array<ArrayBuffer> {
  const out = new Float32Array(Math.max(0, Math.round((to - from) * sampleRate)));
  for (const { at, samples } of sounds) {
    const start = Math.round((at - from) * sampleRate);
    for (let i = Math.max(0, -start); i < samples.length && start + i < out.length; i++) {
      out[start + i] = Math.max(-1, Math.min(1, out[start + i] + samples[i]));
    }
  }
  return out;
}
