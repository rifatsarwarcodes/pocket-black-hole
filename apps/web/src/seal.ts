import { own } from "./assets.ts";

/**
 * The page cuts itself off from the network before the camera opens.
 *
 * A content security policy can be added by a script, and once added it can only be tightened,
 * never loosened, not even by this page. After `seal` the browser refuses every fetch, socket,
 * beacon, image, frame and form that would reach a server, ours included. Scripts made later
 * from local data, such as the hand tracker, inherit the same policy.
 *
 * This is more than a promise about our own code. The hand-tracking library reports usage to
 * Google by default; sealed in here, it cannot. It runs in a worker, which has no other way out.
 *
 * Two things a policy does not cover. WebRTC ignores it (Chrome 159 does not know the `webrtc`
 * directive), so the page gives that up by hand. And no page can forbid itself to go to another
 * address; this one never does, and you would see it happen.
 */
const POLICY = [
  "default-src 'none'",
  "connect-src blob:",
  "script-src blob: 'wasm-unsafe-eval'",
  "worker-src blob:",
  "img-src blob: data:",
  "media-src blob: mediastream:",
  "style-src 'unsafe-inline'",
  "form-action 'none'",
  "base-uri 'none'",
].join("; ");

/** Ways to reach another machine that no policy closes. */
const SIDE_DOORS = ["RTCPeerConnection", "webkitRTCPeerConnection"];

export type SealState = "open" | "sealed" | "failed";

export async function seal(): Promise<SealState> {
  // The development server needs its connection to reload the page.
  if (import.meta.env.DEV) return "open";
  if (!document.querySelector("meta[data-seal]")) {
    const meta = document.createElement("meta");
    meta.httpEquiv = "Content-Security-Policy";
    meta.content = POLICY;
    meta.dataset.seal = "";
    document.head.append(meta);
    for (const name of SIDE_DOORS) {
      Object.defineProperty(window, name, {
        value: undefined,
        writable: false,
        configurable: false,
      });
    }
  }
  return (await canReachServer()) ? "failed" : "sealed";
}

/** Do not assume the lock works. Try the door. */
async function canReachServer(): Promise<boolean> {
  try {
    await fetch(`${own("icon.svg")}?${Date.now()}`, { cache: "no-store" });
    return true;
  } catch {
    return false;
  }
}
