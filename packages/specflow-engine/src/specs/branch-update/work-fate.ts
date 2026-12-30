/**
 * What became of merged work on the integration branch (ADR 0048, decision 21), for a branch that is
 * only compared. Update branch asks another question, whether something of the work would get lost, and
 * decides it in `merged-changes.ts`.
 *
 * Decided by the lines of each file, through every commit of the integration branch since the merge:
 * whether the branch had learned of the merge makes no difference, and a revert that something else was
 * written over later is still seen.
 */
import { randomUUID } from 'node:crypto';

import { executeGit, PATH_LIST_MAX_OUTPUT_BYTES } from '../../git/process';
import { GitCapabilityError } from '../../git/errors';

export interface MergedWork {
  /** The work is `start`..`last`. */
  readonly start: string;
  readonly last: string;
  /** The last commit of the merge before it that `last` has: what that one brought is not its work. */
  readonly previous: string | undefined;
  /** The commit of the integration branch's own line that brought it. */
  readonly landed: string;
}

export interface WorkFate {
  /** Every name of the files of the work that are not the same on both branches. */
  readonly names: ReadonlySet<string>;
  /** Nothing of the work in it is left on the integration branch, and the branch has it. */
  readonly gone: ReadonlySet<string>;
  /** A part of the work in it was changed or removed there, and the branch has that part. */
  readonly changed: ReadonlySet<string>;
}

/** A larger file is compared as a whole. */
const TEXT_MAX_BYTES = 1024 * 1024;
/** Where only two versions of a file are read: a generated file that every branch changes can be large. */
const OWN_TEXT_MAX_BYTES = 16 * 1024 * 1024;

interface Rename {
  readonly from: string;
  readonly to: string;
}

/** `mode id` of a file; `undefined`: there is none. */
type Entry = string | undefined;
type Tree = ReadonlyMap<string, string>;

export async function readWorkFate(
  root: string,
  { head, tip }: { readonly head: string; readonly tip: string },
  { start, last, previous, landed }: MergedWork,
  isRecord: (path: string) => boolean,
): Promise<WorkFate> {
  const [atStart, atLast, atLanded, atHead, atTip, atPrevious] = await Promise.all(
    [start, last, landed, head, tip, ...(previous === undefined ? [] : [previous])].map((commit) =>
      treeOf(root, commit),
    ),
  );
  const paths = [...new Set([...atStart!.keys(), ...atLast!.keys()])].filter(
    (path) =>
      !isRecord(path) &&
      atStart!.get(path) !== atLast!.get(path) &&
      (atPrevious === undefined || atPrevious.get(path) !== atLast!.get(path)),
  );
  const gone = new Set<string>();
  const changed = new Set<string>();
  // It can have got another name before the merge brought the work, too.
  const namesOf = laterNames(await renamesSince(root, start, tip));
  const isSame = (path: string) =>
    namesOf(path).every((name) => atHead!.get(name) === atTip!.get(name));
  const differs = paths.filter((path) => !isSame(path));
  if (differs.length === 0) {
    return { names: new Set(), gone, changed };
  }

  const entries = differs.map((path) => {
    const names = namesOf(path);
    const under = (tree: Tree) => names.map((name) => tree.get(name));

    return {
      path,
      names,
      start: [atStart!.get(path)],
      previous: atPrevious && [atPrevious.get(path)],
      last: [atLast!.get(path)],
      landed: under(atLanded!),
      head: under(atHead!),
      tip: under(atTip!),
    };
  });
  const textOf = await readTexts(
    root,
    entries.flatMap((entry) => [
      ...entry.start,
      ...(entry.previous ?? []),
      ...entry.last,
      ...entry.landed,
      ...entry.head,
      ...entry.tip,
    ]),
  );
  const open = entries
    .map((entry) => new FileWork(entry, textOf))
    .filter(({ isAtHead }) => isAtHead);

  if (open.length > 0) {
    await followHistory(root, landed, tip, open);
  }

  for (const file of open) {
    if (file.isGone) {
      gone.add(file.nameAtHead);
    } else if (file.isMissing) {
      changed.add(file.nameAtHead);
    }
  }

  return { names: new Set(differs.flatMap(namesOf)), gone, changed };
}

/**
 * Whether commits of `ranges` wrote something in one of `paths` that `head` still has and `tip` does
 * not, in a file with none of the names `known`. `since`: a commit of the integration branch before all of them, from
 * which a file can have got one of `paths` as its new name. Of a merge commit only what it changed itself
 * counts. What cannot be compared by lines counts.
 */
export async function hasOwnWorkMissing(
  root: string,
  { head, tip, since }: { readonly head: string; readonly tip: string; readonly since: string },
  ranges: readonly { readonly from: string; readonly to: string }[],
  paths: ReadonlySet<string>,
  known: ReadonlySet<string>,
): Promise<boolean> {
  const renames = await renamesSince(root, since, tip);
  const namesOf = laterNames(renames);
  const asked = new Set(paths);
  for (const { from, to } of renames.toReversed()) {
    if (asked.has(to)) {
      asked.add(from);
    }
  }

  const own = await changesIn(root, ranges, [...asked], ['-c']);
  const [atHead, atTip] = await Promise.all([treeOf(root, head), treeOf(root, tip)]);
  const under = (tree: Tree, path: string) => namesOf(path).map((name) => tree.get(name));
  const textOf = await readTexts(
    root,
    [...own.keys()].flatMap((path) => [...under(atHead, path), ...under(atTip, path)]),
    OWN_TEXT_MAX_BYTES,
  );
  const linesOf = (path: string) =>
    [linesIn(under(atHead, path), textOf), linesIn(under(atTip, path), textOf)] as const;
  const isText = (path: string) => linesOf(path).every((lines) => lines !== undefined);
  // Generated files are often marked `-diff`, and Git then shows no lines of them.
  const marked = [...own]
    .filter(([path, changes]) => isText(path) && changes.some(({ isOpaque }) => isOpaque))
    .map(([path]) => path);
  for (const [path, changes] of await changesIn(root, ranges, marked, ['-c', '--text'])) {
    own.set(path, changes);
  }

  return [...own].some(([path, changes]) => {
    if (namesOf(path).some((name) => known.has(name))) {
      return false;
    }

    const [here, there] = linesOf(path);
    const hunks = changes.flatMap((change) => change.hunks);

    return (
      here === undefined ||
      there === undefined ||
      hunks.every(({ added, removed }) => added.length + removed.length === 0) ||
      hunks.some(
        ({ added, removed }) =>
          added.some((line) => here.has(line) && !there.has(line)) ||
          removed.some((line) => !here.has(line) && there.has(line)),
      )
    );
  });
}

/** What the commits of `ranges` changed in each of `paths`. */
async function changesIn(
  root: string,
  ranges: readonly { readonly from: string; readonly to: string }[],
  paths: readonly string[],
  options: readonly string[],
): Promise<Map<string, readonly FileChange[]>> {
  const found = new Map<string, readonly FileChange[]>();
  for (const range of paths.length === 0 ? [] : ranges) {
    for (const change of (await patchesOf(root, options, range, paths)).flat()) {
      found.set(change.name, [...(found.get(change.name) ?? []), change]);
    }
  }

  return found;
}

interface FileEntries {
  readonly path: string;
  /** The path, and the names it got on the integration branch since. */
  readonly names: readonly string[];
  readonly start: readonly Entry[];
  readonly previous: readonly Entry[] | undefined;
  readonly last: readonly Entry[];
  readonly landed: readonly Entry[];
  readonly head: readonly Entry[];
  readonly tip: readonly Entry[];
}

/** `undefined`: it cannot be compared by lines. */
type TextOf = (entry: Entry) => string | undefined;

interface Hunk {
  readonly added: readonly string[];
  readonly removed: readonly string[];
}

/** One change of a file by a commit of the integration branch. */
interface FileChange {
  readonly name: string;
  readonly entry: Entry;
  readonly hunks: readonly Hunk[];
  /** Git gives no lines. */
  readonly isOpaque: boolean;
}

/** The work in one file, followed through the commits of the integration branch. */
class FileWork {
  readonly names: readonly string[];
  readonly nameAtHead: string;
  /** The branch has something of the work. */
  readonly isAtHead: boolean;
  /** The branch has something of the work that the tip does not have. */
  readonly isMissing: boolean;
  /** The lines only the work brought, and the ones it removed completely. */
  readonly #added: ReadonlySet<string>;
  readonly #removed: ReadonlySet<string>;
  /** Lines that were written in the place of added ones: the work was changed there, not removed. */
  readonly #successors = new Set<string>();
  /** How often each of all these lines is in the file, as far as it can be the work's. */
  readonly #counts = new Map<string, number>();
  /** How often the work has a line: one more is an equal line that somebody else wrote. */
  readonly #most = new Map<string, number>();
  readonly #before: readonly Entry[];
  readonly #after: Entry;
  readonly #present = new Map<string, string>();
  #isByLines: boolean;
  #isGone = false;

  constructor(entries: FileEntries, textOf: TextOf) {
    const { path, names, start, previous, last, landed, head, tip } = entries;
    this.names = names;
    this.nameAtHead = names.find((_, index) => head[index] !== undefined) ?? path;
    this.#before = [...start, ...(previous ?? [])];
    this.#after = last[0];
    const linesOf = (all: readonly Entry[]) => linesIn(all, textOf);
    const sets = [start, previous ?? start, last, landed, head, tip].map(linesOf);
    const [before, earlier, after, atLanded, atHead, atTip] = sets;
    this.#added = new Set(
      [...(after?.keys() ?? [])].filter((line) => !before?.has(line) && !earlier?.has(line)),
    );
    this.#removed = new Set(
      [...(before?.keys() ?? [])].filter((line) => earlier?.has(line) && !after?.has(line)),
    );
    this.#isByLines =
      sets.every((lines) => lines !== undefined) && this.#added.size + this.#removed.size > 0;
    this.isAtHead = this.#isByLines
      ? [...this.#added].some((line) => atHead!.has(line)) ||
        [...this.#removed].some((line) => !atHead!.has(line))
      : head.includes(this.#after);
    this.isMissing = this.#isByLines
      ? [...this.#added].some((line) => atHead!.has(line) && !atTip!.has(line)) ||
        [...this.#removed].some((line) => !atHead!.has(line) && atTip!.has(line))
      : head.includes(this.#after) && !tip.includes(this.#after);
    for (const [index, name] of names.entries()) {
      const entry = landed[index];
      if (entry !== undefined) {
        this.#present.set(name, entry);
      }
    }

    for (const line of this.#added) {
      this.#most.set(line, after!.get(line)!);
    }

    for (const line of [...this.#added, ...this.#removed]) {
      this.#counts.set(line, this.#capped(line, atLanded?.get(line) ?? 0));
    }

    this.#look(false);
  }

  get isGone(): boolean {
    return this.#isGone;
  }

  /** Takes the changes of one commit to the names of the file. */
  follow(changes: readonly FileChange[]): void {
    let isRemovedAgain = false;
    for (const { name, entry, hunks, isOpaque } of changes) {
      if (entry === undefined) {
        this.#present.delete(name);
      } else {
        this.#present.set(name, entry);
      }

      if (isOpaque) {
        this.#isByLines = false;
      }

      for (const { added, removed } of hunks) {
        const isOther = (line: string) => !this.#added.has(line) && !this.#removed.has(line);
        const others = added.filter(isOther);
        if (removed.some((line) => this.#added.has(line) || this.#successors.has(line))) {
          for (const line of others) {
            this.#successors.add(line);
            this.#most.set(line, (this.#most.get(line) ?? 0) + 1);
          }
        }

        isRemovedAgain ||= others.length === 0 && removed.some((line) => this.#removed.has(line));
      }
    }

    const lines = changes.flatMap(({ hunks }) => hunks);
    this.#count(
      lines.flatMap(({ added }) => added),
      lines.flatMap(({ removed }) => removed),
    );
    this.#look(isRemovedAgain);
  }

  /** The lines of one commit together: one that it only moved is still there. */
  #count(added: readonly string[], removed: readonly string[]): void {
    const changed = new Map<string, number>();
    for (const [lines, by] of [
      [added, 1],
      [removed, -1],
    ] as const) {
      for (const line of lines) {
        changed.set(line, (changed.get(line) ?? 0) + by);
      }
    }

    for (const [line, by] of changed) {
      if (this.#counts.has(line) || this.#successors.has(line)) {
        this.#counts.set(line, this.#capped(line, (this.#counts.get(line) ?? 0) + by));
      }
    }
  }

  #capped(line: string, count: number): number {
    return Math.max(0, Math.min(count, this.#most.get(line) ?? count));
  }

  #look(isRemovedAgain: boolean): void {
    const has = (line: string) => (this.#counts.get(line) ?? 0) > 0;
    const present = [...this.#present.values()];
    const isAsBefore = this.#before.some((before) =>
      before === undefined ? present.length === 0 : present.includes(before),
    );
    const isUndone =
      this.#isByLines &&
      ![...this.#added, ...this.#successors].some(has) &&
      [...this.#removed].every(has);
    if (isAsBefore || isUndone) {
      this.#isGone = true;
      for (const line of this.#successors) {
        this.#most.delete(line);
        this.#counts.delete(line);
      }

      this.#successors.clear();
    } else if (this.#isGone) {
      const back = [...this.#added].filter(has).length;
      // A single line can be there by chance.
      const isBack = this.#added.size > 0 ? back * 2 >= this.#added.size : isRemovedAgain;
      this.#isGone = !(present.includes(this.#after!) || (this.#isByLines && isBack));
    }
  }
}

/** The lines of all the files with how often each is there; `undefined`: one cannot be read as text. */
function linesIn(
  entries: readonly Entry[],
  textOf: TextOf,
): ReadonlyMap<string, number> | undefined {
  const lines = new Map<string, number>();
  for (const entry of entries) {
    if (entry !== undefined) {
      const text = textOf(entry);
      if (text === undefined) {
        return undefined;
      }

      for (const line of wordsOf(text.split('\n'))) {
        lines.set(line, (lines.get(line) ?? 0) + 1);
      }
    }
  }

  return lines;
}

/** The lines with a letter or digit, without their indentation and line endings. */
const wordsOf = (lines: readonly string[]): readonly string[] =>
  lines.map((line) => line.trim()).filter((line) => /[\p{L}\p{N}]/u.test(line));

async function read(root: string, args: readonly string[], stdin?: string): Promise<string> {
  const result = await executeGit(root, args, {
    maxOutputBytes: PATH_LIST_MAX_OUTPUT_BYTES,
    timeoutMs: 60_000,
    ...(stdin !== undefined ? { stdin } : {}),
  });
  if (result.exitCode !== 0) {
    throw new GitCapabilityError(
      'GIT_OPERATION_FAILED',
      `git ${args.join(' ').slice(0, 100)} failed: ${result.stderr.trim().slice(0, 300)}`,
    );
  }

  return result.stdout;
}

async function treeOf(root: string, commit: string): Promise<Tree> {
  const listed = await read(root, ['ls-tree', '-r', '-z', '--full-tree', commit]);

  return new Map(
    listed
      .split('\0')
      .filter(Boolean)
      .map((line) => {
        const [mode, , id] = line.slice(0, line.indexOf('\t')).split(' ');

        return [line.slice(line.indexOf('\t') + 1), `${mode!} ${id!}`];
      }),
  );
}

/** The new names files got on the integration branch, oldest first. */
async function renamesSince(root: string, from: string, tip: string): Promise<readonly Rename[]> {
  const renames = ['-M', '--diff-filter=R', '--name-status', '-z', '--format='];
  const listed = await read(root, [
    'log',
    '--first-parent',
    '-m',
    '--reverse',
    '--no-show-signature',
    ...renames,
    `${from}..${tip}`,
  ]);
  const fields = listed.split('\0').filter(Boolean);
  const found: Rename[] = [];
  for (let index = 0; index + 2 < fields.length; index += 3) {
    found.push({ from: fields[index + 1]!, to: fields[index + 2]! });
  }

  return found;
}

/** The names a file got since, itself first. */
const laterNames =
  (renames: readonly Rename[]) =>
  (path: string): readonly string[] => {
    const names = [path];
    for (const { from, to } of renames) {
      if (names.includes(from) && !names.includes(to)) {
        names.push(to);
      }
    }

    return names;
  };

/** The contents of files, in two processes for all of them. */
async function readTexts(
  root: string,
  entries: readonly Entry[],
  maxBytes = TEXT_MAX_BYTES,
): Promise<TextOf> {
  const ids = [
    ...new Set(
      entries
        .filter((entry) => entry?.startsWith('100') === true || entry?.startsWith('120') === true)
        .map((entry) => entry!.split(' ')[1]!),
    ),
  ];
  const sizes = await read(
    root,
    ['cat-file', '--batch-check=%(objectname) %(objectsize)'],
    ids.map((id) => `${id}\n`).join(''),
  );
  const small = sizes
    .split('\n')
    .map((line) => line.split(' '))
    .filter(([, size]) => Number(size) <= maxBytes)
    .map(([id]) => id!);
  // A name no object has, asked for after each file, ends its content: by its size it could not be
  // found any more once it is decoded.
  const end = `end-${randomUUID()}`;
  const contents = await read(
    root,
    ['cat-file', '--batch'],
    small.map((id) => `${id}\n${end}\n`).join(''),
  );
  const texts = new Map(
    contents
      .split(`\n${end} missing\n`)
      .slice(0, small.length)
      .map((text, index) => [small[index]!, text.slice(text.indexOf('\n') + 1)]),
  );

  return (entry) => {
    const text = texts.get(entry!.split(' ')[1]!);

    return text === undefined || text.includes('\0') ? undefined : text;
  };
}

/** Shows `files` every commit of the integration branch after `landed` that changed one of them. */
async function followHistory(
  root: string,
  landed: string,
  tip: string,
  files: readonly FileWork[],
): Promise<void> {
  const byName = new Map<string, FileWork[]>();
  for (const file of files) {
    for (const name of file.names) {
      byName.set(name, [...(byName.get(name) ?? []), file]);
    }
  }

  const range = { from: landed, to: tip };
  for (const changes of await patchesOf(root, ['--first-parent', '-m'], range, [
    ...byName.keys(),
  ])) {
    for (const file of files) {
      const own = changes.filter(({ name }) => file.names.includes(name));
      if (own.length > 0) {
        file.follow(own);
      }
    }
  }
}

/** What each commit after `from` up to `to` changed in `paths`, oldest first. */
async function patchesOf(
  root: string,
  options: readonly string[],
  { from, to }: { readonly from: string; readonly to: string },
  paths: readonly string[],
): Promise<readonly (readonly FileChange[])[]> {
  if (paths.some((path) => path.includes('\n'))) {
    throw new GitCapabilityError('GIT_OPERATION_FAILED', 'Git takes no such path from its input.');
  }

  const start = `commit-${randomUUID()} `;
  // The paths by stdin: a large change request has more of them than a command line takes.
  const listed = await read(
    root,
    [
      '-c',
      'core.quotePath=false',
      'log',
      ...options,
      '--reverse',
      // Else Git leaves out a side whose files are the same as the merge got from the other one.
      '--full-history',
      '--no-show-signature',
      '--no-follow',
      '--no-renames',
      '--no-ext-diff',
      '--no-textconv',
      '--no-color',
      '--inter-hunk-context=0',
      '--ignore-submodules=none',
      '--submodule=short',
      '--raw',
      '--no-abbrev',
      '-z',
      '-p',
      '-U0',
      `--format=tformat:${start}`,
      '--stdin',
    ],
    [to, `^${from}`, '--', ...paths.map((path) => `:(top,literal)${path}`), ''].join('\n'),
  );

  return listed.split(start).slice(1).map(changesOf);
}

const NOTHING = /^0+$/u;

/**
 * `:mode mode id id status NUL path NUL` for each file, and then their patches in the same order. Of a
 * merge that is shown against all its parents, `::` and a mode and id of each of them.
 */
function changesOf(commit: string): readonly FileChange[] {
  const patchesAt = commit.search(/(?<=^|\0|\n)diff --(?:git|combined) /u);
  const fields = (patchesAt < 0 ? commit : commit.slice(0, patchesAt)).split('\0');
  const patches =
    patchesAt < 0 ? [] : commit.slice(patchesAt).split(/(?<=\n)(?=diff --(?:git|combined) )/u);
  const changes: FileChange[] = [];
  let next = 0;
  for (const [index, field] of fields.entries()) {
    const entry = /^\n?(:+)(?:\d+ )+(\d+) (?:[0-9a-f]+ )+([0-9a-f]+) ([A-Z]+)/u.exec(field);
    if (entry !== null) {
      const [, { length: parents }, mode, id, status] = entry as unknown as readonly [
        string,
        string,
        string,
        string,
        string,
      ];
      // Another type of file, such as a link, is a deletion and a new file for Git.
      const count = status === 'T' ? 2 : 1;
      const patch = patches.slice(next, next + count).join('');
      next += count;
      changes.push({
        name: fields[index + 1]!,
        entry: NOTHING.test(mode) ? undefined : `${mode} ${id}`,
        hunks: hunksOf(patch, parents),
        isOpaque: /^(?:Binary files .* differ|GIT binary patch)$/mu.test(patch.split('\n@@')[0]!),
      });
    }
  }

  return changes;
}

/** Of a merge with several `parents`, the lines that are new or gone against all of them. */
const hunksOf = (patch: string, parents: number): readonly Hunk[] =>
  patch
    .split(/(?<=\n)@@+ [^\n]*(?:\n|$)/u)
    .slice(1)
    .map((hunk) => {
      const lines = hunk.split('\n');
      const of = (sign: string) =>
        wordsOf(
          lines
            .filter((line) => line.startsWith(sign.repeat(parents)))
            .map((line) => line.slice(parents)),
        );

      return { added: of('+'), removed: of('-') };
    });
