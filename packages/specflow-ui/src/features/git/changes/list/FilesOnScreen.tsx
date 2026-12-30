import { useEffect, useEffectEvent } from 'react';
import { useQueries } from '@tanstack/react-query';
import type { ChangedFile } from '../api';
import type { ShownFiles } from '../ChangesViewer';
import { patchNeed } from '../loading/patchNeed';
import type { PatchReader } from '../loading/patchReader';
import { patchQueryOptions } from '../queries';

const NO_READS: ReadonlySet<string> = new Set();

/**
 * Says whether the diffs of the list are there, for what the host shows after them. It reads nothing:
 * the cards do. A file without a diff (binary, only renamed, too large) says so in its place.
 */
export function FilesOnScreen({
  files,
  loaded = NO_READS,
  reader,
  onChange,
}: {
  readonly files: readonly ChangedFile[];
  readonly loaded?: ReadonlySet<string>;
  readonly reader: PatchReader;
  readonly onChange: (shown: ShownFiles) => void;
}) {
  const shown = useQueries({
    queries: files.flatMap((file) => {
      const need = patchNeed(file, loaded.has(file.path));

      return need === 'batch' || need === 'full'
        ? [{ ...patchQueryOptions(reader, file, need === 'full'), enabled: false }]
        : [];
    }),
    combine: (reads): ShownFiles =>
      reads.some(({ isError }) => isError)
        ? 'unread'
        : reads.every(({ data }) => data !== undefined)
          ? 'shown'
          : 'reading',
  });
  const say = useEffectEvent(onChange);
  // Of this reading of the list: the next one begins without its diffs.
  useEffect(() => {
    say(shown);

    return () => say('reading');
  }, [reader, shown]);

  return null;
}
