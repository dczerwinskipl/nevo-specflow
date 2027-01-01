import { gitRead } from '../branch-update';
import { SPECIFICATION_ROOT } from '../repository';

export const ACTIVE_FOLDER = SPECIFICATION_ROOT + '/active';
export const ARCHIVE_FOLDER = SPECIFICATION_ROOT + '/archive';

/** The Specifications with files in `folder` that `command`, one that prints paths with `-z`, lists. */
export const slugsIn = async (
  root: string,
  folder: string,
  command: readonly string[],
): Promise<ReadonlySet<string>> =>
  new Set(
    (await gitRead(root, [...command, '--', folder + '/']))
      .split('\0')
      .flatMap((path) => (path === '' ? [] : [path.slice(folder.length + 1).split('/')[0]!])),
  );

/** The ones that `commit` has there. */
export const slugsAt = (
  root: string,
  folder: string,
  commit: string,
): Promise<ReadonlySet<string>> =>
  slugsIn(root, folder, ['ls-tree', '-r', '--name-only', '-z', commit]);
