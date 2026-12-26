import { deflateSync, inflateSync } from "node:zlib";
import { PDFDocument, rgb, StandardFonts } from "pdf-lib";

// ── PNG CRC32 & light-ink normalization ─────────────────────────────────────

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Uint8Array): Buffer {
  const typeBytes = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBytes, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBytes, data, crcBuf]);
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Signatures drawn on the dark kiosk pad use light gold ink (#F1E5AD) on a
 * transparent background, which becomes nearly invisible on a white PDF page.
 * For 8-bit RGBA non-interlaced PNGs whose visible strokes are predominantly
 * light on a transparent canvas, recolor visible pixels to dark ink (#18181B)
 * while preserving the alpha channel for crisp anti-aliasing.
 *
 * Already-dark signatures and unsupported PNG color types are returned as-is.
 */
export function normalizeSignaturePngForWhitePaper(pngBytes: Uint8Array): Uint8Array {
  try {
    const buf = Buffer.from(pngBytes);
    if (buf.length < 33 || !buf.subarray(0, 8).equals(PNG_MAGIC)) {
      return pngBytes;
    }

    let offset = 8;
    let width = 0;
    let height = 0;
    let bitDepth = 0;
    let colorType = 0;
    let interlace = 0;
    const idatChunks: Buffer[] = [];

    while (offset + 12 <= buf.length) {
      const length = buf.readUInt32BE(offset);
      const type = buf.subarray(offset + 4, offset + 8).toString("ascii");
      const dataStart = offset + 8;
      const dataEnd = dataStart + length;
      if (dataEnd + 4 > buf.length) return pngBytes;

      if (type === "IHDR" && length >= 13) {
        width = buf.readUInt32BE(dataStart);
        height = buf.readUInt32BE(dataStart + 4);
        bitDepth = buf[dataStart + 8];
        colorType = buf[dataStart + 9];
        interlace = buf[dataStart + 12];
      } else if (type === "IDAT") {
        idatChunks.push(buf.subarray(dataStart, dataEnd));
      } else if (type === "IEND") {
        break;
      }

      offset = dataEnd + 4;
    }

    // Only transform standard 8-bit RGBA non-interlaced PNGs (canvas.toDataURL output).
    if (width <= 0 || height <= 0 || bitDepth !== 8 || colorType !== 6 || interlace !== 0 || idatChunks.length === 0) {
      return pngBytes;
    }

    const raw = inflateSync(Buffer.concat(idatChunks));
    const bpp = 4;
    const stride = width * bpp;
    if (raw.length < height * (stride + 1)) {
      return pngBytes;
    }

    const pixels = Buffer.alloc(height * stride);
    for (let y = 0; y < height; y++) {
      const filterType = raw[y * (stride + 1)];
      const srcRowStart = y * (stride + 1) + 1;
      const dstRowStart = y * stride;

      for (let i = 0; i < stride; i++) {
        const xVal = raw[srcRowStart + i];
        const a = i >= bpp ? pixels[dstRowStart + i - bpp] : 0;
        const b = y > 0 ? pixels[dstRowStart - stride + i] : 0;
        const c = (i >= bpp && y > 0) ? pixels[dstRowStart - stride + i - bpp] : 0;

        let recon: number;
        switch (filterType) {
          case 0:
            recon = xVal;
            break;
          case 1:
            recon = (xVal + a) & 0xff;
            break;
          case 2:
            recon = (xVal + b) & 0xff;
            break;
          case 3:
            recon = (xVal + ((a + b) >>> 1)) & 0xff;
            break;
          case 4:
            recon = (xVal + paethPredictor(a, b, c)) & 0xff;
            break;
          default:
            return pngBytes;
        }
        pixels[dstRowStart + i] = recon;
      }
    }

    let transparentPixels = 0;
    let visibleWeight = 0;
    let weightedLumaSum = 0;
    const totalPixels = width * height;

    for (let i = 0; i < pixels.length; i += 4) {
      const alpha = pixels[i + 3];
      if (alpha < 16) {
        transparentPixels++;
        continue;
      }
      const r = pixels[i] / 255;
      const g = pixels[i + 1] / 255;
      const b = pixels[i + 2] / 255;
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const w = alpha / 255;
      weightedLumaSum += luma * w;
      visibleWeight += w;
    }

    // Require both a mostly transparent canvas and light visible ink before darkening.
    if (visibleWeight === 0 || transparentPixels / totalPixels < 0.2) {
      return pngBytes;
    }
    const avgLuma = weightedLumaSum / visibleWeight;
    if (avgLuma <= 0.62) {
      return pngBytes;
    }

    // Recolor visible pixels to dark charcoal ink (#18181B), preserving alpha.
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i + 3] > 0) {
        pixels[i] = 24;
        pixels[i + 1] = 24;
        pixels[i + 2] = 27;
      }
    }

    // Re-encode with filter type 0 per scanline.
    const filtered = Buffer.alloc(height * (stride + 1));
    for (let y = 0; y < height; y++) {
      filtered[y * (stride + 1)] = 0;
      pixels.copy(filtered, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
    }

    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8; // bit depth
    ihdr[9] = 6; // RGBA
    ihdr[10] = 0; // compression
    ihdr[11] = 0; // filter
    ihdr[12] = 0; // non-interlaced

    const idat = deflateSync(filtered);
    return Buffer.concat([
      PNG_MAGIC,
      makePngChunk("IHDR", ihdr),
      makePngChunk("IDAT", idat),
      makePngChunk("IEND", Buffer.alloc(0)),
    ]);
  } catch {
    return pngBytes;
  }
}

export function normalizeSignatureStoragePath(rawPath: string): string {
  return rawPath.replace(/^\/+/, "").replace(/^waiver-signatures\//, "");
}

// ── Signed Agreement PDF builder ────────────────────────────────────────────

export interface SignedWaiverPdfInput {
  parentName: string;
  parentEmail: string;
  kidNames: string;
  kidBirthday?: string | null;
  kidSport?: string | null;
  signedAtIso: string;
  ipAddress: string | null;
  appVersion: string | null;
  waiverVersion: number;
  effectiveDate: string;
  bodyText: string;
  signaturePngBytes?: Uint8Array | null;
}

export async function buildSignedWaiverPdf(input: SignedWaiverPdfInput): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const PAGE_W = 612;
  const PAGE_H = 792;
  const MARGIN = 60;
  const CONTENT_W = PAGE_W - MARGIN * 2;
  const LINE_H = 14;
  const BODY_SIZE = 9.5;

  let page = pdfDoc.addPage([PAGE_W, PAGE_H]);
  let y = PAGE_H - MARGIN;

  function ensureSpace(needed: number) {
    if (y - needed < MARGIN + 20) {
      page = pdfDoc.addPage([PAGE_W, PAGE_H]);
      y = PAGE_H - MARGIN;
    }
  }

  function wrapText(text: string, maxW: number, size: number): string[] {
    const paragraphs = text.split("\n");
    const result: string[] = [];
    for (const para of paragraphs) {
      if (para.trim() === "") {
        result.push("");
        continue;
      }
      const words = para.split(" ");
      let current = "";
      for (const word of words) {
        const test = current ? `${current} ${word}` : word;
        if (font.widthOfTextAtSize(test, size) > maxW && current) {
          result.push(current);
          current = word;
        } else {
          current = test;
        }
      }
      if (current) result.push(current);
    }
    return result;
  }

  function drawLine(
    text: string,
    size: number,
    useBold: boolean,
    indent = 0,
    color: [number, number, number] = [0.1, 0.1, 0.1],
  ) {
    ensureSpace(LINE_H + 4);
    page.drawText(text, {
      x: MARGIN + indent,
      y,
      size,
      font: useBold ? boldFont : font,
      color: rgb(color[0], color[1], color[2]),
    });
    y -= LINE_H;
  }

  function drawParagraph(
    text: string,
    size: number,
    useBold: boolean,
    indent = 0,
    color: [number, number, number] = [0.1, 0.1, 0.1],
  ) {
    const lines = wrapText(text, CONTENT_W - indent, size);
    for (const line of lines) {
      if (line === "") {
        y -= LINE_H * 0.5;
      } else {
        drawLine(line, size, useBold, indent, color);
      }
    }
  }

  function hr(thickness = 0.5, color: [number, number, number] = [0.8, 0.8, 0.8]) {
    ensureSpace(18);
    page.drawLine({
      start: { x: MARGIN, y },
      end: { x: PAGE_W - MARGIN, y },
      thickness,
      color: rgb(color[0], color[1], color[2]),
    });
    y -= 14;
  }

  function spacer(h = 10) {
    y -= h;
  }

  // Embed signature image up front if provided so we know whether it succeeded.
  let embeddedSignature: Awaited<ReturnType<typeof pdfDoc.embedPng>> | null = null;
  if (input.signaturePngBytes && input.signaturePngBytes.length > 0) {
    try {
      const normalized = normalizeSignaturePngForWhitePaper(input.signaturePngBytes);
      embeddedSignature = await pdfDoc.embedPng(normalized);
    } catch {
      try {
        embeddedSignature = await pdfDoc.embedPng(input.signaturePngBytes);
      } catch {
        embeddedSignature = null;
      }
    }
  }

  const signedAt = new Date(input.signedAtIso);
  const signedDateStr = signedAt.toLocaleString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short",
  });

  drawLine("SIGNED MEMBERSHIP AGREEMENT", 15, true);
  spacer(4);
  hr(1, [0.2, 0.2, 0.2]);

  drawLine("SIGNATURE RECORD", BODY_SIZE - 0.5, true, 0, [0.45, 0.45, 0.45]);
  spacer(4);

  const sigRows: [string, string][] = [
    ["Signed by (parent / guardian)", input.parentName],
    ["On behalf of (athlete)", input.kidNames],
    ...(input.kidBirthday ? [["Athlete birthday", input.kidBirthday] as [string, string]] : []),
    ...(input.kidSport ? [["Athlete sport", input.kidSport] as [string, string]] : []),
    ["Email", input.parentEmail],
    ["Date & time signed", signedDateStr],
    ["IP address", input.ipAddress ?? "not recorded"],
    ["Agreement version", `v${input.waiverVersion} (effective ${input.effectiveDate})`],
    ["App version", input.appVersion ?? "web / portal"],
    [
      "Signature on file",
      embeddedSignature ? "Drawn signature included below" : "Electronic acknowledgment",
    ],
  ];

  for (const [label, value] of sigRows) {
    ensureSpace(LINE_H * 2 + 4);
    page.drawText(`${label}:`, {
      x: MARGIN,
      y,
      size: BODY_SIZE - 0.5,
      font: boldFont,
      color: rgb(0.35, 0.35, 0.35),
    });
    page.drawText(value, {
      x: MARGIN + 180,
      y,
      size: BODY_SIZE - 0.5,
      font,
      color: rgb(0.1, 0.1, 0.1),
    });
    y -= LINE_H;
  }

  spacer(12);
  hr();
  drawLine("AGREEMENT TEXT", BODY_SIZE - 0.5, true, 0, [0.45, 0.45, 0.45]);
  spacer(8);

  const bodyParagraphs = input.bodyText.split("\n");
  for (const para of bodyParagraphs) {
    const trimmed = para.trim();
    if (trimmed === "") {
      spacer(6);
      continue;
    }
    const isHeader =
      /^\d+\.\s/.test(trimmed) ||
      (trimmed === trimmed.toUpperCase() && trimmed.length < 80);
    drawParagraph(trimmed, BODY_SIZE, isHeader);
  }

  // ── Drawn signature block at the end of the agreement ─────────────────────
  if (embeddedSignature) {
    const BOX_W = 280;
    const BOX_H = 84;
    const BOX_PAD = 8;
    const BLOCK_H = 26 + BOX_H + 36;

    spacer(16);
    ensureSpace(BLOCK_H);
    hr();
    drawLine("PARENT / GUARDIAN SIGNATURE", BODY_SIZE - 0.5, true, 0, [0.45, 0.45, 0.45]);
    spacer(4);

    const boxBottomY = y - BOX_H;
    page.drawRectangle({
      x: MARGIN,
      y: boxBottomY,
      width: BOX_W,
      height: BOX_H,
      color: rgb(0.985, 0.985, 0.985),
      borderColor: rgb(0.8, 0.8, 0.8),
      borderWidth: 0.75,
    });

    // Scale signature proportionally to fit inside the padded signature box
    const maxImgW = BOX_W - BOX_PAD * 2;
    const maxImgH = BOX_H - BOX_PAD * 2;
    const scale = Math.min(maxImgW / embeddedSignature.width, maxImgH / embeddedSignature.height, 1);
    const drawW = embeddedSignature.width * scale;
    const drawH = embeddedSignature.height * scale;
    const drawX = MARGIN + BOX_PAD + (maxImgW - drawW) / 2;
    const drawY = boxBottomY + BOX_PAD + (maxImgH - drawH) / 2;

    page.drawImage(embeddedSignature, {
      x: drawX,
      y: drawY,
      width: drawW,
      height: drawH,
    });

    // Signature baseline inside bottom of box
    page.drawLine({
      start: { x: MARGIN + 12, y: boxBottomY + 10 },
      end: { x: MARGIN + BOX_W - 12, y: boxBottomY + 10 },
      thickness: 0.5,
      color: rgb(0.75, 0.75, 0.75),
    });

    y = boxBottomY - 14;
    drawLine(`Signed by: ${input.parentName}`, BODY_SIZE - 0.5, true, 0, [0.2, 0.2, 0.2]);
    drawLine(`Date signed: ${signedDateStr}`, BODY_SIZE - 1, false, 0, [0.4, 0.4, 0.4]);
  }

  spacer(16);
  hr(1, [0.2, 0.2, 0.2]);
  drawLine(
    `This document was generated on ${new Date().toLocaleString("en-US", { dateStyle: "long", timeStyle: "short" })} and reflects the signed agreement record stored in the Clubhouse platform.`,
    BODY_SIZE - 1.5,
    false,
    0,
    [0.55, 0.55, 0.55],
  );

  return pdfDoc.save();
}
