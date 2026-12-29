import type { ReactNode } from 'react';
import type { ChangeRequestCheck } from '@nevo/specflow-contracts/specs';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { duration } from './changeRequestView';
import { checkRows, secondsOf, type CheckRow } from './checkRows';
import { ExternalLink } from './ExternalLink';
import { placeOf } from './failureNote';
import { RowDisclosure, rowClassName } from './RowDisclosure';
import { CiStateIcon } from './stateIcons';

interface CheckListProps {
  readonly checks: readonly ChangeRequestCheck[];
  /** When the checks were read: how long one has been running is as of then. */
  readonly readAt: string | undefined;
  readonly stale: boolean;
}

/** What a row says beside the name: a state the icon does not tell alone, or how long it took. */
function sideText(
  check: ChangeRequestCheck,
  { readAt, stale }: Pick<CheckListProps, 'readAt' | 'stale'>,
  { optional, folded }: { readonly optional: boolean; readonly folded: boolean },
  t: TFunction,
  locale: string,
): string | undefined {
  switch (check.state) {
    case 'expected':
    case 'queued':
      return t('git.changeRequests.check.notStarted');
    case 'waiting':
      // Its link says what to do about it.
      return folded || !check.url ? t('git.changeRequests.check.waiting') : undefined;
    case 'skipped':
      return t('git.changeRequests.check.skipped');
    case 'cancelled':
      return t(`git.changeRequests.check.${optional ? 'cancelledOptional' : 'cancelled'}`);
    case 'running':
    case 'passed':
    case 'failed': {
      if (check.state === 'failed' && optional) {
        return t('git.changeRequests.check.optional');
      }

      const seconds = check.state === 'running' && stale ? undefined : secondsOf(check, readAt);

      return seconds === undefined ? undefined : duration(seconds, locale);
    }
  }
}

function Notes({ check }: { readonly check: ChangeRequestCheck }) {
  const { t } = useTranslation();

  return (
    <div className="grid min-w-0 gap-3 pb-2.5 pl-5.5 text-body-sm text-content-secondary">
      {check.notes?.map((note, index) => {
        const place = placeOf(note);

        return (
          <div key={index} className="grid min-w-0 gap-1">
            <p
              lang="en"
              className="max-h-60 overflow-y-auto font-mono whitespace-pre-wrap text-content-primary [overflow-wrap:anywhere]"
            >
              {note.message}
            </p>
            {place ? (
              <span className="[overflow-wrap:anywhere]" title={note.path}>
                {place}
              </span>
            ) : null}
          </div>
        );
      })}
      {check.url ? (
        <span className="-mt-2 flex h-4 items-center">
          <ExternalLink href={check.url} about={check.name}>
            {t('git.changeRequests.log')}
          </ExternalLink>
        </span>
      ) : null}
    </div>
  );
}

function Row({
  row: { check, group },
  folded,
  optional,
  side,
}: {
  readonly row: CheckRow;
  readonly folded: boolean;
  readonly optional: boolean;
  readonly side: string | undefined;
}) {
  const { t } = useTranslation();
  const { name, state, url } = check;
  const failed = state === 'failed' || state === 'cancelled';
  const link: ReactNode =
    url && !folded && (failed || state === 'waiting') ? (
      <ExternalLink href={url} about={name}>
        {t(failed ? 'git.changeRequests.log' : 'git.changeRequests.openPage')}
      </ExternalLink>
    ) : null;
  const content = (
    <>
      <CiStateIcon state={state === 'cancelled' && optional ? 'skipped' : state} />
      <span className="min-w-0 flex-1 text-content-primary [overflow-wrap:anywhere]">
        {name}
        {group ? <span className="text-body-sm text-content-secondary"> · {group}</span> : null}
      </span>
      {side ? (
        <span className="shrink-0 text-body-sm whitespace-nowrap text-content-secondary">
          {side}
        </span>
      ) : null}
    </>
  );

  return (
    <li data-check-state={state}>
      {failed && check.notes?.length ? (
        <RowDisclosure row={content} chevron="end">
          <Notes check={check} />
        </RowDisclosure>
      ) : (
        <div className={rowClassName}>
          {content}
          {/* 12 px from the time to the action. */}
          {link ? <span className="ml-1 flex shrink-0">{link}</span> : null}
        </div>
      )}
    </li>
  );
}

/** The checks: what broke, runs or waits is always there; the rest is one line until opened. */
export function CheckList({ checks, readAt, stale }: CheckListProps) {
  const { t, i18n } = useTranslation();
  const { shown, folded, counts } = checkRows(checks);
  const requires = checks.some(({ required }) => required);
  const rows = (of: readonly CheckRow[], isFolded: boolean) =>
    of.map((row) => {
      const optional = requires && !row.check.required;

      return (
        <Row
          key={row.check.id}
          row={row}
          folded={isFolded}
          optional={optional}
          side={sideText(
            row.check,
            { readAt, stale },
            { optional, folded: isFolded },
            t,
            i18n.language,
          )}
        />
      );
    });
  const summary = [
    counts.passed > 0 ? t('git.changeRequests.folded.passed', { count: counts.passed }) : '',
    counts.skipped > 0 ? t('git.changeRequests.folded.skipped', { count: counts.skipped }) : '',
    counts.waiting > 0 ? t('git.changeRequests.folded.waiting', { count: counts.waiting }) : '',
  ]
    .filter(Boolean)
    .join(', ');

  return shown.length === 0 && folded.length === 0 ? null : (
    // The first row is taller than its text: 24 px are seen above it, on touch too.
    <ul
      className="-mt-2 grid min-w-0 divide-y divide-divider pointer-coarse:-mt-3"
      data-check-list=""
    >
      {rows(shown, false)}
      {folded.length > 0 ? (
        <li>
          <RowDisclosure
            row={<span className="min-w-0">{summary}</span>}
            chevron="start"
            className="text-content-secondary"
          >
            <ul className="grid min-w-0 divide-y divide-divider border-t border-divider">
              {rows(folded, true)}
            </ul>
          </RowDisclosure>
        </li>
      ) : null}
    </ul>
  );
}
