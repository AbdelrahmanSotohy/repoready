/**
 * Detects and removes image metadata by walking the container formats directly. Detection reports
 * which kinds of data are present and never returns the values.
 */

export type ImageFormat = "jpeg" | "png" | "webp" | "heic";

export interface ImageMetadata {
  format: ImageFormat;
  location: boolean;
  /** Author, owner name or serial number. */
  owner: boolean;
  camera: boolean;
  captureTime: boolean;
  software: boolean;
  /** Embedded XMP, IPTC, comments or text that is not one of the kinds above. */
  other: boolean;
}

const latin1 = (bytes: Uint8Array): string => {
  let out = "";
  for (let i = 0; i < bytes.length; i += 8192) out += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return out;
};
const ascii = (bytes: Uint8Array, start: number, length: number): string => latin1(bytes.subarray(start, start + length));
const view = (bytes: Uint8Array): DataView => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

export function imageFormat(bytes: Uint8Array): ImageFormat | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  if (ascii(bytes, 0, 8) === "\x89PNG\r\n\x1a\n") return "png";
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP") return "webp";
  if (ascii(bytes, 4, 4) === "ftyp" && /hei[cfmsx]|hev[cx]|mif1|msf1|avif/.test(ascii(bytes, 8, 64))) return "heic";
  return null;
}

/** TIFF tag numbers grouped by what they reveal. */
const TAGS = {
  camera: new Set([0x010f, 0x0110, 0xa433, 0xa434, 0x927c]),
  captureTime: new Set([0x0132, 0x9003, 0x9004]),
  software: new Set([0x0131, 0x013c]),
  owner: new Set([0x013b, 0x8298, 0xa430, 0xa431, 0xa435, 0x9c9d]),
  other: new Set([0x010e, 0x9286, 0x9c9b, 0x9c9c, 0x9c9e, 0x9c9f]),
};

/** Reads a TIFF block. Returns the orientation tag so cleaning can preserve it. */
function readTiff(tiff: Uint8Array, found: ImageMetadata): number {
  const order = ascii(tiff, 0, 2);
  if ((order !== "II" && order !== "MM") || tiff.length < 8) return 1;
  const little = order === "II";
  const data = view(tiff);
  let orientation = 1;
  const seen = new Set<number>();
  const walk = (offset: number, gps: boolean): void => {
    if (offset < 8 || offset + 2 > tiff.length || seen.has(offset) || seen.size > 16) return;
    seen.add(offset);
    const count = data.getUint16(offset, little);
    let latitude = false;
    for (let i = 0; i < count; i++) {
      const entry = offset + 2 + i * 12;
      if (entry + 12 > tiff.length) return;
      const tag = data.getUint16(entry, little);
      const components = data.getUint32(entry + 4, little);
      if (gps) {
        if ((tag === 2 || tag === 4) && components > 0) latitude = true;
        continue;
      }
      const value = data.getUint32(entry + 8, little);
      if (tag === 0x8769 || tag === 0xa005) walk(value, false);
      else if (tag === 0x8825) walk(value, true);
      else if (tag === 0x0112) orientation = data.getUint16(entry + 8, little);
      else if (components > 0) {
        for (const kind of ["camera", "captureTime", "software", "owner", "other"] as const) if (TAGS[kind].has(tag)) found[kind] = true;
      }
    }
    if (latitude) found.location = true;
    const next = offset + 2 + count * 12;
    if (!gps && next + 4 <= tiff.length) walk(data.getUint32(next, little), false);
  };
  walk(data.getUint32(4, little), false);
  return orientation;
}

function readXmp(text: string, found: ImageMetadata): void {
  found.other = true;
  if (/GPS(?:Latitude|Longitude|Position)/i.test(text)) found.location = true;
  if (/(?:tiff:(?:Make|Model)|aux:Lens)/i.test(text)) found.camera = true;
  if (/dc:creator|SerialNumber|OwnerName|photoshop:Credit/i.test(text)) found.owner = true;
  if (/CreatorTool|xmp:.{0,10}Software/i.test(text)) found.software = true;
  if (/DateTimeOriginal|xmp:CreateDate|photoshop:DateCreated/i.test(text)) found.captureTime = true;
}

interface JpegSegment {
  marker: number;
  start: number;
  end: number;
}

/** Lists JPEG segments up to the end-of-image marker, including the entropy-coded scans. */
function jpegSegments(bytes: Uint8Array): { segments: JpegSegment[]; imageEnd: number } | null {
  const segments: JpegSegment[] = [{ marker: 0xd8, start: 0, end: 2 }];
  let at = 2;
  while (at + 1 < bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1] ?? 0;
    if (marker === 0xff) {
      at++;
      continue;
    }
    if (marker === 0xd9) {
      segments.push({ marker, start: at, end: at + 2 });
      return { segments, imageEnd: at + 2 };
    }
    if (at + 4 > bytes.length) return null;
    let end = at + 2 + (((bytes[at + 2] ?? 0) << 8) | (bytes[at + 3] ?? 0));
    if (end > bytes.length || end < at + 4) return null;
    if (marker === 0xda) {
      while (end + 1 < bytes.length && !(bytes[end] === 0xff && bytes[end + 1] !== 0 && !((bytes[end + 1] ?? 0) >= 0xd0 && (bytes[end + 1] ?? 0) <= 0xd7))) end++;
    }
    segments.push({ marker, start: at, end });
    at = end;
  }
  return null;
}

interface Chunk {
  type: string;
  start: number;
  end: number;
  data: Uint8Array;
}

function pngChunks(bytes: Uint8Array): { chunks: Chunk[]; imageEnd: number } | null {
  const chunks: Chunk[] = [];
  const data = view(bytes);
  for (let at = 8; at + 12 <= bytes.length; ) {
    const length = data.getUint32(at);
    const end = at + 12 + length;
    if (end > bytes.length) return null;
    const type = ascii(bytes, at + 4, 4);
    chunks.push({ type, start: at, end, data: bytes.subarray(at + 8, at + 8 + length) });
    if (type === "IEND") return { chunks, imageEnd: end };
    at = end;
  }
  return null;
}

function webpChunks(bytes: Uint8Array): { chunks: Chunk[]; imageEnd: number } | null {
  const chunks: Chunk[] = [];
  const data = view(bytes);
  if (bytes.length < 12) return null;
  const imageEnd = Math.min(8 + data.getUint32(4, true), bytes.length);
  for (let at = 12; at + 8 <= imageEnd; ) {
    const length = data.getUint32(at + 4, true);
    if (at + 8 + length > imageEnd) return null;
    const end = Math.min(at + 8 + length + (length % 2), imageEnd);
    chunks.push({ type: ascii(bytes, at, 4), start: at, end, data: bytes.subarray(at + 8, at + 8 + length) });
    at = end;
  }
  return { chunks, imageEnd };
}

const TEXT_CHUNKS = new Set(["tEXt", "zTXt", "iTXt"]);

/** Skips the optional "Exif\0\0" header that some writers put before the TIFF block. */
function tiffBody(bytes: Uint8Array): Uint8Array {
  return ascii(bytes, 0, 4) === "Exif" ? bytes.subarray(6) : bytes;
}

function inspect(bytes: Uint8Array): { found: ImageMetadata; orientation: number; damaged: boolean } | null {
  const format = imageFormat(bytes);
  if (!format) return null;
  const found: ImageMetadata = { format, location: false, owner: false, camera: false, captureTime: false, software: false, other: false };
  let orientation = 1;
  let damaged = false;
  if (format === "jpeg") {
    const parsed = jpegSegments(bytes);
    if (!parsed) damaged = true;
    for (const { marker, start, end } of parsed?.segments ?? []) {
      const body = bytes.subarray(start + 4, end);
      if (marker === 0xe1 && ascii(body, 0, 4) === "Exif") orientation = readTiff(body.subarray(6), found);
      else if (marker === 0xe1) readXmp(latin1(body), found);
      else if (marker === 0xed || marker === 0xfe) found.other = true;
    }
    // Motion photos append a video, which can carry its own location, after the image.
    if (parsed && bytes.length - parsed.imageEnd > 64) found.other = true;
  } else if (format === "png") {
    const parsed = pngChunks(bytes);
    if (!parsed) damaged = true;
    for (const { type, data } of parsed?.chunks ?? []) {
      if (type === "eXIf") orientation = readTiff(tiffBody(data), found);
      else if (type === "tIME") found.captureTime = true;
      else if (TEXT_CHUNKS.has(type)) {
        const text = latin1(data);
        const keyword = text.slice(0, Math.max(0, text.indexOf("\0"))).toLowerCase();
        if (keyword === "software") found.software = true;
        else if (keyword === "author" || keyword === "copyright") found.owner = true;
        else if (keyword === "creation time") found.captureTime = true;
        else if (text.includes("<x:xmpmeta") || keyword.startsWith("xml:")) readXmp(text, found);
        else found.other = true;
      }
    }
  } else if (format === "webp") {
    const parsed = webpChunks(bytes);
    if (!parsed) damaged = true;
    for (const { type, data } of parsed?.chunks ?? []) {
      if (type === "EXIF") orientation = readTiff(tiffBody(data), found);
      else if (type === "XMP ") readXmp(latin1(data), found);
    }
  } else {
    // HEIC stores EXIF as an item. Its TIFF block is found by its header instead of the item table.
    const text = latin1(bytes);
    for (let at = text.indexOf("Exif\0\0"); at !== -1; at = text.indexOf("Exif\0\0", at + 1)) {
      const order = text.slice(at + 6, at + 10);
      if (order === "II*\0" || order === "MM\0*") readTiff(bytes.subarray(at + 6), found);
    }
    const xmp = text.indexOf("<x:xmpmeta");
    if (xmp !== -1) readXmp(text.slice(xmp, xmp + 65_536), found);
  }
  return { found, orientation, damaged };
}

/** Returns what an image reveals, or null when the bytes are not a supported image. */
export function readImageMetadata(bytes: Uint8Array): (ImageMetadata & { damaged: boolean }) | null {
  try {
    const result = inspect(bytes);
    return result && { ...result.found, damaged: result.damaged };
  } catch {
    const format = imageFormat(bytes);
    return format && { format, location: false, owner: false, camera: false, captureTime: false, software: false, other: false, damaged: true };
  }
}

export function hasMetadata(found: ImageMetadata): boolean {
  return found.location || found.owner || found.camera || found.captureTime || found.software || found.other;
}

function join(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** A minimal TIFF block that holds only the orientation, so a cleaned photo is not shown sideways. */
function orientationTiff(orientation: number): Uint8Array {
  return Uint8Array.of(0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0);
}

export type CleanResult = { ok: true; bytes: Uint8Array } | { ok: false; why: string };

/** Returns a copy without metadata. Pixels, color profiles and orientation are kept. */
export function cleanImage(bytes: Uint8Array): CleanResult {
  let source: ReturnType<typeof inspect>;
  try {
    source = inspect(bytes);
  } catch {
    source = null;
  }
  if (!source) return { ok: false, why: "not a supported image" };
  if (source.found.format === "heic") return { ok: false, why: "HEIC cleaning is not supported; export it as JPG or PNG first" };
  if (source.damaged) return { ok: false, why: "the image structure is damaged" };
  const keepOrientation = source.orientation > 1 && source.orientation <= 8;
  const parts: Uint8Array[] = [];
  if (source.found.format === "jpeg") {
    for (const { marker, start, end } of jpegSegments(bytes)?.segments ?? []) {
      const header = ascii(bytes, start + 4, 12);
      const application = marker >= 0xe0 && marker <= 0xef;
      const keep = !(application || marker === 0xfe) || (marker === 0xe0 && header.startsWith("JFIF")) || (marker === 0xe2 && header.startsWith("ICC_PROFILE")) || (marker === 0xee && header.startsWith("Adobe"));
      if (keep) parts.push(bytes.subarray(start, end));
      if (marker === 0xd8 && keepOrientation) {
        const tiff = orientationTiff(source.orientation);
        parts.push(Uint8Array.of(0xff, 0xe1, 0, tiff.length + 8, 0x45, 0x78, 0x69, 0x66, 0, 0), tiff);
      }
    }
  } else if (source.found.format === "png") {
    parts.push(bytes.subarray(0, 8));
    for (const { type, start, end } of pngChunks(bytes)?.chunks ?? []) {
      if (type !== "eXIf" && type !== "tIME" && !TEXT_CHUNKS.has(type)) parts.push(bytes.subarray(start, end));
    }
  } else {
    parts.push(bytes.slice(0, 12));
    for (const { type, start, end, data } of webpChunks(bytes)?.chunks ?? []) {
      if (type === "EXIF" || type === "XMP ") continue;
      const chunk = bytes.slice(start, end);
      // Clear the flags that announce the EXIF and XMP chunks.
      if (type === "VP8X" && data.length > 0) chunk[8] = (chunk[8] ?? 0) & ~0x0c;
      parts.push(chunk);
    }
    const size = parts.reduce((sum, part) => sum + part.length, 0) - 8;
    const head = parts[0];
    if (head) view(head).setUint32(4, size, true);
  }
  const cleaned = join(parts);
  const check = readImageMetadata(cleaned);
  if (!check || check.damaged || hasMetadata(check)) return { ok: false, why: "the cleaned copy still contained metadata, so it was not written" };
  return { ok: true, bytes: cleaned };
}
