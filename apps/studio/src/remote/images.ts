// Pictures for a message (T-327.6). Each is drawn anew before it goes out: small enough for the connection and the AI, and without
// what the camera wrote into the file (the place it was taken). iPhone's own format (HEIC) goes through where the browser can read it.
import { fitSize } from "../renderer/pastedImages";

/** Of one message; fewer than in Studio, as they go through a socket that takes 16 MB (the core: `PHONE_MAX_IMAGES`). */
export const MAX_IMAGES = 4;
/** Text in a picture of a screen stays sharp as PNG; past this it is a photo. */
const PNG_MAX = 400_000;
/** What an AI looks at; more only takes longer to send. */
const SIDE = 1600;
/** Of all pictures of one message, as they are sent: on a slow line the rest of the app waits behind them. */
export const MAX_CHARS = 3_000_000;

/** `unreadable`: this browser cannot open it. `tooMany`: past `MAX_IMAGES`. `tooBig`: past `MAX_CHARS` together. */
export type ImageProblem = "unreadable" | "tooMany" | "tooBig";

/** What fits beside the pictures that are there already, and why the rest does not. */
export async function addImages(have: readonly string[], files: readonly File[], read: (f: File) => Promise<string> = redraw): Promise<{ images: string[]; problem?: ImageProblem }> {
  const images = [...have];
  let problem: ImageProblem | undefined;
  for (const f of files) {
    if (images.length >= MAX_IMAGES) {
      problem = "tooMany";
      break;
    }
    const url = await read(f).catch(() => null);
    if (url === null) problem = "unreadable";
    else if (images.reduce((n, x) => n + x.length, url.length) > MAX_CHARS) problem = "tooBig";
    else images.push(url);
  }
  return { images, ...(problem ? { problem } : {}) };
}

async function redraw(file: File): Promise<string> {
  const from = URL.createObjectURL(file);
  try {
    // An element, not `createImageBitmap`: it turns the picture the way the camera was held in every browser.
    const img = new Image();
    img.src = from;
    await img.decode();
    const { w, h } = fitSize(img.naturalWidth, img.naturalHeight, SIDE);
    if (!w || !h) throw new Error("empty");
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas");
    if (file.type === "image/png") {
      ctx.drawImage(img, 0, 0, w, h);
      const png = await blob(canvas, "image/png");
      if (png.size <= PNG_MAX) return await dataUrl(png);
    }
    // JPEG has no holes: what one can see through would turn black.
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const photo = await blob(canvas, "image/jpeg", 0.8);
    return await dataUrl(photo.size > (MAX_CHARS * 3) / 4 / MAX_IMAGES ? await blob(canvas, "image/jpeg", 0.6) : photo);
  } finally {
    URL.revokeObjectURL(from);
  }
}

const blob = (canvas: HTMLCanvasElement, type: string, quality?: number) => new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("canvas"))), type, quality));

const dataUrl = (b: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(b);
  });
