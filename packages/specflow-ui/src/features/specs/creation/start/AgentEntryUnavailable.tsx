import { useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Typography } from '@nevo/ui';
import { formatList } from '../../../../i18n/formatList';
import { useMessage } from '../../../../i18n/message';
import { TextAction } from '../../../../shared/actions/TextAction';
import { useNow } from '../../../../shared/operations/panel/relativeTime';
import {
  AgentDiagnosisPanel,
  agentAvailability,
  agentStatusText,
  diagnosable,
  limitResetText,
  recheckCanHelp,
} from '../../../sessions';
import type { AgentCatalogue } from '../../../sessions';

/** "CLI not found" keeps its acronym; "Needs sign-in" reads "needs sign-in" after a colon. */
function lowerFirst(value: string) {
  return /^.\p{Ll}/u.test(value) ? value.charAt(0).toLowerCase() + value.slice(1) : value;
}

/** Every agent was checked and none can start. A failed check is said in the Agent section. */
export function noAgentCanStart(agents: AgentCatalogue): boolean {
  if (agents.status !== 'ready') {
    return false;
  }

  const summary = agentAvailability(agents.catalogue);

  return summary.kind !== 'all' && summary.kind !== 'some';
}

/**
 * No agent can start. Said by the switch, never again as a problem of a field: there is no field
 * that would fix it.
 */
export type NoAgentCatalogue = Extract<AgentCatalogue, { status: 'ready' }>;

/**
 * Why no agent can start, under the way to start: one short line naming each agent and what stops
 * it, then **How to fix** (the Session start screen's diagnosis panel) and **Check again**. While a
 * check gave no result it says that instead, and Check again comes first. It goes away once an agent
 * can start; focus inside it then moves to `focusFallback` (the switch).
 */
export function AgentEntryUnavailable({
  agents,
  refreshing,
  onRefresh,
  focusFallback,
}: {
  agents: NoAgentCatalogue;
  refreshing: boolean;
  onRefresh: () => void;
  focusFallback: () => HTMLElement | null | undefined;
}) {
  const { t, i18n } = useTranslation();
  const text = useMessage();
  const now = useNow();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const fallback = useRef(focusFallback);
  useLayoutEffect(() => {
    fallback.current = focusFallback;
  });
  useLayoutEffect(() => {
    const notice = root.current;

    return () => {
      if (notice?.contains(document.activeElement)) {
        fallback.current()?.focus();
      }
    };
  }, []);

  const summary = agentAvailability(agents.catalogue);
  const unavailable = summary.kind !== 'all' && summary.kind !== 'empty' ? summary.unavailable : [];
  // One that is only held has nothing to fix; when the first of them can start again is said instead.
  const explained = diagnosable(unavailable);
  const reset = limitResetText(
    t,
    unavailable
      .flatMap(({ held }) => held?.until ?? [])
      .sort((a, b) => Date.parse(a) - Date.parse(b))[0],
    i18n.language,
    now,
  );
  const undetermined = summary.kind === 'undetermined';
  const { demo } = agents.catalogue;
  const line =
    summary.kind === 'empty'
      ? t('create.start.agentUnavailable.empty')
      : t(
          undetermined
            ? 'create.start.agentUnavailable.undetermined'
            : 'create.start.agentUnavailable.none',
          {
            reasons: formatList(
              unavailable.map((provider) =>
                t('sessionStart.diagnostics.oneUnavailable', {
                  provider: provider.title,
                  status: lowerFirst(agentStatusText(provider, demo, text)),
                }),
              ),
              i18n.resolvedLanguage,
            ),
          },
        );
  const recheck = unavailable.length === 0 || unavailable.some(recheckCanHelp);
  const checkAgain = recheck && (
    <TextAction disabled={refreshing} aria-busy={refreshing || undefined} onClick={onRefresh}>
      {t('sessionStart.diagnostics.checkAgain')}
    </TextAction>
  );

  return (
    <div ref={root} role="status" className="grid gap-1">
      <Typography as="p" variant="body-sm" className="text-content-secondary">
        {reset ? `${line} ${reset}` : line}
      </Typography>
      <p className="m-0 flex flex-wrap gap-x-4 gap-y-1 text-body-sm">
        {undetermined && checkAgain}
        {explained.length > 0 && (
          <TextAction ref={trigger} aria-haspopup="dialog" onClick={() => setOpen(true)}>
            {t('sessionStart.diagnostics.howToFix')}
          </TextAction>
        )}
        {!undetermined && checkAgain}
      </p>
      {explained.length > 0 && (
        <AgentDiagnosisPanel
          open={open}
          onOpenChange={setOpen}
          agents={explained}
          refreshing={refreshing}
          onRefresh={onRefresh}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            (trigger.current ?? focusFallback())?.focus();
          }}
        />
      )}
    </div>
  );
}
