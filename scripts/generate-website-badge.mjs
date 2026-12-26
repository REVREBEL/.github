// scripts/generate-website-badge.mjs
import fs from 'node:fs';
import path from 'node:path';
import opentype from 'opentype.js';

const FONT_PATH = process.env.KHAND_FONT_PATH || 'assets/fonts/khand-bold.ttf';
const OUT_PATH = 'assets/icons/website-badge.svg';

const TEXT = 'WEBSITE';
const FONT_SIZE = 14;
const PAD_TOP = 13;    // 0.8rem
const PAD_RIGHT = 16;  // 1rem
const PAD_BOTTOM = 12; // 0.75rem
const PAD_LEFT = 16;   // 1rem
const BG = '#163666';
const FG = '#FAFAFA';

const fontBuf = fs.readFileSync(FONT_PATH);
const font = opentype.parse(
  fontBuf.buffer.slice(fontBuf.byteOffset, fontBuf.byteOffset + fontBuf.byteLength)
);

const textWidth = font.getAdvanceWidth(TEXT, FONT_SIZE);
// Approximate cap height baseline for Khand Bold uppercase
const capHeight = Math.round(FONT_SIZE * 0.72);
const width = Math.ceil(PAD_LEFT + textWidth + PAD_RIGHT);
const height = PAD_TOP + capHeight + PAD_BOTTOM;

const x = PAD_LEFT;
const y = PAD_TOP + capHeight;
const d = font.getPath(TEXT, x, y, FONT_SIZE).toPathData(2);

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="Website">
  <rect width="${width}" height="${height}" fill="${BG}" />
  <path d="${d}" fill="${BG}" />
</svg>
`;

fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
fs.writeFileSync(OUT_PATH, svg, 'utf8');
console.log(`Saved ${OUT_PATH} (${width}x${height})`);
