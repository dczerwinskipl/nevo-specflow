import { useTranslation } from 'react-i18next';
import { Check, CircleAlert, Clock } from 'lucide-react';
import { InlineNote, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger, cn } from '@nevo/ui';
import type { SessionSnapshot } from '@nevo/specflow-contracts/sessions';
import type { OutgoingMessage } from '../outgoingMessages';
import { parseAnswerMessage } from '../artifacts/answer/answerMessage';
import { AnswerRequest } from '../artifacts/answer/AnswerRequest';
import { TaskChangeAnswer, taskChangeAnswers } from './TaskChangeAnswer';

type AgentAttempt = NonNullable<SessionSnapshot['session']['agentAttempt']>;

/** The state of an owner message to an agent attempt, as the owner reads it. */
export type AttemptMessageState = 'queued' | 'delivered' | 'not-delivered';

const icons = { queued: Clock, delivered: Check, 'not-delivered': CircleAlert } as const;

/**
 * One owner message's state under its bubble: Queued, Delivered or Not delivered, never read or
 * unread (nothing proves the model acted on it). What it means is a tooltip, not a line under every
 * message.
 */
export function AttemptMessageStatus({
  state,
  help,
}: {
  readonly state: AttemptMessageState;
  readonly help: string;
}) {
  const { t } = useTranslation();
  const StateIcon = icons[state];

  return (
    <TooltipProvider delayDuration={300}>
      <Tooltip>
        <TooltipTrigger asChild>
          <span
            // Focusable, so the meaning is reachable without a pointer.
            tabIndex={0}
            data-attempt-message-state={state}
            className={cn(
              'inline-flex items-center gap-1 justify-self-end rounded-control text-body-sm',
              state === 'not-delivered' ? 'text-content-secondary' : 'text-content-muted',
            )}
            aria-label={`${t(`managedSession.attemptMessage.state.${state}`)}. ${help}`}
          >
            <StateIcon aria-hidden className="size-3.5" />
            {t(`managedSession.attemptMessage.state.${state}`)}
          </span>
        </TooltipTrigger>
        <TooltipContent>{help}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/**
 * The owner's messages to the Session's agent attempt that were not delivered yet (Queued) or never
 * will be (Not delivered, the attempt ended), after the conversation, in the order sent: the same
 * bubble as a delivered message, with its state. A message the conversation already shows delivered
 * (its entry is the message's id) is not repeated. While the attempt did not continue with them, the
 * reason and what to do are said once, under them. The owner's answer to a proposed change of the Task
 * reads as that answer, not as the message that carries it.
 */
export function UndeliveredAttemptMessages({
  attempt,
  outgoing,
  delivered,
  working,
  agent,
}: {
  readonly attempt: AgentAttempt;
  /** Sent here and not among the attempt's messages yet: they wait for the agent like them. */
  readonly outgoing: readonly OutgoingMessage[];
  /** The ids of the conversation's entries (a delivered message's entry is its id). */
  readonly delivered: ReadonlySet<string>;
  readonly working: boolean;
  readonly agent: string;
}) {
  const { t } = useTranslation();
  const messages = [
    ...attempt.messages.filter((message) => !delivered.has(message.messageId)),
    ...outgoing.map(({ entry }) => ({
      messageId: entry.id,
      text: entry.text.text,
      state: 'queued' as const,
    })),
  ];
  if (messages.length === 0) {
    return null;
  }

  const answers = taskChangeAnswers(attempt.taskChanges);
  const queuedHelp = !working
    ? t('managedSession.attemptMessage.help.queuedStopped', { agent })
    : attempt.input === 'live'
      ? t('managedSession.attemptMessage.help.queuedLive', { agent })
      : t('managedSession.attemptMessage.help.queuedAfterStep', { agent });

  return (
    <div className="grid min-w-0 gap-4" data-attempt-undelivered="">
      {messages.map((message) => {
        const taskChange = answers.get(message.messageId);
        const answer = parseAnswerMessage(message.text);

        return taskChange ? (
          <TaskChangeAnswer
            key={message.messageId}
            messageId={message.messageId}
            state={taskChange}
          />
        ) : (
          <article
            key={message.messageId}
            data-entry-id={message.messageId}
            className="grid min-w-0 justify-items-end gap-1"
          >
            <span className="sr-only">{t('managedSession.entry.request')}</span>
            <div
              className={cn(
                'max-w-content-standard rounded-composite bg-surface-primary px-4 py-3 whitespace-pre-wrap [overflow-wrap:anywhere]',
                // Not given to the agent: the same bubble, quieter.
                'opacity-80',
              )}
            >
              {answer ? <AnswerRequest answer={answer} /> : message.text}
            </div>
            <AttemptMessageStatus
              state={message.state}
              help={
                message.state === 'queued'
                  ? queuedHelp
                  : t('managedSession.attemptMessage.help.notDelivered')
              }
            />
          </article>
        );
      })}
      {attempt.open && attempt.continueRefusal ? (
        <InlineNote tone="attention" data-attempt-continue-refused="">
          {/* A refused resume (ADR 0036) has its own words; any other reason, the Runtime's. */}
          {attempt.continueRefusal.reason === 'native-resume-refused'
            ? t('managedSession.attemptMessage.continueResumeRefused', { agent })
            : t('managedSession.attemptMessage.continueRefused', {
                agent,
                reason: attempt.continueRefusal.message,
              })}
        </InlineNote>
      ) : null}
    </div>
  );
}
