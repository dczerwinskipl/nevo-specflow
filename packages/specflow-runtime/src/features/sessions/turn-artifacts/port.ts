import type { ArtifactVersion } from '@nevo/specflow-contracts/sessions';

export interface ArtifactContent {
  readonly artifact: ArtifactVersion;
  readonly data: Buffer;
  /** Whether the version has a style file (`html`). */
  readonly hasStyles: boolean;
  /** The byte the agent reads a long text from. */
  readonly offset: number;
}

/**
 * What a Turn may do with artifacts, in every work mode. It is not the agent broker (ADR 0026): it
 * has no environment value, no Engine operation and no input that names a destination, so a Turn that
 * only reads still has no write to the project. The inputs are the agent's own, checked behind this
 * port; a refusal is a `SessionError` whose message says what to do.
 */
export interface TurnArtifacts {
  publish(input: unknown): Promise<ArtifactVersion>;
  /** The artifacts of the Session and of its Specification, by their latest version. */
  list(): Promise<readonly ArtifactVersion[]>;
  read(input: unknown): Promise<ArtifactContent>;
}

/** The Turn the port is bound to, as the Runtime admitted it; never anything the agent says. */
export interface ArtifactTurn {
  readonly sessionId: string;
  readonly turnId: string;
  readonly invocationId: string;
  readonly modelId?: string;
  /** The Turn's checkout; without one nothing can be published from a file. */
  readonly workspace?: string;
  /** Aborted when the Turn ends: the port refuses everything from then on. */
  readonly ended: AbortSignal;
}

/** The port Sessions uses to give each Turn its artifacts; the artifacts feature implements it. */
export interface SessionArtifacts {
  forTurn(turn: ArtifactTurn): TurnArtifacts;
  /** Removes the content files no version names (Runtime start, after a Session is deleted). */
  sweep(): Promise<void>;
}
