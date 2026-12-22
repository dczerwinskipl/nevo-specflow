/**
 * A type change's patch as one file section. Git writes a type change (a file that became a
 * symbolic link or a submodule, or back) as two sections of the same path: the old object's
 * deletion, then the new one's creation. The diff renderer reads one section per patch, so the two
 * become one hunk: every removed line, then every added line, numbered from the first line on each
 * side. Any other patch is returned as it is.
 */
export function typeChangeAsOneSection(patch: string): string {
  const sections = patch.split(/^(?=diff --git )/mu).filter((section) => section !== '');
  if (sections.length < 2) {
    return patch;
  }

  const lines = sections.map((section) => section.split('\n'));
  const named = (prefix: '--- ' | '+++ ') =>
    lines.flat().find((line) => line.startsWith(prefix) && line !== `${prefix}/dev/null`) ??
    `${prefix}/dev/null`;
  // The lines of each section's hunks, without their headers; a deletion's or a creation's lines
  // are all `-` or all `+`, with their "\ No newline at end of file" markers.
  const body = lines.flatMap((section) => {
    const start = section.findIndex((line) => line.startsWith('@@'));

    return start === -1
      ? []
      : section
          .slice(start)
          .filter((line) => line !== '' && !line.startsWith('@@') && !line.startsWith('diff '));
  });
  const removed = body.filter((line) => line.startsWith('-')).length;
  const added = body.filter((line) => line.startsWith('+')).length;

  return [
    lines[0]![0],
    named('--- '),
    named('+++ '),
    `@@ -${removed > 0 ? 1 : 0},${removed} +${added > 0 ? 1 : 0},${added} @@`,
    ...body,
    '',
  ].join('\n');
}
