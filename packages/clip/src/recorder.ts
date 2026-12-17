import {
  AudioBufferSource,
  BufferTarget,
  EncodedPacket,
  EncodedVideoPacketSource,
  getFirstEncodableAudioCodec,
  Mp4OutputFormat,
  Output,
} from "mediabunny";
import { mixTrack, type Sound } from "./chirp.ts";
import { Recent, type Stored } from "./recent.ts";

export interface Clip {
  blob: Blob;
  seconds: number;
  width: number;
  height: number;
}

/** H.264 plays everywhere people share clips. High profile first, then what old chips manage. */
const CODECS = ["avc1.640028", "avc1.4d0028", "avc1.42e028", "avc1.42001f"];
const SAMPLE_RATE = 48_000;
/** Seconds for an encoder to return its first picture. After that, try one in software. */
const PATIENCE = 9;

/**
 * Always recording, never saving: the last seconds stay in memory as compressed video. Both
 * hands may be busy holding black holes, so the moment worth keeping is picked after it
 * happened. Nothing is written anywhere until someone asks for it.
 */
export class Recorder {
  private readonly recent: Recent;
  private readonly sounds: Sound[] = [];
  private encoder: VideoEncoder | null = null;
  private config: VideoDecoderConfig | null = null;
  private size = "";
  private starting = false;
  /** Set once the encoder has answered. Until then pictures would only pile up in its queue. */
  private awake = false;
  private asked = 0;
  private now = 0;
  private software = false;
  private lastKey = Number.NEGATIVE_INFINITY;
  private lastFrame = Number.NEGATIVE_INFINITY;
  private broken = false;
  readonly span: number;

  constructor(span = 12) {
    this.span = span;
    this.recent = new Recent(span);
  }

  static get possible(): boolean {
    return typeof VideoEncoder !== "undefined" && typeof VideoFrame !== "undefined";
  }

  /** Seconds that could be saved right now. */
  get ready(): number {
    return this.broken ? 0 : Math.min(this.span, this.recent.length);
  }

  get failed(): boolean {
    return this.broken || !Recorder.possible;
  }

  hear(sound: Sound): void {
    this.sounds.push(sound);
    while (this.sounds.length > 8) this.sounds.shift();
  }

  /** Call right after drawing, while the canvas still holds the picture. */
  capture(canvas: HTMLCanvasElement, time: number): void {
    this.now = time;
    if (this.failed || time - this.lastFrame < 1 / 40) return;
    const size = `${canvas.width}x${canvas.height}`;
    if (size !== this.size) {
      this.size = size;
      void this.start(canvas.width, canvas.height);
      return;
    }
    const { encoder } = this;
    // A busy encoder means the device is struggling. Drop a frame of the clip, not of the view.
    if (encoder?.state !== "configured") return;
    if (!this.awake) {
      if (time - this.asked > PATIENCE) {
        this.broken = this.software;
        this.software = true;
        this.size = "";
      }
      return;
    }
    if (encoder.encodeQueueSize > 3) return;
    this.lastFrame = time;
    const frame = new VideoFrame(canvas, { timestamp: Math.round(time * 1e6) });
    const keyFrame = time - this.lastKey >= 1;
    if (keyFrame) this.lastKey = time;
    encoder.encode(frame, { keyFrame });
    frame.close();
  }

  async save(seconds = this.span): Promise<Clip | null> {
    const { encoder } = this;
    if (encoder?.state !== "configured") return null;
    await encoder.flush();
    this.lastKey = Number.NEGATIVE_INFINITY;
    const items = this.recent.last(seconds);
    if (items.length < 2 || !this.config) return null;
    return write(items, this.config, this.sounds);
  }

  stop(): void {
    if (this.encoder && this.encoder.state !== "closed") this.encoder.close();
    this.encoder = null;
    this.size = "";
    this.recent.clear();
    this.sounds.length = 0;
  }

  private async start(width: number, height: number): Promise<void> {
    if (this.starting) {
      this.size = "";
      return;
    }
    this.starting = true;
    this.recent.clear();
    this.config = null;
    if (this.encoder && this.encoder.state !== "closed") this.encoder.close();
    this.encoder = null;
    try {
      for (const codec of CODECS) {
        const config: VideoEncoderConfig = {
          codec,
          width,
          height,
          bitrate: Math.round(width * height * 30 * 0.22),
          framerate: 30,
          // Not "realtime": nobody waits for these frames, and on macOS the first encoder a
          // browser opens in that mode takes over five seconds to return anything.
          latencyMode: "quality",
          hardwareAcceleration: this.software ? "prefer-software" : "no-preference",
          avc: { format: "avc" },
        };
        const { supported } = await VideoEncoder.isConfigSupported(config);
        if (!supported) continue;
        const encoder = new VideoEncoder({
          output: (chunk, meta) => {
            if (this.encoder === encoder) this.store(chunk, meta);
          },
          error: () => {
            this.broken = true;
          },
        });
        encoder.configure(config);
        this.encoder = encoder;
        this.lastKey = Number.NEGATIVE_INFINITY;
        this.wake(encoder, width, height);
        return;
      }
      this.broken = true;
    } catch {
      this.broken = true;
    } finally {
      this.starting = false;
    }
  }

  /** One black picture, never kept. Its only job is to come back. */
  private wake(encoder: VideoEncoder, width: number, height: number): void {
    this.awake = false;
    this.asked = this.now;
    const black = new VideoFrame(new Uint8Array(width * height * 4), {
      format: "RGBX",
      codedWidth: width,
      codedHeight: height,
      timestamp: 0,
    });
    encoder.encode(black, { keyFrame: true });
    black.close();
  }

  private store(chunk: EncodedVideoChunk, meta?: EncodedVideoChunkMetadata): void {
    if (meta?.decoderConfig) this.config = meta.decoderConfig;
    if (!this.awake) {
      this.awake = true;
      return;
    }
    const data = new Uint8Array(chunk.byteLength);
    chunk.copyTo(data);
    const kept = this.recent.push({
      data,
      key: chunk.type === "key",
      time: chunk.timestamp / 1e6,
    });
    if (!kept) this.lastKey = Number.NEGATIVE_INFINITY;
  }
}

/** Put stored frames into an MP4 file, with the sound of any merger among them. */
async function write(
  items: Stored[],
  decoderConfig: VideoDecoderConfig,
  sounds: readonly Sound[],
): Promise<Clip> {
  const output = new Output({
    format: new Mp4OutputFormat({ fastStart: "in-memory" }),
    target: new BufferTarget(),
  });
  const start = items[0].time;
  const tail = (items[items.length - 1].time - start) / Math.max(1, items.length - 1);
  const end = items[items.length - 1].time + tail;
  const video = new EncodedVideoPacketSource("avc");
  output.addVideoTrack(video);

  const heard = sounds.filter((s) => s.at < end && s.at + s.samples.length / SAMPLE_RATE > start);
  const codec = heard.length
    ? await getFirstEncodableAudioCodec(["aac", "opus"], {
        numberOfChannels: 1,
        sampleRate: SAMPLE_RATE,
        bitrate: 128_000,
      })
    : null;
  const audio = codec ? new AudioBufferSource({ codec, bitrate: 128_000 }) : null;
  if (audio) output.addAudioTrack(audio);

  await output.start();
  for (let i = 0; i < items.length; i++) {
    const { data, key, time } = items[i];
    const next = items[i + 1]?.time ?? end;
    const packet = new EncodedPacket(data, key ? "key" : "delta", time - start, next - time, i);
    await video.add(packet, i === 0 ? { decoderConfig } : undefined);
  }
  if (audio) {
    const samples = mixTrack(heard, start, end, SAMPLE_RATE);
    const buffer = new AudioBuffer({
      length: samples.length,
      numberOfChannels: 1,
      sampleRate: SAMPLE_RATE,
    });
    buffer.copyToChannel(samples, 0);
    await audio.add(buffer);
  }
  await output.finalize();
  const { buffer } = output.target;
  if (!buffer) throw new Error("The clip came out empty.");
  return {
    blob: new Blob([buffer], { type: "video/mp4" }),
    seconds: end - start,
    width: decoderConfig.codedWidth ?? 0,
    height: decoderConfig.codedHeight ?? 0,
  };
}
