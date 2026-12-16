import type { WorkflowSubject } from '../../state/model';

/**
 * What a work snapshot commit says about itself (#328 S3b): the work it secured, whose it was and how
 * it was secured. Written as one JSON line in the snapshot commit's body, with trailers beside it, so
 * the ref alone is enough to list, restore or drop the work (the local journal only cross-checks it).
 *
 * The vocabulary is kept apart: `disposition` is what was decided about the partial work (`set-aside`
 * or `discard`), never the Task's execution state (suspended) and never an operation on the secured
 * work (Restore, Drop).
 */
export type WorkSnapshotDisposition = 'set-aside' | 'discard';

/** One file of the secured work: its raw bytes' sha256 (`null`: the attempt removed it) and mode. */
export interface WorkSnapshotPath {
  readonly path: string;
  readonly sha256: string | null;
  /** Git mode of the file (`100644`, `100755`); absent for a removed file. */
  readonly mode?: string;
}

export interface WorkSnapshotManifest {
  readonly version: 1;
  readonly disposition: WorkSnapshotDisposition;
  readonly specId: string;
  readonly subject:
    { readonly kind: 'task'; readonly taskId: string } | { readonly kind: 'specification' };
  readonly step: string;
  readonly stepTitle: string;
  readonly attempt: number;
  readonly attemptId: string;
  /** Why the attempt ended: suspended (a held suspension the owner confirmed) or interrupted. */
  readonly ended: 'suspended' | 'interrupted';
  /** When the disposition was decided (the commit's dates). */
  readonly at: string;
  readonly paths: readonly WorkSnapshotPath[];
}

const FIRST_LINE = 'nevo:';

export function manifestSubjectOf(subject: WorkflowSubject): WorkSnapshotManifest['subject'] {
  return subject.kind === 'task'
    ? { kind: 'task', taskId: subject.taskId }
    : { kind: 'specification' };
}

export function workflowSubjectOf(manifest: WorkSnapshotManifest): WorkflowSubject {
  return manifest.subject.kind === 'task'
    ? { kind: 'task', specId: manifest.specId, taskId: manifest.subject.taskId }
    : { kind: 'specification', specId: manifest.specId };
}

/** The snapshot commit's message: a subject line, the manifest line, the trailers. */
export function snapshotMessage(manifest: WorkSnapshotManifest, base: string): string {
  const who = manifest.subject.kind === 'task' ? manifest.subject.taskId : 'specification';
  const trailers = [
    `Nevo-Action: work-${manifest.disposition}`,
    `Nevo-Attempt: ${manifest.attemptId}`,
    `Nevo-Spec: ${manifest.specId}`,
    ...(manifest.subject.kind === 'task' ? [`Nevo-Task: ${manifest.subject.taskId}`] : []),
    `Nevo-Step: ${manifest.step}#${String(manifest.attempt)}`,
    `Nevo-Base: ${base}`,
  ];

  return [
    `${FIRST_LINE} ${manifest.disposition === 'discard' ? 'discarded' : 'set aside'} work of ${who} (${manifest.step}#${String(manifest.attempt)})`,
    '',
    JSON.stringify(manifest),
    '',
    ...trailers,
    '',
  ].join('\n');
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The manifest of a snapshot commit's message (`git cat-file commit`), or `undefined` when the
 * message is not one (a foreign ref under `refs/nevo/`).
 */
export function parseSnapshotMessage(message: string): WorkSnapshotManifest | undefined {
  const line = message.split('\n').find((entry) => entry.startsWith('{'));
  if (line === undefined) {
    return undefined;
  }

  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return undefined;
  }

  if (
    !isRecord(value) ||
    value.version !== 1 ||
    (value.disposition !== 'discard' && value.disposition !== 'set-aside') ||
    typeof value.specId !== 'string' ||
    !isRecord(value.subject) ||
    (value.subject.kind !== 'task' && value.subject.kind !== 'specification') ||
    (value.subject.kind === 'task' && typeof value.subject.taskId !== 'string') ||
    typeof value.step !== 'string' ||
    typeof value.stepTitle !== 'string' ||
    typeof value.attempt !== 'number' ||
    typeof value.attemptId !== 'string' ||
    (value.ended !== 'suspended' && value.ended !== 'interrupted') ||
    typeof value.at !== 'string' ||
    !Array.isArray(value.paths) ||
    !value.paths.every(
      (entry) =>
        isRecord(entry) &&
        typeof entry.path === 'string' &&
        (entry.sha256 === null || typeof entry.sha256 === 'string') &&
        (entry.mode === undefined || typeof entry.mode === 'string'),
    )
  ) {
    return undefined;
  }

  return value as unknown as WorkSnapshotManifest;
}
