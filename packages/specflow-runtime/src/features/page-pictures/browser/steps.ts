import type { ElementHandle, Frame, Locator } from 'playwright-core';

import type { PageStep } from '../port';
import type { Content } from './page';
import {
  CLICKABLE,
  CLICKABLE_ELEMENTS,
  FIELD_ELEMENTS,
  FIELDS,
  namesOf,
  oneLine,
} from './page-scripts';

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
  /** Not surely a control, so what of it takes a click has to be found out. */
  readonly text?: true;
  /** Found by a part of the name. */
  readonly part?: true;
}

const labelled = (frame: Frame, label: string, exact: boolean) =>
  frame.getByLabel(label, { exact }).and(frame.locator(FIELD_ELEMENTS));

const controls = (frame: Frame, name: string, exact: boolean) =>
  CONTROL_ROLES.map((role) => frame.getByRole(role, { name, exact })).reduce(
    (all, next) => all.or(next),
    labelled(frame, name, exact),
  );

/** What says so and has no role: the text itself, or an element that is only labelled with it. */
const said = (frame: Frame, name: string, exact: boolean) =>
  frame
    .getByText(name, { exact })
    .or(frame.getByLabel(name, { exact }).and(frame.locator(CLICKABLE_ELEMENTS)));

interface Box {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** What the scripts below use of an element. */
interface PageElement {
  readonly type?: string;
  readonly labels?: ArrayLike<PageElement> | null;
  readonly innerText?: string;
  readonly parentElement: PageElement | null;
  readonly ownerDocument: {
    readonly defaultView: { getComputedStyle(element: PageElement): { cursor: string } };
  };
  getBoundingClientRect(): Box;
  getClientRects(): ArrayLike<Box>;
  querySelector(selector: string): PageElement | null;
  contains(other: PageElement): boolean;
  closest(selector: string): PageElement | null;
  getAttribute(name: string): string | null;
}

interface Candidate {
  readonly locator: Locator;
  /** The text around it, which tells it from the others. */
  readonly place: string;
  /** Its own text or label. */
  readonly own: string;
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

        return [
          (around?.innerText ?? '').replace(/\s+/g, ' ').trim().slice(0, 60),
          own || (element.labels?.[0]?.innerText ?? element.getAttribute('aria-label') ?? ''),
        ];
      });
    },
    text ? CLICKABLE_ELEMENTS : undefined,
  );

  return (Array.isArray(found) ? found : []).flatMap((texts: unknown, index) =>
    Array.isArray(texts)
      ? [{ locator: shown.nth(index), place: oneLine(texts[0]), own: oneLine(texts[1]) }]
      : [],
  );
}

interface Found {
  readonly locator: Locator;
  /** Its text, when the name that was asked for is only a part of it. */
  readonly longer?: string;
}

/** The one element that is meant, waiting a little for what an earlier step opens. */
async function find(
  content: Content,
  name: string,
  nth: number | undefined,
  groupsOf: (frame: Frame) => readonly Group[],
): Promise<Found | Failure | undefined> {
  const until = performance.now() + STEP_LIMIT_MS;
  let tooFew: Failure | undefined;
  do {
    const { candidates, part } = await content.look(async (frame) => {
      for (const group of groupsOf(frame)) {
        const some = await candidatesOf(group);
        if (some.length > 0) {
          return { candidates: some, part: group.part };
        }
      }

      return { candidates: [], part: undefined };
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
      return {
        locator: target.locator,
        ...(part && target.own.toLowerCase() !== name.toLowerCase() ? { longer: target.own } : {}),
      };
    }

    tooFew =
      candidates.length > 0
        ? { reason: `"${name}" is there only ${count} times, so nth is too high.`, found: [] }
        : undefined;
    await new Promise((resolve) => setTimeout(resolve, 100));
  } while (performance.now() < until);

  return tooFew;
}

/**
 * Clicks as a person does. A checkbox or a radio with a look of its own keeps its real input under it or
 * out of sight, and what a person clicks is the label.
 */
async function press(target: Locator): Promise<void> {
  const label = (
    await target.evaluateHandle((element) => {
      const { type, labels } = element as unknown as PageElement;

      return (type === 'checkbox' || type === 'radio' ? labels?.[0] : undefined) ?? null;
    })
  ).asElement() as ElementHandle | null;
  if (label) {
    try {
      await target.click({ trial: true, timeout: 300 });
    } catch {
      // At its start, where the look of the box is, when a link in its text could take the click.
      const position = await label.evaluate((element) => {
        const target = element as unknown as PageElement;
        const line = target.querySelector('a,button')
          ? Array.from(target.getClientRects()).find((rect) => rect.width > 0)
          : undefined;
        const box = target.getBoundingClientRect();

        return (
          line && {
            x: line.left - box.left + Math.min(8, line.width / 2),
            y: line.top - box.top + line.height / 2,
          }
        );
      });
      await label.click({ ...limit, ...(position ? { position } : {}) });

      return;
    }
  }

  await target.click(limit);
}

const offered = (content: Content, script: string) =>
  content.look(async (frame) => namesOf(await frame.evaluate(script)));

export async function click(
  content: Content,
  { click: name, nth }: Extract<PageStep, { click: string }>,
): Promise<Failure | { readonly note: string } | undefined> {
  const target = await find(content, name, nth, (frame) => [
    { places: controls(frame, name, true) },
    { places: said(frame, name, true), text: true },
    // As the picture shows it, for example in capitals of the style, or a part of a longer name.
    { places: controls(frame, name, false), part: true },
    { places: said(frame, name, false), text: true, part: true },
  ]);
  if (target && 'reason' in target) {
    return target;
  }

  if (!target) {
    const texts = await content.look((frame) =>
      frame.getByText(name).filter({ visible: true }).count(),
    );

    return {
      reason:
        texts > 0
          ? `"${name}" is only a text here: no button, link or other control has this name. If a click on it should do something, make it a button.`
          : `Nothing visible says "${name}".`,
      found: await offered(content, CLICKABLE),
    };
  }

  try {
    await press(target.locator);
  } catch {
    return {
      reason: `"${name}" is there, but it cannot be clicked: it is disabled, moves, or something covers it.`,
      found: await offered(content, CLICKABLE),
    };
  }

  return target.longer
    ? { note: `clicked "${target.longer}": nothing is called exactly "${name}".` }
    : undefined;
}

export async function fill(
  content: Content,
  { fill: label, value, nth }: Extract<PageStep, { fill: string }>,
): Promise<Failure | undefined> {
  const target = await find(content, label, nth, (frame) => [
    { places: labelled(frame, label, true) },
    { places: frame.getByPlaceholder(label, { exact: true }) },
    { places: labelled(frame, label, false), part: true },
    { places: frame.getByPlaceholder(label), part: true },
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
    const field = target.locator;
    if ((await field.evaluate(({ localName }: { localName: string }) => localName)) === 'select') {
      await field.selectOption(value, limit);
    } else {
      await field.fill(value, limit);
    }
  } catch {
    return {
      reason: `The field "${label}" is there, but it does not take "${value.slice(0, 60)}".`,
      found: await offered(content, FIELDS),
    };
  }

  return undefined;
}
