import type { ChangeRequestCheck } from '@nevo/specflow-contracts/specs';

type FailureNote = NonNullable<ChangeRequestCheck['notes']>[number];

const fileName = (path: string) => path.slice(path.lastIndexOf('/') + 1);

/**
 * Where the error is: `PullRequestList.test.tsx:84 · shows a merged pull request`. A test runner
 * often starts the title with the file; it is not repeated.
 */
export function placeOf({ path, line, title }: FailureNote): string {
  const file = path === undefined ? undefined : fileName(path);
  const [first, ...rest] = title?.split(' > ') ?? [];
  const name =
    file !== undefined && rest.length > 0 && first?.endsWith(file) ? rest.join(' > ') : title;

  return [file === undefined || line === undefined ? file : `${file}:${line}`, name]
    .filter(Boolean)
    .join(' · ');
}
