import { useLayoutEffect, useState, type FormHTMLAttributes, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AppContent,
  AppContentContainer,
  AppWorkspace,
  AppWorkspaceBody,
  Separator,
  cn,
  useWorkspaceLayout,
  useWorkspacePrimaryScroll,
} from '@nevo/ui';
import { useWorkspaceLabels } from '../../../app/navigation/useWorkspaceLabels';
import { createFormWidth } from './createFormLayout';
import { applicationLocationHeader } from '../../../app/navigation/ApplicationLocation';

/**
 * The Primary pane every Create state is shown in (loading, error, the form and
 * its progress page alike). It uses the Focused frame (`fit="bounded"`), the same frame as the
 * Specifications list, so moving between them changes nothing. Inside it every state keeps one
 * reading column (`content-form`), left-aligned, so submitting the form never makes the page jump.
 * Only the two forms (`columns`) may use the wider form measure for their independent sections
 * and local responsive splits.
 *
 * On a phone the page scrolls as on every other screen (the header scrolls away and the floating
 * navigation takes its place, `AppWorkspace`'s default `scroll="workspace"`).
 */
export function CreateShell({
  specId,
  title,
  containerClassName,
  form,
  footer,
  columns = false,
  children,
}: {
  specId?: string;
  /** Names the page in the header and the breadcrumb; the default is the Create form's. */
  title?: string;
  containerClassName?: string;
  /**
   * Makes the pane one form: the scrolling content and the footer are both inside it, so the
   * footer's submit button submits it (also with Enter in a field).
   */
  form?: Omit<FormHTMLAttributes<HTMLFormElement>, 'children' | 'className'>;
  /**
   * Always visible at the bottom of the pane (the primary action and its hint); the content
   * scrolls above it.
   */
  footer?: ReactNode;
  /**
   * The Create forms lay out their own sections within the wider measure; the footer
   * uses the same measure, so its button ends on the form's edge. Every other state, the
   * progress page included, stays at `content-form`.
   */
  columns?: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const pageTitle = title ?? (specId ? t('create.newSession') : t('create.newSpecification'));
  const workspaceLabels = useWorkspaceLabels(pageTitle);

  return (
    <AppWorkspace fit="bounded" labels={workspaceLabels}>
      <AppWorkspace.Primary
        header={applicationLocationHeader({
          title: pageTitle,
          view: specId ? 'new-session' : 'new-specification',
          specId,
        })}
      >
        <CreatePane
          containerClassName={containerClassName}
          form={form}
          footer={footer}
          columns={columns}
        >
          {children}
        </CreatePane>
      </AppWorkspace.Primary>
    </AppWorkspace>
  );
}

/** The scrolling content and the pinned footer, inside the workspace whose layout they follow. */
function CreatePane({
  containerClassName,
  form,
  footer,
  columns,
  children,
}: Pick<Parameters<typeof CreateShell>[0], 'containerClassName' | 'form' | 'footer'> & {
  columns: boolean;
  children: ReactNode;
}) {
  const pageScrolls = useWorkspaceLayout().primaryScrollOwner === 'ambient';
  const pageScroller = useWorkspacePrimaryScroll();
  const [fixedFooter, setFixedFooter] = useState<HTMLDivElement | null>(null);
  const [fixedFooterHeight, setFixedFooterHeight] = useState(0);

  // The fixed footer of the scrolling page takes no space of its own: the spacer below reserves it,
  // and the scroll padding keeps whatever is brought into view above it.
  useLayoutEffect(() => {
    if (!fixedFooter || !pageScroller) {
      return undefined;
    }

    const measure = () => {
      setFixedFooterHeight(fixedFooter.offsetHeight);
      pageScroller.style.scrollPaddingBottom = `${fixedFooter.offsetHeight}px`;
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(fixedFooter);

    return () => {
      observer.disconnect();
      pageScroller.style.scrollPaddingBottom = '';
    };
  }, [fixedFooter, pageScroller]);

  // The scroll area spans the whole pane and the form column sits INSIDE it (the column must not wrap the
  // scroller, which would leave unscrollable side bands and put the scrollbar at the column's
  // edge instead of the pane's). The footer holds the same column, so its button stays aligned
  // with the content. The 16 px inset (`px-4`) is the one the header and the Specifications list
  // use, so moving between the Focused screens never shifts the content edge.
  const column = columns ? 'w-full px-4' : 'w-content-form max-w-full px-4';
  const container = columns ? ({ size: 'full', align: 'start' } as const) : {};
  const body = (
    <>
      {/* The gutter is reserved only at the end, so a classic (space-taking) scrollbar never
          shifts the left-aligned column away from the footer's, which reserves the same gutter.
          The pinned footer is then a sibling under this scroll viewport, never over it, so a field
          focused or revealed inside the viewport (and the message under it) is above the footer. */}
      <AppWorkspaceBody
        scroll="area"
        padding="none"
        className="[&>.scroll-area-viewport]:[scrollbar-gutter:stable]"
      >
        <div className={cn(column, 'py-4 sm:py-6')}>
          <AppContentContainer {...container} className={containerClassName}>
            {children}
          </AppContentContainer>
        </div>
      </AppWorkspaceBody>
      {footer && pageScrolls ? (
        <>
          <div aria-hidden="true" className="shrink-0" style={{ height: fixedFooterHeight }} />
          {/* Fixed, not sticky, as the Session Composer: the stacked workspace clips its content
              between this bar and the element that scrolls. The side border is the sheet's, so both
              columns start at one edge. */}
          <div
            ref={setFixedFooter}
            data-create-pinned-footer=""
            className="workspace-docked-bar fixed inset-x-0 bottom-0 z-20 border-x border-transparent"
          >
            <Separator />
            <div
              className="flex min-h-shell-footer items-center pt-shell-footer-padding"
              style={{ paddingBottom: 'var(--workspace-overlay-bottom, 0.75rem)' }}
            >
              <div className={column}>
                <AppContentContainer {...container}>{footer}</AppContentContainer>
              </div>
            </div>
          </div>
        </>
      ) : footer ? (
        <>
          {/* The same divider and shared shell footer height as the navigation's account row, so
              the two bars line up across the shell; taller only when the hint and the button stack
              on a narrow screen. */}
          <Separator />
          {/* The same end gutter as the scroll area (thin, stable), so both columns have one width
              and the button ends on the form's edge. */}
          <div className="flex min-h-shell-footer shrink-0 items-center overflow-hidden py-shell-footer-padding [scrollbar-gutter:stable] [scrollbar-width:thin]">
            <div className={column}>
              <AppContentContainer {...container}>
                {columns ? <div className={createFormWidth}>{footer}</div> : footer}
              </AppContentContainer>
            </div>
          </div>
        </>
      ) : null}
    </>
  );

  return (
    <AppContent className="w-full">
      {form ? (
        <form {...form} className="flex min-h-0 flex-1 flex-col">
          {body}
        </form>
      ) : (
        body
      )}
    </AppContent>
  );
}
