import { useEffect, useId, useRef } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Button } from '@nevo/ui';
import type { ProviderLimitCheck } from '@nevo/specflow-contracts/sessions';
import { useNow } from '../../../shared/operations/panel/relativeTime';
import { limitUntilTime } from './limitStop';
import type { LimitPermission, ProviderLimitsSource } from './useProviderLimits';

/** What reads a provider's limit or hold: the limits, every start's catalogue and the workflow. */
const REREAD = [['session-provider-limits'], ['managed-session-providers'], ['workflow']] as const;

type Request =
  | { readonly action: 'check' | 'allow' }
  | { readonly action: 'withdraw'; readonly allowedAt: string };

/** What a request found; `not-withdrawn`: the permission may still be in force. */
type Answer = ProviderLimitCheck | { readonly state: 'withdrawn' | 'not-withdrawn' };

/**
 * Beside an agent whose limit holds its starts: asks the provider for its limits again, after the
 * owner bought more usage or the provider reset them. Room in the limits ends the hold and this goes
 * with it. A limit that is still there is said in one line. Unless the provider says that no more
 * usage is there, the owner may use the agent anyway until the reset, which itself starts nothing;
 * that button then stands in place of the check, which comes back when it was refused or failed.
 * Where the permission is shown while it is in force (`allowed`), it can be withdrawn.
 */
export function LimitCheck({
  providerId,
  name,
  limits,
  amongAgents = false,
  allowed,
}: {
  readonly providerId: string;
  /** The agent as the screen names it ("Claude Code"). */
  readonly name: string;
  readonly limits: ProviderLimitsSource;
  /** Beside several agents, so the button that may cost money names its own. */
  readonly amongAgents?: boolean;
  /** The permission in force: shown with its withdrawal in place of the check. */
  readonly allowed?: LimitPermission | undefined;
}) {
  const { t, i18n } = useTranslation();
  const now = useNow();
  const queryClient = useQueryClient();
  const checkButton = useRef<HTMLButtonElement>(null);
  const result = useRef<HTMLSpanElement>(null);
  const scope = useId();
  const request = useMutation({
    mutationFn: async (asked: Request): Promise<Answer> => {
      const found: Answer = await (asked.action === 'withdraw'
        ? limits.withdraw!(providerId, asked.allowedAt).then(
            () => ({ state: 'withdrawn' }) as const,
            () => ({ state: 'not-withdrawn' }) as const,
          )
        : // A failed request says as much as a provider that did not answer.
          limits.check!(providerId, asked.action).catch(() => ({ state: 'unchecked' }) as const));
      await Promise.all([
        ...REREAD.map((queryKey) => queryClient.invalidateQueries({ queryKey })),
        limits.onChecked?.(),
      ]);

      return found;
    },
  });
  const { data } = request;
  useEffect(() => {
    // The pressed button is gone or was disabled meanwhile. Never onto the button that may cost
    // money: a second Enter would press it.
    if (data && (document.activeElement ?? document.body) === document.body) {
      (checkButton.current ?? result.current)?.focus({ preventScroll: true });
    }
  }, [data]);
  if (!limits.check) {
    return null;
  }

  const found = request.isPending ? undefined : data;
  const line =
    found?.state === 'unchecked'
      ? t('sessionStart.limitCheck.unchecked')
      : found?.state === 'limit'
        ? t(`sessionStart.limitCheck.extraUsage.${found.extraUsage}`)
        : undefined;
  const allowUntil =
    found?.state === 'limit' && found.extraUsage !== 'off' && request.variables?.action === 'check'
      ? found.until
      : undefined;
  const wholeAccount = (
    <span id={scope} className="text-body-sm text-content-secondary">
      {t('sessionStart.limitCheck.wholeAccount')}
    </span>
  );
  if (allowed) {
    return (
      <div className="grid min-w-0 justify-items-start gap-1" data-limit-check={providerId}>
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
          <span
            ref={result}
            tabIndex={-1}
            className="rounded-control-inline focus-visible:outline-2 focus-visible:outline-focus-ring"
          >
            {t('sessionStart.limitCheck.allowed', {
              time: limitUntilTime(allowed.until, i18n.language, now),
            })}
          </span>
          {limits.withdraw ? (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={request.isPending}
              aria-busy={request.isPending || undefined}
              // The second click of a double click on the permission does not take it back.
              onClick={(event) =>
                event.detail < 2 && request.mutate({ action: 'withdraw', allowedAt: allowed.at })
              }
            >
              {t('sessionStart.limitCheck.withdraw')}
            </Button>
          ) : null}
        </div>
        {wholeAccount}
        <div role="status" className="text-body-sm text-content-secondary empty:hidden">
          {found?.state === 'not-withdrawn' ? t('sessionStart.limitCheck.notWithdrawn') : null}
        </div>
      </div>
    );
  }

  return (
    <div className="grid min-w-0 justify-items-start gap-2" data-limit-check={providerId}>
      {allowUntil ? null : (
        <Button
          ref={checkButton}
          type="button"
          size="sm"
          variant="secondary"
          leadingIcon="refresh"
          disabled={request.isPending}
          aria-busy={request.isPending || undefined}
          onClick={() => request.mutate({ action: 'check' })}
        >
          {request.isPending && request.variables.action !== 'withdraw'
            ? t('workflowExecution.agent.checkingAgain')
            : t('sessionStart.limitCheck.check', { agent: name })}
        </Button>
      )}
      <div
        role="status"
        className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 text-body-sm text-content-secondary empty:hidden"
      >
        {line ? (
          <span
            ref={result}
            tabIndex={-1}
            className="rounded-control-inline focus-visible:outline-2 focus-visible:outline-focus-ring"
          >
            {line}
          </span>
        ) : null}
        {allowUntil ? (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            aria-describedby={scope}
            // The second click of a double click on the check is no permission to spend.
            onClick={(event) => event.detail < 2 && request.mutate({ action: 'allow' })}
          >
            {t(
              amongAgents ? 'sessionStart.limitCheck.allowAgent' : 'sessionStart.limitCheck.allow',
              {
                agent: name,
                time: limitUntilTime(allowUntil, i18n.language, now),
              },
            )}
          </Button>
        ) : null}
      </div>
      {allowUntil ? wholeAccount : null}
    </div>
  );
}
