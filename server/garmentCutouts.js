import sharp from 'sharp';

const SCALE = 1000;
const LONG_EDGE = 480;
const inFrame = (v) => Number.isInteger(v) && v >= 0 && v <= SCALE;

export function normalizedBox(box) {
  if (!Array.isArray(box) || box.length !== 4 || !box.every(inFrame)) return null;
  const [top, left, bottom, right] = box;
  if (bottom <= top || right <= left) return null;
  return { x: left / SCALE, y: top / SCALE, w: (right - left) / SCALE, h: (bottom - top) / SCALE };
}

// Coordinates stay in the reader's integer [y, x] space for intersection and area tests.
const same = (a, b) => a[0] === b[0] && a[1] === b[1];
const turn = (a, b, c) => (b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]);
const between = (a, b, v) => v >= Math.min(a, b) && v <= Math.max(a, b);
const onSegment = (a, b, p) => turn(a, b, p) === 0 && between(a[0], b[0], p[0]) && between(a[1], b[1], p[1]);

function intersect(a, b, c, d) {
  return onSegment(a, b, c) || onSegment(a, b, d) || onSegment(c, d, a) || onSegment(c, d, b)
    || (turn(a, b, c) * turn(a, b, d) < 0 && turn(c, d, a) * turn(c, d, b) < 0);
}

function contains(ring, point) {
  const [y, x] = point;
  let inside = false;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    if (onSegment(a, b, point)) return true;
    if ((a[0] > y) !== (b[0] > y) && x < a[1] + (y - a[0]) * (b[1] - a[1]) / (b[0] - a[0])) {
      inside = !inside;
    }
  }
  return inside;
}

function simpleRing(points) {
  if (!Array.isArray(points) || points.length < 3 || points.length > 128
    || !points.every((p) => Array.isArray(p) && p.length === 2 && p.every(inFrame))) return null;
  const ring = same(points[0], points.at(-1)) ? points.slice(0, -1) : points;
  const n = ring.length;
  if (n < 3) return null;
  for (let i = 0; i < n; i++) {
    const a = ring[i], b = ring[(i + 1) % n], c = ring[(i + 2) % n];
    if (same(a, b) || onSegment(a, b, c) || onSegment(b, c, a)) return null;
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (intersect(a, b, ring[j], ring[(j + 1) % n])) return null;
    }
  }
  return ring;
}

function overlaps(a, b) {
  return contains(a, b[0]) || contains(b, a[0]) || a.some((p, i) =>
    b.some((q, j) => intersect(p, a[(i + 1) % a.length], q, b[(j + 1) % b.length])));
}

function polygons(outlines) {
  if (!Array.isArray(outlines) || !outlines.length || outlines.length > 32) return null;
  const rings = [];
  for (const points of outlines) {
    const ring = simpleRing(points);
    if (!ring || rings.some((other) => overlaps(ring, other))) return null;
    rings.push(ring);
  }
  return rings;
}

export function pointInOutlines(point, outlines) {
  const rings = polygons(outlines);
  return rings?.some((ring) => contains(ring, [point.y * SCALE, point.x * SCALE])) ?? null;
}

// Clip a copy for the coverage test. Keep the original contour for the actual cut-out.
function areaInsideBox(ring, box) {
  let clipped = ring;
  for (const [edge, limit] of box.entries()) {
    const axis = edge % 2;
    const inside = (p) => edge < 2 ? p[axis] >= limit : p[axis] <= limit;
    const next = [];
    for (const [i, a] of clipped.entries()) {
      const b = clipped[(i + 1) % clipped.length];
      if (inside(a)) next.push(a);
      if (inside(a) !== inside(b)) {
        const t = (limit - a[axis]) / (b[axis] - a[axis]);
        next.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
      }
    }
    clipped = next;
  }
  const twiceArea = clipped.reduce((sum, [y, x], i) => {
    const [nextY, nextX] = clipped[(i + 1) % clipped.length];
    return sum + x * nextY - y * nextX;
  }, 0);
  return Math.abs(twiceArea) / 2;
}

function maskBounds(rings, box) {
  if (!rings) return null;
  const [top, left, bottom, right] = box;
  const areas = rings.map((ring) => areaInsideBox(ring, box));
  if (areas.includes(0)) return null;
  const area = areas.reduce((total, value) => total + value, 0);
  const whole = rings.reduce((total, ring) => total + areaInsideBox(ring, [0, 0, SCALE, SCALE]), 0);
  // An outline that runs far out of its box covers something else as well.
  if (area < whole * 0.8) return null;
  const coverage = area / ((bottom - top) * (right - left));
  if (coverage < 0.25 || coverage > 0.98) return null;
  const ys = rings.flat().map(([y]) => y), xs = rings.flat().map(([, x]) => x);
  const y0 = Math.min(...ys), y1 = Math.max(...ys), x0 = Math.min(...xs), x1 = Math.max(...xs);
  const dy = (y1 - y0) * 0.04, dx = (x1 - x0) * 0.04;
  return [Math.max(0, y0 - dy), Math.max(0, x0 - dx), Math.min(SCALE, y1 + dy), Math.min(SCALE, x1 + dx)];
}

function pixelRegion([y0, x0, y1, x1], { width, height }) {
  const left = Math.floor(x0 * width / SCALE), top = Math.floor(y0 * height / SCALE);
  return {
    left, top,
    width: Math.ceil(x1 * width / SCALE) - left,
    height: Math.ceil(y1 * height / SCALE) - top,
  };
}

// Rasterise at the final dimensions so feathering stays one pixel on any source resolution.
async function featheredMask(rings, source, region, width, height) {
  const shapes = rings.map((ring) => {
    const points = ring.map(([y, x]) => {
      const px = (x * source.width / SCALE - region.left) * width / region.width;
      const py = (y * source.height / SCALE - region.top) * height / region.height;
      return `${px},${py}`;
    });
    return `<polygon points="${points.join(' ')}"/>`;
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${shapes.join('')}</svg>`;
  return sharp(Buffer.from(svg)).blur(1).png().toBuffer();
}

export async function makeCutout(buffer, box, outlines) {
  if (!normalizedBox(box)) return null;
  const image = sharp(buffer, { limitInputPixels: 50_000_000, failOn: 'warning' });
  const { autoOrient: source } = await image.metadata();
  const rings = polygons(outlines);
  const bounds = maskBounds(rings, box);
  const region = pixelRegion(bounds ?? box, source);
  const ratio = LONG_EDGE / Math.max(region.width, region.height);
  const width = Math.max(1, Math.round(region.width * ratio));
  const height = Math.max(1, Math.round(region.height * ratio));
  const crop = image.autoOrient().extract(region).resize(width, height, { fit: 'fill' });
  if (bounds) {
    const mask = await featheredMask(rings, source, region, width, height);
    crop.composite([{ input: mask, blend: 'dest-in' }]);
  }
  const webp = await crop.webp({ quality: 82 }).toBuffer();
  return { image: `data:image/webp;base64,${webp.toString('base64')}`, kind: bounds ? 'mask' : 'crop' };
}
