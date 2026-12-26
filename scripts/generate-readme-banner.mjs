#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import sharp from 'sharp';

const repoRoot = process.cwd();

const assetsDir = process.env.ASSETS_DIR
  ? path.resolve(process.env.ASSETS_DIR)
  : path.join(repoRoot, '.github/assets');

const outDir = process.env.OUT_DIR
  ? path.resolve(process.env.OUT_DIR)
  : assetsDir;

function resolveTemplate(baseName) {
  const pngPath = path.join(assetsDir, `templates/${baseName}.png`);
  const jpgPath = path.join(assetsDir, `templates/${baseName}.jpg`);
  // Prefer .png if available, fallback to .jpg
  return fs.existsSync(pngPath) ? pngPath : jpgPath;
}

const bannerConfigs = [
  {
    name: 'README Light',
    inputPath: resolveTemplate('readme-banner_light'),
    outputPath: path.join(outDir, 'revrebel-readme-banner-light.png'),
    textColor: '#1E447C',
    subtitleColor: '#1E447C',
    titleX: 72,
    bottomAnchorY: 455, // Y position of the subtitle baseline
    maxTextWidth: 880,
    maxLines: 2,
    titleFontSize: 76,
    subtitleFontSize: 20,
    lineHeight: 74,
  },
  {
    name: 'README Dark',
    inputPath: resolveTemplate('readme-banner_dark'),
    outputPath: path.join(outDir, 'revrebel-readme-banner_dark.png'),
    textColor: '#F3F2ED',
    subtitleColor: '#F3F2ED',
    titleX: 72,
    bottomAnchorY: 455,
    maxTextWidth: 880,
    maxLines: 2,
    titleFontSize: 76,
    subtitleFontSize: 20,
    lineHeight: 74,
  },
  {
    name: 'Social Light',
    inputPath: resolveTemplate('social-banner_light'),
    outputPath: path.join(outDir, 'revrebel-social-banner_light.png'),
    textColor: '#1E447C',
    subtitleColor: '#1E447C',
    titleX: 108,
    bottomAnchorY: 388,
    maxTextWidth: 590,
    maxLines: 2,
    titleFontSize: 72,
    subtitleFontSize: 20,
    lineHeight: 70,
  },
  {
    name: 'Social Dark',
    inputPath: resolveTemplate('social-banner_dark'),
    outputPath: path.join(outDir, 'revrebel-social-banner_dark.png'),
    textColor: '#F3F2ED',
    subtitleColor: '#F3F2ED',
    titleX: 108,
    bottomAnchorY: 388,
    maxTextWidth: 590,
    maxLines: 2,
    titleFontSize: 72,
    subtitleFontSize: 20,
    lineHeight: 70,
  },
];

// Condensed Khand Bold uppercase average glyph width (~0.45em + letter-spacing)
const CHAR_WIDTH_FACTOR = 0.47;

function getRepoSlug() {
  const explicitRepoName = process.env.REPO_NAME?.trim();
  if (explicitRepoName) return explicitRepoName;

  const githubRepository = process.env.GITHUB_REPOSITORY?.trim();
  if (githubRepository) {
    const parts = githubRepository.split('/');
    return parts[parts.length - 1];
  }

  return path.basename(repoRoot);
}

function formatRepoTitle(repoSlug) {
  const spaced = repoSlug
    .trim()
    .replace(/typescript/gi, ' TYPESCRIPT ')
    .replace(/javascript/gi, ' JAVASCRIPT ')
    .replace(/github/gi, ' GITHUB ')
    .replace(/webflow/gi, ' WEBFLOW ')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[._-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return (spaced || repoSlug).toUpperCase();
}

function escapeXml(value) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function estimateWidth(text, fontSize) {
  return text.length * fontSize * CHAR_WIDTH_FACTOR;
}

/**
 * Clean, bug-free word wrapper that NEVER duplicates words
 * and shrinks font size slightly if a long repo name still exceeds maxWidthPx.
 */
function layoutTitle(title, baseFontSize, baseLineHeight, maxWidthPx, maxLines) {
  const words = title.split(/\s+/).filter(Boolean);

  for (let fontSize = baseFontSize; fontSize >= 44; fontSize -= 4) {
    const lines = [];
    let current = '';

    for (const word of words) {
      const next = current ? `${current} ${word}` : word;
      if (!current || estimateWidth(next, fontSize) <= maxWidthPx) {
        current = next;
      } else {
        lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);

    const allFitWidth = lines.every((line) => estimateWidth(line, fontSize) <= maxWidthPx);
    if (lines.length <= maxLines && allFitWidth) {
      const scale = fontSize / baseFontSize;
      return {
        lines,
        fontSize,
        lineHeight: Math.round(baseLineHeight * scale),
      };
    }
  }

  // Hard fallback if someone creates an ultra-long repo slug
  const mid = Math.ceil(words.length / 2);
  return {
    lines: [words.slice(0, mid).join(' '), words.slice(mid).join(' ')].filter(Boolean),
    fontSize: 44,
    lineHeight: 44,
  };
}

function buildSvgOverlay({
  title,
  subtitle,
  textColor,
  subtitleColor,
  width,
  height,
  titleX,
  bottomAnchorY,
  maxTextWidth,
  maxLines,
  titleFontSize,
  subtitleFontSize,
  lineHeight,
}) {
  const layout = layoutTitle(title, titleFontSize, lineHeight, maxTextWidth, maxLines);
  const subtitleGap = 36;
  const lastTitleLineY = bottomAnchorY - subtitleGap;
  const firstTitleLineY = lastTitleLineY - (layout.lines.length - 1) * layout.lineHeight;

  const titleSvg = layout.lines
    .map((line, index) => {
      const y = firstTitleLineY + index * layout.lineHeight;
      return `<text x="${titleX}" y="${y}" font-family="Khand, sans-serif" font-size="${layout.fontSize}" font-weight="700" letter-spacing="1" fill="${textColor}">${escapeXml(line)}</text>`;
    })
    .join('\n');

  const subtitleSvg = `<text x="${titleX}" y="${bottomAnchorY}" font-family="DejaVu Sans, Arial, Helvetica, sans-serif" font-size="${subtitleFontSize}" font-weight="700" letter-spacing="2.5" fill="${subtitleColor}">${escapeXml(subtitle)}</text>`;

  const svg = `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
    ${titleSvg}
    ${subtitleSvg}
  </svg>`;

  return Buffer.from(svg);
}

async function generateBanner(config, { title, subtitle }) {
  fs.mkdirSync(path.dirname(config.outputPath), { recursive: true });

  const image = sharp(config.inputPath);
  const metadata = await image.metadata();
  if (!metadata.width || !metadata.height) {
    throw new Error(`Unable to determine image size for: ${config.inputPath}`);
  }

  const overlay = buildSvgOverlay({
    title,
    subtitle,
    textColor: config.textColor,
    subtitleColor: config.subtitleColor,
    width: metadata.width,
    height: metadata.height,
    titleX: config.titleX,
    bottomAnchorY: config.bottomAnchorY,
    maxTextWidth: config.maxTextWidth,
    maxLines: config.maxLines,
    titleFontSize: config.titleFontSize,
    subtitleFontSize: config.subtitleFontSize,
    lineHeight: config.lineHeight,
  });

  const composited = image.composite([{ input: overlay, top: 0, left: 0 }]);
  const jpgOutputPath = config.outputPath.replace(/\.png$/i, '.jpg');

  await composited.clone().png().toFile(config.outputPath);
  await composited.clone().jpeg({ quality: 92 }).toFile(jpgOutputPath);
}

async function main() {
  for (const config of bannerConfigs) {
    if (!fs.existsSync(config.inputPath)) {
      throw new Error(`Missing template file: ${config.inputPath}`);
    }
  }

  const repoSlug = getRepoSlug();
  const repoTitle = formatRepoTitle(repoSlug);
  const subtitle = 'GITHUB REPOSITORY';

  for (const config of bannerConfigs) {
    await generateBanner(config, { title: repoTitle, subtitle });
  }

  process.stdout.write(`Generated ${bannerConfigs.length} banners for: ${repoTitle}\n`);
}

main().catch((error) => {
  process.stderr.write(`${error.stack || error.message}\n`);
  process.exit(1);
});
