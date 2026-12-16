/**
 * A changed path as people find it: its file name, and the folder it is in relative to the
 * Specification's folder (or to the checkout, for a file outside it). Never the repeated
 * `specs/active/<slug>/` prefix.
 */
export function pathParts(
  path: string,
  directory: string | undefined,
): { readonly name: string; readonly folder?: string } {
  const relative =
    directory !== undefined && path.startsWith(directory + '/')
      ? path.slice(directory.length + 1)
      : path;
  const cut = relative.lastIndexOf('/');

  return cut < 0
    ? { name: relative }
    : { name: relative.slice(cut + 1), folder: relative.slice(0, cut) };
}
