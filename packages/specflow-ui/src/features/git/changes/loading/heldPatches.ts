import { QueryObserver, type QueryClient } from '@tanstack/react-query';
import type { ChangedFile } from '../api';
import { patchQueryOptions } from '../queries';
import type { PatchReader } from './patchReader';

/**
 * Keeps the patches a list has asked for in the query cache while the list is open. Only the cards
 * near the viewport are mounted, and without a reader a query goes after five minutes: a diff
 * already read would be read again, and an uncommitted file's could answer that it changed since.
 */
export class HeldPatches {
  private readonly held = new Map<string, () => void>();

  constructor(
    private readonly client: QueryClient,
    private readonly reader: PatchReader,
  ) {}

  hold(file: ChangedFile, full: boolean): void {
    const key = `${full ? 'full' : 'batched'}:${file.path}`;
    if (this.held.has(key)) {
      return;
    }

    // Never reads (`enabled`) and tells nobody: it only counts as one who needs the patch.
    const observer = new QueryObserver(this.client, {
      ...patchQueryOptions(this.reader, file, full),
      enabled: false,
      notifyOnChangeProps: [],
    });
    this.held.set(
      key,
      observer.subscribe(() => undefined),
    );
  }

  release(): void {
    this.held.forEach((stop) => stop());
    this.held.clear();
  }
}
