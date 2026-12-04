import { Type, type Static } from 'typebox';
import { closedUnion } from './vocabulary';

export const DocumentAuthoringStateSchema = closedUnion(['draft', 'ready'] as const);
export type DocumentAuthoringState = Static<typeof DocumentAuthoringStateSchema>;

/** An explicit author declaration, independent of content, review, workflow and Git state. */
export const DocumentAuthoringRecordSchema = Type.Object(
  {
    state: DocumentAuthoringStateSchema,
    generation: Type.String({ pattern: '^[a-f0-9]{64}$' }),
  },
  { additionalProperties: false },
);
export type DocumentAuthoringRecord = Static<typeof DocumentAuthoringRecordSchema>;

/** Absence of state means no declaration, not Draft or Ready. Revision also validates absence. */
export const DocumentAuthoringSchema = Type.Object(
  {
    state: Type.Optional(DocumentAuthoringStateSchema),
    revision: Type.String({ pattern: '^[a-f0-9]{64}$' }),
  },
  { additionalProperties: false },
);
export type DocumentAuthoring = Static<typeof DocumentAuthoringSchema>;
