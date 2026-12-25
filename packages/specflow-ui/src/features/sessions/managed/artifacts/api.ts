import {
  sessionValidators,
  type SessionArtifactList,
  type SessionArtifactVersionRead,
} from '@nevo/specflow-contracts/sessions';
import type { createApiTransport } from '../../../../api';

/** Reads the artifacts one Session published or shows. */
export interface SessionArtifactsApi {
  list(sessionId: string, signal?: AbortSignal): Promise<SessionArtifactList>;
  version(
    sessionId: string,
    artifactId: string,
    version: number,
    signal?: AbortSignal,
  ): Promise<SessionArtifactVersionRead>;
  /** The address of an image's bytes. */
  contentUrl(sessionId: string, artifactId: string, version: number): string;
}

export function createSessionArtifactsApi(
  read: ReturnType<typeof createApiTransport>,
): SessionArtifactsApi {
  const listPath = (sessionId: string) =>
    `/api/sessions/${encodeURIComponent(sessionId)}/artifacts`;
  const versionPath = (sessionId: string, artifactId: string, version: number) =>
    `${listPath(sessionId)}/${encodeURIComponent(artifactId)}/versions/${String(version)}`;

  return {
    list: (sessionId, signal) =>
      read.get(listPath(sessionId), { signal, isValid: sessionValidators.artifacts }),
    version: (sessionId, artifactId, version, signal) =>
      read.get(versionPath(sessionId, artifactId, version), {
        signal,
        isValid: sessionValidators.artifactVersion,
      }),
    contentUrl: (sessionId, artifactId, version) =>
      `${versionPath(sessionId, artifactId, version)}/content`,
  };
}
