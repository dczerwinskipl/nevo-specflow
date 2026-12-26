import type { ArtifactCredit } from '@nevo/specflow-contracts/sessions';

const plain = (text: string) => text.replace(/[\\`*_{}[\]<>#|~&!]/gu, String.raw`\$&`);

/** How the line of a file begins; every other line belongs to whoever wrote it. */
const LINE = /^- `([^`]+)`: /u;

const HINT = 'File, author, licence and page.';
const HEADING = '# Photographs of ';

const credited = (file: string, { author, licence, licencePage, source, page }: ArtifactCredit) =>
  `- \`${file}\`: ${plain(author)}, ${
    licencePage === undefined ? plain(licence) : `[${plain(licence)}](<${licencePage}>)`
  }, ${plain(source)}: <${page}>`;

/**
 * A `SOURCES.md` with the lines of the files that are gone taken out and those of new photographs
 * put in: the page does not have to say who made them, the project has to know it. Everything else in
 * the text stays as somebody wrote it. `undefined` when nothing is left to say.
 */
export function sourcesList(
  of: string,
  written: string | undefined,
  change: {
    readonly gone?: ReadonlySet<string>;
    readonly credits?: ReadonlyMap<string, ArtifactCredit>;
  },
): string | undefined {
  const { gone, credits = new Map<string, ArtifactCredit>() } = change;
  const lines = (written ?? `${HEADING}${plain(of)}\n\n${HINT}\n`).split(/\r?\n/u);
  const listed = new Set<string>();
  const kept = lines.filter((line) => {
    const file = LINE.exec(line)?.[1];
    if (file === undefined) {
      return true;
    }

    listed.add(file);

    return !gone?.has(file);
  });
  const added = [...credits]
    .filter(([file]) => !listed.has(file) || gone?.has(file))
    .map(([file, credit]) => credited(file, credit));
  const last = kept.findLastIndex((line) => LINE.test(line));
  if (added.length > 0 && last === -1) {
    while (kept.at(-1) === '') {
      kept.pop();
    }

    kept.push('', ...added, '');
  } else {
    kept.splice(last + 1, 0, ...added);
  }

  return kept.some((line) => line.trim() !== '' && line !== HINT && !line.startsWith(HEADING))
    ? kept.join(written?.includes('\r\n') ? '\r\n' : '\n')
    : undefined;
}
