import { useLayoutEffect, useMemo, type ReactNode } from 'react';
import {
  WorkspaceHeaderIdentity,
  defineSecondaryStack,
  useWorkspaceLayout,
  type SecondaryData,
} from '@nevo/ui';
import { translateNow } from '../../../i18n/message';
import { productIcons } from '../../../shared/product-icons';
import { ChangesViewer } from './ChangesViewer';
import { changesTitle, shortSha, type ChangesIdentity } from './identity/identity';
import { sourceKey, type ChangesSource } from './source';
import { useChangesChrome, type ChangesChrome } from './toolbar/stackedChrome';

/** What a host opens the viewer with: the source, its identity and the host's capabilities. */
export interface ChangesStackParams {
  readonly source: ChangesSource;
  readonly identity: ChangesIdentity;
  /** See `ChangesViewerProps.onOpenCurrentVersion`. */
  readonly onOpenCurrentVersion?: (path: string) => void;
  /**
   * Opens the viewer at this repository-relative file, as Jump to file does (a history's file
   * row). Not part of the instance id: it identifies the commit only.
   */
  readonly initialPath?: string;
  /** See `ChangesViewerProps`. */
  readonly namedByHost?: boolean;
  readonly splitByDefault?: boolean;
  readonly onMovedBranch?: () => void;
}

export interface ChangesScreenData extends ChangesStackParams {
  readonly chrome: ChangesChrome;
  /** The entry's own params: one open, the same object when its screen mounts again. */
  readonly opened: ChangesStackParams;
}

/**
 * The stacked header: the files pill and the diff actions beside Back, which the viewer puts here
 * (the Documents screen's header: its switcher and tools). The heading names the screen for
 * assistive technology and the workspace's focus move. A pane's header names the screen.
 */
function ChangesHeader({ data }: { readonly data: ChangesScreenData }) {
  const stacked = useWorkspaceLayout().mode === 'stacked';
  const title = translateNow('git.changes.title');
  const { setHeaderWithoutCommit } = data.chrome;
  // Shown in a pane, this header names the screen but not the commit (a root-tab strip, whose
  // tab names the commit, renders instead of it): the viewer's toolbar then shows the short sha.
  useLayoutEffect(() => {
    if (stacked) {
      return undefined;
    }

    setHeaderWithoutCommit(true);

    return () => setHeaderWithoutCommit(false);
  }, [stacked, setHeaderWithoutCommit]);

  if (!stacked) {
    // Generic on purpose: the viewer's toolbar names the attempt in every layout (a root tab
    // has no header), so the header says only which screen this is.
    // A commit's mark is the commit's, everything else's the comparison's (GitCompare).
    const icon = data.source.kind === 'commit' ? productIcons.commit : productIcons.changes;

    return data.namedByHost ? (
      <WorkspaceHeaderIdentity headingLevel={2} title={changesTitle(data.identity)} />
    ) : (
      <WorkspaceHeaderIdentity headingLevel={2} icon={icon} title={title} />
    );
  }

  return (
    <>
      <h2 tabIndex={-1} data-workspace-header-title="true" className="sr-only outline-none">
        {title}
      </h2>
      <div ref={data.chrome.setHeader} className="min-w-0" data-changes-header="" />
    </>
  );
}

/** The floating navigation row once the header has scrolled away: Back, then the viewer's groups. */
function ChangesCompactNavigation({
  data,
  leadingAction,
}: {
  readonly data: ChangesScreenData;
  readonly leadingAction?: ReactNode;
}) {
  return (
    <div className="flex w-full min-w-0 items-center gap-2">
      {leadingAction ? (
        <div className="mobile-floating-navigation__group shrink-0">{leadingAction}</div>
      ) : null}
      <div
        ref={data.chrome.setFloating}
        className="flex min-w-0 flex-1 items-center justify-between gap-2"
      />
    </div>
  );
}

/**
 * The viewer as a Secondary stack (changes-viewer.md, "Where the viewer opens"): a Session's root tab per commit (the same
 * commit opened again activates its tab: the instance is the source's key), or pushed onto a
 * history's stack. It opens wide. Its tab reads "Changes · 37ca67b", a pushed header in a pane
 * "Changes"; the viewer's identity row names the attempt in every layout, once.
 */
export const changesStack = defineSecondaryStack<
  ChangesStackParams,
  ChangesScreenData,
  { changes: Record<never, never> }
>({
  id: 'git-changes',
  initial: 'changes',
  instanceId: ({ source }) => sourceKey(source),
  tabLabel: ({ source, identity }) =>
    source.kind === 'commit'
      ? translateNow('git.changes.tabLabel', { sha: shortSha(source.sha) })
      : changesTitle(identity),
  useData: function useChangesScreenData(params) {
    // The header, the floating row and the viewer of one entry share its chrome.
    const chrome = useChangesChrome();

    return useMemo(
      (): SecondaryData<ChangesScreenData> => ({
        status: 'ready',
        data: { ...params, chrome, opened: params },
      }),
      [params, chrome],
    );
  },
  screens: {
    changes: {
      get title() {
        return translateNow('git.changes.title');
      },
      opensWide: true,
      header: ChangesHeader,
      compactNavigation: ChangesCompactNavigation,
      component: ({ data }) => (
        <ChangesViewer
          source={data.source}
          identity={data.identity}
          onOpenCurrentVersion={data.onOpenCurrentVersion}
          initialPath={data.initialPath}
          openKey={data.opened}
          chrome={data.chrome}
          namedByHost={data.namedByHost}
          splitByDefault={data.splitByDefault}
          onMovedBranch={data.onMovedBranch}
        />
      ),
    },
  },
});
