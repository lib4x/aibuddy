const fs = require("node:fs");
const path = require("node:path");
const sharp = require("sharp");

const SVG_PATH = path.resolve(__dirname, "../apps/marketing/public/aibuddy.svg");
const ICO_PATH = path.resolve(__dirname, "../apps/marketing/public/favicon.ico");
const SIZES = [16, 32, 48];

async function main() {
  const svg = fs.readFileSync(SVG_PATH);
  const pngs = await Promise.all(
    SIZES.map((size) =>
      sharp(svg, { density: Math.max(72, size * 6) })
        .resize(size, size, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .png({ compressionLevel: 9 })
        .toBuffer(),
    ),
  );

  const headerSize = 6;
  const entrySize = 16;
  const numImages = pngs.length;

  const totalImageBytes = pngs.reduce((acc, b) => acc + b.length, 0);
  const out = Buffer.alloc(headerSize + entrySize * numImages + totalImageBytes);

  out.writeUInt16LE(0, 0);
  out.writeUInt16LE(1, 2);
  out.writeUInt16LE(numImages, 4);

  let dataOffset = headerSize + entrySize * numImages;
  for (let i = 0; i < numImages; i++) {
    const size = SIZES[i];
    const png = pngs[i];
    const entryOffset = headerSize + i * entrySize;

    out.writeUInt8(size >= 256 ? 0 : size, entryOffset + 0);
    out.writeUInt8(size >= 256 ? 0 : size, entryOffset + 1);
    out.writeUInt8(0, entryOffset + 2);
    out.writeUInt8(0, entryOffset + 3);
    out.writeUInt16LE(1, entryOffset + 4);
    out.writeUInt16LE(32, entryOffset + 6);
    out.writeUInt32LE(png.length, entryOffset + 8);
    out.writeUInt32LE(dataOffset, entryOffset + 12);

    png.copy(out, dataOffset);
    dataOffset += png.length;
  }

  fs.writeFileSync(ICO_PATH, out);
  console.log(`wrote ${ICO_PATH} (${out.length} bytes, sizes: ${SIZES.join(",")})`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
