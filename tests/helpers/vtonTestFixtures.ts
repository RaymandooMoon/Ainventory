import zlib from 'node:zlib';
import type { GarmentRecord } from '../../src/contracts/carbonDesignContract.ts';

const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  let crc = 0xffffffff;
  for (let i = 0; i < body.length; i += 1) {
    crc = CRC_TABLE[(crc ^ body[i]) & 0xff] ^ (crc >>> 8);
  }
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE((crc ^ 0xffffffff) >>> 0, 0);
  return Buffer.concat([len, body, crcBuf]);
}

export function buildTestPng(
  width: number,
  height: number,
  colorType: 2 | 6,
  fill: (x: number, y: number) => [number, number, number, number]
): Buffer {
  const bpp = colorType === 6 ? 4 : 3;
  const raw = Buffer.alloc((width * bpp + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * (width * bpp + 1);
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a] = fill(x, y);
      const px = row + 1 + x * bpp;
      raw[px] = r;
      raw[px + 1] = g;
      raw[px + 2] = b;
      if (bpp === 4) raw[px + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = colorType;
  return Buffer.concat([
    PNG_SIG,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

export const FAKE_JPEG_URL = (() => {
  const b = Buffer.alloc(128, 0);
  b.set([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x02, 0x00, 0x01, 0x80, 0x03]);
  return `data:image/jpeg;base64,${b.toString('base64')}`;
})();

export function makeRgba(
  w: number,
  h: number,
  bg: readonly [number, number, number, number] = [0, 0, 0, 0]
): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    buf.set(bg, i * 4);
  }
  return buf;
}

export function paintRect(
  buf: Uint8ClampedArray,
  w: number,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  color: readonly [number, number, number, number]
): void {
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      buf.set(color, (y * w + x) * 4);
    }
  }
}

export function makeGarment(partial: Partial<GarmentRecord>): GarmentRecord {
  return {
    id: 1,
    closet_owner: 'sample',
    name: 'Test Garment',
    category: 'top',
    subcategory: 'shirt',
    color_name: 'white',
    color_hex: '#FFFFFF',
    seasons: ['봄'],
    min_temp: 10,
    max_temp: 25,
    water_resistant: false,
    formality: 'casual',
    brand: '',
    price: 0,
    wear_count: 0,
    status: 'owned',
    is_favorite: false,
    image_url: '/seed/white-shirt.jpg',
    ...partial,
  };
}
