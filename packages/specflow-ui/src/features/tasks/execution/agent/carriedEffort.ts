import type { SessionSummary } from '../../../specs/read-model';

/**
 * The effort the owner last ran this work with, carried into the next start (dogfood 4b): the effort
 * of the latest agent step Session of the same subject (the Specification, or the same Task) that
 * ran the same provider and model. Create's "with an agent" and every earlier Run with agent chose
 * it, so the next step starts with it preselected instead of the agent settings' default. Undefined
 * when no such Session names one, or the model does not offer it (`offered`).
 */
export function carriedEffort(
  sessions: readonly SessionSummary[] | undefined,
  subject: { readonly taskId?: string | undefined },
  agent: { readonly providerId: string; readonly modelId: string },
  offered: readonly string[] | undefined,
): string | undefined {
  const latest = (sessions ?? [])
    .filter(
      (session) =>
        session.agentStep !== undefined &&
        session.agentStep.taskId === subject.taskId &&
        session.providerId === agent.providerId &&
        session.modelId === agent.modelId &&
        session.effort !== undefined,
    )
    .reduce<SessionSummary | undefined>(
      (newest, session) =>
        newest === undefined || (session.updatedAt ?? '') > (newest.updatedAt ?? '')
          ? session
          : newest,
      undefined,
    );

  return latest?.effort !== undefined && offered?.includes(latest.effort)
    ? latest.effort
    : undefined;
}
