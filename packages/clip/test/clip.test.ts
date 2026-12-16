import { describe, expect, it } from "vitest";
import { chirp, mixTrack, Recent } from "../src/index.ts";

const frame = (i: number) => ({ data: new Uint8Array(10), key: i % 30 === 0, time: i / 30 });

describe("the last few seconds", () => {
  it("always starts with a key frame and covers the span", () => {
    const recent = new Recent(5);
    for (let i = 0; i < 1000; i++) {
      recent.push(frame(i));
      expect(recent.last(99)[0].key).toBe(true);
      if (i > 200) {
        expect(recent.length).toBeGreaterThanOrEqual(5);
        expect(recent.length).toBeLessThan(6.1);
      }
    }
    const three = recent.last(3);
    const length = (three.at(-1)?.time ?? 0) - three[0].time;
    expect(three[0].key).toBe(true);
    expect(length).toBeGreaterThanOrEqual(3);
    expect(length).toBeLessThan(4.1);
  });

  it("waits for a key frame before keeping anything", () => {
    const recent = new Recent(5);
    expect(recent.push(frame(7))).toBe(false);
    expect(recent.last(5)).toHaveLength(0);
  });

  it("never stands still: after a break it starts over, from a key frame", () => {
    const recent = new Recent(12);
    for (let i = 0; i < 4; i++) recent.push(frame(i));
    // Seven seconds of nothing, then pictures again, the first few of them not key frames.
    expect(recent.push(frame(215))).toBe(false);
    expect(recent.last(12)).toHaveLength(0);
    for (let i = 216; i < 300; i++) recent.push(frame(i));
    const items = recent.last(12);
    expect(items[0].time).toBe(8);
    const gaps = items.slice(1).map((item, i) => item.time - items[i].time);
    expect(Math.max(...gaps)).toBeLessThan(0.05);
  });
});

describe("sound", () => {
  const wave = chirp(1, 1, 100, 200, 8000);

  /** Upward zero crossings per second between two moments. */
  const pitch = (from: number, to: number) => {
    let n = 0;
    for (let i = Math.round(from * 8000) + 1; i < to * 8000; i++) {
      if (wave[i - 1] < 0 && wave[i] >= 0) n++;
    }
    return n / (to - from);
  };

  it("rises in pitch and gets louder towards the merger", () => {
    const end = wave.length / 8000;
    expect(end).toBeGreaterThan(2);
    expect(end).toBeLessThan(5);
    expect(pitch(2, 2.4)).toBeGreaterThan(1.5 * pitch(0.3, 0.9));
    const loud = (from: number, to: number) =>
      Math.max(...wave.subarray(from * 8000, to * 8000).map(Math.abs));
    expect(loud(2, 2.8)).toBeGreaterThan(1.5 * loud(0.5, 1));
    expect(Math.max(...wave.map(Math.abs))).toBeLessThanOrEqual(1);
  });

  it("ends in silence, so it never clicks", () => {
    expect(Math.abs(wave[wave.length - 1])).toBeLessThan(1e-3);
  });

  it("lands at the right moment in the track, even when cut off", () => {
    const samples = new Float32Array(100).fill(0.5);
    const track = mixTrack([{ at: 1, samples }], 0.95, 1.05, 1000);
    expect(track[49]).toBe(0);
    expect(track[50]).toBe(0.5);
    const late = mixTrack([{ at: 1, samples }], 1.05, 1.2, 1000);
    expect(late[0]).toBe(0.5);
    expect(late[50]).toBe(0);
  });
});
