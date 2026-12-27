// Keep the scan brackets and three spines within the maskable icon safe area.
import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';

const outDir = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const strokes = [
  [9, 16, 9, 9], [9, 9, 16, 9], [32, 9, 39, 9], [39, 9, 39, 16],
  [9, 32, 9, 39], [9, 39, 16, 39], [32, 39, 39, 39], [39, 39, 39, 32],
  [16, 17, 16, 31, 1.8], [22, 15, 22, 31, 1.8], [28, 16, 32.5, 31, 1.8],
];

function createIcon(size) {
  const png = new PNG({ width: size, height: size });
  const scale = size / 58;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = (x + .5) / scale - 5, py = (y + .5) / scale - 5;
      let amount = 0;
      for (const [ax, ay, bx, by, radius = 1.35] of strokes) {
        const dx = bx - ax, dy = by - ay;
        const t = Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
        const distance = Math.hypot(px - ax - t * dx, py - ay - t * dy);
        amount = Math.max(amount, Math.min(1, .5 + (radius - distance) * scale));
      }
      const offset = (y * size + x) * 4;
      png.data[offset] = Math.round(255 - 232 * amount);
      png.data[offset + 1] = Math.round(220 - 196 * amount);
      png.data[offset + 2] = Math.round(116 - 98 * amount);
      png.data[offset + 3] = 255;
    }
  }
  return PNG.sync.write(png);
}

mkdirSync(outDir, { recursive: true });
for (const size of [192, 512]) writeFileSync(resolve(outDir, `icon-${size}.png`), createIcon(size));
