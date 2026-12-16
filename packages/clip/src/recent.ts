export interface Stored {
  data: Uint8Array;
  key: boolean;
  /** Seconds. */
  time: number;
}

/** A longer silence than this is a break: the tab was hidden, or the encoder stalled. */
const BREAK = 0.5;

/**
 * The last few seconds of encoded video without a break. A frame can only be decoded from the key frame before
 * it, so whole groups come and go together, and what is kept always starts with a key frame.
 */
export class Recent {
  private items: Stored[] = [];
  private readonly span: number;

  constructor(span: number) {
    this.span = span;
  }

  /** False when the item had to be dropped, because it needs a key frame that is not there. */
  push(item: Stored): boolean {
    const last = this.items.at(-1);
    // Nobody wants a clip that stands still for five seconds, so it starts after the break.
    if (last && item.time - last.time > BREAK) this.items = [];
    if (this.items.length === 0 && !item.key) return false;
    this.items.push(item);
    const oldest = item.time - this.span;
    // The latest key frame that still covers the whole span is where the rest may begin.
    let start = 0;
    for (let i = 1; i < this.items.length && this.items[i].time <= oldest; i++) {
      if (this.items[i].key) start = i;
    }
    if (start > 0) this.items.splice(0, start);
    return true;
  }

  /** Everything needed to show the last `seconds`, from a key frame on. */
  last(seconds: number): Stored[] {
    const end = this.items.at(-1);
    if (!end) return [];
    let start = 0;
    this.items.forEach((item, i) => {
      if (item.key && item.time <= end.time - seconds) start = i;
    });
    return this.items.slice(start);
  }

  get length(): number {
    const end = this.items.at(-1);
    return end ? end.time - this.items[0].time : 0;
  }

  get bytes(): number {
    return this.items.reduce((n, i) => n + i.data.byteLength, 0);
  }

  clear(): void {
    this.items = [];
  }
}
