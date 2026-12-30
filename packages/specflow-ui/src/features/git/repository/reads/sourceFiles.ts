import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppServices } from '../../../../app/useAppServices';
import { filteredManifest, readSourceManifest } from '../../changes/api';
import { compareTreeOrder } from '../../changes/list/listModel';
import { commitChangesKeys, retryOnceOnServerFailure } from '../../changes/queries';
import { sourceRevision, type ChangesSource } from '../../changes/source';
import type { PageFile } from '../model/model';

/** In the order of the changes beside them, which put the records of SpecFlow last. */
export function inTreeOrder(files: readonly PageFile[]): readonly PageFile[] {
  const isRecord = (file: PageFile) => Number(file.kind === 'specflow-record');

  return [...files].sort(
    (one, other) => isRecord(one) - isRecord(other) || compareTreeOrder(one.path, other.path),
  );
}

/**
 * The files of a source, without their content: what the Changes viewer reads first, shared with it.
 * `undefined`: nothing is asked for, or the files are being read.
 */
export function useSourceFiles(specId: string, source: ChangesSource | undefined) {
  const { commitChangesApi } = useAppServices();
  const read = useQuery({
    queryKey: commitChangesKeys.manifest(specId, source ? sourceRevision(source) : ''),
    queryFn: ({ signal }) => readSourceManifest(commitChangesApi, source!, signal),
    enabled: source !== undefined,
    staleTime: source?.kind === 'worktree' ? 0 : Infinity,
    retry: retryOnceOnServerFailure,
  });
  const manifest = source && read.data;
  const paths = source?.paths;
  const { files, totals } = useMemo(() => {
    const shown = manifest && filteredManifest(manifest, paths);

    return { files: shown && inTreeOrder(shown.files), totals: shown?.totals };
  }, [manifest, paths]);

  return {
    files,
    totals,
    isFailed: source !== undefined && read.isError,
    readAgain: () => void read.refetch(),
  };
}
