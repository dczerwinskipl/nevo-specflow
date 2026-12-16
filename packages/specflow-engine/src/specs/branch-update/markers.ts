/**
 * The conflict-marker scan of Continue (#264, ADR 0038 D6): a text file still holds a conflict when a
 * line starts with `<<<<<<<` or `>>>>>>>` (seven characters, then a space or the end of the line).
 * `=======` alone is not looked for: Markdown uses it as a heading underline. A file is binary when
 * its first 8000 bytes hold a NUL byte (Git's own test); a binary file has no markers to scan. Pure.
 */

const BINARY_PROBE_BYTES = 8000;
const MARKER = /^(?:<{7}|>{7})(?: |\t|\r?$)/mu;

export function isBinaryContent(bytes: Uint8Array): boolean {
  const end = Math.min(bytes.length, BINARY_PROBE_BYTES);
  for (let index = 0; index < end; index += 1) {
    if (bytes[index] === 0) {
      return true;
    }
  }

  return false;
}

/** Whether a text file still holds a conflict marker line. A binary file answers `false`. */
export function hasConflictMarkers(bytes: Uint8Array): boolean {
  if (isBinaryContent(bytes)) {
    return false;
  }

  return MARKER.test(Buffer.from(bytes).toString('utf8'));
}
