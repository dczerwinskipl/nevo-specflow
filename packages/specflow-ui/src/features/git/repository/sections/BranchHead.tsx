import type { ReactNode } from 'react';
import { Icon, Spinner, cn, type IconGlyph } from '@nevo/ui';
import { Lock } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { message, useMessage, type Message } from '../../../../i18n/message';
import { TextAction } from '../../../../shared/actions';
import { useNow } from '../../../../shared/operations/panel/relativeTime';
import { productIcons } from '../../../../shared/product-icons';
import { branchUpdateRefusalText } from '../../branch-update/api';
import { moment } from '../../change-requests/changeRequestView';
import { GitDetails } from '../../remote/GitNotice';
import type { PageCause } from '../model/actions';
import type { BranchPageState } from '../page/branchPageState';
import { FETCH_MARKER } from './NextStep';
import { Said } from './Row';
import { PAGE_CAUSE_ID } from './Section';
import { WayOutLink } from './WayOutLink';

const CAUSE_ICONS = {
  agent: { icon: productIcons.agent, tone: 'text-content-primary' },
  'agent-unknown': { icon: productIcons.agent, tone: 'text-content-primary' },
  'in-use': { icon: 'info', tone: 'text-content-muted' },
  access: { icon: Lock, tone: 'text-content-muted' },
  'off-limits': { icon: Lock, tone: 'text-content-muted' },
  'folder-missing': { icon: 'triangle-alert', tone: 'text-status-attention' },
  unmanaged: { icon: 'info', tone: 'text-content-muted' },
  operation: { icon: 'triangle-alert', tone: 'text-status-attention' },
  specflow: { icon: 'info', tone: 'text-content-muted' },
  closing: { icon: 'busy', tone: 'text-status-info' },
  'closing-waits': { icon: 'triangle-alert', tone: 'text-status-attention' },
  'closing-failed': { icon: 'circle-alert', tone: 'text-status-danger' },
} as const satisfies Record<PageCause['kind'], { icon: IconGlyph | 'busy'; tone: string }>;

/** In line with the branch's name, after its icon. */
const FACTS =
  'flex flex-wrap items-center gap-x-2 pl-[calc(var(--spacing-icon-md)+0.5rem)] text-body-sm text-content-secondary pointer-coarse:text-body-md';

const NOT_READ = {
  repository: 'git.page.unread',
  files: 'git.page.filesUnread',
  remote: 'git.page.remoteUnread',
} as const;

/** How old what the page shows is, once, and the way to read it again. */
function Freshness({ page }: { readonly page: BranchPageState }) {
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

  // Of the integration branch there is nothing that it goes to.
  const target = page.model.isIntegration ? undefined : page.model.target;
  if (!remote) {
    return target ? <div className={FACTS}>{t('git.page.head.target', { target })}</div> : null;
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
  const hasNotice = fetch.failure !== undefined || isPushUnread;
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
              : target
                ? age
                  ? t('git.page.head.fetched', { target, time: age })
                  : t('git.page.head.neverFetched', { target })
                : age
                  ? t('git.page.fetched', { time: age })
                  : t('git.page.neverFetched')}
        </span>
        {fetch.run ? (
          // With something to read again it belongs to the sentence that says so.
          <TextAction className={cn(!hasNotice && 'ml-auto')} onClick={fetch.run} {...FETCH_MARKER}>
            {t(hasNotice ? 'common.refresh' : 'git.page.fetch')}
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

/** What holds the whole page first; then the branch, where it goes, and how fresh that is. */
export function BranchHead({
  page,
  children,
}: {
  readonly page: BranchPageState;
  /** What else belongs to the name of the branch. */
  readonly children?: ReactNode;
}) {
  const { t } = useTranslation();
  const say = useMessage();
  const { model, actions } = page;
  const { cause } = actions;
  const why = cause && say(cause.text);
  const isClosing = cause?.kind.startsWith('closing') === true;

  return (
    <div className="grid min-w-0 gap-4 outline-none" tabIndex={-1} data-branch-line="">
      {cause ? (
        <div id={PAGE_CAUSE_ID} data-page-cause={cause.kind}>
          <Said {...CAUSE_ICONS[cause.kind]}>
            {isClosing ? (
              <span className="block font-medium">{t('git.next.closing.title')} </span>
            ) : null}
            {/* What a closing waits for is a title elsewhere, without the period. */}
            {why?.endsWith('.') ? why : t('git.page.sentence', { text: why })}{' '}
            <WayOutLink to={cause.wayOut} page={page} />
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
        {children}
      </div>
    </div>
  );
}
