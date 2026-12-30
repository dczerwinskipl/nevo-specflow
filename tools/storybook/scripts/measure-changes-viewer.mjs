#!/usr/bin/env node
/*
 * The Changes viewer benchmark (tools/benchmarks/changes-viewer/README.md): opens the HugeCommit
 * story of a built Storybook in Chromium and measures these scenarios per commit size, Runtime
 * delay and processor speed:
 *
 * - S0 First view: from the manifest's answer to the painted file headers (wall), then what the
 *   page holds once it is quiet;
 * - S5 Open the file list: from the press on the files pill to its painted rows;
 * - S6 Search: from a word typed in the list to its painted matches;
 * - S1 Expand all, until the background preload has read every expanded file and the page is quiet;
 * - S4 what is mounted right after S1, without scrolling;
 * - S3 a window resize from 1440 to 1100 px, at the top (after S1) and at the end (after S2);
 * - S2 scrolling to the end of the list, one viewport per step, within a time budget (a run that
 *   runs out of it records how far it got, scrolledPct).
 *
 * Each scenario records its wall time, the long tasks (PerformanceObserver), Chrome's own task,
 * script, layout and style time (CDP Performance metrics) and the mounted cards and diff renderers.
 *
 *   pnpm --filter nevo-repo-storybook build
 *   node tools/storybook/scripts/measure-changes-viewer.mjs --label baseline
 *
 * Options: --storybook <dir> (default tools/storybook/dist) or --url <running Storybook>,
 * --files 140,1200,5040, --delays 0,150, --cpu 1 (4: a processor four times slower),
 * --runs 1, --label <text>, --out <csv> (appended; default
 * tools/benchmarks/changes-viewer/results.csv), --code <revision the Storybook was built from;
 * default HEAD>, --scroll-budget-ms 300000, --headed.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { cpus } from 'node:os';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../..');

const STORY = 'specflow-git-changes-viewer--huge-commit';
/** The fixture commits (fixtures.stories-support.ts) by their file count. */
const COMMITS = {
  1200: '1200c0de1a2b3c4d5e6f708192a3b4c5d6e7f809',
  140: 'a41c09e7d2b85f3c6e1a0b9d8c7f6e5d4c3b2a19',
  5040: '5040c0de1a2b3c4d5e6f708192a3b4c5d6e7f809',
};
const WIDE = { width: 1440, height: 900 };
const NARROW = { width: 1100, height: 900 };
/** The page is quiet once nothing happened for this long: no long task, no patches request. */
const QUIET_MS = 1000;
const SCENARIO_TIMEOUT_MS = 15 * 60 * 1000;

const CSV_COLUMNS = [
  'label',
  'commit',
  'files',
  'delayMs',
  'run',
  'scenario',
  'wallMs',
  'longestTaskMs',
  'longTaskTotalMs',
  'longTasks',
  'taskMs',
  'scriptMs',
  'layoutMs',
  'styleMs',
  'cards',
  'bodies',
  'diffPanes',
  'peakDiffPanes',
  'scrolledPct',
  'heapMB',
  'domNodes',
  'cpu',
  'listRows',
];

function options() {
  const args = process.argv.slice(2);
  const value = (name, fallback) => {
    const index = args.indexOf(`--${name}`);

    return index >= 0 ? args[index + 1] : fallback;
  };

  const list = (name, fallback) =>
    value(name, fallback)
      .split(',')
      .map((item) => Number(item.trim()));

  return {
    storybook: resolve(value('storybook', join(repo, 'tools/storybook/dist'))),
    url: value('url', undefined),
    files: list('files', '140,5040'),
    delays: list('delays', '0,150'),
    cpus: list('cpu', '1'),
    runs: Number(value('runs', '1')),
    label: value('label', 'local'),
    code: value('code', undefined),
    out: resolve(value('out', join(repo, 'tools/benchmarks/changes-viewer/results.csv'))),
    scrollBudgetMs: Number(value('scroll-budget-ms', '300000')),
    headed: args.includes('--headed'),
  };
}

const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
};

/** Serves a built Storybook on a free local port. */
async function serve(root) {
  if (!existsSync(join(root, 'iframe.html'))) {
    throw new Error(`No built Storybook in ${root}: run pnpm --filter nevo-repo-storybook build`);
  }

  const server = createServer((request, response) => {
    const path = decodeURIComponent(new URL(request.url, 'http://local').pathname);
    const file = normalize(join(root, path === '/' ? 'index.html' : path));
    if (!file.startsWith(root + sep) || !existsSync(file)) {
      response.writeHead(404).end();

      return;
    }

    response.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    response.end(readFileSync(file));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));

  return { url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

/**
 * Records every long task of the page, from its start. Turns off Storybook's highlight helper,
 * which reads the computed style of every element of the page after each DOM change of the story:
 * with thousands of cards it costs more than the viewer itself.
 */
function observeLongTasks() {
  globalThis.__STORYBOOK_HIGHLIGHT_INITIALIZED = true;
  window.__longTasks = [];
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      window.__longTasks.push({ start: entry.startTime, duration: entry.duration });
    }
  }).observe({ type: 'longtask', buffered: true });
  // The first view: from the manifest's answer (the story API's mark) to the frame after the list
  // is in the page.
  new MutationObserver((_, observer) => {
    if (document.querySelector('[data-changes-list] [data-changes-card]')) {
      observer.disconnect();
      requestAnimationFrame(() =>
        setTimeout(() => {
          window.__firstView = performance.now();
        }),
      );
    }
  }).observe(document, { childList: true, subtree: true });
}

async function metrics(cdp) {
  const { metrics: list } = await cdp.send('Performance.getMetrics');

  return Object.fromEntries(list.map(({ name, value }) => [name, value]));
}

/** What the list has mounted: cards, expanded bodies and diff renderers. */
function mountedCounts() {
  const viewer = document.querySelector('[data-changes-viewer]');

  return {
    cards: viewer?.querySelectorAll('[data-changes-card]').length ?? 0,
    bodies: viewer?.querySelectorAll('[data-changes-body]').length ?? 0,
    diffPanes:
      viewer?.querySelectorAll('[data-changes-body] .nevo-diff[role="region"]').length ?? 0,
  };
}

/**
 * Waits until the page is quiet: no patches request in flight, none started and no long task ended
 * within {@link QUIET_MS}. Returns the page time of the last activity.
 */
async function quiet(page) {
  return page.evaluate(
    async ({ quietMs, timeoutMs }) => {
      const api = () => window.__changesViewerStoryApi;
      const started = performance.now();
      let calls = api()?.calls.length ?? 0;
      let last = performance.now();
      for (;;) {
        await new Promise((done) => setTimeout(done, 100));
        const now = performance.now();
        const tasks = window.__longTasks;
        const lastTask = tasks.length > 0 ? tasks.at(-1).start + tasks.at(-1).duration : 0;
        const currentCalls = api()?.calls.length ?? 0;
        if ((api()?.inFlight() ?? 0) > 0 || currentCalls !== calls) {
          calls = currentCalls;
          last = now;
        }

        last = Math.max(last, lastTask);
        if (now - last >= quietMs) {
          return last;
        }

        if (now - started > timeoutMs) {
          throw new Error('The page never went quiet');
        }
      }
    },
    { quietMs: QUIET_MS, timeoutMs: SCENARIO_TIMEOUT_MS },
  );
}

/** The time from the manifest's answer to the painted file headers, and the long tasks since. */
function firstView() {
  const answered = performance.getEntriesByName('changes-manifest')[0]?.startTime ?? 0;

  const tasks = window.__longTasks.filter((task) => task.start + task.duration > answered);

  return {
    wallMs: Math.round((window.__firstView ?? performance.now()) - answered),
    longestTaskMs: Math.round(Math.max(0, ...tasks.map((task) => task.duration))),
    longTaskTotalMs: Math.round(tasks.reduce((sum, task) => sum + task.duration, 0)),
  };
}

/**
 * Opens the file list (`query` absent) or searches it, until its rows are painted. The act and the
 * wait run in the page: a round trip of the test would count otherwise.
 */
async function fileList(query) {
  const painted = () =>
    new Promise((done) => requestAnimationFrame(() => setTimeout(() => done(performance.now()))));
  const rows = () => [...document.querySelectorAll('[role="dialog"] [data-focus-key]')];
  const started = performance.now();
  if (query === undefined) {
    document.querySelector('[data-changes-files-pill]').click();
    while (rows().length === 0) {
      await painted();
    }
  } else {
    const input = document.querySelector('[role="dialog"] input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, query);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    while (rows().length === 0 || !rows().every((row) => row.dataset.jumpRow.includes(query))) {
      await painted();
    }
  }

  const end = await painted();

  return { wallMs: Math.round(end - started), listRows: rows().length };
}

/** Runs `act` and measures it until the page is quiet again. */
async function measure(page, cdp, act) {
  const before = await metrics(cdp);
  const { start, taskIndex } = await page.evaluate(() => ({
    start: performance.now(),
    taskIndex: window.__longTasks.length,
  }));
  const extra = (await act()) ?? {};
  const end = await quiet(page);
  const after = await metrics(cdp);
  const tasks = await page.evaluate(
    ({ index, from }) => window.__longTasks.slice(index).filter((task) => task.start >= from - 1),
    { index: taskIndex, from: start },
  );
  const counts = await page.evaluate(mountedCounts);
  const delta = (name) => Math.round(((after[name] ?? 0) - (before[name] ?? 0)) * 1000);

  return {
    wallMs: extra.wallMs ?? Math.round(end - start),
    longestTaskMs:
      extra.longestTaskMs ?? Math.round(Math.max(0, ...tasks.map((task) => task.duration))),
    longTaskTotalMs:
      extra.longTaskTotalMs ?? Math.round(tasks.reduce((sum, task) => sum + task.duration, 0)),
    longTasks: tasks.length,
    taskMs: delta('TaskDuration'),
    scriptMs: delta('ScriptDuration'),
    layoutMs: delta('LayoutDuration'),
    styleMs: delta('RecalcStyleDuration'),
    ...counts,
    peakDiffPanes: extra.peakDiffPanes ?? counts.diffPanes,
    scrolledPct: extra.scrolledPct ?? '',
    heapMB: Math.round((after.JSHeapUsedSize ?? 0) / 1e5) / 10,
    domNodes: after.Nodes ?? 0,
    listRows: extra.listRows ?? '',
  };
}

/** Scrolls the viewer to its end, one viewport per step (two frames each), within udgetMs. */
function scrollToEnd(budgetMs) {
  const scroller = document.querySelector('[data-changes-viewer]');
  const frame = () => new Promise((done) => requestAnimationFrame(() => done()));
  const panes = () =>
    scroller.querySelectorAll('[data-changes-body] .nevo-diff[role="region"]').length;

  return (async () => {
    let peak = panes();
    let still = 0;
    const started = performance.now();
    for (let step = 0; still < 5 && performance.now() - started < budgetMs; step += 1) {
      const before = scroller.scrollTop;
      scroller.scrollTop = before + scroller.clientHeight;
      await frame();
      await frame();
      peak = Math.max(peak, panes());
      const atEnd = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2;
      still = atEnd && scroller.scrollTop === before ? still + 1 : 0;
    }

    const end = Math.max(1, scroller.scrollHeight - scroller.clientHeight);

    return {
      peakDiffPanes: peak,
      scrolledPct: Math.min(100, Math.round((scroller.scrollTop / end) * 1000) / 10),
    };
  })();
}

/**
 * Presses the viewer's Expand all or Collapse all. Found by its name in the page rather than by a
 * Playwright role locator, whose accessible-name pass over thousands of headers is a long task of
 * its own.
 */
async function toggleAll(page, name) {
  const pressed = await page.evaluate((wanted) => {
    const button = [...document.querySelectorAll('[data-changes-viewer] button')].find(
      (candidate) =>
        (candidate.getAttribute('aria-label') ?? candidate.textContent?.trim()) === wanted,
    );
    button?.click();

    return button !== undefined;
  }, name);
  if (!pressed) {
    throw new Error(`No ${name} button in the viewer`);
  }
}

async function runOnce(browser, base, { files, delayMs, cpu, scrollBudgetMs }) {
  const context = await browser.newContext({ viewport: WIDE, deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.addInitScript(observeLongTasks);
  const cdp = await context.newCDPSession(page);
  await cdp.send('Performance.enable');
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
  await page.goto(
    `${base}/iframe.html?id=${STORY}&viewMode=story&args=sha:${COMMITS[files]};delayMs:${delayMs}`,
  );
  await page.waitForSelector('[data-changes-list]', { timeout: 60_000 });
  await page.waitForFunction(() => !document.querySelector('[data-changes-pending]'), null, {
    timeout: 5 * 60_000,
  });

  const rows = [];
  const record = (scenario, result) => {
    rows.push({ scenario, ...result });
    console.error(`  ${scenario}: ${result.wallMs} ms, longest task ${result.longestTaskMs} ms`);
  };

  // Quiet first: the nodes and the heap are those of the opened commit, before anything is pressed.
  await quiet(page);
  record('S0 first view', await measure(page, cdp, () => page.evaluate(firstView)));
  record('S5 open the file list', await measure(page, cdp, () => page.evaluate(fileList)));
  record(
    'S6 search the file list',
    await measure(page, cdp, () => page.evaluate(fileList, 'Commands')),
  );
  await page.keyboard.press('Escape');
  // The commit opens with its first card expanded (or all, when small): start from none.
  await toggleAll(page, 'Collapse all');
  await quiet(page);

  const s1 = await measure(page, cdp, () => toggleAll(page, 'Expand all'));
  record('S1 expand all', s1);
  record('S4 mounted after expand', s1);
  record('S3 resize at top', await measure(page, cdp, () => page.setViewportSize(NARROW)));
  await page.setViewportSize(WIDE);
  await quiet(page);
  record(
    'S2 scroll to end',
    await measure(page, cdp, () => page.evaluate(scrollToEnd, scrollBudgetMs)),
  );
  record('S3 resize at end', await measure(page, cdp, () => page.setViewportSize(NARROW)));
  await context.close();

  return rows;
}

function csvLine(values) {
  return values
    .map((value) =>
      /[",\n]/.test(String(value)) ? `"${String(value).replaceAll('"', '""')}"` : value,
    )
    .join(',');
}

async function main() {
  const opts = options();
  const server = opts.url
    ? { url: opts.url.replace(/\/$/, ''), close: () => undefined }
    : await serve(opts.storybook);
  const commit =
    opts.code ??
    execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: repo }).toString().trim();
  const browser = await chromium.launch({ headless: !opts.headed });
  console.log(
    `Chromium ${browser.version()}, ${cpus().length} CPUs (${cpus()[0]?.model ?? '?'}), ${process.platform}`,
  );
  if (!existsSync(opts.out)) {
    writeFileSync(opts.out, `${CSV_COLUMNS.join(',')}\n`);
  }

  try {
    for (const files of opts.files) {
      for (const delayMs of opts.delays) {
        for (const cpu of opts.cpus) {
          for (let run = 1; run <= opts.runs; run += 1) {
            const rows = await runOnce(browser, server.url, {
              files,
              delayMs,
              cpu,
              scrollBudgetMs: opts.scrollBudgetMs,
            });
            for (const row of rows) {
              const full = { label: opts.label, commit, files, delayMs, cpu, run, ...row };
              appendFileSync(opts.out, `${csvLine(CSV_COLUMNS.map((column) => full[column]))}\n`);
            }

            console.log(`\n${files} files, delay ${delayMs} ms, processor / ${cpu}, run ${run}`);
            console.table(
              rows.map((row) =>
                Object.fromEntries(
                  [
                    'scenario',
                    'wallMs',
                    'longestTaskMs',
                    'longTaskTotalMs',
                    'cards',
                    'peakDiffPanes',
                    'listRows',
                    'domNodes',
                  ].map((column) => [column, row[column]]),
                ),
              ),
            );
          }
        }
      }
    }
  } finally {
    await browser.close();
    server.close();
  }
}

await main();
