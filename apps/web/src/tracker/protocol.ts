import type { TrackedHand } from "@pocket/hands";

export type ToTracker =
  | { kind: "start"; loader: ArrayBuffer; binary: ArrayBuffer; model: ArrayBuffer }
  | { kind: "look"; id: number; time: number; picture: ImageBitmap; tanHalf: [number, number] }
  | { kind: "reset" };

export type FromTracker =
  | { kind: "ready"; graphics: boolean }
  | { kind: "failed"; message: string }
  | {
      kind: "seen";
      id: number;
      hands: TrackedHand[];
      /** Camera to room, row by row. */
      world: Float64Array;
      trust: number;
      /** Milliseconds spent. */
      took: number;
    };
