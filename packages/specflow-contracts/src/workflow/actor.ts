import { Type, type Static } from 'typebox';

/** Who works on, finishes, answers or decides something in a workflow run, as it was recorded. */
export const WorkflowActorSchema = Type.Union([
  Type.Object({
    class: Type.Literal('human'),
    details: Type.Object({
      actorId: Type.String(),
      trust: Type.Union([Type.Literal('local'), Type.Literal('authenticated')]),
    }),
  }),
  Type.Object({
    class: Type.Literal('agent'),
    details: Type.Object({
      archetype: Type.Optional(Type.String()),
      provider: Type.String(),
      /** The provider's title (the tool, "Claude Code") in the catalogue when the attempt started. */
      providerTitle: Type.Optional(Type.String()),
      model: Type.Optional(Type.String()),
      /** The model's title in the provider's catalogue when the attempt started. */
      modelTitle: Type.Optional(Type.String()),
      sessionId: Type.Optional(Type.String()),
    }),
  }),
]);
export type WorkflowActor = Static<typeof WorkflowActorSchema>;
