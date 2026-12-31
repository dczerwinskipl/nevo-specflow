import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { Button, Spinner, cn } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../../i18n/message';
import { Details } from '../../../../shared/actions';
import { SettingList } from '../../branch-update/paths';
import type { ActionState } from '../model/actions';

/** Of the page's own cause: every button it holds is described by it. */
export const PAGE_CAUSE_ID = 'repository-cause';

export const Note = ({ children }: { readonly children: ReactNode }) => (
  <p className="text-body-sm text-content-secondary pointer-coarse:text-body-md">{children}</p>
);

export const headingClassName =
  'min-w-0 text-body-md font-semibold text-content-primary pointer-coarse:text-title-md';

/** Text actions under the lines, in line with their text; on touch each has its 44 px. */
export const LINKS =
  'flex min-h-6 flex-wrap items-center gap-x-4 text-body-sm empty:hidden pointer-coarse:min-h-11 pointer-coarse:text-body-md';

export interface SectionAction {
  readonly label: string;
  readonly state: ActionState;
  readonly onPress: () => void;
  /** After the reason it waits for. */
  readonly wayOut?: ReactNode;
  /** To find the button again after its dialog. */
  readonly marker?: 'data-create-pull-request' | 'data-move-commits';
}

/**
 * Focus does not fall out of the page with what held it: the button gives way to its progress, and
 * the section goes once nothing waits in it.
 */
export function useFocusPassedOn(next: (from: HTMLElement) => HTMLElement | null | undefined) {
  const own = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const place = own.current;

    return () => {
      if (place?.contains(document.activeElement)) {
        next(place)?.focus();
      }
    };
  }, [next]);

  return own;
}

const toHeading = (from: HTMLElement) => from.closest<HTMLElement>('[data-section-action]');
export const toBranch = (from: HTMLElement) =>
  from.closest('[data-repository-page]')?.querySelector<HTMLElement>('[data-branch-line]');

/** Holds the place of an action, also while there is no button to press in it. */
function ActionPlace({ children }: { readonly children: ReactNode }) {
  const own = useFocusPassedOn(toBranch);

  return (
    <span
      ref={own}
      className="-my-1 ml-auto flex shrink-0 items-center gap-2 outline-none"
      tabIndex={-1}
      data-section-action=""
    >
      {children}
    </span>
  );
}

function ActionButton({ children }: { readonly children: ReactNode }) {
  const own = useFocusPassedOn(toHeading);

  return (
    <span ref={own} className="contents">
      {children}
    </span>
  );
}

/**
 * The action of a section or of a row: a secondary button, and nothing else on the page is a stronger
 * one. Held, the button stays; running, a spinner takes its place.
 */
export const SectionActionButton = (props: {
  readonly action: SectionAction;
  readonly reasonId: string;
}) => (
  <ActionPlace>
    <ActionState {...props} />
  </ActionPlace>
);

/** Why the action waits, unless the page says it once for all of them. */
export function HeldReason({
  action,
  id,
}: {
  readonly action: SectionAction | undefined;
  readonly id: string;
}) {
  const { t } = useTranslation();
  const say = useMessage();
  const { reason, settings } = action?.state.kind === 'held' ? action.state : {};

  return reason ? (
    <>
      <div id={id}>
        <Note>
          {say(reason)} {action?.wayOut}
        </Note>
      </div>
      {settings ? (
        <Details label={t('git.branchUpdate.blocker.showSettings')}>
          <SettingList names={settings} />
        </Details>
      ) : null}
    </>
  ) : null;
}

function ActionState({
  action: { label, state, onPress, marker },
  reasonId,
}: {
  readonly action: SectionAction;
  readonly reasonId: string;
}) {
  const say = useMessage();

  return state.kind === 'running' ? (
    <span
      className="flex h-control-sm items-center gap-1.5 text-body-sm text-content-secondary pointer-coarse:text-body-md"
      role="status"
    >
      <Spinner size="sm" />
      {say(state.label)}
    </span>
  ) : (
    <ActionButton>
      <Button
        size="sm"
        variant="secondary"
        disabled={state.kind === 'held'}
        {...(state.kind === 'held'
          ? { 'aria-describedby': state.reason ? reasonId : PAGE_CAUSE_ID }
          : {})}
        {...(marker ? { [marker]: '' } : {})}
        onClick={onPress}
      >
        {label}
      </Button>
    </ActionButton>
  );
}

/** One section of the page; its action stands at the end of its heading. */
export function Section({
  marker,
  title,
  count,
  action,
  link,
  lead,
  children,
}: {
  readonly marker: string;
  readonly title: string;
  /** How many there are, when not all of them are listed below. */
  readonly count?: string | undefined;
  readonly action?: SectionAction | undefined;
  /** In the place of the action, when what to do is on another page: a link that looks like one. */
  readonly link?: ReactNode;
  /** What to know before the list, at the same distance from the heading as a reason. */
  readonly lead?: ReactNode;
  readonly children?: ReactNode;
}) {
  const reasonId = `repository-${marker}-reason`;
  const headingId = `repository-${marker}-heading`;

  return (
    <section
      className={cn(
        'grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 border-t border-divider-section pt-4',
        // A row brings its own space; a sentence at the end does not.
        children ? 'pb-3' : 'pb-4',
      )}
      aria-labelledby={headingId}
      data-repository-section={marker}
    >
      <div className="grid min-w-0 gap-2">
        {/* On touch the button's 44 px end where the first row begins. */}
        <div
          className={cn(
            'flex min-w-0 flex-wrap items-center gap-2',
            (action ?? link) && 'min-h-6 pointer-coarse:min-h-9',
          )}
        >
          <h2 id={headingId} className={headingClassName}>
            {title}
          </h2>
          {count ? <span className="text-body-sm text-content-muted">{count}</span> : null}
          {action ? (
            <SectionActionButton action={action} reasonId={reasonId} />
          ) : link ? (
            <ActionPlace>{link}</ActionPlace>
          ) : null}
        </div>
        <HeldReason action={action} id={reasonId} />
        {lead}
      </div>
      {children}
    </section>
  );
}
