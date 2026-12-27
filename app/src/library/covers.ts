import { BaseDirectory, exists, mkdir, readFile, stat, writeFile } from "@tauri-apps/plugin-fs";
import { fetchApi } from "../libs/fetch";

const appData = { baseDir: BaseDirectory.AppData };
const WIDTH = 300;
const MONTH = 30 * 24 * 60 * 60 * 1000;

// The covers read so far, so each file is only read once and the Library can show them straight away
const links = new Map<string, string>();

export function knownCover(name: string) {
  return links.get(name) ?? null;
}

function keepLink(name: string, picture: Blob) {
  const old = links.get(name);
  if (old) URL.revokeObjectURL(old);
  const link = URL.createObjectURL(picture);
  links.set(name, link);
  return link;
}

// How big the thumbnail is: WIDTH wide, the same shape as the picture, never bigger than it.
export function thumbnailSize(width: number, height: number) {
  const scale = Math.min(1, WIDTH / width);
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

// Draws the cover small on a canvas and saves it as a JPEG: a few KB instead of a few MB.
async function thumbnail(image: Blob) {
  const bitmap = await createImageBitmap(image);
  const canvas = document.createElement("canvas");
  Object.assign(canvas, thumbnailSize(bitmap.width, bitmap.height));
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close(); // the full size picture can be many MB, so don't keep it around
  return new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.85));
}

// Covers live in the covers folder as book-3.jpg or novel-1.jpg.
export async function saveCover(name: string, image: Blob) {
  const small = await thumbnail(image);
  if (!small) return;
  await mkdir("covers", { ...appData, recursive: true });
  await writeFile(`covers/${name}.jpg`, new Uint8Array(await small.arrayBuffer()), appData);
  keepLink(name, small); // the new picture takes the old one's place
}

// A web novel's cover comes from its site, through fetchApi.
export async function downloadCover(name: string, url: string) {
  const response = await fetchApi(url);
  if (response.ok) await saveCover(name, await response.blob());
}

// For Refresh: covers hardly ever change, so only get one that's missing or over a month old
export async function refreshCover(name: string, url: string) {
  const file = `covers/${name}.jpg`;
  if (await exists(file, appData)) {
    const { mtime } = await stat(file, appData);
    if (mtime && Date.now() - mtime.getTime() < MONTH) return;
  }
  await downloadCover(name, url);
}

// A blob: link the page can show (the CSP allows blob: images), or null if there's no cover.
export async function coverLink(name: string) {
  if (links.has(name)) return knownCover(name);
  const file = `covers/${name}.jpg`;
  if (!(await exists(file, appData))) return null;
  const picture = new Blob([await readFile(file, appData)], { type: "image/jpeg" });
  // a newer one may have been saved while this was reading
  return knownCover(name) ?? keepLink(name, picture);
}
