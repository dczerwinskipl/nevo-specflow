import { copyFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

import {
  AutomationSchema,
  SetAutomationRequestSchema,
  type AutomationUnreadable,
} from '@nevo/specflow-contracts/automation';
import { SpecIdSchema, TaskIdSchema } from '@nevo/specflow-contracts/documents';
import { SessionSelectionSchema } from '@nevo/specflow-contracts/workflow';
import { Type, type Static } from 'typebox';
import { Value } from 'typebox/value';

import { readRecordFile, writeRecordFile } from '../specs';

const SubjectSchema = Type.Union([
  Type.Object(
    { kind: Type.Literal('specification'), specId: SpecIdSchema },
    { additionalProperties: false },
  ),
  Type.Object(
    { kind: Type.Literal('task'), specId: SpecIdSchema, taskId: TaskIdSchema },
    { additionalProperties: false },
  ),
]);

/** A start that is written down before it is made, so that a crash in between never repeats it. */
const PendingStartSchema = Type.Object(
  {
    requestId: Type.String({ minLength: 1 }),
    subject: SubjectSchema,
    step: Type.String({ minLength: 1 }),
    /** The newest history entry of the run before the start: the attempt it makes has a higher one. */
    after: Type.Integer({ minimum: 0 }),
    /** The default the start accepts; the same request completes a start that was cut short. */
    session: SessionSelectionSchema,
    provider: Type.Optional(Type.String()),
    model: Type.Optional(Type.String()),
    effort: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);
export type PendingStart = Static<typeof PendingStartSchema>;

const { state } = SetAutomationRequestSchema.properties;
const { pausedBy, standing, needsYou, queued, missing, progress } = AutomationSchema.properties;

/**
 * Automation of one Specification as this Runtime keeps it. The next decision always comes from the
 * workflow; `standing`, `needsYou`, `queued`, `missing` and `progress` are what the last look found, for
 * display.
 */
const StoredAutomationSchema = Type.Object(
  {
    version: Type.Literal(1),
    specId: SpecIdSchema,
    /** Rises with every change of the state or the choice. */
    revision: Type.Integer({ minimum: 1 }),
    /** The person of the last switch-on; every start runs with their current rights. */
    principal: Type.String({ minLength: 1 }),
    state,
    pausedBy,
    scope: Type.Object(
      { tasks: Type.Array(TaskIdSchema), specificationSteps: Type.Array(Type.String()) },
      { additionalProperties: false },
    ),
    /** The attempts automation started, by the sequence they have in their run. */
    started: Type.Array(
      Type.Object(
        {
          subject: SubjectSchema,
          step: Type.String({ minLength: 1 }),
          sequence: Type.Integer({ minimum: 1 }),
        },
        { additionalProperties: false },
      ),
    ),
    /** How many agents it started for decisions, which are no steps. */
    decisionStarts: Type.Optional(Type.Integer({ minimum: 1 })),
    pending: Type.Optional(PendingStartSchema),
    /** The last return of the Specification known when it was switched on; a newer one pauses it. */
    specificationReturn: Type.Integer({ minimum: 0 }),
    /** Absent from a switch-on until the first look after it. */
    standing,
    /** The number of the standing a switch-on left out: the next one counts on from it. */
    lastNumber: Type.Optional(Type.Integer({ minimum: 1 })),
    needsYou,
    queued,
    missing,
    progress,
  },
  { additionalProperties: false },
);
export type StoredAutomation = Static<typeof StoredAutomationSchema>;

/** What a file says that holds no record of this version: nothing, and nothing starts from it. */
export const DAMAGED = 'damaged' satisfies AutomationUnreadable;

/** `undefined`: automation was never switched on. */
export type AutomationRecordRead = StoredAutomation | typeof DAMAGED | undefined;

export interface AutomationStore {
  /** Rejects when the file cannot be read: it may hold a good record, so nobody may replace it then. */
  read(specId: string): Promise<AutomationRecordRead>;
  /** Replaces the record atomically. */
  write(record: StoredAutomation): Promise<void>;
  /**
   * Copies a damaged record beside its file for diagnosis, over the copy before; nothing reads it.
   * Never rejects: a copy that fails must not keep the owner from replacing the record.
   */
  keepDamaged(specId: string): Promise<void>;
  /** The Specifications that have a record. */
  list(): Promise<readonly string[]>;
}

/** Under the Project Home's local state: `state/runtime/automation`. */
export const AUTOMATION_RELATIVE_DIR = join('runtime', 'automation');

const FILE_SUFFIX = '.json';
/** After the record's whole name, so the copy is no record (`list`). */
const DAMAGED_SUFFIX = '.damaged';

/** For who only shows the record or asks what it says: that it cannot be read now is an answer too. */
export async function readForDisplay(
  store: Pick<AutomationStore, 'read'>,
  specId: string,
  onFailure: (error: unknown) => void = () => undefined,
): Promise<AutomationRecordRead | 'read-failed'> {
  try {
    return await store.read(specId);
  } catch (error) {
    onFailure(error);

    return 'read-failed';
  }
}

/** One JSON file per Specification (its id pattern makes a safe file name). */
export function createFileAutomationStore(
  directory: () => string,
  onDamaged: (specId: string) => void = () => undefined,
  onCopyFailed: (specId: string, error: unknown) => void = () => undefined,
): AutomationStore {
  const pathOf = (specId: string) => {
    if (!Value.Check(SpecIdSchema, specId)) {
      throw new Error('Invalid Specification id.');
    }

    return join(directory(), `${specId}${FILE_SUFFIX}`);
  };

  const parsed = (specId: string, text: string): StoredAutomation | typeof DAMAGED => {
    try {
      const value: unknown = JSON.parse(text);

      return Value.Check(StoredAutomationSchema, value) && value.specId === specId
        ? value
        : DAMAGED;
    } catch {
      return DAMAGED;
    }
  };

  return {
    async read(specId) {
      const text = await readRecordFile(pathOf(specId));
      if (text === undefined) {
        return undefined;
      }

      const record = parsed(specId, text);
      if (record === DAMAGED) {
        onDamaged(specId);
      }

      return record;
    },
    async write(record) {
      await writeRecordFile(pathOf(record.specId), `${JSON.stringify(record, null, 2)}\n`);
    },
    async keepDamaged(specId) {
      try {
        const path = pathOf(specId);
        await copyFile(path, `${path}${DAMAGED_SUFFIX}`);
      } catch (error) {
        onCopyFailed(specId, error);
      }
    },
    async list() {
      let names: string[];
      try {
        names = await readdir(directory());
      } catch (error) {
        if ((error as { code?: unknown }).code === 'ENOENT') {
          return [];
        }

        throw error;
      }

      return names
        .filter((name) => name.endsWith(FILE_SUFFIX) && !name.startsWith('.'))
        .map((name) => name.slice(0, -FILE_SUFFIX.length));
    },
  };
}
