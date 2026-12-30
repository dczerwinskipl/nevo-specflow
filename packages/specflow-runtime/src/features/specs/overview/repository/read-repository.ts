import type { ArchivedSpecRecord, CurrentSpecRecord } from './model';

interface SpecsSnapshot {
  readonly revision: string;
  /** No item has its `closing`, although there may be some. */
  readonly closingsUnreadable?: true;
}

export interface CurrentSpecsSnapshot extends SpecsSnapshot {
  readonly items: readonly CurrentSpecRecord[];
}

export interface ArchiveSpecsSnapshot extends SpecsSnapshot {
  readonly items: readonly ArchivedSpecRecord[];
}

export interface SpecsOverviewRepository {
  readCurrent(isVisibleSpec?: (specId: string) => boolean): Promise<CurrentSpecsSnapshot>;
  readArchive(isVisibleSpec?: (specId: string) => boolean): Promise<ArchiveSpecsSnapshot>;
}
