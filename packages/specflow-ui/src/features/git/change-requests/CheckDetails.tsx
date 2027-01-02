import { EmptyState, Skeleton } from '@nevo/ui';
import type { ChangeRequestCheck } from '@nevo/specflow-contracts/specs';
import { useTranslation } from 'react-i18next';
import { useMessage, type Message } from '../../../i18n/message';
import { useNow } from '../../../shared/operations/panel/relativeTime';
import { productIcons } from '../../../shared/product-icons';
import { commitTime } from '../repository/times';
import { checkGroups, rowOf } from './checkRows';
import { checkIcon, checkStateText, checkTimeText, type ChecksRead } from './checkTexts';
import { ExternalLink } from './ExternalLink';
import { placeOf } from './failureNote';
import { StatusLine } from './merge/StatusLine';
import { CHECK_DETAILS } from './pageTexts';
import { CiStateIcon } from './stateIcons';

export interface CheckDetailsProps {
  /** `loading`: not read yet; `undefined`: they could not be read. */
  readonly checks: readonly ChangeRequestCheck[] | 'loading' | undefined;
  /** By `checkKey`. */
  readonly checkKey: string;
  readonly read: ChecksRead;
  /** The checks are of another commit than the newest one: what is said in their place. */
  readonly awaited?: Message | undefined;
}

function Errors({ check: { notes } }: { readonly check: ChangeRequestCheck }) {
  return notes?.map((note, index) => {
    const place = placeOf(note);

    return (
      <div key={index} className="grid min-w-0 gap-1">
        <p
          lang="en"
          className="font-mono whitespace-pre-wrap text-content-primary [overflow-wrap:anywhere]"
        >
          {note.message}
        </p>
        {place ? (
          <p className="text-content-secondary [overflow-wrap:anywhere]" title={note.path}>
            {place}
          </p>
        ) : null}
      </div>
    );
  });
}

/** One check in full, beside the page or on a screen of its own: its error, its log and its facts. */
export function CheckDetails({ checks, checkKey, read, awaited }: CheckDetailsProps) {
  const { t, i18n } = useTranslation();
  const say = useMessage();
  const now = useNow();
  if (awaited) {
    return (
      <div className="p-4">
        <StatusLine tone="busy" title={say(awaited)} />
      </div>
    );
  }

  if (checks === 'loading') {
    return (
      <div className="grid gap-3 p-4" role="status" aria-label={t('common.loading')}>
        {['h-5 w-3/5', 'h-4 w-2/5', 'h-4 w-full', 'h-4 w-4/5'].map((shape) => (
          <Skeleton key={shape} className={shape} />
        ))}
      </div>
    );
  }

  const row = rowOf(checkGroups(checks ?? []), checkKey);
  if (!row) {
    return (
      <EmptyState
        variant="pane"
        icon={productIcons.ci}
        title={checks ? say(CHECK_DETAILS.gone) : t('git.changeRequests.unread')}
        description={checks && say(CHECK_DETAILS.goneText)}
      />
    );
  }

  const { check } = row;
  const time = checkTimeText(check, read, i18n.language);
  const at = (iso: string) => commitTime(iso, now, i18n.language);
  const facts: readonly (readonly [Message, string])[] = [
    ...(check.group === undefined ? [] : [[CHECK_DETAILS.workflow, check.group] as const]),
    [CHECK_DETAILS.required, say(check.required ? CHECK_DETAILS.yes : CHECK_DETAILS.no)],
    ...(check.startedAt === undefined ? [] : [[CHECK_DETAILS.start, at(check.startedAt)] as const]),
    ...(check.endedAt === undefined ? [] : [[CHECK_DETAILS.end, at(check.endedAt)] as const]),
  ];

  return (
    <div
      className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-5 p-4 text-body-sm pointer-coarse:text-body-md"
      data-check-details={checkKey}
    >
      <div className="grid min-w-0 gap-2">
        <h3 className="text-body-md font-semibold text-content-primary [overflow-wrap:anywhere] pointer-coarse:text-title-md">
          {check.name}
        </h3>
        <div className="flex min-w-0 items-start gap-2">
          <span className="flex h-[1lh] shrink-0 items-center">
            <CiStateIcon state={checkIcon(row, read)} />
          </span>
          <span className="flex min-w-0 flex-wrap gap-x-2">
            {/* The same words as in a row, here as the beginning of a line. */}
            <span className="inline-block text-content-primary first-letter:uppercase">
              {say(checkStateText(check))}
            </span>
            {time ? <span className="text-content-secondary">{say(time)}</span> : null}
          </span>
        </div>
        <Errors check={check} />
        {check.url ? (
          <span className="flex min-h-6 items-center pointer-coarse:min-h-11">
            <ExternalLink
              href={check.url}
              about={check.name}
              className="pointer-coarse:text-body-md"
            >
              {t(
                check.state === 'waiting'
                  ? 'git.changeRequests.openPage'
                  : 'git.changeRequests.log',
              )}
            </ExternalLink>
          </span>
        ) : null}
      </div>
      <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2">
        {facts.map(([name, value]) => (
          <div key={name.key} className="contents">
            <dt className="text-content-secondary">{say(name)}</dt>
            <dd className="text-content-primary [overflow-wrap:anywhere]">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
