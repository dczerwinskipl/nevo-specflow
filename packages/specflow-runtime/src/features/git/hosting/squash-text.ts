import { SQUASH_MESSAGE_MAX_BYTES } from '@nevo/specflow-contracts/specs';

import { plainLine, plainMessage } from './untrusted';

const TITLE_MAX = 300;
const NAME_MAX = 200;
/** The longest address mail can have. */
const EMAIL_MAX = 254;
/** Own trailers that are longer are a text like any other. */
const TRAILERS_MAX = 10_000;
/** What co-authors leave of a description, in bytes: without it a few words would be only "…". */
const DESCRIPTION_MIN = 1_000;
/** It can begin on the line of a list item: its text then goes on under the marker's end. */
const FENCE = /^( {0,3}(?:[-+*]|\d{1,9}[.)]) {1,4})? {0,3}(`{3,}(?=[^`]*$)|~{3,})/u;
const FENCE_END = /^ {0,3}(`+|~+)[ \t]*$/u;
const COMMENT = /^ {0,3}<!--/u;
const TRAILER = /^[a-z][a-z0-9-]*: \S/iu;
const CO_AUTHOR = /^co-authored-by:.*<([^<>]*)>\s*$/iu;

export interface CommitPerson {
  readonly name: string;
  readonly email: string;
}

/** What is counted for `SQUASH_MESSAGE_MAX_BYTES`, in a text SpecFlow makes and in one it is given. */
export const squashMessageBytes = (title: string, body: string): number =>
  Buffer.byteLength(`${title}\n\n${body}`);

/** The first line of a squash commit: the title of the change request with its number. */
export const squashTitle = ({ title, reference }: { title: string; reference: string }): string =>
  `${plainLine(title, TITLE_MAX)} (${reference})`;

/**
 * The rest of a squash commit: the description of the change request without its comments, and the
 * co-authors. A host adds nobody to a text it is given, so without these lines they would be lost.
 * `''`: the commit has only its title. A long description is cut before its trailers, and co-authors
 * there is no room for are left out: `SQUASH_MESSAGE_MAX_BYTES` is never passed.
 */
export function squashBody({
  title,
  description,
  coAuthors,
}: {
  readonly title: string;
  readonly description: string;
  readonly coAuthors: readonly CommitPerson[];
}): { readonly commitBody: string; readonly hasAllCoAuthors: boolean } {
  const text = withoutComments(plainMessage(description)).trim();
  // Git reads only the last paragraph as trailers, so the ones the description has go on there.
  const start = text.lastIndexOf('\n\n') + 1;
  const last = text.slice(start).trim();
  const hasTrailers =
    last.length <= TRAILERS_MAX && last.split('\n').every((line) => TRAILER.test(line));
  const trailers = hasTrailers ? last.split('\n') : [];
  const own = hasTrailers ? text.slice(0, start).trimEnd() : text;
  const known = new Set(trailers.flatMap((line) => CO_AUTHOR.exec(line)?.[1]?.toLowerCase() ?? []));
  // The trailers of the description always have room: `TRAILERS_MAX` is less than half of all.
  let room =
    SQUASH_MESSAGE_MAX_BYTES -
    squashMessageBytes(title, `\n\n${trailers.join('\n')}`) -
    Math.min(Buffer.byteLength(own), DESCRIPTION_MIN);
  let hasAllCoAuthors = true;
  for (const { name, email } of coAuthors) {
    const address = plainMessage(email).replace(/[\s<>]/gu, '');
    if (address !== '' && address.length <= EMAIL_MAX && !known.has(address.toLowerCase())) {
      known.add(address.toLowerCase());
      const shown = plainLine(name.replace(/[<>]/gu, ''), NAME_MAX);
      const line = `Co-authored-by: ${shown === '' ? address : shown} <${address}>`;
      room -= Buffer.byteLength(`\n${line}`);
      if (room < 0) {
        hasAllCoAuthors = false;
        break;
      }

      trailers.push(line);
    }
  }

  const end = trailers.join('\n');
  const kept = cut(own, SQUASH_MESSAGE_MAX_BYTES - squashMessageBytes(title, `\n\n${end}`));

  return {
    commitBody: [kept, end].filter((part) => part !== '').join('\n\n'),
    hasAllCoAuthors,
  };
}

/** `bytes` are at least the ones of `text` or of the mark. */
function cut(text: string, bytes: number): string {
  if (Buffer.byteLength(text) <= bytes) {
    return text;
  }

  const mark = '…';
  const start = Buffer.from(text).subarray(0, bytes - Buffer.byteLength(mark));

  // The end of a character that was cut in half is left out.
  return new TextDecoder().decode(start, { stream: true }).trimEnd() + mark;
}

/**
 * Without the HTML comments that begin a line, as the hints of a template do. Any other `<!--` can be
 * a text the host shows: in code, after a backslash, or in a line whose comment does not end.
 */
function withoutComments(text: string): string {
  const lines = text.split('\n');
  const lastEnd = lines.findLastIndex((line) => line.includes('-->'));
  const kept: string[] = [];
  let fence: { readonly marks: string; readonly indent: number } | undefined;
  let isAfterComment = false;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    // A line that begins before the text of the list item ends the item, and its fence with it.
    if (fence !== undefined && (line.trim() === '' || line.search(/[^ ]/u) >= fence.indent)) {
      const end = FENCE_END.exec(line.slice(fence.indent))?.[1];
      fence = end?.startsWith(fence.marks) ? undefined : fence;
      kept.push(line);
      continue;
    }

    const [, item = '', marks] = FENCE.exec(line) ?? [];
    fence = marks === undefined ? undefined : { marks, indent: item.length };
    // One that does not end would hide the rest of the description, which nobody means.
    if (index <= lastEnd && COMMENT.test(line)) {
      let last = index;
      while (last < lines.length && !lines[last]!.includes('-->')) {
        last += 1;
      }

      // The last end was of a comment before this one in the same line.
      if (last === lines.length) {
        kept.push(line);
        continue;
      }

      const rest = lines[last]!.slice(lines[last]!.indexOf('-->') + 3).trimStart();
      if (rest !== '') {
        // What stands after a comment is read as a line, which can begin with another one.
        lines[last] = rest;
        index = last - 1;
      } else {
        index = last;
        isAfterComment = true;
      }

      continue;
    }

    // Of the two blank lines around a comment one goes with it.
    if (!(isAfterComment && line.trim() === '' && (kept.at(-1) ?? '').trim() === '')) {
      kept.push(line);
      isAfterComment = false;
    }
  }

  return kept.join('\n');
}
