/**
 * A `specs` command line for a person to run. `projectRoot` is the `--project-root` this call was
 * given: without it the line would be about the project of the current folder.
 */
export function specsCommandLine(
  projectRoot: string | undefined,
  ...parts: (string | false | undefined)[]
): string {
  return [
    'nevo-specflow specs',
    ...parts,
    projectRoot !== undefined && '--project-root ' + quotedPath(projectRoot),
  ]
    .filter(Boolean)
    .join(' ');
}

export const resumeCommand = (operationId: string, projectRoot?: string) =>
  specsCommandLine(projectRoot, 'close-resume ' + operationId);

/** Quoted when it needs to be. With `/`, a Windows path reads the same in Git Bash. */
export function quotedPath(path: string, platform: NodeJS.Platform = process.platform): string {
  const text = platform === 'win32' ? path.replaceAll('\\', '/') : path;
  if (/^[\w.:/@+-]+$/u.test(text)) {
    return text;
  }

  return platform === 'win32' ? `"${text}"` : `'${text.replaceAll("'", `'\\''`)}'`;
}
