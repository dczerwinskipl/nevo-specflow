import type { Frame, Locator } from 'playwright-core';

import type { PageStep } from '../port';
import type { Content } from './page';
import { CLICKABLE, CLICKABLE_ELEMENTS, FIELD_ELEMENTS, FIELDS, namesOf } from './page-scripts';

const STEP_LIMIT_MS = 2_000;
const limit = { timeout: STEP_LIMIT_MS };

interface Failure {
  readonly reason: string;
  readonly found: readonly string[];
}

/** The roles a person acts on. A heading or a paragraph with the same words is none of them. */
const CONTROL_ROLES = [
  'button',
  'link',
  'tab',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'option',
  'checkbox',
  'radio',
  'switch',
  'combobox',
  'textbox',
  'searchbox',
  'spinbutton',
  'slider',
  'treeitem',
  'gridcell',
] as const;

/** Elements that one name may mean. The first of these groups that has any decides. */
interface Group {
  readonly places: Locator;
  /** Only text, so what of it takes a click has to be found out. */
  readonly text?: true;
}

const labelled = (frame: Frame, label: string, exact: boolean) =>
  frame.getByLabel(label, { exact }).and(frame.locator(FIELD_ELEMENTS));

const controls = (frame: Frame, name: string, exact: boolean) =>
  CONTROL_ROLES.map((role) => frame.getByRole(role, { name, exact })).reduce(
    (all, next) => all.or(next),
    labelled(frame, name, exact),
  );

/** What the script below uses of an element. */
interface PageElement {
  readonly innerText?: string;
  readonly parentElement: PageElement | null;
  readonly ownerDocument: {
    readonly defaultView: { getComputedStyle(element: PageElement): { cursor: string } };
  };
  contains(other: PageElement): boolean;
  closest(selector: string): PageElement | null;
}

interface Candidate {
  readonly locator: Locator;
  /** The text around it, which tells it from the others. */
  readonly place: string;
}

/** What of the group a step can act on, without an element around another one of the group. */
async function candidatesOf({ places, text }: Group): Promise<readonly Candidate[]> {
  const shown = places.filter({ visible: true });
  const found: unknown = await shown.evaluateAll(
    (all, clickable) => {
      const elements = all as unknown as readonly PageElement[];

      return elements.map((element) => {
        if (
          elements.some((other) => other !== element && element.contains(other)) ||
          (clickable !== undefined &&
            !element.closest(clickable) &&
            element.ownerDocument.defaultView.getComputedStyle(element).cursor !== 'pointer')
        ) {
          return null;
        }

        const own = (element.innerText ?? '').trim();
        let around = element.parentElement;
        while (around?.parentElement && (around.innerText ?? '').trim() === own) {
          around = around.parentElement;
        }

        return (around?.innerText ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
      });
    },
    text ? CLICKABLE_ELEMENTS : undefined,
  );

  return (Array.isArray(found) ? found : []).flatMap((place: unknown, index) =>
    typeof place === 'string' ? [{ locator: shown.nth(index), place }] : [],
  );
}

/** The one element that is meant, waiting a little for what an earlier step opens. */
async function find(
  content: Content,
  name: string,
  nth: number | undefined,
  groupsOf: (frame: Frame) => readonly Group[],
): Promise<Locator | Failure | undefined> {
  const until = performance.now() + STEP_LIMIT_MS;
  let tooFew: Failure | undefined;
  do {
    const candidates = await content.look(async (frame) => {
      for (const group of groupsOf(frame)) {
        const some = await candidatesOf(group);
        if (some.length > 0) {
          return some;
        }
      }

      return [];
    });
    const count = String(candidates.length);
    const meant = candidates.length === 1 && nth === undefined ? 1 : nth;
    if (meant === undefined && candidates.length > 1) {
      return {
        reason: `"${name}" is there ${count} times. Say which one with nth, the number in this list of what stands around each.`,
        found: namesOf(candidates.map(({ place }, index) => `${String(index + 1)}: ${place}`)),
      };
    }

    const target = meant === undefined ? undefined : candidates[meant - 1];
    if (target) {
      return target.locator;
    }

    tooFew =
      candidates.length > 0
        ? { reason: `"${name}" is there only ${count} times, so nth is too high.`, found: [] }
        : undefined;
    await new Promise((resolve) => setTimeout(resolve, 100));
  } while (performance.now() < until);

  return tooFew;
}

const offered = (content: Content, script: string) =>
  content.look(async (frame) => namesOf(await frame.evaluate(script)));

export async function click(
  content: Content,
  { click: name, nth }: Extract<PageStep, { click: string }>,
): Promise<Failure | undefined> {
  const target = await find(content, name, nth, (frame) => [
    { places: controls(frame, name, true) },
    { places: frame.getByText(name, { exact: true }), text: true },
    // As the picture shows it, for example in capitals of the style, or a part of a longer name.
    { places: controls(frame, name, false) },
    { places: frame.getByText(name), text: true },
  ]);
  if (target && 'reason' in target) {
    return target;
  }

  if (!target) {
    const said = await content.look((frame) =>
      frame.getByText(name).filter({ visible: true }).count(),
    );

    return {
      reason:
        said > 0
          ? `"${name}" is only a text here: no button, link or other control has this name. If a click on it should do something, make it a button.`
          : `Nothing visible says "${name}".`,
      found: await offered(content, CLICKABLE),
    };
  }

  try {
    await target.click(limit);
  } catch {
    return {
      reason: `"${name}" is there, but it cannot be clicked: it is disabled, moves, or something covers it.`,
      found: await offered(content, CLICKABLE),
    };
  }

  return undefined;
}

export async function fill(
  content: Content,
  { fill: label, value, nth }: Extract<PageStep, { fill: string }>,
): Promise<Failure | undefined> {
  const target = await find(content, label, nth, (frame) => [
    { places: labelled(frame, label, true) },
    { places: frame.getByPlaceholder(label, { exact: true }) },
    { places: labelled(frame, label, false) },
    { places: frame.getByPlaceholder(label) },
  ]);
  if (target && 'reason' in target) {
    return target;
  }

  if (!target) {
    return {
      reason: `No visible field has the label "${label}".`,
      found: await offered(content, FIELDS),
    };
  }

  try {
    if ((await target.evaluate(({ localName }: { localName: string }) => localName)) === 'select') {
      await target.selectOption(value, limit);
    } else {
      await target.fill(value, limit);
    }
  } catch {
    return {
      reason: `The field "${label}" is there, but it does not take "${value.slice(0, 60)}".`,
      found: await offered(content, FIELDS),
    };
  }

  return undefined;
}
