/**
 * What SpecFlow runs inside the untrusted page, as text: the page may have changed every function
 * used here, so an answer is a claim, checked by {@link reportOf} and {@link namesOf}.
 */
import type { NamedElement, PageReport } from '../port';

/** The page is drawn, with its fonts, and a transition of a usual length is over. */
export const SETTLED = `document.fonts.ready
  .then(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
  .then(() => new Promise((done) => setTimeout(done, 300)))`;

const NAME = `(element) => {
    const text = (element.innerText || element.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim();
    const classes = typeof element.className === 'string' ? element.className.trim().split(/\\s+/).filter(Boolean).slice(0, 2) : [];
    return element.localName + (element.id ? '#' + element.id : '') + classes.map((name) => '.' + name).join('') + (text ? ' "' + text.slice(0, 40) + '"' : '');
  }`;

export const INSPECT = `(() => {
  const name = ${NAME};
  const root = document.documentElement;
  const page = root.clientWidth;
  const contentWidth = root.scrollWidth;
  const height = root.scrollHeight;
  // The body of a part of a page grows with its widest element, and everything in it would look too wide.
  const { maxWidth } = document.body.style;
  if (contentWidth > page) document.body.style.maxWidth = '100%';
  const tooWide = [];
  const scrolling = [];
  let bottom = document.body.getBoundingClientRect().bottom;
  const clipped = (element) => {
    for (let parent = element.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
      if (getComputedStyle(parent).overflowX !== 'visible') return true;
    }
    return false;
  };
  for (const element of document.body.querySelectorAll('*')) {
    const box = element.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) continue;
    if (box.bottom > bottom) bottom = box.bottom;
    const right = box.right + scrollX;
    if (tooWide.length < 5 && contentWidth > page && right > page + 1 && !clipped(element) &&
      !(element.parentElement !== document.body && element.parentElement.getBoundingClientRect().right + scrollX >= right)) {
      tooWide.push({ name: name(element), size: Math.round(box.width) });
    }
    if (scrolling.length < 3 && element.clientHeight > 0 && element.scrollHeight > element.clientHeight + 8 && /auto|scroll/.test(getComputedStyle(element).overflowY)) {
      scrolling.push({ name: name(element), size: element.scrollHeight });
    }
  }
  document.body.style.maxWidth = maxWidth;
  return {
    height: height > innerHeight ? height : Math.min(innerHeight, Math.ceil(bottom)),
    contentWidth,
    tooWide,
    scrolling,
    brokenImages: [...document.images].filter((image) => image.complete && image.naturalWidth === 0 && image.getAttribute('src')).slice(0, 5)
      .map((image) => (image.alt ? '"' + image.alt + '" ' : '') + image.getAttribute('src').slice(0, 60)),
  };
})()`;

/**
 * A number that changes when an element moves or gets another size. Transforms do not count, so an
 * animation is no change. Without the body: its background covers the window whatever its size is.
 */
export const LAYOUT = `(() => {
  let sum = document.documentElement.scrollHeight;
  for (const element of document.body.querySelectorAll('*')) {
    if (!element.offsetWidth || !element.offsetHeight || getComputedStyle(element).visibility === 'hidden') continue;
    for (const side of [element.offsetLeft, element.offsetTop, element.offsetWidth, element.offsetHeight]) {
      sum = (Math.imul(sum, 31) + side) | 0;
    }
  }
  return sum;
})()`;

/**
 * Keeps every `min-height` as it is in the window of now. A whole screen (`min-height: 100vh`) with
 * more under it would otherwise grow with a higher window, though nothing else in the page does.
 */
export const KEEP_MIN_HEIGHTS = `(() => {
  for (const element of document.querySelectorAll('*')) {
    const { minHeight } = getComputedStyle(element);
    if (/^[1-9][0-9.]*px$/.test(minHeight)) element.style.setProperty('min-height', minHeight, 'important');
  }
})()`;

/** Where the page snaps to would leave out what is between. */
export const scrollScript = (top: number) => `(() => {
  document.documentElement.style.setProperty('scroll-snap-type', 'none', 'important');
  // A script of the page may have a function of its own that is called scrollTo.
  document.documentElement.scrollTo({ top: ${String(top)}, behavior: 'instant' });
})()`;

export const CLICKABLE_ELEMENTS =
  'button,a,summary,label,[role=button],[role=tab],[role=link],[role=menuitem],[role=option],[onclick],input[type=button],input[type=submit]';
export const FIELD_ELEMENTS =
  'input:not([type=button],[type=submit],[type=hidden]),textarea,select,[contenteditable]';

const visibleTexts = (selector: string, text: string) => `(() => {
  const texts = [...document.querySelectorAll('${selector}')]
    .filter((element) => element.checkVisibility())
    .map((element) => (${text}).replace(/\\s+/g, ' ').trim().slice(0, 60));
  return [...new Set(texts.filter(Boolean))].slice(0, 20);
})()`;

/** The texts a person could click. */
export const CLICKABLE = visibleTexts(
  CLICKABLE_ELEMENTS,
  "element.innerText || element.getAttribute('aria-label') || element.value || ''",
);

/** The labels of the fields a person could fill. */
export const FIELDS = visibleTexts(
  FIELD_ELEMENTS,
  "element.labels?.[0]?.innerText || element.getAttribute('aria-label') || element.placeholder || ''",
);

const LONGEST_NAME = 160;
export const oneLine = (value: unknown) =>
  typeof value === 'string'
    ? value
        .replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ')
        .trim()
        .slice(0, LONGEST_NAME)
    : '';
const listOf = (value: unknown, most: number): unknown[] =>
  Array.isArray(value) ? value.slice(0, most) : [];

export const namesOf = (value: unknown): readonly string[] =>
  listOf(value, 20).map(oneLine).filter(Boolean);

function elementsOf(value: unknown): readonly NamedElement[] {
  return listOf(value, 5).flatMap((entry) => {
    const { name, size } = (entry ?? {}) as Record<string, unknown>;

    return typeof size === 'number' ? [{ name: oneLine(name), size }] : [];
  });
}

/** What {@link INSPECT} answered, or `undefined` when the page made something else of it. */
export function reportOf(value: unknown): Omit<PageReport, 'left' | 'scriptError'> | undefined {
  const { height, contentWidth, tooWide, scrolling, brokenImages } = (value ?? {}) as Record<
    string,
    unknown
  >;

  return Number.isSafeInteger(height) &&
    Number.isSafeInteger(contentWidth) &&
    (height as number) >= 0
    ? {
        height: Math.max(1, height as number),
        contentWidth: contentWidth as number,
        tooWide: elementsOf(tooWide),
        scrolling: elementsOf(scrolling),
        brokenImages: namesOf(brokenImages),
      }
    : undefined;
}
