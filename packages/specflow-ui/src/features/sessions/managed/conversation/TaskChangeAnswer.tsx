import { useTranslation } from 'react-i18next';
import { Ban, CircleCheck, RefreshCw } from 'lucide-react';
import type { AgentTaskChange } from '@nevo/specflow-contracts/sessions';

const ANSWERS = {
  allowed: CircleCheck,
  denied: Ban,
  outdated: RefreshCw,
} as const;

type AnsweredState = keyof typeof ANSWERS;

/**
 * The owner's answers to the changes of its Task the agent proposed, by the message that carries each
 * while the agent did not get it. A delivered one says itself what it is (its entry's `origin`).
 */
export function taskChangeAnswers(
  changes: readonly AgentTaskChange[] | undefined,
): ReadonlyMap<string, AnsweredState> {
  return new Map(
    (changes ?? []).flatMap(({ messageId, state }) =>
      messageId !== undefined && state in ANSWERS ? [[messageId, state as AnsweredState]] : [],
    ),
  );
}

/** What the owner answered, in place of the message that tells it to the agent. */
export function TaskChangeAnswer({
  messageId,
  state,
}: {
  readonly messageId: string;
  readonly state: AnsweredState;
}) {
  const { t } = useTranslation();
  const StateIcon = ANSWERS[state];

  return (
    <p
      data-entry-id={messageId}
      data-task-change-answer={state}
      className="flex min-w-0 items-start gap-2 text-body-sm text-content-secondary"
    >
      <span className="flex h-4 items-center">
        <StateIcon aria-hidden className="size-4" />
      </span>
      {t(`managedSession.taskChange.${state}`)}
    </p>
  );
}
