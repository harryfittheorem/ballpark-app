const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');

function loadTsModule(relPath) {
  const fullPath = path.join(ROOT, relPath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: fullPath,
  }).outputText;

  const mod = { exports: {} };
  const localRequire = (specifier) => {
    if (specifier === 'pdf-lib') {
      return require(path.join(ROOT, 'portal/node_modules/pdf-lib'));
    }
    return require(specifier);
  };
  const fn = new Function('require', 'module', 'exports', transpiled);
  fn(localRequire, mod, mod.exports);
  return mod.exports;
}

// Helper: construct a minimal valid 8-bit RGBA PNG with a drawn horizontal stroke
function makeTestRgbaPng(width, height, strokeRgba) {
  const magic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const t = Buffer.from(type, 'ascii');
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  };

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc(height * (stride + 1));
  const midY = Math.floor(height / 2);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter None
    if (y === midY || y === midY + 1) {
      for (let x = 2; x < width - 2; x++) {
        const off = y * (stride + 1) + 1 + x * 4;
        raw[off] = strokeRgba[0];
        raw[off + 1] = strokeRgba[1];
        raw[off + 2] = strokeRgba[2];
        raw[off + 3] = strokeRgba[3];
      }
    }
  }

  return Buffer.concat([
    magic,
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function readCenterPixelRgba(pngBuf, width, height) {
  let offset = 8;
  const idat = [];
  while (offset + 12 <= pngBuf.length) {
    const len = pngBuf.readUInt32BE(offset);
    const type = pngBuf.subarray(offset + 4, offset + 8).toString('ascii');
    if (type === 'IDAT') idat.push(pngBuf.subarray(offset + 8, offset + 8 + len));
    offset += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * 4;
  const midY = Math.floor(height / 2);
  const midX = Math.floor(width / 2);
  const off = midY * (stride + 1) + 1 + midX * 4;
  return [raw[off], raw[off + 1], raw[off + 2], raw[off + 3]];
}

const {
  normalizeSignatureStoragePath,
  normalizeSignaturePngForWhitePaper,
  buildSignedWaiverPdf,
} = loadTsModule('portal/lib/waiverSignaturePdf.ts');

test('normalizeSignatureStoragePath strips leading slashes and bucket prefix', () => {
  assert.equal(
    normalizeSignatureStoragePath('tenant-1/family-1/waiver-1.png'),
    'tenant-1/family-1/waiver-1.png',
  );
  assert.equal(
    normalizeSignatureStoragePath('/waiver-signatures/tenant-1/family-1/waiver-1.png'),
    'tenant-1/family-1/waiver-1.png',
  );
});

test('normalizeSignaturePngForWhitePaper darkens light-gold kiosk strokes while keeping dark ink intact', () => {
  // Simulate kiosk SignatureCanvas light gold (#F1E5AD) on transparent background
  const lightGoldPng = makeTestRgbaPng(40, 20, [0xf1, 0xe5, 0xad, 255]);
  const darkened = Buffer.from(normalizeSignaturePngForWhitePaper(lightGoldPng));
  const [r, g, b, a] = readCenterPixelRgba(darkened, 40, 20);
  assert.equal(a, 255);
  assert.ok(r < 40 && g < 40 && b < 40, `Expected dark ink RGB, got [${r}, ${g}, ${b}]`);

  // Already-dark ink should stay untouched
  const darkInkPng = makeTestRgbaPng(40, 20, [15, 25, 60, 255]);
  const unchanged = Buffer.from(normalizeSignaturePngForWhitePaper(darkInkPng));
  assert.deepEqual(unchanged, darkInkPng);
});

test('buildSignedWaiverPdf embeds drawn signature PNG as an Image XObject', async () => {
  const { PDFDocument } = require(path.join(ROOT, 'portal/node_modules/pdf-lib'));
  const sigPng = makeTestRgbaPng(120, 40, [0xf1, 0xe5, 0xad, 255]);

  const pdfBytes = await buildSignedWaiverPdf({
    parentName: 'Carlos Martinez',
    parentEmail: 'carlos@example.com',
    kidNames: 'Mateo Martinez',
    signedAtIso: '2026-12-16T15:30:00.000Z',
    ipAddress: '127.0.0.1',
    appVersion: 'portal-kiosk',
    waiverVersion: 1,
    effectiveDate: '2026-01-01',
    bodyText: '1. LIABILITY RELEASE\nI hereby agree to the facility terms and conditions.',
    signaturePngBytes: sigPng,
  });

  const parsed = await PDFDocument.load(pdfBytes);
  assert.ok(parsed.getPageCount() >= 1);

  const rawPdfStr = Buffer.from(pdfBytes).toString('latin1');
  assert.match(rawPdfStr, /\/Subtype\s*\/Image/, 'Expected embedded signature image XObject in generated PDF');
});

test('buildSignedWaiverPdf succeeds gracefully without a drawn signature image', async () => {
  const { PDFDocument } = require(path.join(ROOT, 'portal/node_modules/pdf-lib'));

  const pdfBytes = await buildSignedWaiverPdf({
    parentName: 'Jane Doe',
    parentEmail: 'jane@example.com',
    kidNames: 'Alex Doe',
    signedAtIso: '2026-12-16T15:30:00.000Z',
    ipAddress: null,
    appVersion: null,
    waiverVersion: 2,
    effectiveDate: '2026-01-01',
    bodyText: 'Standard agreement text.',
    signaturePngBytes: null,
  });

  const parsed = await PDFDocument.load(pdfBytes);
  assert.ok(parsed.getPageCount() >= 1);
  const rawPdfStr = Buffer.from(pdfBytes).toString('latin1');
  assert.doesNotMatch(rawPdfStr, /\/Subtype\s*\/Image/);
});
