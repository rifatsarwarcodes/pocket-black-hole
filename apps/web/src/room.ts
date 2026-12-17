/** The room on the start page, with its headline painted on the wall. */

export const HEADLINE = "Hold out your hand.";

/** tan of half the horizontal angle of view of front.webp. */
export const ROOM_TAN_HALF = 0.8391;

/** Light bends the letters only if they are in the room, so paint them there. */
export function paintRoom(photo: ImageBitmap, aspect: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = photo.width;
  canvas.height = photo.height;
  const pen = canvas.getContext("2d");
  if (!pen) return canvas;
  pen.drawImage(photo, 0, 0);

  // The part of the photo that this window shows.
  const own = photo.width / photo.height;
  const width = photo.width * Math.min(1, aspect / own);
  const height = photo.height * Math.min(1, own / aspect);
  const left = (photo.width - width) / 2;
  const top = (photo.height - height) / 2;

  const lines = aspect < 0.9 ? ["Hold", "out your", "hand."] : ["Hold out", "your hand."];
  const longest = lines[lines.length - 1].length > 6 ? "your hand." : "out your";
  pen.textBaseline = "alphabetic";
  pen.fontStretch = "expanded";
  const face = (px: number) => `800 ${px}px "Mona Sans Variable", sans-serif`;
  pen.font = face(100);
  const size = Math.min(
    (100 * width * (aspect < 0.9 ? 0.78 : 0.66)) / pen.measureText(longest).width,
    (height * 0.62) / lines.length,
  );
  pen.font = face(size);
  pen.letterSpacing = `${-0.03 * size}px`;
  // Multiply keeps the plaster's grain, the pipes and their shadows, as real paint would.
  pen.globalCompositeOperation = "multiply";
  pen.fillStyle = "#1d5a3a";
  const x = left + width * (aspect < 0.9 ? 0.1 : 0.06);
  let y = top + height * 0.08 + size * 0.78;
  for (const line of lines) {
    pen.fillText(line, x, y);
    y += size * 0.9;
  }
  return canvas;
}
