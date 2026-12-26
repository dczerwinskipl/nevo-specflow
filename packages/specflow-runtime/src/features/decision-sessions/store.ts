import { readdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import { SpecIdSchema } from '@nevo/specflow-contracts/documents';
import { Type, type Static } from 'typebox';
import { Value } from 'typebox/value';

import { readRecordFile, writeRecordFile } from '../specs';

const text = () => Type.String({ minLength: 1 });

/** A start of an agent for a decision, written down before it is made. */
const DecisionStartSchema = Type.Object(
  {
    decisionId: text(),
    noteId: text(),
    sessionId: text(),
    turnId: text(),
    /** The execution of its Turn: the author of what the agent writes through SpecFlow. */
    invocationId: text(),
    provider: text(),
    /** The role the Session works in: the one of the agent that asked. */
    archetype: Type.Optional(text()),
    startedBy: Type.Union([Type.Literal('automation'), Type.Literal('owner')]),
    startedAt: text(),
    /** No agent could be started for it. */
    refused: Type.Optional(Type.Literal(true)),
  },
  { additionalProperties: false },
);
export type DecisionStart = Static<typeof DecisionStartSchema>;

const RecordSchema = Type.Object(
  {
    version: Type.Literal(1),
    specId: SpecIdSchema,
    /** Oldest first; the last one of a decision counts. */
    starts: Type.Array(DecisionStartSchema),
  },
  { additionalProperties: false },
);

/** Under the Project Home's local state: `state/runtime/decision-sessions`. */
export const DECISION_SESSIONS_RELATIVE_DIR = join('runtime', 'decision-sessions');

/** The decisions of one Specification that still matter are few; older starts are history. */
const STARTS_MAX = 100;

export interface DecisionStartStore {
  read(specId: string): Promise<readonly DecisionStart[]>;
  /** The start whose Turn this is, in any Specification. */
  find(turn: {
    readonly sessionId: string;
    readonly invocationId: string;
  }): Promise<{ readonly specId: string; readonly start: DecisionStart } | undefined>;
  /** One change at a time per Specification; what it throws leaves the record as it is. */
  update(
    specId: string,
    change: (starts: readonly DecisionStart[]) => Promise<readonly DecisionStart[]>,
  ): Promise<void>;
}

/** One JSON file per Specification. One that does not read back is an error: a start may be in it. */
export function createDecisionStartStore(directory: () => string): DecisionStartStore {
  const writes = new Map<string, Promise<unknown>>();
  const pathOf = (specId: string) => {
    if (!Value.Check(SpecIdSchema, specId)) {
      throw new Error('Invalid Specification id.');
    }

    return join(directory(), `${specId}.json`);
  };

  async function read(specId: string): Promise<readonly DecisionStart[]> {
    const content = await readRecordFile(pathOf(specId));
    if (content === undefined) {
      return [];
    }

    const value: unknown = JSON.parse(content);
    if (!Value.Check(RecordSchema, value) || value.specId !== specId) {
      throw new Error(`The record of the decision Sessions of ${specId} cannot be read.`);
    }

    return value.starts;
  }

  return {
    read,
    async find({ sessionId, invocationId }) {
      const files = await readdir(directory()).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') {
          return [];
        }

        throw error;
      });
      // The record of another Specification that does not read back must not hide this one.
      const failures: unknown[] = [];
      for (const file of files.filter((name) => name.endsWith('.json'))) {
        const specId = basename(file, '.json');
        const starts = await read(specId).catch((error: unknown) => {
          failures.push(error);

          return [];
        });
        const start = starts.find(
          (entry) => entry.sessionId === sessionId && entry.invocationId === invocationId,
        );
        if (start) {
          return { specId, start };
        }
      }

      if (failures.length > 0) {
        throw failures[0];
      }

      return undefined;
    },
    update(specId, change) {
      const run = (writes.get(specId) ?? Promise.resolve()).then(async () => {
        const before = await read(specId);
        const starts = (await change(before)).slice(-STARTS_MAX);
        if (!isDeepStrictEqual(before, starts)) {
          await writeRecordFile(
            pathOf(specId),
            `${JSON.stringify({ version: 1, specId, starts }, null, 2)}\n`,
          );
        }
      });
      const tail = run.catch(() => undefined);
      writes.set(specId, tail);
      void tail.then(() => {
        if (writes.get(specId) === tail) {
          writes.delete(specId);
        }
      });

      return run;
    },
  };
}
