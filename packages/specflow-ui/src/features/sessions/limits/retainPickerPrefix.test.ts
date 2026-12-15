// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { retainPickerPrefix } from './retainPickerPrefix';

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

function prepare() {
  const viewport = document.createElement('div');
  const root = document.createElement('div');
  const feedback = document.createElement('div');
  feedback.dataset.pickerFeedbackRegion = '';
  feedback.style.display = 'contents';
  const first = document.createElement('label');
  first.dataset.choiceSummary = '';
  const second = document.createElement('label');
  second.dataset.choiceSummary = '';
  second.style.setProperty('min-height', '8px', 'important');
  const model = document.createElement('button');
  const effort = document.createElement('button');
  const later = document.createElement('label');
  later.dataset.choiceSummary = '';
  root.append(feedback, first, second, model, effort, later);
  viewport.append(root);
  document.body.append(viewport);
  const heights = new Map<HTMLElement, number>([
    [first, 100],
    [second, 80],
    [later, 40],
  ]);
  let scroll = 0;
  const height = (element: HTMLElement) =>
    Math.max(heights.get(element) ?? 0, Number.parseFloat(element.style.minHeight) || 0);
  const feedbackHeight = () => {
    const childHeight = feedback.firstElementChild ? 28 : 0;
    if (feedback.style.display === 'contents') {
      return childHeight ? childHeight + 12 : 0;
    }

    return Math.max(childHeight, Number.parseFloat(feedback.style.minHeight) || 0) + 12;
  };

  const prefix = () =>
    (feedback.compareDocumentPosition(model) & Node.DOCUMENT_POSITION_FOLLOWING
      ? feedbackHeight()
      : 0) +
    height(first) +
    height(second);
  const maximum = () => Math.max(0, 100 + prefix() + 100 + height(later) - 300);
  Object.defineProperties(viewport, {
    scrollTop: {
      get: () => scroll,
      set: (value: number) => {
        scroll = Math.max(0, Math.min(value, maximum()));
      },
    },
    scrollHeight: { get: () => maximum() + 300 },
    clientHeight: { value: 300 },
  });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    // A natural-layout read really clamps the range, just as a browser can before paint.
    scroll = Math.min(scroll, maximum());
    const y = this === model || this === effort ? 100 + prefix() - scroll : -scroll;
    const measured =
      this === feedback
        ? feedback.style.display === 'contents'
          ? 0
          : feedbackHeight() - 12
        : height(this);

    return {
      top: y,
      bottom: y + measured,
      left: 0,
      right: 400,
      x: 0,
      y,
      width: 400,
      height: measured,
      toJSON() {
        return {};
      },
    };
  });

  return { viewport, root, feedback, first, second, model, effort, later, heights };
}

it('holds real preceding losses while later feedback stays truthful and restores exact inline ownership', () => {
  const f = prepare();
  const baseline = f.model.getBoundingClientRect().top;
  const retained = retainPickerPrefix(f.root, f.model, f.viewport);
  f.heights.set(f.first, 20);
  f.heights.set(f.second, 20);
  const note = document.createElement('p');
  note.textContent = 'No access to account limits';
  f.feedback.append(note);
  f.root.append(f.feedback);
  retained.update();
  expect(f.model.getBoundingClientRect().top).toBe(baseline);
  expect(f.root.textContent).toBe('No access to account limits');
  expect(Number.parseFloat(f.first.style.minHeight)).toBeLessThanOrEqual(100);
  expect(Number.parseFloat(f.second.style.minHeight)).toBeLessThanOrEqual(80);
  expect(f.later.style.minHeight).toBe('');
  retained.retarget(f.effort);
  expect(f.model.getBoundingClientRect().top).toBe(baseline);
  retained.release();
  expect(f.first.style.minHeight).toBe('');
  expect(f.second.style.minHeight).toBe('8px');
  expect(f.second.style.getPropertyPriority('min-height')).toBe('important');
  expect(f.feedback.style.display).toBe('contents');
  expect(f.feedback.style.minHeight).toBe('');
});

it('preserves the current reader position through unpainted natural-range clamps and repeated receipts', () => {
  const f = prepare();
  const retained = retainPickerPrefix(f.root, f.model, f.viewport);
  f.viewport.scrollTop = 70;
  f.heights.set(f.first, 20);
  f.heights.set(f.second, 20);
  retained.update();
  expect(f.viewport.scrollTop).toBe(70);
  const target = f.model.getBoundingClientRect().top;
  retained.update();
  expect(f.viewport.scrollTop).toBe(70);
  expect(f.model.getBoundingClientRect().top).toBe(target);
  f.viewport.scrollTop = 40;
  retained.update();
  expect(f.viewport.scrollTop).toBe(40);
});

it('measures real growth and adds a newly preceding summary when radio focus moves to its configuration', () => {
  const f = prepare();
  const retained = retainPickerPrefix(f.root, f.second, f.viewport);
  retained.retarget(f.model);
  f.heights.set(f.second, 120);
  retained.update();
  const target = f.model.getBoundingClientRect().top;
  f.heights.set(f.second, 20);
  retained.update();
  expect(f.model.getBoundingClientRect().top).toBe(target);
  expect(f.second.style.minHeight).toBe('120px');
});
