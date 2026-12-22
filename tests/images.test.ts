import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { cleanImage, hasMetadata, readImageMetadata } from "../src/core/images.ts";
import { addExifToJpeg, buildTiff } from "../src/demo/exif.ts";
import { samplePhoto } from "../src/demo/project.ts";
import { SAMPLE_PHOTO_BASE64 } from "../src/demo/sample-photo.ts";
import { cleanImages } from "../src/node/clean-images.ts";
import { FAKE } from "./helpers/fakes.ts";
import { auditFiles, CLEAN, ruleIds, tempFolder, tempProject } from "./helpers/project.ts";

const plainJpeg = new Uint8Array(Buffer.from(SAMPLE_PHOTO_BASE64, "base64"));

function pngChunk(type: string, data: Uint8Array): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "latin1");
  return Buffer.concat([head, data, Buffer.alloc(4)]);
}
const makePng = (...extra: Buffer[]) =>
  new Uint8Array(Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), pngChunk("IHDR", Buffer.alloc(13)), ...extra, pngChunk("IDAT", Buffer.from("pixels")), pngChunk("IEND", Buffer.alloc(0))]));

function makeWebp(...chunks: [string, Uint8Array][]): Uint8Array {
  const parts = chunks.map(([type, data]) => {
    const head = Buffer.alloc(8);
    head.write(type, 0, "latin1");
    head.writeUInt32LE(data.length, 4);
    return Buffer.concat([head, data, Buffer.alloc(data.length % 2)]);
  });
  const head = Buffer.from("RIFF\0\0\0\0WEBP", "latin1");
  head.writeUInt32LE(4 + parts.reduce((sum, part) => sum + part.length, 0), 4);
  return new Uint8Array(Buffer.concat([head, ...parts]));
}
const text = (value: string) => new Uint8Array(Buffer.from(value, "latin1"));

describe("metadata detection", () => {
  it("reports nothing for a plain JPEG", () => {
    expect(readImageMetadata(plainJpeg)).toEqual({ format: "jpeg", location: false, owner: false, camera: false, captureTime: false, software: false, other: false, damaged: false });
  });

  it("finds GPS, camera and time in a JPEG", () => {
    expect(readImageMetadata(samplePhoto())).toMatchObject({ location: true, camera: true, captureTime: true, owner: false, damaged: false });
  });

  it("finds the owner and ignores orientation", () => {
    expect(readImageMetadata(addExifToJpeg(plainJpeg, { artist: "Fake Person" }))).toMatchObject({ owner: true, location: false });
    expect(hasMetadata(readImageMetadata(addExifToJpeg(plainJpeg, { orientation: 6 })) ?? { format: "jpeg" } as never)).toBe(false);
  });

  it("finds metadata in PNG, WebP and HEIC", () => {
    expect(readImageMetadata(makePng(pngChunk("eXIf", buildTiff({ gps: true }))))).toMatchObject({ format: "png", location: true });
    expect(readImageMetadata(makePng(pngChunk("tEXt", text("Author\0Fake Person"))))).toMatchObject({ owner: true });
    expect(readImageMetadata(makeWebp(["VP8X", new Uint8Array(10)], ["EXIF", buildTiff({ gps: true, model: "X" })]))).toMatchObject({ format: "webp", location: true, camera: true });
    const heic = Buffer.concat([Buffer.from("\0\0\0\x18ftypheic\0\0\0\0mif1heic", "latin1"), Buffer.from("....Exif\0\0", "latin1"), buildTiff({ gps: true, make: "X" })]);
    expect(readImageMetadata(new Uint8Array(heic))).toMatchObject({ format: "heic", location: true, camera: true });
  });

  it("finds a location in XMP", () => {
    const xmp = text(`http://ns.adobe.com/xap/1.0/\0<x:xmpmeta exif:GPSLatitude="0,0N"/>`);
    const segment = Buffer.from([0xff, 0xe1, (xmp.length + 2) >> 8, (xmp.length + 2) & 255, ...xmp]);
    expect(readImageMetadata(new Uint8Array(Buffer.concat([plainJpeg.subarray(0, 2), segment, plainJpeg.subarray(2)])))).toMatchObject({ location: true });
  });

  it("survives damaged files and loops in the TIFF structure", () => {
    const photo = samplePhoto();
    for (let length = 0; length < photo.length; length += 7) expect(() => readImageMetadata(photo.subarray(0, length))).not.toThrow();
    const loop = Uint8Array.of(0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x87, 0x69, 0, 4, 0, 0, 0, 1, 0, 0, 0, 8, 0, 0, 0, 8);
    expect(readImageMetadata(makePng(pngChunk("eXIf", loop)))).toMatchObject({ damaged: false });
  });

  it("creates findings without the values", async () => {
    const report = await auditFiles({ ...CLEAN, "photo.jpg": samplePhoto() });
    expect(ruleIds(report, "photo.jpg")).toEqual(["privacy/image-location", "privacy/image-metadata"]);
    expect(JSON.stringify(report)).not.toContain("DemoCam");
  });

  it("detects an image by content when the extension is wrong and still reads text", async () => {
    const report = await auditFiles({ ...CLEAN, "photo.png": samplePhoto(), "fake.png": `mail ${FAKE.email}` });
    expect(ruleIds(report, "photo.png")).toContain("privacy/image-location");
    expect(ruleIds(report, "fake.png")).toEqual(["privacy/email-address"]);
  });
});

describe("cleaning", () => {
  it("removes metadata from a JPEG and keeps the image data", () => {
    const result = cleanImage(samplePhoto());
    expect(result.ok && Buffer.from(result.bytes).equals(Buffer.from(plainJpeg))).toBe(true);
  });

  it("keeps the orientation and drops everything after the image", () => {
    const photo = addExifToJpeg(plainJpeg, { orientation: 6, gps: true });
    const result = cleanImage(new Uint8Array(Buffer.concat([photo, Buffer.from("video".repeat(50))])));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.bytes.length).toBe(plainJpeg.length + 36);
    expect(cleanImage(result.bytes)).toEqual(result);
  });

  it("cleans PNG and WebP", () => {
    const png = cleanImage(makePng(pngChunk("eXIf", buildTiff({ gps: true })), pngChunk("tEXt", text("Author\0Fake"))));
    expect(png.ok && Buffer.from(png.bytes).equals(Buffer.from(makePng()))).toBe(true);
    const webp = cleanImage(makeWebp(["VP8X", Uint8Array.of(0x0c, 0, 0, 0, 0, 0, 0, 0, 0, 0)], ["VP8 ", text("pixels")], ["EXIF", buildTiff({ gps: true })]));
    expect(webp.ok && Buffer.from(webp.bytes).equals(Buffer.from(makeWebp(["VP8X", new Uint8Array(10)], ["VP8 ", text("pixels")])))).toBe(true);
  });

  it("refuses HEIC and damaged images", () => {
    expect(cleanImage(new Uint8Array(Buffer.from("\0\0\0\x18ftypheic\0\0\0\0mif1heic", "latin1")))).toMatchObject({ ok: false });
    expect(cleanImage(samplePhoto().subarray(0, 200))).toMatchObject({ ok: false });
  });

  it("writes copies elsewhere and leaves originals alone", async () => {
    const project = tempProject({ "photos/a.jpg": samplePhoto(), "photos/plain.jpg": plainJpeg, "notes.txt": "x" });
    const out = path.join(tempFolder(), "clean");
    const summary = await cleanImages(project, out, false);
    expect(summary).toEqual({ checked: 2, written: ["photos/a.jpg"], failed: [] });
    expect(Buffer.from(samplePhoto()).equals(readFileSync(path.join(project, "photos/a.jpg")))).toBe(true);
    expect(readFileSync(path.join(out, "photos/a.jpg")).equals(Buffer.from(plainJpeg))).toBe(true);
    expect(readdirSync(path.join(out, "photos"))).toEqual(["a.jpg"]);
    expect((await cleanImages(project, out, false)).failed[0]?.why).toMatch(/already exists/);
    expect((await cleanImages(project, out, true)).written).toEqual(["photos/a.jpg"]);
    await expect(cleanImages(project, path.join(project, "clean"), false)).rejects.toThrow(/inside the audited project/);
  });
});
