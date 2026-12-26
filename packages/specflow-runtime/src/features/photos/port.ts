import type { ArtifactCredit, FetchImage } from '@nevo/specflow-contracts/sessions';

/** A photograph of a photo service, with everything an agent may know before it is fetched. */
export interface FoundPhoto {
  /** `pixabay:<number>` or `commons:<number>`: the only thing an agent sends back. */
  readonly id: string;
  /** One line that says what it shows. */
  readonly title: string;
  readonly width: number;
  readonly height: number;
  readonly credit: ArtifactCredit;
}

export type PhotoSearch = Required<Pick<FetchImage, 'query' | 'page'>> &
  Pick<FetchImage, 'orientation' | 'color'>;

export interface PhotosFound {
  readonly source: string;
  readonly photos: readonly FoundPhoto[];
  /** The numbered photographs in one picture; absent when it could not be drawn. */
  readonly sheet?: { readonly data: Buffer; readonly mediaType: 'image/png' | 'image/jpeg' };
  /** Whether a next page may have more. */
  readonly more: boolean;
  /** What the agent has to know of this search, such as a filter the service does not have. */
  readonly remarks: readonly string[];
  /** The environment variable that would hold the key of the better service; it has no value. */
  readonly missingKey?: string;
}

export interface FetchedPhoto extends FoundPhoto {
  /** `width` and `height` are those of `data`. */
  readonly data: Buffer;
  readonly mediaType: 'image/jpeg' | 'image/png';
}

/** Why there is no photograph, in words for the agent that asked. */
export class PhotoRefusal extends Error {
  override readonly name = 'PhotoRefusal';
}

/** Photographs from photo services. The Runtime alone talks to them; they get the query, no more. */
export interface Photos {
  /** Both reject with a {@link PhotoRefusal}; `signal` stops them. */
  search(asked: PhotoSearch, signal: AbortSignal): Promise<PhotosFound>;
  fetch(id: string, width: number, signal: AbortSignal): Promise<FetchedPhoto>;
}
