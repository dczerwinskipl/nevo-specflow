import { Icon, Spinner, type IconGlyph } from '@nevo/ui';
import { Lock } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { message, useMessage, type Message } from '../../../../i18n/message';
import { TextAction } from '../../../../shared/actions';
import { useNow } from '../../../../shared/operations/panel/relativeTime';
import { productIcons } from '../../../../shared/product-icons';
import { branchUpdateRefusalText } from '../../branch-update/api';
import { moment } from '../../change-requests/changeRequestView';
import { GitDetails } from '../../remote/GitNotice';
import { inOrder, type InOrder } from '../model/inOrder';
import type { PageCause } from '../model/actions';
import type { RepositoryPageState } from '../page/useRepositoryPage';
import { Said } from './Row';
import { PAGE_CAUSE_ID } from './Section';
import { WayOutLink } from './WayOutLink';

const CAUSE_ICONS = {
  agent: { icon: productIcons.agent, tone: 'text-content-primary' },
  'agent-unknown': { icon: productIcons.agent, tone: 'text-content-primary' },
  access: { icon: Lock, tone: 'text-content-muted' },
  operation: { icon: 'triangle-alert', tone: 'text-status-attention' },
  specflow: { icon: 'info', tone: 'text-content-muted' },
} as const satisfies Record<PageCause['kind'], { icon: IconGlyph; tone: string }>;

/** In line with the branch's name, after its icon. */
const FACTS =
  'flex flex-wrap items-center gap-x-2 pl-[calc(var(--spacing-icon-md)+0.5rem)] text-body-sm text-content-secondary pointer-coarse:text-body-md';

const NOT_READ = {
  repository: 'git.page.unread',
  files: 'git.page.filesUnread',
  remote: 'git.page.remoteUnread',
} as const;

/** How old what the page shows is, once, and the way to read it again. */
function Freshness({ page }: { readonly page: RepositoryPageState }) {
  const { t, i18n } = useTranslation();
  const say = useMessage();
  const now = useNow();
  const { remote, failure, notRead, isReading, readAt, readAgain, reads } = page;
  const time = (iso: string) => moment(iso, now, i18n.language);
  if (notRead) {
    const text: Message =
      notRead === 'old'
        ? message('git.page.notRead', { time: time(new Date(readAt).toISOString()) })
        : message(NOT_READ[notRead]);

    return (
      <div className={FACTS} role="alert">
        <span>
          {failure ? (branchUpdateRefusalText(failure.error, t) ?? say(text)) : say(text)}
        </span>
        {isReading ? (
          <Busy label={t('git.page.reading')} />
        ) : (
          <TextAction onClick={readAgain}>{t('common.refresh')}</TextAction>
        )}
      </div>
    );
  }

  if (!remote) {
    return null;
  }

  const { fetch } = remote;
  if (fetch.isRunning) {
    return (
      <div className={FACTS}>
        <Busy label={t('git.page.fetching')} />
      </div>
    );
  }

  const isPushUnread = page.after.pushed === 'failed';
  // Signing in is what helps, and its command says how; the age says nothing more.
  const age = fetch.at && !fetch.failure?.isSignIn ? time(fetch.at) : undefined;
  const readAtHost = reads.requests?.status === 'available' ? reads.requests.readAt : undefined;

  return (
    <div className="grid min-w-0 gap-2">
      <div
        className={FACTS}
        {...(fetch.failure ? { role: 'status', 'data-fetch-notice': '' } : {})}
      >
        <span>
          {fetch.failure
            ? `${say(fetch.failure.text)}${age ? ` ${t('git.page.dataFrom', { time: age })}` : ''}`
            : isPushUnread && readAtHost
              ? t('git.page.notRead', { time: time(readAtHost) })
              : age
                ? t('git.page.fetched', { time: age })
                : t('git.page.neverFetched')}
        </span>
        {fetch.run ? (
          <TextAction onClick={fetch.run}>
            {t(fetch.failure || isPushUnread ? 'common.refresh' : 'git.page.fetch')}
          </TextAction>
        ) : null}
      </div>
      {fetch.failure?.detail ? (
        <div className="pl-[calc(var(--spacing-icon-md)+0.5rem)]">
          <GitDetails>{fetch.failure.detail}</GitDetails>
        </div>
      ) : null}
    </div>
  );
}

const Busy = ({ label }: { readonly label: string }) => (
  <span className="flex items-center gap-1.5" role="status">
    <Spinner size="sm" />
    {label}
  </span>
);

const MARK_TONES = {
  done: 'text-status-success',
  check: 'text-status-attention',
  quiet: 'text-content-muted',
} as const satisfies Record<InOrder['mark'], string>;

/** What holds the whole page first; then the branch, and what is in order. */
export function BranchHead({
  page,
  saysNothingYet,
}: {
  readonly page: RepositoryPageState;
  /** The page itself says under it that there is nothing yet. */
  readonly saysNothingYet: boolean;
}) {
  const { t } = useTranslation();
  const say = useMessage();
  const { model, actions, after, remote, reads, update, unread } = page;
  const { cause } = actions;
  const isBusy =
    model.merge !== undefined ||
    update.view !== undefined ||
    update.isRunning ||
    remote?.running !== undefined ||
    reads.git?.operation !== undefined ||
    page.failure !== undefined ||
    unread.has('files') ||
    unread.has('branch');
  const { lines, mark } = isBusy
    ? { lines: [], mark: 'quiet' as const }
    : inOrder(model, {
        news: after.news,
        isFetched:
          reads.remote?.remote === null ||
          (remote !== undefined && !remote.fetch.failure && remote.fetch.at !== undefined),
        isOld: page.notRead === 'old',
        saysNothingYet,
      });

  return (
    <div className="grid min-w-0 gap-4 outline-none" tabIndex={-1} data-branch-line="">
      {cause ? (
        <div id={PAGE_CAUSE_ID} data-page-cause={cause.kind}>
          <Said {...CAUSE_ICONS[cause.kind]}>
            {say(cause.text)} <WayOutLink to={cause.wayOut} page={page} />
          </Said>
        </div>
      ) : null}
      <div className="grid min-w-0 gap-1">
        <div className="flex min-w-0 items-start gap-2">
          <span className="flex h-5 w-icon-md shrink-0 items-center justify-center pointer-coarse:h-6">
            <Icon name={productIcons.repository} size="sm" className="text-content-secondary" />
          </span>
          {/* In full: this is the only place that says it without opening anything. */}
          <span className="min-w-0 text-body-md font-medium wrap-anywhere text-content-primary pointer-coarse:text-title-md">
            {model.branch ?? t('common.unknown')}
          </span>
        </div>
        <Freshness page={page} />
      </div>
      {lines.length > 0 ? (
        <p
          className="flex items-start gap-2 text-body-sm text-content-secondary pointer-coarse:text-body-md"
          data-in-order=""
          {...(mark === 'quiet' ? {} : { role: 'status' })}
        >
          <span className="flex h-[1lh] w-icon-md shrink-0 items-center justify-center">
            <Icon
              name={mark === 'check' ? 'triangle-alert' : 'check'}
              size="sm"
              className={MARK_TONES[mark]}
            />
          </span>
          <span className="flex min-w-0 flex-wrap gap-x-1">
            {lines.map((line) => (
              <span key={line.key}>{say(line)}</span>
            ))}
          </span>
        </p>
      ) : null}
    </div>
  );
}
