import type { BrowserPage, PictureFormat } from './browser/port';
import { PictureLimits, smallestPicture } from './encoding';
import {
  PictureRefusal,
  type FailedStep,
  type PagePicturesTaken,
  type PageReport,
  type PageStep,
  type Picture,
  type PictureRequest,
} from './port';

/** The highest page that is drawn as a whole; a browser cannot draw much more at once. */
const HIGHEST_PAGE = 16_000;
/** What a scrolled part repeats of the one before: a bar that stays at an edge of the window covers it there. */
const REPEATED = 150;

/** Stops at the first step that fails: the next ones count on it. */
async function follow(
  page: BrowserPage,
  steps: readonly PageStep[],
): Promise<{ readonly notes: readonly string[]; readonly failedStep?: FailedStep }> {
  const notes: string[] = [];
  for (const [index, step] of steps.entries()) {
    const outcome = await page.step(step);
    if (outcome && 'note' in outcome) {
      notes.push(`Step ${String(index + 1)} ${outcome.note}`);
    } else if (outcome) {
      return { notes, failedStep: { step: index + 1, ...outcome } };
    }
  }

  return { notes };
}

interface Cut {
  readonly report: PageReport;
  readonly sizedByWindow: boolean;
  readonly parts: number;
  /** Makes the part visible and says where in the window it is. */
  show(part: number): Promise<{ top: number; height: number }>;
}

async function inspectBounded(page: BrowserPage): Promise<PageReport> {
  const report = await page.inspect();
  if (report.height > HIGHEST_PAGE) {
    throw new PictureRefusal(
      `The page is ${String(report.height)} px high, more than the ${String(HIGHEST_PAGE)} px that can be drawn. Look at one window of it with area "screen", after steps that lead to the place.`,
    );
  }

  return report;
}

/** The page as a person scrolls through it. The last part ends with the page. */
function cutScrolled(page: BrowserPage, window: number, report: PageReport): Cut {
  const step = window - REPEATED;
  const last = Math.max(0, report.height - window);

  return {
    report,
    sizedByWindow: true,
    parts: 1 + Math.ceil(last / step),
    async show(part) {
      const from = (part - 1) * step;
      await page.scrollTo(Math.min(from, last));
      const top = Math.max(0, from - last);

      return { top, height: window - top };
    },
  };
}

/**
 * The whole page in one window as high as it is, cut into even parts. When the higher window moves
 * or sizes anything, the page would look like nowhere else and may end below it, so it is scrolled.
 */
async function cutPage(page: BrowserPage, window: number): Promise<Cut> {
  const report = await inspectBounded(page);
  if (report.height > window) {
    // What sticks to an edge moves with the scroll position a step left.
    await page.scrollTo(0);
    if (!(await page.enlarge(report.height))) {
      await page.resize(window);

      // What came into view may have loaded or opened something, so the page may be higher than before.
      return cutScrolled(page, window, await inspectBounded(page));
    }
  }

  const total = report.height;
  const parts = Math.ceil(total / PictureLimits.partHeight);
  const height = Math.ceil(total / parts);

  return {
    report,
    sizedByWindow: false,
    parts,
    show: (part) =>
      Promise.resolve({
        top: (part - 1) * height,
        height: Math.min(height, total - (part - 1) * height),
      }),
  };
}

const cutScreen = async (page: BrowserPage, window: number): Promise<Cut> => ({
  report: await page.inspect(),
  sizedByWindow: false,
  parts: 1,
  show: () => Promise.resolve({ top: 0, height: window }),
});

/** The pictures from `part` on, as many as one answer carries. */
async function picturesOf(page: BrowserPage, cut: Cut, part: number): Promise<Picture[]> {
  const pictures: Picture[] = [];
  let bytes = 0;
  for (let next = part; next <= cut.parts && pictures.length < PictureLimits.pictures; next += 1) {
    const strip = await cut.show(next);
    const picture = await smallestPicture((format: PictureFormat) => page.picture(strip, format));
    if (!picture) {
      if (pictures.length > 0) {
        break;
      }

      throw new PictureRefusal(
        `Part ${String(next)} has too much detail for a picture that can be returned. Look at it with a smaller width.`,
      );
    }

    bytes += picture.data.length;
    if (bytes > PictureLimits.answerBytes) {
      break;
    }

    pictures.push(picture);
  }

  return pictures;
}

export async function drawPictures(
  page: BrowserPage,
  request: PictureRequest,
): Promise<PagePicturesTaken> {
  const window = request.height;
  await page.load();
  const { notes, failedStep } = await follow(page, request.steps);
  const cut = await (request.area === 'screen' ? cutScreen : cutPage)(page, window);
  if (request.part > cut.parts) {
    throw new PictureRefusal(
      cut.parts === 1
        ? 'There is only one part.'
        : `There are only ${String(cut.parts)} parts at this width.`,
    );
  }

  const pictures = await picturesOf(page, cut, request.part);

  return {
    report: cut.report,
    ...(failedStep ? { failedStep } : {}),
    notes,
    sizedByWindow: cut.sizedByWindow,
    parts: cut.parts,
    pictures,
  };
}
