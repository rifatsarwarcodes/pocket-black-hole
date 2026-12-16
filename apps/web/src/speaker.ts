/** Plays the sound of mergers. Browsers stay silent until the person has touched the page. */
export class Speaker {
  muted = false;
  private context: AudioContext | null = null;

  /** Call from a click or a key press. */
  wake(): void {
    if (typeof AudioContext === "undefined") return;
    this.context ??= new AudioContext();
    void this.context.resume();
  }

  play(samples: Float32Array<ArrayBuffer>): void {
    const { context } = this;
    if (this.muted || context?.state !== "running") return;
    const buffer = context.createBuffer(1, samples.length, 48_000);
    buffer.copyToChannel(samples, 0);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    source.start();
  }
}
