export type Facing = "user" | "environment";

/** tan of half the angle of view along the longer side. Browsers do not say, so assume typical. */
const TAN_HALF: Record<Facing, number> = { user: 0.66, environment: 0.62 };

export class CameraError extends Error {}

export class Camera {
  readonly video: HTMLVideoElement;
  readonly facing: Facing;
  private readonly stream: MediaStream;

  private constructor(video: HTMLVideoElement, stream: MediaStream, facing: Facing) {
    this.video = video;
    this.stream = stream;
    this.facing = facing;
  }

  static async open(facing: Facing): Promise<Camera> {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new CameraError("This browser gives pages no camera. Open the page over HTTPS.");
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: facing },
          width: { ideal: 1280 },
          height: { ideal: 720 },
          frameRate: { ideal: 30 },
        },
      });
    } catch (error) {
      throw new CameraError(explain(error));
    }
    const video = document.createElement("video");
    video.playsInline = true;
    video.muted = true;
    video.srcObject = stream;
    await video.play();
    // Laptops have one camera and ignore the request, so go by what we were given.
    const settings = stream.getVideoTracks()[0]?.getSettings();
    const given = settings?.facingMode === "environment" ? "environment" : "user";
    return new Camera(video, stream, given);
  }

  get size(): [number, number] {
    return [this.video.videoWidth, this.video.videoHeight];
  }

  get tanHalf(): number {
    return TAN_HALF[this.facing];
  }

  onEnd(call: () => void): void {
    this.stream.getVideoTracks()[0]?.addEventListener("ended", call);
  }

  /** Call back once for every new picture, until `stop`. */
  onPicture(call: () => void): void {
    const { video } = this;
    if ("requestVideoFrameCallback" in video) {
      const next = () => {
        if (!this.stream.active) return;
        call();
        video.requestVideoFrameCallback(next);
      };
      video.requestVideoFrameCallback(next);
      return;
    }
    let last = -1;
    const poll = () => {
      if (!this.stream.active) return;
      const v = video as HTMLVideoElement;
      if (v.currentTime !== last) {
        last = v.currentTime;
        call();
      }
      requestAnimationFrame(poll);
    };
    poll();
  }

  stop(): void {
    for (const track of this.stream.getTracks()) track.stop();
    this.video.srcObject = null;
  }

  static async count(): Promise<number> {
    const all = (await navigator.mediaDevices?.enumerateDevices?.()) ?? [];
    return all.filter((d) => d.kind === "videoinput").length;
  }
}

function explain(error: unknown): string {
  const name = error instanceof DOMException ? error.name : "";
  if (name === "NotAllowedError") {
    return "The camera is blocked for this page. Allow it in the address bar, then try again.";
  }
  if (name === "NotFoundError") return "No camera found. Connect one, then try again.";
  if (name === "NotReadableError") {
    return "Another app is using the camera. Close it, then try again.";
  }
  return "The camera did not start. Reload the page and try again.";
}
