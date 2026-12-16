import type { Clip } from "@pocket/clip";
import type { Status } from "../stage.ts";
import { ICONS } from "./icons.ts";
import { sentence } from "./words.ts";

export interface Actions {
  openCamera(): void;
  flip(): void;
  save(): Promise<Clip | null>;
  gas(on: boolean): void;
  truth(on: boolean): void;
  sound(on: boolean): void;
}

function make<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = "",
  text = "",
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

const touch = () => matchMedia("(pointer: coarse)").matches;

/** The strip below the view: one sentence about what is happening, and the controls. */
export class Panel {
  private readonly bar = make("div", "bar");
  private readonly line = make("p", "line");
  private readonly note = make("p", "note");
  private readonly controls = make("div", "controls");
  private readonly open = make("button", "open", "Use my camera");
  private readonly shutter = make("button", "shutter");
  private readonly ring: SVGCircleElement;
  private readonly flipButton: HTMLButtonElement;
  private readonly actions: Actions;
  private truthOn = false;
  private trouble = "";
  private shown = "";
  private held = false;
  private merged = false;

  constructor(root: HTMLElement, headline: string, actions: Actions) {
    this.actions = actions;
    const title = make("h1", "unseen", headline);
    const words = make("div", "words");
    this.line.setAttribute("role", "status");
    words.append(this.line, this.note);

    const toggle = (icon: string, label: string, on: boolean, act: (on: boolean) => void) => {
      const button = make("button", "toggle");
      button.innerHTML = `${icon}<span>${label}</span>`;
      button.setAttribute("aria-pressed", String(on));
      button.addEventListener("click", () => {
        const next = button.getAttribute("aria-pressed") !== "true";
        button.setAttribute("aria-pressed", String(next));
        act(next);
      });
      return button;
    };
    const gas = toggle(ICONS.gas, "Glowing gas", false, (on) => actions.gas(on));
    const truth = toggle(ICONS.truth, "Light sources", false, (on) => {
      this.truthOn = on;
      actions.truth(on);
    });
    const sound = toggle(ICONS.sound, "Sound", true, (on) => actions.sound(on));
    this.flipButton = make("button", "toggle");
    this.flipButton.innerHTML = `${ICONS.flip}<span>Flip camera</span>`;
    this.flipButton.hidden = true;
    this.flipButton.addEventListener("click", () => actions.flip());

    this.shutter.hidden = true;
    this.shutter.innerHTML =
      '<svg viewBox="0 0 72 72" aria-hidden="true"><circle class="track" cx="36" cy="36" r="31"/><circle class="fill" cx="36" cy="36" r="31" pathLength="1"/></svg>';
    this.ring = this.shutter.querySelector(".fill") as SVGCircleElement;
    this.shutter.addEventListener("click", () => void this.save());
    this.open.addEventListener("click", () => actions.openCamera());

    this.controls.append(gas, truth, sound, this.flipButton, this.shutter, this.open);
    this.bar.append(words, this.controls);
    root.append(title, this.bar);
    this.privacy(
      "The picture never leaves this device. This page cuts its own connection before the camera opens.",
    );
  }

  privacy(text: string): void {
    this.note.textContent = text;
  }

  /** Share of the hand tracker that has arrived, or null when there is nothing to wait for. */
  loading(share: number | null): void {
    this.open.disabled = share !== null;
    this.open.textContent =
      share === null
        ? "Use my camera"
        : share < 1
          ? `Loading, ${Math.floor(share * 100)}%`
          : "Starting";
  }

  inCamera(canFlip: boolean): void {
    this.open.hidden = true;
    this.shutter.hidden = false;
    this.flipButton.hidden = !canFlip;
    this.trouble = "";
  }

  complain(message: string): void {
    this.trouble = message;
    this.loading(null);
  }

  update(status: Status): void {
    if (status.holes > 0 && status.mode === "camera") this.held = true;
    if (status.merged) this.merged = true;
    if (this.truthOn && status.holes > 0 && !this.trouble) {
      this.legend(status);
    } else {
      const text =
        this.trouble || sentence(status, { touch: touch(), held: this.held, merged: this.merged });
      if (text !== this.shown) {
        this.shown = text;
        this.line.textContent = text;
      }
    }
    const seconds = Math.floor(status.clipSeconds);
    this.shutter.disabled = seconds < 1;
    this.ring.style.strokeDashoffset = String(1 - status.clipSeconds / 12);
    const label = status.clipPossible
      ? seconds < 1
        ? "Nothing to save yet"
        : `Save the last ${seconds} seconds`
      : "This browser cannot save clips";
    if (this.shutter.title !== label) {
      this.shutter.title = label;
      this.shutter.setAttribute("aria-label", label);
    }
  }

  private legend({ provenance }: Status): void {
    const parts = [
      ["seen", provenance.seen, "seen now"],
      ["remembered", provenance.remembered, "seen earlier"],
      ["guessed", provenance.guessed, "never seen, so guessed"],
    ] as const;
    const key = parts.map(([, v]) => Math.round(v * 100)).join();
    if (key === this.shown) return;
    this.shown = key;
    this.line.replaceChildren(
      ...parts.map(([name, value, words]) => {
        const item = make("span", `source ${name}`, `${Math.round(value * 100)}% ${words}`);
        return item;
      }),
    );
  }

  // ---------------------------------------------------------------- clips

  private async save(): Promise<void> {
    this.shutter.classList.add("taking");
    try {
      const clip = await this.actions.save();
      if (clip) this.showClip(clip);
    } catch {
      this.complain("The clip could not be saved. Try again in a few seconds.");
    } finally {
      this.shutter.classList.remove("taking");
    }
  }

  private showClip(clip: Clip): void {
    const sheet = make("dialog", "sheet");
    const url = URL.createObjectURL(clip.blob);
    const video = make("video");
    video.src = url;
    video.loop = true;
    video.playsInline = true;
    video.controls = true;
    video.muted = true;
    video.autoplay = true;
    const name = `black-hole-${new Date().toISOString().slice(0, 19).replaceAll(":", "-")}.mp4`;
    const file = new File([clip.blob], name, { type: "video/mp4" });
    const row = make("div", "row");
    const size = (clip.blob.size / 1e6).toFixed(1);
    row.append(
      make(
        "p",
        "",
        `${Math.round(clip.seconds)} seconds, ${size} MB. It exists only here until you save it.`,
      ),
    );
    if (navigator.canShare?.({ files: [file] })) {
      const share = make("button", "solid", "Share");
      share.addEventListener("click", () => {
        navigator.share({ files: [file] }).catch(() => {});
      });
      row.append(share);
    }
    const save = make("a", "solid", "Save video");
    save.href = url;
    save.download = name;
    const close = make("button", "plain", "Back");
    close.addEventListener("click", () => sheet.close());
    row.append(save, close);
    sheet.append(video, row);
    sheet.addEventListener("close", () => {
      URL.revokeObjectURL(url);
      sheet.remove();
    });
    document.body.append(sheet);
    sheet.showModal();
  }
}
