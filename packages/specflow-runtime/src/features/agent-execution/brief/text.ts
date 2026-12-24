import { createHash } from 'node:crypto';

/**
 * How the brief shows text that comes from files, definitions or people: fenced as untrusted, on one
 * line, or cut at a budget with the read that shows all of it. Nothing is cut without saying so.
 */

/** Longest inline text of a free-text field or list (characters); longer is cut and says so. */
export const BRIEF_TEXT_BUDGET = 4000;
const LINE_BUDGET = 200;

/**
 * How far past its budget a text may go before it is cut (characters): about what the cut's own
 * notice takes, so a tiny remainder never costs the agent another read.
 */
export const BRIEF_CUT_SLACK = 200;

/** Whether a text is cut at `budget` ({@link BRIEF_CUT_SLACK}). */
export const isCut = (text: string, budget: number): boolean =>
  text.length > budget + BRIEF_CUT_SLACK;

export const neutralise = (text: string): string =>
  text.replace(/<(\/?)untrusted/gi, '<$1 untrusted');
export const flat = (text: string): string => text.replace(/\s+/g, ' ').trim();
export const fence = (source: string, body: string): string =>
  `<untrusted source="${source}">\n${body}\n</untrusted>`;

/**
 * A free-text value in a labelled fence, cut at `budget` with its digest and the read (`full`)
 * that shows all of it.
 */
export function untrusted(
  source: string,
  text: string,
  full: string,
  budget = BRIEF_TEXT_BUDGET,
): string {
  if (!isCut(text, budget)) {
    return fence(source, neutralise(text));
  }

  const digest = createHash('sha256').update(text).digest('hex');

  return fence(
    source,
    `${neutralise(text.slice(0, budget))}\n[truncated at ${budget} of ${text.length} characters; sha256 ${digest}; read all of it with ${full}]`,
  );
}

/**
 * A list in a labelled fence: whole entries up to the budget, then how many are left out and the
 * read that lists them all. Never cut inside an entry. `hidden` counts entries the caller already
 * left out, so the count is exact.
 */
export function untrustedList(source: string, ...list: Parameters<typeof listLines>): string {
  return fence(source, listLines(...list).join('\n'));
}

/** The lines of {@link untrustedList}, for a list inside a fence that holds more. */
export function listLines(
  entries: readonly string[],
  /** The read that lists what is left out, or one built from how many entries are shown. */
  rest: string | ((shown: number) => string),
  hidden = 0,
  budget = BRIEF_TEXT_BUDGET,
): string[] {
  const shown: string[] = [];
  let size = 0;
  for (const entry of entries) {
    if (size + entry.length + 1 > budget) {
      break;
    }

    shown.push(entry);
    size += entry.length + 1;
  }

  const more = entries.length - shown.length + hidden;

  return [
    ...shown.map(neutralise),
    ...(more > 0
      ? [
          `- and ${String(more)} more, not shown here: ${typeof rest === 'string' ? rest : rest(shown.length)}`,
        ]
      : []),
  ];
}

/** A single-line value: whitespace collapsed, bounded, delimiter neutralised. */
export function oneLine(text: string): string {
  const flattened = flat(text);
  const bounded =
    flattened.length > LINE_BUDGET ? `${flattened.slice(0, LINE_BUDGET)}...` : flattened;

  return neutralise(bounded);
}

/**
 * A single-line value that carries meaning (an instruction, a reference, a path): bounded like
 * {@link oneLine}, but a cut says so, with the full length, a short sha256 of the whole value (so a
 * change after the cut still changes the line) and the read (`full`) that prints all of it.
 */
export function meaningfulLine(text: string, full: string): string {
  const flattened = flat(text);
  if (flattened.length <= LINE_BUDGET) {
    return neutralise(flattened);
  }

  const digest = createHash('sha256').update(text).digest('hex').slice(0, 12);

  return `${neutralise(flattened.slice(0, LINE_BUDGET))}... [cut at ${LINE_BUDGET} of ${flattened.length} characters, sha256 ${digest}; full text: ${full}]`;
}

/** Free text inside a fence, cut at `budget` with its length and the read that shows all of it. */
export function boundedText(text: string, budget: number, fullRead: string): string {
  return !isCut(text, budget)
    ? neutralise(text)
    : `${neutralise(text.slice(0, budget))}\n[cut at ${String(budget)} of ${String(text.length)} characters; read all of it with ${fullRead}]`;
}
