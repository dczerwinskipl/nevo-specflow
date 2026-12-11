import { useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { BackLink, LocationLink } from './LocationLink';
import {
  Breadcrumbs,
  BreadcrumbItem,
  cn,
  hitAreaClassName,
  Icon,
  Typography,
  WorkspaceHeader,
  useWorkspaceCapabilities,
  type WorkspaceHeaderAction,
  type WorkspaceHeaderProps,
} from '@nevo/ui';
import {
  useRouter,
  useRouterState,
  type RegisteredRouter,
  type ValidateLinkOptions,
} from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import type { LucideIcon } from 'lucide-react';
import { productIcons } from '../../shared/product-icons';
import { useSpecificationNavigationSource } from '../../features/specs/overview/useSpecificationNavigationMetadata';
import {
  backParentTitleKey,
  flowBackParent,
  specificationParentTarget,
  specificationsTarget,
} from './backParent';
export type ApplicationView =
  | 'specifications'
  | 'overview'
  | 'sessions'
  | 'tasks'
  | 'documents'
  | 'notes'
  | 'changes'
  | 'repository'
  | 'task'
  | 'document'
  | 'note'
  | 'new-specification'
  | 'new-session'
  | 'session';

/**
 * The icon that says what a screen is (interaction-model.md "Page identity"): an area's own icon, a
 * peer list's collection icon, a stacked item's item icon. Flows (a new Specification or Session)
 * have none.
 */
const viewIcons: Partial<Record<ApplicationView, LucideIcon>> = {
  specifications: productIcons.specification.collection,
  overview: productIcons.overview,
  sessions: productIcons.session.collection,
  tasks: productIcons.task.collection,
  documents: productIcons.document.collection,
  notes: productIcons.note.collection,
  changes: productIcons.changes,
  repository: productIcons.repository,
  task: productIcons.task.item,
  document: productIcons.document.item,
  note: productIcons.note.item,
  session: productIcons.session.item,
};

/**
 * A stacked item the header names by its type ("Task · nevo-2"), never by its own identifier: a Task
 * (its key is a long technical key; the body carries it as secondary metadata with a copy action,
 * interaction-model.md "Visual conventions") and a note (its title is the body's heading, so the
 * header does not repeat it cut to one line).
 */
const typeNamedViews: Partial<Record<ApplicationView, 'taskPage' | 'notePage'>> = {
  task: 'taskPage',
  note: 'notePage',
};

export function applicationLocationHeader({
  title,
  view,
  specId,
  detailLabel,
  actions,
  labels,
}: {
  title: string;
  view: ApplicationView;
  specId?: string;
  detailLabel?: string;
  actions?: readonly WorkspaceHeaderAction[];
  labels?: WorkspaceHeaderProps['labels'];
}) {
  return (
    <LocalizedWorkspaceHeader
      title={title}
      as="span"
      actions={actions ? [...actions] : undefined}
      labels={labels}
      identityContent={
        <ApplicationLocationIdentity
          title={title}
          view={view}
          specId={specId}
          detailLabel={detailLabel}
        />
      }
    />
  );
}

function LocalizedWorkspaceHeader({ labels, ...props }: WorkspaceHeaderProps) {
  const { t } = useTranslation();

  return (
    <WorkspaceHeader {...props} labels={{ moreActions: t('common.moreActions'), ...labels }} />
  );
}

/**
 * A screen's parent in its trail when the visit decides it (a Task opened from the Overview or the
 * Tasks page, spec §5.7): the crumb names that screen and moves as the screen's own Back does.
 */
export interface LocationParent {
  readonly id: 'overview' | 'tasks';
  readonly onNavigate: () => void;
}

export function ApplicationLocationIdentity(props: {
  title: string;
  view: ApplicationView;
  specId?: string;
  detailLabel?: string;
  parent?: LocationParent;
}) {
  const router = useRouter({ warn: false });

  return router?.state.matches.some((match) => match.routeId.startsWith('/_app/')) ? (
    <RoutedIdentity {...props} />
  ) : (
    <span className="text-title-sm text-content-primary">{props.title}</span>
  );
}

function RoutedIdentity({
  title,
  view,
  specId,
  detailLabel,
  parent: visitParent,
}: {
  title: string;
  view: ApplicationView;
  specId?: string;
  detailLabel?: string;
  parent?: LocationParent;
}) {
  const { t } = useTranslation();
  const { supportsSplit } = useWorkspaceCapabilities();
  const model = useApplicationLocationModel(specId, view);
  const { collection, identity, specificationKey, contextNotice } = model;
  const parent = visitParent
    ? {
        label: t(backParentTitleKey[visitParent.id]),
        to: specificationParentTarget(visitParent.id, specId ?? '', collection).to,
        onNavigate: visitParent.onNavigate,
      }
    : model.parent;
  const icon = viewIcons[view];
  // A Task or note page is named by its type; its key or title stays the trail item's tooltip.
  const typeKey = typeNamedViews[view];
  const typeName = typeKey ? t(`applicationNavigation.${typeKey}`) : undefined;
  const itemLabel = typeName ?? detailLabel;
  if (!supportsSplit) {
    // Narrow: the header names the screen with its icon: a peer area, a Task or a note by its name
    // and the Specification's key ("Task · nevo-2"), another stacked item by its own identifier (as
    // a document tab names its file). It carries the context notice in full (two lines fit the
    // 56 px header), so a peer area needs no line in its body.
    return (
      <span className="flex min-w-0 items-center gap-2.5" data-narrow-identity="">
        {icon ? <Icon name={icon} size="md" className="text-content-secondary" /> : null}
        <span className="grid min-w-0">
          <span className="flex min-w-0 items-baseline gap-1.5">
            <span className="truncate text-title-sm text-content-primary">
              {itemLabel ?? title}
            </span>
            {specificationKey && (typeName || !detailLabel) ? (
              <span className="shrink-0 whitespace-nowrap text-body-sm text-content-secondary">
                · {specificationKey}
              </span>
            ) : null}
          </span>
          {contextNotice ? (
            <span className="line-clamp-2 text-body-sm text-content-secondary" role="status">
              {contextNotice}
            </span>
          ) : null}
        </span>
      </span>
    );
  }

  return (
    <RegionalLocation title={title}>
      <Breadcrumbs label={t('applicationNavigation.location')} className="min-w-0">
        {[
          <BreadcrumbItem key="collection" current={!specId && view !== 'new-specification'}>
            {specId || view === 'new-specification' ? (
              <LocationLink
                to="/"
                search={{ collection }}
                aria-label={t('applicationNavigation.allSpecifications')}
              >
                {t('navigation.specifications')}
              </LocationLink>
            ) : (
              // The list itself: named with its collection icon, as the Narrow header names it.
              <LocationItem icon={icon}>{title}</LocationItem>
            )}
          </BreadcrumbItem>,
          ...(specId
            ? [
                <BreadcrumbItem key="specification" current={false}>
                  <LocationLink
                    className="block max-w-48"
                    title={identity}
                    aria-label={identity}
                    to="/specs/$specId"
                    params={{ specId }}
                    search={{ collection }}
                  >
                    {/* Truncated inside: the link's own box keeps its hit area unclipped. */}
                    <LocationItem icon={productIcons.specification.item}>{identity}</LocationItem>
                  </LocationLink>
                </BreadcrumbItem>,
              ]
            : []),
          ...(parent
            ? [
                <BreadcrumbItem key="parent" current={false}>
                  {parent.to && specId ? (
                    <LocationLink
                      to={parent.to}
                      params={{ specId }}
                      search={{ collection }}
                      {...('onNavigate' in parent
                        ? {
                            // The same move as the screen's Back (a step back to that visit).
                            onClick: (event: MouseEvent) => {
                              if (event.metaKey || event.ctrlKey || event.shiftKey) {
                                return;
                              }

                              event.preventDefault();
                              parent.onNavigate();
                            },
                          }
                        : {})}
                    >
                      {parent.label}
                    </LocationLink>
                  ) : (
                    parent.label
                  )}
                </BreadcrumbItem>,
              ]
            : []),
          ...(specId || view === 'new-specification'
            ? [
                <BreadcrumbItem key="view" current title={detailLabel}>
                  {itemLabel ? (
                    <LocationItem icon={icon} className="max-w-56">
                      {itemLabel}
                    </LocationItem>
                  ) : (
                    title
                  )}
                </BreadcrumbItem>,
              ]
            : []),
        ]}
      </Breadcrumbs>
    </RegionalLocation>
  );
}

/** One trail item: its type's icon, then its name, cut to one line. */
function LocationItem({
  icon,
  className,
  children,
}: {
  icon?: LucideIcon;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span className={cn('flex min-w-0 items-center gap-1.5', className)}>
      {icon ? <Icon name={icon} size="sm" /> : null}
      <span className="min-w-0 truncate">{children}</span>
    </span>
  );
}

function useApplicationLocationModel(specId: string | undefined, view: ApplicationView) {
  const { t } = useTranslation();
  const collection = useRouterState({
    select: (s) =>
      s.location.search.collection === 'archive' ? ('archive' as const) : ('current' as const),
  });
  const navigation = useSpecificationNavigationSource(specId ?? null);
  const metadata = navigation.metadata;
  const identity = metadata?.key ?? metadata?.title ?? t('specification.title');
  // Only a settled failure is reported; loading is never presented as "unavailable".
  const contextNotice =
    navigation.status === 'failed' || navigation.status === 'denied' || metadata?.stale
      ? t(
          metadata?.stale
            ? 'applicationNavigation.staleContext'
            : 'applicationNavigation.contextUnavailable',
        )
      : undefined;
  const parent =
    view === 'document'
      ? { label: t('specification.viewDocuments'), to: '/specs/$specId/documents' as const }
      : view === 'session' || view === 'new-session'
        ? { label: t('specification.viewSessions'), to: '/specs/$specId/sessions' as const }
        : view === 'task'
          ? { label: t('specification.viewTasks'), to: '/specs/$specId/tasks' as const }
          : view === 'note'
            ? { label: t('specification.viewNotes'), to: '/specs/$specId/notes' as const }
            : undefined;

  return {
    collection,
    identity,
    specificationKey: metadata?.key,
    contextNotice,
    parent,
  };
}

/**
 * The Narrow body Back of a flow page (a Create step, a new Session): "Back to <list>", the list
 * the flow was started from. Peer areas of a Specification (Overview, Sessions, Tasks, Documents,
 * Changes, Repository) never show one: they keep the navigation trigger, and the location trail
 * carries the way back on split layouts.
 */
export function FlowParentBack({
  specId,
  view,
  sessionsDisabled = false,
}: {
  specId?: string;
  view: 'new-specification' | 'new-session';
  /** A refused Session start because Sessions are off: the way back is the Overview. */
  sessionsDisabled?: boolean;
}) {
  const { t } = useTranslation();
  const router = useRouter({ warn: false });
  const { supportsSplit } = useWorkspaceCapabilities();
  const collection = useApplicationCollection();
  if (
    !router?.state.matches.some((match) => match.routeId.startsWith('/_app/')) ||
    supportsSplit ||
    (view === 'new-session' && !specId)
  ) {
    return null;
  }

  const parent = flowBackParent(view, sessionsDisabled);
  const label = t('navigation.backTo', { parent: t(backParentTitleKey[parent]) });

  return parent === 'specifications' || !specId ? (
    <FlowBack label={label} link={specificationsTarget(collection)} />
  ) : (
    <FlowBack label={label} link={specificationParentTarget(parent, specId, collection)} />
  );
}

export function ViewPageTitle({
  children,
  className = 'mb-6',
}: {
  children: string;
  className?: string;
}) {
  return (
    <Typography
      as="h1"
      variant="title-lg"
      tabIndex={-1}
      className={`${className} text-content-primary outline-none [overflow-wrap:anywhere]`}
      data-page-title
    >
      {children}
    </Typography>
  );
}

const flowBackButtonClassName = [
  'inline-flex min-w-0 items-center gap-1.5 text-content-secondary outline-none focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-50',
  hitAreaClassName,
].join(' ');

function FlowBackContent({ children }: { children: ReactNode }) {
  return (
    // One flex row: the DS Link wraps its children in a label span, so the icon and text must
    // not rely on the anchor being the flex container.
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <Icon name="arrow-right" size="sm" className="shrink-0 rotate-180" />
      <span>{children}</span>
    </span>
  );
}

/**
 * The one body Back control. Body backs exist only in flows (Create steps, a new Session, the
 * return to a Session from a document or the documentation); every other way back is the header
 * Back of a stacked screen or the location trail. It owns its look and has no outer spacing: it is
 * the first row of its region and takes that region's gap. Its label names the target
 * ("Back to <parent>") unless it is a flow step ("Change method").
 */
export function FlowBack<TLink>({
  label,
  link,
  onBack,
  disabled,
}: {
  label: string;
  /** The target's router link options (a link: it can be opened in a new tab), type-checked. */
  link?: ValidateLinkOptions<RegisteredRouter, TLink>;
  /** A local flow step without an address (a button). */
  onBack?: () => void;
  disabled?: boolean;
}) {
  return (
    <Typography as="div" variant="body-sm" data-flow-back="">
      {link ? (
        <BackLink {...link}>
          <FlowBackContent>{label}</FlowBackContent>
        </BackLink>
      ) : (
        <button
          type="button"
          className={flowBackButtonClassName}
          disabled={disabled}
          onClick={onBack}
        >
          <FlowBackContent>{label}</FlowBackContent>
        </button>
      )}
    </Typography>
  );
}

export function useApplicationCollection() {
  return useRouterState({
    select: (s) =>
      s.location.search.collection === 'archive' ? ('archive' as const) : ('current' as const),
  });
}

export function ApplicationSessionBack({
  sessionId,
  sessionTitle,
  collection,
}: {
  /** Callers still pass the Specification; the Session route is top-level and needs only its id. */
  specId?: string;
  sessionId: string;
  /** Names the Session when the caller knows its title ("Back to <title>", else "Back to Session"). */
  sessionTitle?: string;
  collection: 'current' | 'archive';
}) {
  const { t } = useTranslation();

  return (
    <FlowBack
      label={t('navigation.backTo', { parent: sessionTitle ?? t('managedSession.title') })}
      link={{ to: '/sessions/$sessionId', params: { sessionId }, search: { collection } }}
    />
  );
}

/**
 * Wide location trail. When the trail does not fit (e.g. a compact Primary beside a Secondary),
 * only the current title is shown: the persistent navigation already shows the location, so a
 * second overflow control next to the header actions would be redundant.
 */
function RegionalLocation({ title, children }: { title: string; children: ReactNode }) {
  const host = useRef<HTMLDivElement>(null),
    measure = useRef<HTMLDivElement>(null);
  const [compact, setCompact] = useState(false);
  useLayoutEffect(() => {
    const element = host.current;
    if (!element) {
      return;
    }

    const update = () => setCompact((measure.current?.scrollWidth ?? 0) > element.clientWidth);
    const observer = new ResizeObserver(update);
    observer.observe(element);
    if (measure.current) {
      observer.observe(measure.current);
    }

    update();

    return () => observer.disconnect();
  }, [title, children]);

  return (
    <div
      ref={host}
      className="relative flex min-w-0 items-center gap-2"
      data-application-location={compact ? 'compact' : 'full'}
    >
      <div
        ref={measure}
        aria-hidden
        inert
        className="invisible pointer-events-none absolute flex w-max items-center gap-2"
      >
        {children}
      </div>
      {compact ? (
        <span className="truncate text-title-sm text-content-primary" title={title}>
          {title}
        </span>
      ) : (
        children
      )}
    </div>
  );
}
