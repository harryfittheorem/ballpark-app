interface Point {
  x: number;
  y: number;
}

const PNG_SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  const MOD = 65521;
  for (let i = 0; i < bytes.length; i += 1) {
    a = (a + bytes[i]) % MOD;
    b = (b + a) % MOD;
  }
  return ((b << 16) | a) >>> 0;
}

function writeU32BE(target: Uint8Array, offset: number, value: number) {
  target[offset] = (value >>> 24) & 0xff;
  target[offset + 1] = (value >>> 16) & 0xff;
  target[offset + 2] = (value >>> 8) & 0xff;
  target[offset + 3] = value & 0xff;
}

function makeChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  writeU32BE(out, 0, data.length);
  for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  const crc = crc32(out.subarray(4, 8 + data.length));
  writeU32BE(out, 8 + data.length, crc);
  return out;
}

function zlibStore(raw: Uint8Array): Uint8Array {
  const MAX_BLOCK = 65535;
  const blockCount = Math.max(1, Math.ceil(raw.length / MAX_BLOCK));
  const out = new Uint8Array(2 + raw.length + blockCount * 5 + 4);
  let offset = 0;
  out[offset++] = 0x78;
  out[offset++] = 0x01;

  let pos = 0;
  for (let b = 0; b < blockCount; b += 1) {
    const remaining = raw.length - pos;
    const len = Math.min(MAX_BLOCK, remaining);
    const isFinal = b === blockCount - 1 ? 1 : 0;
    out[offset++] = isFinal;
    out[offset++] = len & 0xff;
    out[offset++] = (len >>> 8) & 0xff;
    const nlen = (~len) & 0xffff;
    out[offset++] = nlen & 0xff;
    out[offset++] = (nlen >>> 8) & 0xff;
    out.set(raw.subarray(pos, pos + len), offset);
    offset += len;
    pos += len;
  }

  writeU32BE(out, offset, adler32(raw));
  return out;
}

const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out += BASE64_CHARS[(n >>> 18) & 63];
    out += BASE64_CHARS[(n >>> 12) & 63];
    out += BASE64_CHARS[(n >>> 6) & 63];
    out += BASE64_CHARS[n & 63];
  }
  const rem = bytes.length - i;
  if (rem === 1) {
    const n = bytes[i] << 16;
    out += BASE64_CHARS[(n >>> 18) & 63];
    out += BASE64_CHARS[(n >>> 12) & 63];
    out += '==';
  } else if (rem === 2) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8);
    out += BASE64_CHARS[(n >>> 18) & 63];
    out += BASE64_CHARS[(n >>> 12) & 63];
    out += BASE64_CHARS[(n >>> 6) & 63];
    out += '=';
  }
  return out;
}

function parseSvgPathToPolylines(path: string): Point[][] {
  const tokens = path.match(/[MmLlQq]|-?\d+(?:\.\d+)?/g);
  if (!tokens || !tokens.length) return [];
  const polylines: Point[][] = [];
  let currentLine: Point[] = [];
  let cursor: Point = { x: 0, y: 0 };
  let command = '';
  let i = 0;

  const readNumber = (): number | null => {
    if (i >= tokens.length) return null;
    const value = Number(tokens[i]);
    if (!Number.isFinite(value)) return null;
    i += 1;
    return value;
  };

  while (i < tokens.length) {
    const token = tokens[i];
    if (/^[MmLlQq]$/.test(token)) {
      command = token;
      i += 1;
      continue;
    }
    if (command === 'M' || command === 'm') {
      const x = readNumber();
      const y = readNumber();
      if (x == null || y == null) break;
      if (currentLine.length) polylines.push(currentLine);
      cursor = command === 'm' ? { x: cursor.x + x, y: cursor.y + y } : { x, y };
      currentLine = [cursor];
      command = command === 'm' ? 'l' : 'L';
    } else if (command === 'L' || command === 'l') {
      const x = readNumber();
      const y = readNumber();
      if (x == null || y == null) break;
      cursor = command === 'l' ? { x: cursor.x + x, y: cursor.y + y } : { x, y };
      if (!currentLine.length) currentLine = [cursor];
      else currentLine.push(cursor);
    } else if (command === 'Q' || command === 'q') {
      const cx = readNumber();
      const cy = readNumber();
      const x = readNumber();
      const y = readNumber();
      if (cx == null || cy == null || x == null || y == null) break;
      const p0 = cursor;
      const p1 = command === 'q' ? { x: cursor.x + cx, y: cursor.y + cy } : { x: cx, y: cy };
      const p2 = command === 'q' ? { x: cursor.x + x, y: cursor.y + y } : { x, y };
      if (!currentLine.length) currentLine = [p0];
      const steps = 10;
      for (let s = 1; s <= steps; s += 1) {
        const t = s / steps;
        const inv = 1 - t;
        currentLine.push({
          x: inv * inv * p0.x + 2 * inv * t * p1.x + t * t * p2.x,
          y: inv * inv * p0.y + 2 * inv * t * p1.y + t * t * p2.y,
        });
      }
      cursor = p2;
    } else {
      i += 1;
    }
  }
  if (currentLine.length) polylines.push(currentLine);
  return polylines;
}

function drawDisc(pixels: Uint8Array, width: number, height: number, cx: number, cy: number, radius: number, shade: number) {
  const minX = Math.max(0, Math.floor(cx - radius));
  const maxX = Math.min(width - 1, Math.ceil(cx + radius));
  const minY = Math.max(0, Math.floor(cy - radius));
  const maxY = Math.min(height - 1, Math.ceil(cy + radius));
  const r2 = radius * radius;
  for (let y = minY; y <= maxY; y += 1) {
    const dy = y - cy;
    const row = y * width;
    for (let x = minX; x <= maxX; x += 1) {
      const dx = x - cx;
      if (dx * dx + dy * dy <= r2) {
        pixels[row + x] = shade;
      }
    }
  }
}

function drawSegment(pixels: Uint8Array, width: number, height: number, a: Point, b: Point, radius: number, shade: number) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dist = Math.hypot(dx, dy);
  const steps = Math.max(1, Math.ceil(dist / 0.7));
  for (let s = 0; s <= steps; s += 1) {
    const t = s / steps;
    drawDisc(pixels, width, height, a.x + dx * t, a.y + dy * t, radius, shade);
  }
}

export function encodeGrayscalePngDataUrl(pixels: Uint8Array, width: number, height: number): string {
  const scanlineWidth = width + 1;
  const raw = new Uint8Array(scanlineWidth * height);
  for (let y = 0; y < height; y += 1) {
    const dst = y * scanlineWidth;
    raw[dst] = 0; // filter type None
    raw.set(pixels.subarray(y * width, (y + 1) * width), dst + 1);
  }

  const ihdr = new Uint8Array(13);
  writeU32BE(ihdr, 0, width);
  writeU32BE(ihdr, 4, height);
  ihdr[8] = 8; // 8-bit
  ihdr[9] = 0; // grayscale
  ihdr[10] = 0; // deflate
  ihdr[11] = 0; // standard filter
  ihdr[12] = 0; // no interlace

  const ihdrChunk = makeChunk('IHDR', ihdr);
  const idatChunk = makeChunk('IDAT', zlibStore(raw));
  const iendChunk = makeChunk('IEND', new Uint8Array(0));

  const png = new Uint8Array(PNG_SIGNATURE.length + ihdrChunk.length + idatChunk.length + iendChunk.length);
  let offset = 0;
  png.set(PNG_SIGNATURE, offset);
  offset += PNG_SIGNATURE.length;
  png.set(ihdrChunk, offset);
  offset += ihdrChunk.length;
  png.set(idatChunk, offset);
  offset += idatChunk.length;
  png.set(iendChunk, offset);

  return `data:image/png;base64,${bytesToBase64(png)}`;
}

/**
 * Rasterizes drawn SVG signature paths from SignaturePad into a valid PNG data URL
 * (at least 100 bytes, preserving drawn strokes) without relying on native or DOM canvas APIs.
 */
export function rasterizeSignaturePaths(
  paths: string[],
  width = 320,
  height = 140,
): string {
  const pixels = new Uint8Array(width * height);
  pixels.fill(255);

  const polylines = paths.flatMap(parseSvgPathToPolylines).filter((line) => line.length > 0);
  if (polylines.length > 0) {
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const line of polylines) {
      for (const point of line) {
        if (point.x < minX) minX = point.x;
        if (point.y < minY) minY = point.y;
        if (point.x > maxX) maxX = point.x;
        if (point.y > maxY) maxY = point.y;
      }
    }

    const outOfBounds = minX < 0 || minY < 0 || maxX > width || maxY > height;
    const pad = 10;
    const spanX = Math.max(1, maxX - minX);
    const spanY = Math.max(1, maxY - minY);
    const scale = outOfBounds ? Math.min((width - pad * 2) / spanX, (height - pad * 2) / spanY) : 1;
    const offsetX = outOfBounds ? pad - minX * scale + ((width - pad * 2) - spanX * scale) / 2 : 0;
    const offsetY = outOfBounds ? pad - minY * scale + ((height - pad * 2) - spanY * scale) / 2 : 0;

    const mapPoint = (point: Point): Point => ({
      x: point.x * scale + offsetX,
      y: point.y * scale + offsetY,
    });

    const inkShade = 20;
    const strokeRadius = 1.8;
    for (const line of polylines) {
      if (line.length === 1) {
        const p = mapPoint(line[0]);
        drawDisc(pixels, width, height, p.x, p.y, strokeRadius, inkShade);
        continue;
      }
      for (let i = 1; i < line.length; i += 1) {
        drawSegment(pixels, width, height, mapPoint(line[i - 1]), mapPoint(line[i]), strokeRadius, inkShade);
      }
    }
  }

  return encodeGrayscalePngDataUrl(pixels, width, height);
}
