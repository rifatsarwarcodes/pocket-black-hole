import type { TrackerFiles } from "../assets.ts";
import type { FromTracker, ToTracker } from "./protocol.ts";
import workerUrl from "./worker.ts?worker&url";

export type Seen = Extract<FromTracker, { kind: "seen" }>;

let script: Promise<Blob> | null = null;

/** Fetch the worker's code while there is still a connection. */
export function loadWorker(): Promise<Blob> {
  script ??= fetch(workerUrl).then((r) => r.blob());
  return script;
}

export class Tracker {
  private readonly worker: Worker;
  private waiting: ((seen: Seen) => void) | null = null;
  private count = 0;
  graphics = true;

  private constructor(worker: Worker) {
    this.worker = worker;
  }

  /** Call after the page is sealed: a worker made from local data inherits the seal. */
  static async start(files: TrackerFiles): Promise<Tracker> {
    const worker = import.meta.env.DEV
      ? new Worker(workerUrl, { type: "module" })
      : new Worker(
          URL.createObjectURL(new Blob([await loadWorker()], { type: "text/javascript" })),
        );
    const tracker = new Tracker(worker);
    await new Promise<void>((resolve, reject) => {
      worker.onerror = (e) => reject(new Error(e.message || "The hand tracker did not start."));
      worker.onmessage = ({ data }: MessageEvent<FromTracker>) => {
        if (data.kind === "failed") reject(new Error(data.message));
        if (data.kind !== "ready") return;
        tracker.graphics = data.graphics;
        resolve();
      };
      tracker.send({ kind: "start", ...files });
    });
    worker.onmessage = ({ data }: MessageEvent<FromTracker>) => {
      const done = tracker.waiting;
      tracker.waiting = null;
      if (data.kind === "seen") done?.(data);
    };
    return tracker;
  }

  get busy(): boolean {
    return this.waiting !== null;
  }

  /** Look for hands in one picture. Only one at a time: check `busy` first. */
  look(picture: ImageBitmap, time: number, tanHalf: [number, number]): Promise<Seen> {
    this.count++;
    return new Promise((resolve) => {
      this.waiting = resolve;
      this.send({ kind: "look", id: this.count, time, picture, tanHalf }, [picture]);
    });
  }

  reset(): void {
    this.send({ kind: "reset" });
  }

  stop(): void {
    this.worker.terminate();
  }

  private send(message: ToTracker, transfer: Transferable[] = []): void {
    this.worker.postMessage(message, transfer);
  }
}
