// PNG rendering through Playwright's Chromium. Playwright is not a dependency of the generator:
// it is resolved from the repository (the Storybook tool package first, then the root). The browser
// is the one Playwright expects; when it is missing, NEVO_BRAND_CHROMIUM or the newest installed
// chromium headless shell under %LOCALAPPDATA%/ms-playwright (or ~/.cache/ms-playwright) is used.
import { existsSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fromRepo } from './paths.mjs';

function resolvePlaywright() {
  for (const base of ['tools/storybook/package.json', 'package.json']) {
    try {
      return createRequire(fromRepo(base))('playwright');
    } catch {
      // try the next location
    }
  }

  throw new Error('brand: Playwright is not installed in this checkout (pnpm install first)');
}

export function fallbackExecutable() {
  if (process.env.NEVO_BRAND_CHROMIUM) {
    return process.env.NEVO_BRAND_CHROMIUM;
  }

  const roots = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'ms-playwright'),
    path.join(os.homedir(), '.cache', 'ms-playwright'),
    path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright'),
  ].filter((root) => root && existsSync(root));
  const binaries = [
    ['chrome-headless-shell-win64', 'chrome-headless-shell.exe'],
    ['chrome-headless-shell-linux64', 'chrome-headless-shell'],
    ['chrome-headless-shell-mac-arm64', 'chrome-headless-shell'],
    ['chrome-headless-shell-mac-x64', 'chrome-headless-shell'],
  ];
  for (const root of roots) {
    const shells = readdirSync(root)
      .filter((name) => name.startsWith('chromium_headless_shell-'))
      .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
    for (const shell of shells) {
      for (const parts of binaries) {
        const candidate = path.join(root, shell, ...parts);
        if (existsSync(candidate)) {
          return candidate;
        }
      }
    }
  }

  return undefined;
}

export async function openRenderer() {
  const { chromium } = resolvePlaywright();
  let browser;
  try {
    browser = await chromium.launch();
  } catch (error) {
    const executablePath = fallbackExecutable();
    if (!executablePath) {
      throw error;
    }

    browser = await chromium.launch({ executablePath });
  }

  return {
    /** Renders an HTML document at a CSS size and device scale to a PNG buffer. */
    async html(html, { width, height, scale = 1, transparent = false, fullPage = false }) {
      const page = await browser.newPage({
        viewport: { width: Math.ceil(width), height: Math.ceil(height) },
        deviceScaleFactor: scale,
      });
      await page.setContent(html, { waitUntil: 'load' });
      await page.evaluate(() => document.fonts.ready);
      const png = await page.screenshot({ omitBackground: transparent, fullPage, type: 'png' });
      await page.close();

      return png;
    },
    /** Renders an SVG document scaled to a CSS height (width follows its aspect ratio). */
    async svg(svg, { height, scale = 1 }) {
      const [, width, svgHeight] = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg) ?? [];
      if (!width) {
        throw new Error('brand: SVG without a 0-based viewBox');
      }

      const cssWidth = Math.round((Number(width) * height) / Number(svgHeight));
      const sized = svg.replace(
        / width="[^"]+" height="[^"]+"/,
        ` width="${cssWidth}" height="${height}"`,
      );
      const html = `<!doctype html><html><head><style>html,body{margin:0;background:transparent}svg{display:block}</style></head><body>${sized}</body></html>`;

      return this.html(html, { width: cssWidth, height, scale, transparent: true });
    },
    /** Prints an HTML document to PDF, one CSS-sized page per print page (backgrounds kept). */
    async pdf(html, { width, height }) {
      const page = await browser.newPage({ viewport: { width, height } });
      await page.setContent(html, { waitUntil: 'load' });
      await page.evaluate(() => document.fonts.ready);
      const pdf = await page.pdf({
        width: `${width}px`,
        height: `${height}px`,
        printBackground: true,
        preferCSSPageSize: true,
      });
      await page.close();

      return pdf;
    },
    close: () => browser.close(),
  };
}
