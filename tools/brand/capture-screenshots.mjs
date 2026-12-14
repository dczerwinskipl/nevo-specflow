// Captures the product screenshots listed in brand.json (designReferences.screenshots) from a
// running demo Runtime and writes them, with their provenance, into the package's screenshots/.
// Not part of `pnpm brand:build`: run it by hand after a redesign of a screen the package shows.
//
//   1. pnpm turbo run build --filter=@nevo/specflow...
//   2. In a scratch Git repository: .nevo/config.yaml from nevo-specflow.example.yaml (auth mode
//      none) and .nevo/local/config.yaml with runtime.authentication.localUserId: demo-user, then
//      node <repo>/packages/specflow/dist/bin.js start --demo
//   3. node tools/brand/capture-screenshots.mjs [--base http://127.0.0.1:4318] [--only file.png]
//      (--only recaptures one file and keeps the other provenance entries)
//   4. pnpm brand:build (the build checks every screenshot against its recorded hash)
//
// provenance.json records the capture date, the app version and the last commit that changed
// packages/ (the product code the app was built from), plus a SHA-256 per file; the build refuses
// a screenshot whose hash differs from its provenance.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { loadBrand } from './lib/brand.mjs';
import { fallbackExecutable } from './lib/render.mjs';
import { readProvenance } from './stages/screenshots.mjs';
import { fromPackage, fromRepo, repoRoot } from './lib/paths.mjs';

const THEME_STORAGE_KEY = 'nevo-specflow.theme';
const SCALE = 2;

const argument = (name, fallback) => {
  const index = process.argv.indexOf(name);

  return index > 0 ? process.argv[index + 1] : fallback;
};

const git = (...args) => execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8' }).trim();

function productCommit() {
  if (git('status', '--porcelain', '--', 'packages')) {
    throw new Error(
      'brand: packages/ has uncommitted changes; capture from committed product code',
    );
  }

  return {
    commit: git('log', '-1', '--format=%H', '--', 'packages'),
    subject: git('log', '-1', '--format=%s', '--', 'packages'),
    date: git('log', '-1', '--format=%cs', '--', 'packages'),
  };
}

/** The clip of a crop: the selector's box, optionally cut between two headings inside it. */
async function cropClip(page, crop) {
  return page.evaluate(({ selector, fromText, toText }) => {
    const root = document.querySelector(selector);
    if (!root) {
      throw new Error(`no element ${selector}`);
    }

    const box = root.getBoundingClientRect();
    const find = (label) =>
      [...root.querySelectorAll('*')].find(
        (node) => node.children.length === 0 && node.textContent.trim() === label,
      );
    let top = box.top;
    let bottom = box.bottom;
    if (fromText) {
      top = find(fromText).getBoundingClientRect().top - 16;
    }

    if (toText) {
      bottom = find(toText).getBoundingClientRect().top - 12;
    }

    return {
      x: box.left + window.scrollX,
      y: top + window.scrollY,
      width: box.width,
      height: bottom - top,
    };
  }, crop);
}

/** Playwright's Chromium, resolved like lib/render.mjs (with the same fallback browser). */
async function openBrowser() {
  const { chromium } = createRequire(fromRepo('tools/storybook/package.json'))('playwright');
  try {
    return await chromium.launch();
  } catch (error) {
    const executablePath = fallbackExecutable();
    if (!executablePath) {
      throw error;
    }

    return chromium.launch({ executablePath });
  }
}

async function main() {
  const base = argument('--base', 'http://127.0.0.1:4318');
  const brand = loadBrand();
  const { screenshots } = brand.designReferences;
  const source = productCommit();
  const version = JSON.parse(
    readFileSync(fromRepo('packages/specflow/package.json'), 'utf8'),
  ).version;
  const browser = await openBrowser();
  const only = argument('--only', '');
  const files = only ? readProvenance(brand).files : {};
  mkdirSync(fromPackage(screenshots.dir), { recursive: true });
  try {
    for (const item of screenshots.items.filter((entry) => !only || entry.file === only)) {
      const [width, height] = item.viewport;
      const page = await browser.newPage({
        viewport: { width, height },
        deviceScaleFactor: SCALE,
        colorScheme: item.theme,
      });
      await page.addInitScript(
        ([key, theme]) => window.localStorage.setItem(key, theme),
        [THEME_STORAGE_KEY, item.theme],
      );
      await page.goto(`${base}${item.route}`, { waitUntil: 'networkidle' });
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(800);
      const png = await page.screenshot({
        type: 'png',
        ...(item.crop ? { clip: await cropClip(page, item.crop) } : {}),
      });
      await page.close();
      writeFileSync(fromPackage(`${screenshots.dir}/${item.file}`), png);
      files[item.file] = {
        route: item.route,
        viewport: item.viewport,
        theme: item.theme,
        ...(item.crop ? { crop: item.crop } : {}),
        sha256: createHash('sha256').update(png).digest('hex'),
      };
      console.log(`captured ${item.file}`);
    }
  } finally {
    await browser.close();
  }

  const provenance = {
    $comment:
      'Written by tools/brand/capture-screenshots.mjs — do not edit. Provenance of every screenshot in this folder.',
    captured: new Date().toISOString().slice(0, 10),
    app: 'Nevo SpecFlow UI (nevo-specflow start --demo, demo data)',
    appVersion: version,
    sourceCommit: source.commit,
    sourceCommitSubject: source.subject,
    sourceCommitDate: source.date,
    deviceScaleFactor: SCALE,
    files,
  };
  writeFileSync(fromPackage(screenshots.provenance), `${JSON.stringify(provenance, null, 2)}\n`);
  console.log(`wrote ${screenshots.provenance}`);
}

await main();
