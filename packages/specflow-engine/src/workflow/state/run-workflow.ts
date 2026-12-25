import { definitionRevision, isPinnedTo, type WorkflowPin } from '@nevo/workflow';
import { Type, type TSchema } from 'typebox';
import { Value } from 'typebox/value';

import {
  WORKFLOW_EFFECTS,
  WORKFLOW_GATE_CONTENT,
  WORKFLOW_GATE_SCOPES,
  WORKFLOW_NOTES_GATE_SCOPES,
} from '@nevo/specflow-contracts/documents';

import type { WorkflowDefinition } from '../definitions/model';
import { WorkflowError } from '../errors';
import { RUN_RECORD_GUARD_BYTES } from '../limits';
import type { WorkflowRun } from './model';
import { parsedOnce } from './parsed-texts';
import {
  checkedText,
  corrupt,
  NewerFormatError,
  parseYaml,
  refuseNewerVersion,
  yamlOf,
} from './record-text';

/**
 * The definition a run started with, stored in the run's history folder (`workflow.yaml`, ADR 0041):
 * `{version, definition}`, the compiled definition whose revision the run is pinned to. A run is only
 * ever interpreted with it, so a changed, deleted or installed definition affects new runs only.
 *
 * It holds the compiled form, not the file the project keeps: another SpecFlow may compile the same
 * file to another definition, but it reads this one as it was. The revision is computed over the
 * content as it is stored, before any of it is interpreted. The schema is closed: a field this
 * SpecFlow does not know could change the course of the run, so it is refused as newer data, never
 * ignored.
 *
 * A field is only ever added to the compiled definition as an optional one, whose absence means what
 * it meant before (`openNotesAtCompletion` is an exception, ADR 0041). Any other change needs the next
 * {@link RUN_WORKFLOW_VERSION} and a reader of the previous one, applied after the revision is checked
 * (`run-workflow.test.ts` keeps stored copies of every version).
 */

export const RUN_WORKFLOW_VERSION = 1;

const WHAT = 'workflow definition of a run';

const text = () => Type.String();
const optional = <T extends TSchema>(schema: T) => Type.Optional(schema);
const closed = <T extends Record<string, TSchema>>(properties: T) =>
  Type.Object(properties, { additionalProperties: false });
const oneOf = (values: readonly string[]) => Type.Union(values.map((value) => Type.Literal(value)));
const effects = () => Type.Array(oneOf(WORKFLOW_EFFECTS));

const documentGate = {
  id: text(),
  type: Type.Literal('document'),
  label: optional(text()),
  documentType: text(),
  scope: oneOf(WORKFLOW_GATE_SCOPES),
  requiredSections: Type.Array(text()),
  content: optional(oneOf(WORKFLOW_GATE_CONTENT)),
};
const notesGate = {
  id: text(),
  type: Type.Literal('notes'),
  label: optional(text()),
  scope: oneOf(WORKFLOW_NOTES_GATE_SCOPES),
};
const when = { when: optional(Type.Array(text())) };

const TransitionSchema = closed({
  id: text(),
  result: optional(text()),
  label: optional(text()),
  target: Type.Union([
    closed({ kind: Type.Literal('step'), step: text() }),
    closed({ kind: Type.Literal('terminal'), outcome: oneOf(['completed', 'abandoned']) }),
  ]),
  continuation: oneOf(['auto', 'owner-action']),
  feedback: oneOf(['required', 'optional']),
  on: optional(text()),
  annotations: closed({
    effects: effects(),
    escalate: Type.Boolean(),
    verdict: optional(oneOf(['passes', 'returns'])),
    confirmation: optional(Type.Literal('owner')),
    work: optional(closed({ delegated: Type.Array(oneOf(['commit', 'set-aside', 'discard'])) })),
  }),
});

const stepProperties = {
  id: text(),
  title: text(),
  purpose: text(),
  instructions: optional(text()),
  transitions: Type.Array(TransitionSchema),
};

const DefinitionSchema = closed({
  id: text(),
  version: Type.Integer(),
  title: text(),
  description: text(),
  entryStep: text(),
  steps: Type.Array(
    Type.Union([
      closed({
        ...stepProperties,
        kind: Type.Literal('work'),
        executors: Type.Array(oneOf(['agent', 'human'])),
        annotations: closed({
          archetype: optional(text()),
          interaction: oneOf(['interactive', 'autonomous']),
          produces: optional(Type.Literal('tasks')),
          sessionGroup: optional(text()),
          taskScope: optional(Type.Literal('edit')),
          entryGates: optional(Type.Array(Type.Union([closed(documentGate), closed(notesGate)]))),
          exitGates: optional(
            Type.Array(
              Type.Union([closed({ ...documentGate, ...when }), closed({ ...notesGate, ...when })]),
            ),
          ),
        }),
      }),
      closed({ ...stepProperties, kind: Type.Literal('wait'), annotations: closed({}) }),
    ]),
  ),
  returns: Type.Array(
    closed({
      step: text(),
      label: optional(text()),
      feedback: oneOf(['required', 'optional']),
      annotations: closed({ effects: effects() }),
    }),
  ),
  annotations: closed({
    subject: oneOf(['specification', 'task']),
    findingSignals: optional(
      closed({
        addressedRounds: optional(Type.Number()),
        samePlaceRounds: optional(Type.Number()),
        roundsWithoutProgress: optional(Type.Number()),
        returnsToOwner: optional(Type.Number()),
      }),
    ),
    openNotesAtCompletion: optional(Type.Literal('allow')),
  }),
});

interface StoredDefinition {
  readonly id: unknown;
  /** The revision of the content as it is stored. */
  readonly revision: string;
  readonly definition: unknown;
}

/**
 * The definition stored in `path` for a run pinned to `pin`. Refused, never replaced by another one:
 * data of a newer SpecFlow ({@link NewerFormatError}), and content that is not the pinned definition.
 */
export function parseRunWorkflow(
  source: string,
  pin: WorkflowPin,
  path: string,
): WorkflowDefinition {
  const stored = parsedOnce(WHAT, source, (yaml): StoredDefinition => {
    const file = parseYaml(yaml, WHAT);
    refuseNewerVersion(file, RUN_WORKFLOW_VERSION, WHAT);
    const { version, definition } = (file ?? {}) as { version?: unknown; definition?: unknown };
    if (version !== RUN_WORKFLOW_VERSION || typeof definition !== 'object' || !definition) {
      return corrupt(WHAT);
    }

    const { id } = definition as { id?: unknown };

    return { id, revision: definitionRevision(definition as WorkflowDefinition), definition };
  });
  if (stored.id !== pin.id || stored.revision !== pin.revision) {
    throw new WorkflowError(
      'WORKFLOW_STATE_CORRUPT',
      `The workflow definition stored in "${path}" is not the one the run started with (the workflow "${pin.id}" version ${String(pin.version)}, revision ${pin.revision.slice(0, 12)}). Restore the file from Git; the run is not continued on another definition.`,
    );
  }

  if (!Value.Check(DefinitionSchema, stored.definition)) {
    throw new NewerFormatError(WHAT);
  }

  return stored.definition as WorkflowDefinition;
}

export function serializeRunWorkflow(definition: WorkflowDefinition, pin: WorkflowPin): string {
  return checkedText(
    yamlOf({ version: RUN_WORKFLOW_VERSION, definition }),
    RUN_RECORD_GUARD_BYTES,
    (source) => parseRunWorkflow(source, pin, 'workflow.yaml'),
    WHAT,
  );
}

/**
 * A new run is stored with the definition it starts with; only a run started before runs carried one
 * may be without it.
 */
export function assertNewRunCarriesDefinition(next: WorkflowRun): void {
  if (next.definition === undefined) {
    throw new WorkflowError(
      'WORKFLOW_STATE_CORRUPT',
      'A new run to store does not carry the workflow definition it starts with.',
    );
  }
}

/**
 * The definition a change of a run adds to the store: the one the run carries, when the store holds
 * none for it (`stored`, the run as stored). A stored one is never replaced or dropped: moving a run
 * to another definition would be an operation of its own.
 */
export function definitionToStore(
  next: WorkflowRun,
  stored: WorkflowRun | undefined,
): WorkflowDefinition | undefined {
  const refuse = (problem: string): never => {
    throw new WorkflowError('WORKFLOW_STATE_CORRUPT', `The run to store ${problem}.`);
  };

  const { definition } = next;
  if (definition === undefined) {
    return stored?.definition === undefined
      ? undefined
      : refuse('has lost the workflow definition it started with');
  }

  if (!isPinnedTo(next.workflow, definition)) {
    return refuse('carries another workflow definition than the one it is pinned to');
  }

  if (stored?.definition === undefined) {
    return definition;
  }

  return stored.workflow.revision === next.workflow.revision
    ? undefined
    : refuse('replaces the workflow definition it started with');
}
