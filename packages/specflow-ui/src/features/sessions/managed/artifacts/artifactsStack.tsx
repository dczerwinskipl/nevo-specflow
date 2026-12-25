import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AppContent,
  AppWorkspaceBody,
  EmptyState,
  Icon,
  InformationList,
  Menu,
  MenuContent,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
  Typography,
  WorkspaceHeaderIdentity,
  defineSecondaryStack,
  useSecondaryNavigation,
  useSecondaryStack,
  useWorkspaceCapabilities,
  type SecondaryStackDefinition,
} from '@nevo/ui';
import { translateNow } from '../../../../i18n/message';
import { TextAction } from '../../../../shared/actions/TextAction';
import type { OpenSecondaryStack } from '../../extensions/sessionWorkflowNotices';
import { ContextSkeletonRows } from '../context/ContextSectionFrame';
import { ArtifactContent } from './ArtifactContent';
import { ArtifactRow } from './ArtifactRow';
import { useArtifactsPanel, type ShownArtifact } from './artifactsPanel';
import { artifactTime } from './artifactTime';
import { ArtifactsNotRead, useListRetry } from './ReadFailed';
import { useArtifactVersion, useLatestVersion, useSessionArtifacts } from './sessionArtifacts';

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

function ArtifactScreen() {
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

  return (
    <AppContent className="h-full w-full">
      {shown && (
        <AppWorkspaceBody
          // Another version starts at its own top.
          key={`${shown.artifactId}@${String(shown.version)}`}
          scroll="area"
          className="border-t border-divider"
        >
          <ArtifactContent {...shown} />
        </AppWorkspaceBody>
      )}
    </AppContent>
  );
}

/** The version shown, the way to every other, and a newer one that waits. */
function VersionLine({
  shown,
  onVersion,
}: {
  shown: ShownArtifact;
  onVersion: (version: number) => void;
}) {
  const { t, i18n } = useTranslation();
  const own = useArtifactVersion(shown.artifactId, shown.version).data;
  const latest = useLatestVersion(shown.artifactId, own?.versions[0]?.version ?? shown.version);
  // The versions as the newest one lists them: an older read does not know the later ones.
  const versions = useArtifactVersion(shown.artifactId, latest).data?.versions ?? own?.versions;
  if (latest === 1) {
    return null;
  }

  return (
    <span className="flex min-w-0 shrink-0 items-center gap-3">
      <Menu>
        <MenuTrigger asChild>
          <button
            type="button"
            className="relative flex min-h-6 w-fit shrink-0 cursor-pointer items-center gap-1 rounded-control-inline text-body-sm text-content-secondary after:absolute after:left-0 after:top-1/2 after:h-[max(100%,var(--target-size))] after:w-full after:-translate-y-1/2 after:content-[''] hover:text-content-primary focus-visible:outline-2 focus-visible:outline-focus-ring"
          >
            {t('managedSession.artifacts.version', { version: shown.version })}
            <Icon name="chevron-down" size="sm" aria-hidden="true" />
          </button>
        </MenuTrigger>
        <MenuContent
          align="start"
          aria-label={t('managedSession.artifacts.versions')}
          // It opens over the artifact, which has colours of its own: a white screen under a dark
          // translucent menu would make the versions unreadable.
          className="bg-surface-raised!"
        >
          <MenuRadioGroup
            value={String(shown.version)}
            onValueChange={(version) => onVersion(Number(version))}
          >
            {(versions ?? []).map((item) => (
              <MenuRadioItem key={item.version} value={String(item.version)}>
                {t('managedSession.artifacts.version', { version: item.version })}
                {` · ${artifactTime(t, item.createdAt, i18n.language)}`}
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuContent>
      </Menu>
      <span role="status" className="flex min-w-0 shrink-0 items-center text-body-sm">
        {shown.version < latest && (
          <TextAction className="text-body-sm" onClick={() => onVersion(latest)}>
            {t('managedSession.artifacts.showVersion', { version: latest })}
          </TextAction>
        )}
      </span>
    </span>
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

const listStack: SecondaryStackDefinition<Root, true, Pages> = defineSecondaryStack<
  Root,
  true,
  Pages
>({
  id: 'managed-session-artifacts',
  initial: 'list',
  tabLabel: () => translateNow('managedSession.artifacts.title'),
  useData: () =>
    useSessionArtifacts() ? { status: 'ready', data: true } : { status: 'unavailable' },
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
