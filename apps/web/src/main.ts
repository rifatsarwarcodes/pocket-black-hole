import "@fontsource-variable/mona-sans/wdth.css";
import "./style.css";
import { readWeights } from "@pocket/roomsense";
import { loadImage, loadTracker, own, type TrackerFiles } from "./assets.ts";
import { Camera, CameraError, type Facing } from "./camera.ts";
import { HEADLINE, paintRoom, ROOM_TAN_HALF } from "./room.ts";
import { seal } from "./seal.ts";
import { Speaker } from "./speaker.ts";
import { Stage } from "./stage.ts";
import { loadWorker, Tracker } from "./tracker/client.ts";
import { Panel } from "./ui/panel.ts";

const canvas = document.querySelector("#view") as HTMLCanvasElement;
const root = document.querySelector("#ui") as HTMLElement;
const speaker = new Speaker();

let stage: Stage | null = null;
let tracker: Tracker | null = null;
let files: Promise<TrackerFiles> | null = null;
let opening = false;
let share = 0;

const panel = new Panel(root, HEADLINE, {
  openCamera: () => void openCamera("user"),
  flip: () => void openCamera(facing === "user" ? "environment" : "user"),
  save: async () => stage?.recorder.save() ?? null,
  gas: (on) => {
    if (stage) stage.gas = on;
  },
  truth: (on) => {
    if (stage) stage.truth = on;
  },
  sound: (on) => {
    speaker.muted = !on;
  },
});
let facing: Facing = "user";

function fetchTracker(): Promise<TrackerFiles> {
  files ??= Promise.all([
    loadTracker((s) => {
      share = s;
      if (opening) panel.loading(s);
    }),
    loadWorker(),
  ]).then(([f]) => f);
  files.catch(() => {
    files = null;
  });
  return files;
}

async function openCamera(want: Facing): Promise<void> {
  if (opening || !stage) return;
  opening = true;
  panel.loading(share);
  try {
    if (!tracker) {
      const got = await fetchTracker().catch(() => {
        throw new CameraError(
          "The hand tracker did not load. Check your connection and try again.",
        );
      });
      panel.loading(1);
      const state = await seal();
      if (state === "failed") {
        throw new CameraError(
          "This browser would not cut the page's connection, so the camera stays off.",
        );
      }
      if (state === "sealed") {
        panel.privacy("This page has cut its own connection. The picture stays on this device.");
      }
      tracker = await Tracker.start(got);
    }
    const camera = await Camera.open(want);
    facing = camera.facing;
    stage.useCamera(camera, tracker);
    panel.inCamera((await Camera.count()) > 1);
  } catch (error) {
    panel.complain(
      error instanceof CameraError
        ? error.message
        : "Hand tracking does not run in this browser. Try a current Chrome, Safari or Firefox.",
    );
  } finally {
    opening = false;
    panel.loading(null);
  }
}

async function boot(): Promise<void> {
  const small = matchMedia("(max-width: 700px)").matches;
  const size = small ? "lite" : "base";
  const [photo, around, index, blob] = await Promise.all([
    loadImage(own("room/front.webp")),
    loadImage(own("room/around.webp")),
    fetch(own(`models/roomsense-${size}.json`)).then((r) => r.json()),
    fetch(own(`models/roomsense-${size}.bin`)).then((r) => r.arrayBuffer()),
    document.fonts.load('800 100px "Mona Sans Variable"', HEADLINE),
  ]);
  const aspect = () => canvas.clientWidth / Math.max(1, canvas.clientHeight);
  stage = new Stage(canvas, speaker);
  stage.onTrouble = (message) => panel.complain(message);
  const { width, height } = photo;
  const source = paintRoom(photo, aspect());
  stage.showRoom({ source, unpainted: photo, width, height, tanHalf: ROOM_TAN_HALF }, around);
  stage.teach(readWeights(index, blob));
  stage.start();
  document.body.classList.add("lit");

  let wait = 0;
  addEventListener("resize", () => {
    clearTimeout(wait);
    wait = window.setTimeout(() => stage?.repaint(paintRoom(photo, aspect())), 150);
  });
  setInterval(() => stage && panel.update(stage.status), 120);
  // Get the hand tracker while they play, so the camera opens at once.
  void fetchTracker().catch(() => {});
  if (import.meta.env.PROD) navigator.serviceWorker?.register(own("sw.js")).catch(() => {});
}

addEventListener("pointerdown", () => speaker.wake());
addEventListener("keydown", () => speaker.wake());

boot().catch((error: unknown) => {
  console.error(error);
  panel.complain("This page needs WebGL2, which this browser does not offer. Try a newer one.");
});
