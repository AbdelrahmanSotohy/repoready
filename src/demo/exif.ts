/** Builds synthetic EXIF blocks for the demo and the tests. All values are made up. */

export interface ExifFields {
  make?: string;
  model?: string;
  dateTime?: string;
  artist?: string;
  software?: string;
  orientation?: number;
  gps?: boolean;
}

const encode = (text: string): number[] => [...text].map((char) => char.charCodeAt(0));

export function buildTiff(fields: ExifFields): Uint8Array {
  const text: [number, string | undefined][] = [
    [0x010f, fields.make], [0x0110, fields.model], [0x0131, fields.software], [0x0132, fields.dateTime], [0x013b, fields.artist],
  ];
  const entries: { tag: number; type: number; count: number; value: number[] }[] = [];
  for (const [tag, value] of text) if (value !== undefined) entries.push({ tag, type: 2, count: value.length + 1, value: [...encode(value), 0] });
  if (fields.orientation !== undefined) entries.push({ tag: 0x0112, type: 3, count: 1, value: [0, fields.orientation] });
  if (fields.gps) entries.push({ tag: 0x8825, type: 4, count: 1, value: [0, 0, 0, 0] });
  entries.sort((a, b) => a.tag - b.tag);

  const u16 = (n: number): number[] => [(n >> 8) & 255, n & 255];
  const u32 = (n: number): number[] => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  let extra = 8 + 2 + entries.length * 12 + 4;
  const directory: number[] = [...u16(entries.length)];
  const heap: number[] = [];
  const place = (bytes: number[]): number => {
    const at = extra;
    heap.push(...bytes);
    extra += bytes.length;
    if (extra % 2 === 1) {
      heap.push(0);
      extra++;
    }
    return at;
  };
  for (const { tag, type, count, value } of entries) {
    let field = value;
    if (tag === 0x8825) {
      // Latitude and longitude 0, 0: a point in the open ocean.
      const zero = [...u32(0), ...u32(1), ...u32(0), ...u32(1), ...u32(0), ...u32(1)];
      const latitude = place(zero);
      const longitude = place(zero);
      field = u32(place([
        ...u16(4),
        ...u16(1), ...u16(2), ...u32(2), 0x4e, 0, 0, 0,
        ...u16(2), ...u16(5), ...u32(3), ...u32(latitude),
        ...u16(3), ...u16(2), ...u32(2), 0x45, 0, 0, 0,
        ...u16(4), ...u16(5), ...u32(3), ...u32(longitude),
        ...u32(0),
      ]));
    } else if (value.length > 4) {
      field = u32(place(value));
    }
    directory.push(...u16(tag), ...u16(type), ...u32(count), ...[...field, 0, 0, 0, 0].slice(0, 4));
  }
  return Uint8Array.from([0x4d, 0x4d, 0, 0x2a, ...u32(8), ...directory, ...u32(0), ...heap]);
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** Inserts an EXIF segment directly after the start marker of a JPEG. */
export function addExifToJpeg(jpeg: Uint8Array, fields: ExifFields): Uint8Array {
  const tiff = buildTiff(fields);
  const length = tiff.length + 8;
  const header = Uint8Array.of(0xff, 0xe1, length >> 8, length & 255, 0x45, 0x78, 0x69, 0x66, 0, 0);
  return concat(jpeg.subarray(0, 2), header, tiff, jpeg.subarray(2));
}
