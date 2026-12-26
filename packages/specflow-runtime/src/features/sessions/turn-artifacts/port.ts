import type {
  ArtifactCredit,
  ArtifactFrameTheme,
  ArtifactVersion,
} from '@nevo/specflow-contracts/sessions';

export interface PublishedArtifact extends ArtifactVersion {
  /** The pictures the page refers to and does not get, each with the reason. */
  readonly missingPictures?: readonly string[];
}

/** What a search for photographs found. Nothing of it is an artifact yet. */
export interface PhotosOffered {
  /** The name of the photo service. */
  readonly source: string;
  /** In the order of their numbers in `sheet`, from 1. */
  readonly photos: readonly {
    readonly id: string;
    readonly title: string;
    readonly width: number;
    readonly height: number;
    readonly credit: ArtifactCredit;
  }[];
  /** All of them in one picture; absent when it could not be drawn. */
  readonly sheet?: { readonly data: Buffer; readonly mediaType: 'image/png' | 'image/jpeg' };
  readonly more: boolean;
  readonly remarks: readonly string[];
}

/** A photograph the Turn has as an image artifact now. */
export interface PublishedPhoto {
  readonly artifact: ArtifactVersion;
  readonly width: number;
  readonly height: number;
}

export interface ArtifactContent {
  readonly artifact: ArtifactVersion;
  readonly data: Buffer;
  /** Whether the version has a style file (`html`). */
  readonly hasStyles: boolean;
  /** The byte the agent reads a long text from. */
  readonly offset: number;
}

/** A look at a version as the user sees it. */
export interface ArtifactView {
  readonly artifact: ArtifactVersion;
  readonly width: number;
  /** The height of the page, also when the picture shows one window of it. */
  readonly height: number;
  readonly theme: ArtifactFrameTheme;
  /** The parts of the page that the pictures show, from 1, and how many it has. */
  readonly parts: { readonly from: number; readonly to: number; readonly of: number };
  /** What the pictures do not tell and how to see more, for the agent. */
  readonly report: string;
  readonly pictures: readonly {
    readonly data: Buffer;
    readonly mediaType: 'image/png' | 'image/jpeg';
  }[];
}

/**
 * What a Turn may do with artifacts, in every work mode. It is not the agent broker (ADR 0026): it
 * has no environment value, no Engine operation and no input that names a destination, so a Turn that
 * only reads still has no write to the project. The inputs are the agent's own, checked behind this
 * port; a refusal is a `SessionError` whose message says what to do.
 */
export interface TurnArtifacts {
  publish(input: unknown): Promise<PublishedArtifact>;
  /** The artifacts of the Session and of its Specification, by their latest version. */
  list(): Promise<readonly ArtifactVersion[]>;
  read(input: unknown): Promise<ArtifactContent>;
  /** Draws a version outside the application; it writes nothing. `cancelled` ends it early. */
  view(input: unknown, cancelled?: AbortSignal): Promise<ArtifactView>;
  /** Searches photo services, or publishes one photograph. Absent when the Turn may not use the web. */
  fetchImage?(input: unknown, cancelled?: AbortSignal): Promise<PhotosOffered | PublishedPhoto>;
}

/** The Turn the port is bound to, as the Runtime admitted it; never anything the agent says. */
export interface ArtifactTurn {
  readonly sessionId: string;
  readonly turnId: string;
  readonly invocationId: string;
  readonly modelId?: string;
  /** The Turn's checkout; without one nothing can be published from a file. */
  readonly workspace?: string;
  /** Whether the Turn may use the web (`Invocation.webAllowed`). Absent: it may. Without it, no photographs. */
  readonly webAllowed?: boolean;
  /** Aborted when the Turn ends: the port refuses everything from then on. */
  readonly ended: AbortSignal;
}

/** The port Sessions uses to give each Turn its artifacts; the artifacts feature implements it. */
export interface SessionArtifacts {
  forTurn(turn: ArtifactTurn): TurnArtifacts;
  /** Removes the content files no version names (Runtime start, after a Session is deleted). */
  sweep(): Promise<void>;
}
