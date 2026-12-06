import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

/**
 * The landing photo lives at public/hero/knight.jpg (Anna Saveleva / Unsplash).
 * Checked at build time: without the file the pages fall back to a gradient and drop the credit.
 */
export const HERO_SRC = "/hero/knight.jpg";
const HERO_FILE = path.join(/*turbopackIgnore: true*/ process.cwd(), "public", "hero", "knight.jpg");

export interface HeroImage {
  src: string;
  /** width / height, so the photo can be fitted to the viewport height and anchored left. */
  aspect: number;
}

/** Reads width/height from a baseline or progressive JPEG's SOF marker. */
function jpegSize(buf: Buffer): { width: number; height: number } | null {
  if (buf.readUInt16BE(0) !== 0xffd8) return null;
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) return null;
    const marker = buf[i + 1];
    const len = buf.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    }
    i += 2 + len;
  }
  return null;
}

let cached: HeroImage | null | undefined;

export function heroImage(): HeroImage | null {
  if (cached !== undefined) return cached;
  try {
    if (!existsSync(HERO_FILE)) return (cached = null);
    const size = jpegSize(readFileSync(HERO_FILE));
    cached = { src: HERO_SRC, aspect: size ? size.width / size.height : 1.5 };
  } catch {
    cached = null;
  }
  return cached;
}

/** The photo as a data URL, for the generated Open Graph image. */
export function heroDataUrl(): string | null {
  try {
    return existsSync(HERO_FILE) ? `data:image/jpeg;base64,${readFileSync(HERO_FILE).toString("base64")}` : null;
  } catch {
    return null;
  }
}
