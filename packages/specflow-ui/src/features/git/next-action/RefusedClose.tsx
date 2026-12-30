import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { NotIntegrated } from '@nevo/specflow-contracts/specs';
import { useTranslation } from 'react-i18next';
import { Button } from '@nevo/ui';
import { message, useMessage } from '../../../i18n/message';
import { StatusFact } from '../../../shared/dialog-status';
import { useBranchCommits } from '../branch-update/queries';
import { readCheckoutAndHostAgain } from '../read-model';
import { NextStepButton } from './NextStepButton';
import { kindOfRefusal, refusedCloseDetail, refusedCloseText } from './notIntegrated';
import { useNextAction } from './useNextAction';

interface RefusedCloseProps {
  readonly specId: string;
  readonly refusal: NotIntegrated;
}

/** The next action of the screen, where the refusal is about the same thing. */
function useActionOf({ specId, refusal }: RefusedCloseProps) {
  const of = useNextAction(specId);
  const isSame = of.next.kind === kindOfRefusal(refusal.reason);

  return { ...of, next: isSame ? of.next : undefined, isReading: of.next.kind === 'reading' };
}

/** Why the Close did not start: the branch is not proved to be in the integration branch. */
export function RefusedCloseStatus(props: RefusedCloseProps) {
  const { specId, refusal } = props;
  const { t } = useTranslation();
  const say = useMessage();
  const client = useQueryClient();
  const { next, provider, model } = useActionOf(props);
  const isOlder = next === undefined;
  // The Close asked Git and the host now; the screen may be of before.
  useEffect(() => {
    if (isOlder) {
      void readCheckoutAndHostAgain(client, specId);
    }
    // Once for each refusal: the screen may go on saying something else.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, specId, refusal]);
  const merged = model.pulls.find(
    ({ state, base }) => state === 'merged' && base === refusal.branch,
  );
  const detail = refusedCloseDetail(refusal, merged?.reference);
  // The newest commits are the ones that no merged pull request brought.
  const rest = merged && next ? (model.comparison?.commits.rest ?? 0) : 0;
  const commits = useBranchCommits(specId, rest > 0).data?.pages.flatMap((page) => page.commits);
  const named = commits?.slice(0, rest).map(({ subject }) => subject) ?? [];
  const more = named.length > 0 ? rest - named.length : 0;
  const left = [...(refusal.paths ?? []), ...named];

  return (
    <StatusFact
      title={say(refusedCloseText(refusal, next, provider?.name ?? message('git.next.host')))}
      detail={detail && say(detail)}
      show={t('workflowExecution.close.show')}
      behind={
        left.length > 0 ? (
          <ul className="grid list-disc gap-0.5 pl-5 marker:text-content-muted">
            {left.map((name, index) => (
              <li key={index} className="[overflow-wrap:anywhere]">
                {name}
              </li>
            ))}
            {more > 0 ? (
              <li className="list-none text-content-muted">
                {t('workflowExecution.exit.more', { count: more })}
              </li>
            ) : null}
          </ul>
        ) : undefined
      }
    />
  );
}

/** What helps: the next action of the screen, or another check where the screen has none. */
export function RefusedCloseAction({
  title,
  onCheckAgain,
  ...props
}: RefusedCloseProps & {
  readonly title: string;
  readonly onCheckAgain: () => void;
}) {
  const { t } = useTranslation();
  const { next, provider, isHeld, isReading } = useActionOf(props);
  const step = next?.action;

  return step && step.do !== 'read-again' && step.do !== 'fetch-again' ? (
    <NextStepButton
      specId={props.specId}
      step={step}
      title={title}
      provider={provider}
      variant="primary"
      isHeld={isHeld}
    />
  ) : (
    <Button disabled={isReading} onClick={onCheckAgain}>
      {t('workflowExecution.close.checkAgain')}
    </Button>
  );
}
