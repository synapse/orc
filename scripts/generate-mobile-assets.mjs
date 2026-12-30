// Generate the mobile companion's icon, splash, adaptive and notification assets from the desktop
// master art (assets/icons/orc-1024.png). Pure Node so it works without extra image packages.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sourcePath = path.join(root, 'assets', 'icons', 'orc-1024.png');
const outputDir = path.join(root, 'mobile', 'assets');

function decodePng(file) {
  const buffer = fs.readFileSync(file);
  if (buffer.subarray(1, 4).toString() !== 'PNG') throw new Error(`${file} is not a PNG`);
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idat = [];
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    offset += 12 + length;
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === 'IDAT') {
      idat.push(data);
    }
  }
  if (bitDepth !== 8 && bitDepth !== 16) throw new Error(`Unsupported PNG bit depth ${bitDepth}`);
  if (colorType !== 6 && colorType !== 2) throw new Error(`Unsupported PNG color type ${colorType}`);
  const channels = colorType === 6 ? 4 : 3;
  const bytesPerSample = bitDepth / 8;
  const bytesPerPixel = channels * bytesPerSample;
  const stride = width * bytesPerPixel;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const out = Buffer.alloc(height * stride);
  let cursor = 0;
  for (let y = 0; y < height; y += 1) {
    const filter = raw[cursor];
    cursor += 1;
    const row = out.subarray(y * stride, (y + 1) * stride);
    const previous = y > 0 ? out.subarray((y - 1) * stride, y * stride) : null;
    for (let x = 0; x < stride; x += 1) {
      const left = x >= bytesPerPixel ? row[x - bytesPerPixel] : 0;
      const up = previous ? previous[x] : 0;
      const upLeft = previous && x >= bytesPerPixel ? previous[x - bytesPerPixel] : 0;
      let value = raw[cursor];
      cursor += 1;
      if (filter === 1) value = (value + left) & 255;
      else if (filter === 2) value = (value + up) & 255;
      else if (filter === 3) value = (value + ((left + up) >> 1)) & 255;
      else if (filter === 4) {
        const pa = Math.abs(up - upLeft);
        const pb = Math.abs(left - upLeft);
        const pc = Math.abs(left + up - 2 * upLeft);
        const predictor = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
        value = (value + predictor) & 255;
      }
      row[x] = value;
    }
  }
  const pixels = new Float64Array(width * height * 4);
  const readSample = (index) => (bitDepth === 16
    ? out.readUInt16BE(index * 2) / 65535
    : out[index] / 255);
  for (let i = 0; i < width * height; i += 1) {
    const base = i * bytesPerPixel;
    const r = readSample(base / bytesPerSample);
    const g = readSample(base / bytesPerSample + 1);
    const b = readSample(base / bytesPerSample + 2);
    const a = channels === 4 ? readSample(base / bytesPerSample + 3) : 1;
    pixels[i * 4] = r;
    pixels[i * 4 + 1] = g;
    pixels[i * 4 + 2] = b;
    pixels[i * 4 + 3] = a;
  }
  return { width, height, pixels };
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    crc ^= buffer[i];
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuffer = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crc]);
}

function encodePng({ width, height, pixels }, opaque = false) {
  const channels = opaque ? 3 : 4;
  const stride = width * channels;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    for (let x = 0; x < width; x += 1) {
      const source = (y * width + x) * 4;
      const target = y * (stride + 1) + 1 + x * channels;
      raw[target] = Math.round(Math.min(1, Math.max(0, pixels[source])) * 255);
      raw[target + 1] = Math.round(Math.min(1, Math.max(0, pixels[source + 1])) * 255);
      raw[target + 2] = Math.round(Math.min(1, Math.max(0, pixels[source + 2])) * 255);
      if (!opaque) raw[target + 3] = Math.round(Math.min(1, Math.max(0, pixels[source + 3])) * 255);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = opaque ? 2 : 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Fill transparent corner pixels with the nearest opaque color so iOS sees a fully opaque icon. */
function flattenImage({ width, height, pixels }) {
  const result = new Float64Array(pixels);
  const filled = new Uint8Array(width * height);
  const queue = new Int32Array(width * height);
  let head = 0;
  let tail = 0;
  for (let i = 0; i < width * height; i += 1) {
    if (pixels[i * 4 + 3] >= 0.98) {
      filled[i] = 1;
      queue[tail] = i;
      tail += 1;
    }
  }
  if (tail === 0) throw new Error('master icon has no opaque pixels');
  const neighbors = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  while (head < tail) {
    const index = queue[head];
    head += 1;
    const x = index % width;
    const y = Math.floor(index / width);
    for (const [dx, dy] of neighbors) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const next = ny * width + nx;
      if (filled[next]) continue;
      filled[next] = 1;
      result[next * 4] = result[index * 4];
      result[next * 4 + 1] = result[index * 4 + 1];
      result[next * 4 + 2] = result[index * 4 + 2];
      result[next * 4 + 3] = 1;
      queue[tail] = next;
      tail += 1;
    }
  }
  for (let i = 0; i < width * height; i += 1) {
    result[i * 4 + 3] = 1;
  }
  return { width, height, pixels: result };
}

/** Bilinear resize in premultiplied alpha so edges stay clean when scaling down. */
function scaleImage({ width, height, pixels }, targetWidth, targetHeight) {
  const out = new Float64Array(targetWidth * targetHeight * 4);
  const sample = (x, y, channel) => {
    const cx = Math.min(width - 1, Math.max(0, x));
    const cy = Math.min(height - 1, Math.max(0, y));
    const index = (cy * width + cx) * 4;
    if (channel === 3) return pixels[index + 3];
    return pixels[index + channel] * pixels[index + 3];
  };
  const scaleX = width / targetWidth;
  const scaleY = height / targetHeight;
  for (let y = 0; y < targetHeight; y += 1) {
    const sourceY = (y + 0.5) * scaleY - 0.5;
    const y0 = Math.floor(sourceY);
    const fy = sourceY - y0;
    for (let x = 0; x < targetWidth; x += 1) {
      const sourceX = (x + 0.5) * scaleX - 0.5;
      const x0 = Math.floor(sourceX);
      const fx = sourceX - x0;
      const weights = [
        [x0, y0, (1 - fx) * (1 - fy)],
        [x0 + 1, y0, fx * (1 - fy)],
        [x0, y0 + 1, (1 - fx) * fy],
        [x0 + 1, y0 + 1, fx * fy],
      ];
      let alpha = 0;
      let r = 0;
      let g = 0;
      let b = 0;
      for (const [sx, sy, weight] of weights) {
        alpha += sample(sx, sy, 3) * weight;
        r += sample(sx, sy, 0) * weight;
        g += sample(sx, sy, 1) * weight;
        b += sample(sx, sy, 2) * weight;
      }
      const target = (y * targetWidth + x) * 4;
      if (alpha > 0.0001) {
        out[target] = r / alpha;
        out[target + 1] = g / alpha;
        out[target + 2] = b / alpha;
      }
      out[target + 3] = alpha;
    }
  }
  return { width: targetWidth, height: targetHeight, pixels: out };
}

function transparentCanvas(size) {
  return { width: size, height: size, pixels: new Float64Array(size * size * 4) };
}

function placeCentered(canvas, image) {
  const offsetX = Math.floor((canvas.width - image.width) / 2);
  const offsetY = Math.floor((canvas.height - image.height) / 2);
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const source = (y * image.width + x) * 4;
      const target = ((y + offsetY) * canvas.width + (x + offsetX)) * 4;
      canvas.pixels[target] = image.pixels[source];
      canvas.pixels[target + 1] = image.pixels[source + 1];
      canvas.pixels[target + 2] = image.pixels[source + 2];
      canvas.pixels[target + 3] = image.pixels[source + 3];
    }
  }
}

/** White ring glyph for Android's status bar notification icon (96x96, transparent background). */
function notificationGlyph() {
  const size = 96;
  const canvas = transparentCanvas(size);
  const center = (size - 1) / 2;
  const outer = 34;
  const inner = 22;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const distance = Math.hypot(x - center, y - center);
      const outerAlpha = Math.min(0.5, Math.max(0, outer - distance + 0.5));
      const innerAlpha = Math.min(0.5, Math.max(0, distance - inner + 0.5));
      const alpha = Math.min(outerAlpha, innerAlpha);
      if (alpha <= 0) continue;
      const index = (y * size + x) * 4;
      canvas.pixels[index] = 1;
      canvas.pixels[index + 1] = 1;
      canvas.pixels[index + 2] = 1;
      canvas.pixels[index + 3] = alpha;
    }
  }
  return canvas;
}

const source = decodePng(sourcePath);
fs.mkdirSync(outputDir, { recursive: true });

const flattened = flattenImage(source);
fs.writeFileSync(path.join(outputDir, 'icon.png'), encodePng(flattened, true));

const adaptive = transparentCanvas(1024);
placeCentered(adaptive, scaleImage(source, 640, 640));
fs.writeFileSync(path.join(outputDir, 'adaptive-icon.png'), encodePng(adaptive));

const splash = transparentCanvas(512);
placeCentered(splash, scaleImage(source, 512, 512));
fs.writeFileSync(path.join(outputDir, 'splash-icon.png'), encodePng(splash));

fs.writeFileSync(path.join(outputDir, 'notification-icon.png'), encodePng(notificationGlyph()));

console.log('Generated mobile/assets/icon.png, adaptive-icon.png, splash-icon.png and notification-icon.png');
