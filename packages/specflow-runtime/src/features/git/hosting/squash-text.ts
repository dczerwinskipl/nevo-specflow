import { SQUASH_MESSAGE_MAX_BYTES } from '@nevo/specflow-contracts/specs';

import { plainLine, plainMessage } from './untrusted';

const TITLE_MAX = 300;
const NAME_MAX = 200;
const FENCE = /^ {0,3}(`{3,}|~{3,})/u;
const TRAILER = /^[a-z][a-z0-9-]*: \S/iu;
/** Where a comment was: a character `plainMessage` leaves nowhere. */
const REMOVED = '\u0000';
const CO_AUTHOR = /^co-authored-by:.*<([^<>]*)>\s*$/iu;

export interface CommitPerson {
  readonly name: string;
  readonly email: string;
}

/** The first line of a squash commit: the title of the change request with its number. */
export const squashTitle = ({ title, reference }: { title: string; reference: string }): string =>
  `${plainLine(title, TITLE_MAX)} (${reference})`;

/**
 * The rest of a squash commit: the description of the change request without its comments, and the
 * co-authors. A host adds nobody to a text it is given, so without these lines they would be lost.
 * `''`: the commit has only its title. A long description is cut so that the lines stay.
 */
export function squashBody({
  title,
  description,
  coAuthors,
}: {
  readonly title: string;
  readonly description: string;
  readonly coAuthors: readonly CommitPerson[];
}): string {
  const text = withoutComments(plainMessage(description)).trim();
  const last = text
    .slice(text.lastIndexOf('\n\n') + 1)
    .trim()
    .split('\n');
  const known = new Set(last.flatMap((line) => CO_AUTHOR.exec(line)?.[1]?.toLowerCase() ?? []));
  const lines: string[] = [];
  for (const { name, email } of coAuthors) {
    const address = plainMessage(email).replace(/[\s<>]/gu, '');
    if (address !== '' && !known.has(address.toLowerCase())) {
      known.add(address.toLowerCase());
      const shown = plainLine(name.replace(/[<>]/gu, ''), NAME_MAX);
      lines.push(`Co-authored-by: ${shown === '' ? address : shown} <${address}>`);
    }
  }

  if (lines.length === 0 || text === '') {
    return cut(text, room(title, '')) + lines.join('\n');
  }

  // Git reads only the last paragraph as trailers.
  const end = `${last.every((line) => TRAILER.test(line)) ? '\n' : '\n\n'}${lines.join('\n')}`;
  const shown = cut(text, room(title, end));

  return shown === text ? text + end : `${shown}\n\n${lines.join('\n')}`;
}

/** The bytes a description may have; one more line break when the lines get their own paragraph. */
const room = (title: string, end: string) =>
  SQUASH_MESSAGE_MAX_BYTES - Buffer.byteLength(`${title}\n\n\n${end}`);

function cut(text: string, bytes: number): string {
  if (Buffer.byteLength(text) <= bytes) {
    return text;
  }

  const mark = '…';
  const start = Buffer.from(text).subarray(0, Math.max(0, bytes - Buffer.byteLength(mark)));

  // The end of a character that was cut in half is left out.
  return new TextDecoder().decode(start, { stream: true }).trimEnd() + mark;
}

/** Without HTML comments, which are hints of a template. In code they are part of the text. */
function withoutComments(text: string): string {
  const lastEnd = text.lastIndexOf('-->');
  let marked = '';
  let at = 0;
  while (at < text.length) {
    if (text.startsWith('<!--', at) && at + 4 <= lastEnd) {
      marked += REMOVED;
      at = text.indexOf('-->', at + 4) + 3;
      continue;
    }

    const isLineStart = at === 0 || text[at - 1] === '\n';
    const end =
      (isLineStart ? endOfFence(text, at) : undefined) ??
      (text[at] === '`' ? endOfCode(text, at) : at + 1);
    marked += text.slice(at, end);
    at = end;
  }

  // A line that had only a comment goes, and so does one of the two blank ones around it.
  const lines: string[] = [];
  let isAfterRemoved = false;
  for (const line of marked.split('\n')) {
    const rest = line.replaceAll(REMOVED, '');
    const isBlank = rest.trim() === '';
    if (isBlank && rest !== line) {
      isAfterRemoved = true;
    } else if (!(isBlank && isAfterRemoved && (lines.at(-1) ?? '').trim() === '')) {
      lines.push(rest);
      isAfterRemoved = false;
    }
  }

  return lines.join('\n');
}

/** The end of the fenced block that starts in the line at `at`; without a last fence all is code. */
function endOfFence(text: string, at: number): number | undefined {
  const lineEnd = (from: number) => {
    const end = text.indexOf('\n', from);

    return end === -1 ? text.length : end + 1;
  };

  let next = lineEnd(at);
  const fence = FENCE.exec(text.slice(at, next))?.[1];
  if (fence === undefined) {
    return undefined;
  }

  while (next < text.length) {
    const end = lineEnd(next);
    const line = text.slice(next, end).trim();
    next = end;
    if (line.length >= fence.length && line === fence[0]!.repeat(line.length)) {
      break;
    }
  }

  return next;
}

/** The end of the code between backticks that starts at `at`, or of the backticks when it does not. */
function endOfCode(text: string, at: number): number {
  const runEnd = (from: number) => {
    let end = from;
    while (text[end] === '`') {
      end += 1;
    }

    return end;
  };

  const start = runEnd(at);
  for (let next = text.indexOf('`', start); next !== -1;) {
    const end = runEnd(next);
    if (end - next === start - at) {
      return text.slice(start, next).includes('\n\n') ? start : end;
    }

    next = text.indexOf('`', end);
  }

  return start;
}
