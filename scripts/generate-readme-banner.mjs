#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import sharp from 'sharp';

/**
 * Repository root directory.
 *
 * @type {string}
 */
const repoRoot = process.cwd();

/**
 * Base directory containing templates and fonts.
 * Override with ASSETS_DIR when running from REVREBEL/.github directly.
 *
 * @type {string}
 */
const assetsDir = process.env.ASSETS_DIR
  ? path.resolve(process.env.ASSETS_DIR)
  : path.join(repoRoot, '.github/assets');

/**
 * Directory where generated banner PNGs are written.
 * Override with OUT_DIR (e.g., repo root or a temp dir during backfill).
 *
 * @type {string}
 */
const outDir = process.env.OUT_DIR
  ? path.resolve(process.env.OUT_DIR)
  : assetsDir;

/**
 * Brand font asset paths.
 * WOFF2 is preferred for compact embedding. WOFF is used as fallback.
 *
 * @type {{ woff2: string, woff: string }}
 */
const fontPaths = {
  woff2: path.join(assetsDir, 'fonts/khand-bold.woff2'),
  woff: path.join(assetsDir, 'fonts/khand-bold.woff'),
};

/**
 * Banner generation configs (README 1500x500 + Social 1280x640).
 */
const bannerConfigs = [
  {
    name: 'README Light',
    inputPath: path.join(assetsDir, 'templates/readme-banner_light.jpg'),
    outputPath: path.join(outDir, 'revrebel-readme-banner-light.png'),
    textColor: '#1E447C',
    subtitleColor: '#1E447C',
    titleX: 72,
    titleY: 455,
    maxTextWidth: 760,
    maxLines: 2,
    titleFontSize: 75,
    subtitleFontSize: 20,
    lineHeight: 82,
  },
  {
    name: 'README Dark',
    inputPath: path.join(assetsDir, 'templates/readme-banner_dark.jpg'),
    outputPath: path.join(outDir, 'revrebel-readme-banner_dark.png'),
    textColor: '#F3F2ED',
    subtitleColor: '#F3F2ED',
    titleX: 72,
    titleY: 455,
    maxTextWidth: 760,
    maxLines: 2,
    titleFontSize: 75,
    subtitleFontSize: 20,
    lineHeight: 82,
  },
  {
    name: 'Social Light',
    inputPath: path.join(assetsDir, 'templates/social-banner_light.jpg'),
    outputPath: path.join(outDir, 'revrebel-social-banner_light.png'),
    textColor: '#1E447C',
    subtitleColor: '#1E447C',
    titleX: 108,
    titleY: 345,
    maxTextWidth: 590,
    maxLines: 2,
    titleFontSize: 75,
    subtitleFontSize: 20,
    lineHeight: 82,
  },
  {
    name: 'Social Dark',
    inputPath: path.join(assetsDir, 'templates/social-banner_dark.jpg'),
    outputPath: path.join(outDir, 'revrebel-social-banner_dark.png'),
    textColor: '#F3F2ED',
    subtitleColor: '#F3F2ED',
    titleX: 108,
    titleY: 345,
    maxTextWidth: 590,
    maxLines: 2,
    titleFontSize: 75,
    subtitleFontSize: 20,
    lineHeight: 82,
  },
];

/**
 * Approximate character width factor used to estimate line wrapping.
 * Khand is condensed, so this estimate is lower than a standard sans-serif.
 *
 * @type {number}
 */
const averageCharWidthFactor = 0.46;

/**
 * Known brand and acronym casing overrides.
 */
const WORD_OVERRIDES = {
  revrebel: 'REVREBEL',
  mcp: 'MCP',
  api: 'API',
  cli: 'CLI',
  ui: 'UI',
  ux: 'UX',
  ai: 'AI',
  llm: 'LLM',
  oauth: 'OAuth',
  github: 'GitHub',
  typescript: 'TypeScript',
  javascript: 'JavaScript',
  webflow: 'Webflow',
  cloudflare: 'Cloudflare',
};

/**
 * Get the repository slug from environment variables.
 *
 * @returns {string} Repository slug.
 */
function getRepoSlug() {
  const explicitRepoName = process.env.REPO_NAME?.trim();
  if (explicitRepoName) {
    return explicitRepoName;
  }

  const githubRepository = process.env.GITHUB_REPOSITORY?.trim();
  if (githubRepository) {
    const parts = githubRepository.split('/');
    return parts[parts.length - 1];
  }

  return path.basename(repoRoot);
}

/**
 * Convert a slug-like repository name into a clean Title Case display title.
 *
 * Examples:
 * - portotofino-templates -> Portotofino Templates
 * - Webflow-Metrics -> Webflow Metrics
 * - TypeScriptGuestBridge -> TypeScript Guest Bridge
 * - cloudflare-mcp-google-auth -> Cloudflare MCP Google Auth
 *
 * @param {string} repoSlug - Repository slug.
 * @returns {string} Human-friendly display title.
 */
function formatRepoTitle(repoSlug) {
  const preProtected = repoSlug
    .trim()
    .replace(/typescript/gi, ' TypeScript ')
    .replace(/javascript/gi, ' JavaScript ')
    .replace(/github/gi, ' GitHub ')
    .replace(/webflow/gi, ' Webflow ');

  const spaced = preProtected
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[._-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!spaced) return repoSlug;

  return spaced
    .split(' ')
    .map((word) => {
      const lower = word.toLowerCase();
      if (WORD_OVERRIDES[lower]) {
        return WORD_OVERRIDES[lower];
      }
      if (/^[A-Z0-9]{2,5}$/.test(word)) {
        return word;
      }
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(' ');
}

/**
 * Escape XML special characters for safe SVG text rendering.
 *
 * @param {string} value - Raw text value.
 * @returns {string} Escaped XML-safe string.
 */
function escapeXml(value) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Wrap title text into a fixed number of lines based on a rough width estimate.
 *
 * @param {string} title - Display title.
 * @param {number} fontSize - Font size in pixels.
 * @param {number} maxWidthPx - Max line width in pixels.
 * @param {number} lineLimit - Maximum number of lines.
 * @returns {string[]} Wrapped title lines.
 */
function wrapTitle(title, fontSize, maxWidthPx, lineLimit) {
  const words = title.split(/\s+/).filter(Boolean);
  const lines = [];
  let currentLine = '';

  function estimateWidth(line) {
    return line.length * fontSize * averageCharWidthFactor;
  }

  for (const word of words) {
    const candidate = currentLine ? `${currentLine} ${word}` : word;
    if (estimateWidth(candidate) <= maxWidthPx) {
      currentLine = candidate;
      continue;
    }

    if (currentLine) {
      lines.push(currentLine);
      currentLine = word;
    } else {
      lines.push(word);
    }

    if (lines.length === lineLimit - 1) {
      break;
    }
  }

  const consumedWordsCount = lines.join(' ').split(/\s+/).filter(Boolean).length;
  const remainingWords = words.slice(consumedWordsCount);

  if (lines.length < lineLimit) {
    const finalLine = [currentLine, ...remainingWords].filter(Boolean).join(' ').trim();
    if (finalLine) {
      lines.push(finalLine);
    }
  } else if (remainingWords.length > 0) {
    lines[lineLimit - 1] = `${lines[lineLimit - 1]} ${remainingWords.join(' ')}`.trim();
  }

  return lines.slice(0, lineLimit);
}

/**
 * Read the preferred font payload for SVG embedding.
 * WOFF2 is preferred, then WOFF.
 *
 * @returns {{ mimeType: string, format: string, base64: string }} Embedded font payload.
 */
function getEmbeddedFont() {
  const candidates = [
    { filePath: fontPaths.woff2, mimeType: 'font/woff2', format: 'woff2' },
    { filePath: fontPaths.woff, mimeType: 'font/woff', format: 'woff' },
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate.filePath)) {
      return {
        mimeType: candidate.mimeType,
        format: candidate.format,
        base64: fs.readFileSync(candidate.filePath).toString('base64'),
      };
    }
  }

  throw new Error(
    `Missing brand font file. Expected one of: ${fontPaths.woff2} or ${fontPaths.woff}`
  );
}

/**
 * Build an SVG overlay for the banner title/subtitle.
 */
function buildSvgOverlay({
  title,
  subtitle,
  textColor,
  subtitleColor,
  width,
  height,
  brandFont,
  titleX,
  titleY,
  maxTextWidth,
  maxLines,
  titleFontSize,
  subtitleFontSize,
  lineHeight,
}) {
  const wrappedLines = wrapTitle(title, titleFontSize, maxTextWidth, maxLines);
  const subtitleOffset = 42 + (wrappedLines.length - 1) * lineHeight;

  const titleSvg = wrappedLines
    .map((line, index) => {
      const y = titleY + index * lineHeight;
      return `<text x="${titleX}" y="${y}" font-family="RRBrand" font-size="${titleFontSize}" font-weight="700" letter-spacing=".95" fill="${textColor}">${escapeXml(line)}</text>`;
    })
    .join('\n');

  const subtitleSvg = `<text x="${titleX}" y="${titleY + subtitleOffset}" font-family="Arial, Helvetica, sans-serif" font-size="${subtitleFontSize}" font-weight="700" letter-spacing="2" fill="${subtitleColor}">${escapeXml(subtitle)}</text>`;

  const svg = `
    <svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <style>
          @font-face {
            font-family: 'RRBrand';
            src: url("data:${brandFont.mimeType};base64,${brandFont.base64}") format("${brandFont.format}");
            font-weight: 700;
            font-style: normal;
          }
        </style>
      </defs>
      ${titleSvg}
      ${subtitleSvg}
    </svg>
  `;

  return Buffer.from(svg);
}

/**
 * Ensure the output folder exists.
 *
 * @param {string} outputFilePath - Path to the generated output file.
 */
function ensureOutputDirectory(outputFilePath) {
  fs.mkdirSync(path.dirname(outputFilePath), { recursive: true });
}

/**
 * Generate a single banner image.
 */
async function generateBanner(config, { title, subtitle, brandFont }) {
  ensureOutputDirectory(config.outputPath);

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
    brandFont,
    titleX: config.titleX,
    titleY: config.titleY,
    maxTextWidth: config.maxTextWidth,
    maxLines: config.maxLines,
    titleFontSize: config.titleFontSize,
    subtitleFontSize: config.subtitleFontSize,
    lineHeight: config.lineHeight,
  });

  await image
    .composite([{ input: overlay, top: 0, left: 0 }])
    .png()
    .toFile(config.outputPath);
}

/**
 * Validate that required template and font files exist.
 */
function validateInputs() {
  for (const config of bannerConfigs) {
    if (!fs.existsSync(config.inputPath)) {
      throw new Error(`Missing template file: ${config.inputPath}`);
    }
  }

  if (!fs.existsSync(fontPaths.woff2) && !fs.existsSync(fontPaths.woff)) {
    throw new Error(
      `Missing font files. Expected ${fontPaths.woff2} or ${fontPaths.woff}`
    );
  }
}

/**
 * Main execution entry point.
 */
async function main() {
  validateInputs();

  const repoSlug = getRepoSlug();
  const repoTitle = formatRepoTitle(repoSlug).toUpperCase();
  const subtitle = 'GITHUB REPOSITORY';
  const brandFont = getEmbeddedFont();

  for (const config of bannerConfigs) {
    await generateBanner(config, { title: repoTitle, subtitle, brandFont });
  }

  process.stdout.write(`Generated ${bannerConfigs.length} banners for: ${repoTitle}\n`);
}

main().catch((error) => {
  process.stderr.write(`${error.stack || error.message}\n`);
  process.exit(1);
});
