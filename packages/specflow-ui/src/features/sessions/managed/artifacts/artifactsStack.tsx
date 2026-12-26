import { useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AppContent,
  AppWorkspaceBody,
  EmptyState,
  InformationList,
  Typography,
  WorkspaceHeaderIdentity,
  cn,
  defineSecondaryStack,
  useSecondaryNavigation,
  useSecondaryStack,
  useWorkspaceCapabilities,
  useWorkspaceLayout,
  type SecondaryStackDefinition,
  type WorkspaceHeaderAction,
} from '@nevo/ui';
import { artifactAddress } from '@nevo/specflow-contracts/sessions';
import { translateNow } from '../../../../i18n/message';
import type { OpenSecondaryStack } from '../../extensions/sessionWorkflowNotices';
import { ContextSkeletonRows } from '../context/ContextSectionFrame';
import { ArtifactContent } from './ArtifactContent';
import { ArtifactRow } from './ArtifactRow';
import { useArtifactsPanel, type ShownArtifact } from './artifactsPanel';
import { HtmlStage } from './html/HtmlStage';
import { useHtmlActions } from './html/htmlActions';
import { useArtifactPreview } from './html/previewContext';
import { ArtifactsNotRead, useListRetry } from './ArtifactsNotRead';
import { useArtifactVersion, useLatestVersion, useSessionArtifacts } from './sessionArtifacts';
import { VersionLine } from './VersionLine';

/**
 * The Session panel's one Artifacts tab: the list, and an artifact opened from it as the next level
 * of the same tab. In the phone's Context flow the same two screens are steps of that flow. Which
 * artifact is shown is the panel's state (`ArtifactsPanel`), not a page's parameter, so opening
 * another one from the conversation changes the open tab instead of adding to it.
 */
interface Pages {
  list: Record<never, never>;
  artifact: Record<never, never>;
}
type Root = Record<never, never>;

function ArtifactList() {
  const { t } = useTranslation();
  const stack = useSecondaryStack<Pages>();
  const artifacts = useSessionArtifacts();
  const panel = useArtifactsPanel();
  useEffect(() => {
    // Opened from outside at an artifact: the list stays under it as the way back.
    if (panel?.takeRequest() === 'artifact') {
      void stack.navTo('artifact');
    }
    // One answer per request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panel?.requested]);
  const { target, retry } = useListRetry<HTMLDivElement>();
  const items = artifacts?.items;

  return (
    <AppContent className="h-full w-full">
      <AppWorkspaceBody scroll="area" contentClassName="flex min-h-full flex-col">
        {items?.length === 0 ? (
          <EmptyState variant="pane" title={t('managedSession.artifacts.empty')} />
        ) : (
          <div
            ref={target}
            tabIndex={-1}
            className="w-full outline-none"
            aria-busy={!items && !artifacts?.failed}
          >
            {items ? (
              <InformationList>
                {items.map((artifact) => (
                  <ArtifactRow
                    key={artifact.artifactId}
                    artifact={artifact}
                    onOpen={() => {
                      const { artifactId, version, title } = artifact;
                      panel?.show({ artifactId, version, title });
                      void stack.navTo('artifact');
                    }}
                  />
                ))}
              </InformationList>
            ) : artifacts?.failed ? (
              <ArtifactsNotRead onRetry={retry} />
            ) : (
              <ContextSkeletonRows rows={['identity', 'identity', 'identity']} />
            )}
          </div>
        )}
      </AppWorkspaceBody>
    </AppContent>
  );
}

/** The HTML version the tab shows, once it is known to be one. */
function useShownHtml() {
  const shown = useArtifactsPanel()?.shown;
  const { data } = useArtifactVersion(shown?.artifactId, shown?.version ?? 1);

  return data?.artifact.type === 'html' ? shown : undefined;
}

function ArtifactScreen() {
  const { mode } = useWorkspaceLayout();
  const html = useShownHtml();
  const stack = useSecondaryStack<Pages>();
  const panel = useArtifactsPanel();
  useEffect(() => {
    if (panel?.takeRequest() === 'list') {
      void stack.back();
    }
    // One answer per request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panel?.requested]);
  const shown = panel?.shown;
  if (html) {
    return (
      <AppContent
        className={cn(
          'flex w-full flex-col',
          // A stacked screen scrolls as a page: this one is exactly the window under its header.
          mode === 'stacked' ? 'h-[calc(100dvh-3.5rem-1px)]' : 'h-full',
        )}
      >
        <div className="flex min-h-0 flex-1 flex-col border-t border-divider">
          <HtmlStage key={artifactAddress(html.artifactId, html.version)} shown={html} />
        </div>
      </AppContent>
    );
  }

  return (
    <AppContent className="h-full w-full">
      {shown && (
        <AppWorkspaceBody
          // Another version starts at its own top.
          key={artifactAddress(shown.artifactId, shown.version)}
          scroll="area"
          className="border-t border-divider"
        >
          <ArtifactContent {...shown} />
        </AppWorkspaceBody>
      )}
    </AppContent>
  );
}

/** Beside Back: the name and the versions, one row high with or without them. */
function DetailHeader() {
  const panel = useArtifactsPanel();
  const shown = panel?.shown;

  return shown ? (
    <div className="mb-2 flex h-5 items-center gap-3">
      <Typography
        as="h2"
        variant="title-sm"
        className="truncate text-content-primary"
        title={shown.title}
      >
        {shown.title}
      </Typography>
      <VersionLine shown={shown} onVersion={(version) => panel.show({ ...shown, version })} />
    </div>
  ) : null;
}

/** The phone's header of the step. */
function StepHeader() {
  const panel = useArtifactsPanel();
  const shown = panel?.shown;
  const own = useArtifactVersion(shown?.artifactId, shown?.version ?? 1).data;
  const latest = useLatestVersion(shown?.artifactId, own?.versions[0]?.version ?? 1);

  return shown ? (
    <WorkspaceHeaderIdentity
      headingLevel={2}
      title={shown.title}
      subtitle={
        latest > 1 && (
          <VersionLine shown={shown} onVersion={(version) => panel.show({ ...shown, version })} />
        )
      }
    />
  ) : null;
}

/** What an HTML artifact offers in the header of its screen; nothing for the other types. */
function useScreenActions(): readonly WorkspaceHeaderAction[] {
  const { t } = useTranslation();
  const preview = useArtifactPreview();
  const { supportsSplit } = useWorkspaceCapabilities();
  const html = useShownHtml();
  const actions = useHtmlActions(html);

  return useMemo(() => {
    if (!html || !preview) {
      return [];
    }

    // Beside the conversation there is room for the two ways to a larger view.
    const direct = supportsSplit ? 'always' : 'never';

    return [
      {
        id: 'preview',
        label: t('managedSession.artifacts.openPreview'),
        icon: 'fullscreen',
        direct,
        presentation: 'icon',
        onPress: () => preview.open(html),
      },
      ...actions.map(({ id, label, icon, run }): WorkspaceHeaderAction => ({
        id,
        label,
        icon,
        direct: id === 'window' ? direct : 'never',
        presentation: 'icon',
        onPress: run,
      })),
    ];
  }, [html, preview, actions, supportsSplit, t]);
}

interface PanelData {
  readonly actions: readonly WorkspaceHeaderAction[];
}

const listStack: SecondaryStackDefinition<Root, PanelData, Pages> = defineSecondaryStack<
  Root,
  PanelData,
  Pages
>({
  id: 'managed-session-artifacts',
  initial: 'list',
  tabLabel: () => translateNow('managedSession.artifacts.title'),
  useData: () => {
    const actions = useScreenActions();

    return useSessionArtifacts()
      ? { status: 'ready', data: { actions } }
      : { status: 'unavailable' };
  },
  screens: {
    list: {
      get title() {
        return translateNow('managedSession.artifacts.title');
      },
      component: ArtifactList,
    },
    artifact: {
      get title() {
        return translateNow('managedSession.artifacts.itemTitle');
      },
      // As the Changes viewer: the conversation keeps its minimum width.
      opensWide: true,
      header: StepHeader,
      detailHeader: DetailHeader,
      actions: ({ data }) => data.actions,
      get actionLabels() {
        return { moreActions: translateNow('managedSession.artifacts.moreActions') };
      },
      component: ArtifactScreen,
    },
  },
});

/** The artifact alone, opened from the conversation: a step of the phone's flow. */
const artifactStack: typeof listStack = {
  ...listStack,
  id: 'managed-session-artifact',
  initial: 'artifact',
};

/**
 * An artifact opened as a step stays open when the window reaches the split width, where the step
 * would be a tab named as the Artifacts tab but without its list and its levels. It moves to that
 * tab, so there is one.
 */
export function useArtifactStepOnSplit() {
  const { t } = useTranslation();
  const { supportsSplit } = useWorkspaceCapabilities();
  const panel = useArtifactsPanel();
  const { tabs, isOpen, openTab, closeTab } = useSecondaryNavigation();
  const title = t('managedSession.artifacts.title');
  const step = supportsSplit
    ? tabs.tabs.find((tab) => tab.closable && tab.title === title && tab.id !== listStack.id)?.id
    : undefined;
  useEffect(() => {
    if (!step) {
      return;
    }

    void (async () => {
      if (isOpen && tabs.activeTabId === step) {
        await openTab(listStack, {});
        // Only now: the step's own screen would have answered it.
        panel?.request('artifact');
      }

      await closeTab(step);
    })();
    // Once per step left behind.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);
}

/**
 * Opens the list or one artifact: on the panel's Artifacts tab, or as a step of the phone's flow
 * (`openStack`, when there is one already).
 */
export function useOpenArtifact(openStack?: OpenSecondaryStack) {
  const panel = useArtifactsPanel();
  const navigation = useSecondaryNavigation();
  const { supportsSplit } = useWorkspaceCapabilities();
  const push = openStack ?? (supportsSplit ? undefined : navigation.open);

  return {
    list: () => {
      if (push) {
        void push(listStack, {});
      } else {
        panel?.request('list');
        void navigation.openTab(listStack, {});
      }
    },
    artifact: ({ artifactId, version, title }: ShownArtifact) => {
      panel?.show({ artifactId, version, title });
      if (push) {
        void push(artifactStack, {});
      } else {
        panel?.request('artifact');
        void navigation.openTab(listStack, {});
      }
    },
  };
}
