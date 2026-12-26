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
/** A whole screen (`min-height: 100vh`) under a margin always ends a little below its window. */
const GROWS_WITH_WINDOW = 1.1;

/** A usual window of a computer or, for a narrow frame, of a phone. */
export const windowHeight = (width: number): number => (width <= 500 ? 844 : 900);

/** Stops at the first step that fails: the next ones count on it. */
async function follow(
  page: BrowserPage,
  steps: readonly PageStep[],
): Promise<FailedStep | undefined> {
  for (const [index, step] of steps.entries()) {
    const failed = await page.step(step);
    if (failed) {
      return { step: index + 1, ...failed };
    }
  }

  return undefined;
}

interface Cut {
  readonly report: PageReport;
  readonly sizedByWindow: boolean;
  readonly parts: number;
  /** Makes the part visible and says where in the window it is. */
  show(part: number): Promise<{ top: number; height: number }>;
}

/**
 * The whole page in one window as high as it is, cut into even parts. A page that sizes itself by the
 * window grows with it and would not look like that anywhere, so it is scrolled one window at a time.
 */
async function cutPage(page: BrowserPage, window: number): Promise<Cut> {
  let report = await page.inspect();
  if (report.height > HIGHEST_PAGE) {
    throw new PictureRefusal(
      `The page is ${String(report.height)} px high, more than the ${String(HIGHEST_PAGE)} px that can be drawn. Look at one window of it with area "screen", after steps that lead to the place.`,
    );
  }

  if (report.height > window) {
    await page.resize(report.height);
    const whole = await page.inspect();
    if (whole.height > report.height * GROWS_WITH_WINDOW) {
      await page.resize(window);

      return {
        report,
        sizedByWindow: true,
        parts: Math.ceil(report.height / window),
        async show(part) {
          await page.scrollTo((part - 1) * window);

          return { top: 0, height: window };
        },
      };
    }

    report = { ...whole, height: Math.min(whole.height, report.height) };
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
  const window = windowHeight(request.width);
  await page.load();
  const failedStep = await follow(page, request.steps);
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
    sizedByWindow: cut.sizedByWindow,
    parts: cut.parts,
    pictures,
  };
}
