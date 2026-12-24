import { sha256Hex } from '../../hash';
import { RUN_RECORD_GUARD_BYTES } from '../limits';
import { checkedText, corrupt, parseYaml, refuseNewerVersion, yamlOf } from './record-text';

/**
 * The text of an agent profile an attempt of the run worked with, stored once per content in the
 * run's history folder (`<sha256>.profile.yaml`, `{version, text}`, ADR 0041): attempts name it by its digest
 * (`AgentAttemptConfiguration.profile`), so the text stays readable after the file in the repository
 * changed, without a copy in every attempt. Stored only when the text was committed already
 * (`configurationOf`). Created only. Nothing is executed with it: a missing one leaves the run as it is.
 */
export interface RunProfile {
  /** sha256 (hex) of `text`. */
  readonly sha256: string;
  /** The profile with LF line ends, so one content has one digest in every checkout. */
  readonly text: string;
}

const RUN_PROFILE_VERSION = 1;
const WHAT = 'agent profile of a run';
const PROFILE_FILE = /^([0-9a-f]{64})\.profile\.yaml$/u;

export function runProfileOf(content: string): RunProfile {
  const text = content.replaceAll('\r\n', '\n');

  return { sha256: sha256Hex(text), text };
}

export const runProfileFileName = (sha256: string): string => `${sha256}.profile.yaml`;

export const isRunProfileFile = (name: string): boolean => PROFILE_FILE.test(name);

export const isRunProfileDigest = (sha256: string): boolean =>
  isRunProfileFile(runProfileFileName(sha256));

/** The stored profile text of digest `sha256`; refused when the content is not the one it names. */
export function parseRunProfile(source: string, sha256: string): string {
  const file = parseYaml(source, WHAT);
  refuseNewerVersion(file, RUN_PROFILE_VERSION, WHAT);
  const { version, text } = (file ?? {}) as { version?: unknown; text?: unknown };

  return version === RUN_PROFILE_VERSION && typeof text === 'string' && sha256Hex(text) === sha256
    ? text
    : corrupt(WHAT);
}

export function serializeRunProfile({ sha256, text }: RunProfile): string {
  return checkedText(
    yamlOf({ version: RUN_PROFILE_VERSION, text }),
    RUN_RECORD_GUARD_BYTES,
    (source) => parseRunProfile(source, sha256),
    WHAT,
  );
}
