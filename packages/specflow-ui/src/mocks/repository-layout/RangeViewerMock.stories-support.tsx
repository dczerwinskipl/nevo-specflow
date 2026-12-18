import { useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  WorkspaceHeaderIdentity,
  defineSecondaryStack,
  useWorkspaceLayout,
  type SecondaryData,
} from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { translateNow } from '../../i18n/message';
import { productIcons } from '../../shared/product-icons';
import { CopyableIdentifier } from '../../shared/clipboard/CopyableIdentifier';
import { ChangesViewer } from '../../features/git/changes/ChangesViewer';
import { Counts } from '../../features/git/changes/list/fileParts';
import {
  useChangesChrome,
  type ChangesChrome,
} from '../../features/git/changes/toolbar/stackedChrome';
import { STORY_SPEC_ID } from '../../features/git/changes/ChangesViewer.stories-support';

/*
 * PRESENTATION MOCK ONLY (#428b, B4): the Changes viewer opened on a `range` source. The viewer,
 * its list, files pill, diff actions and phone chrome are the real ones, reading a fixture commit;
 * only the identity is new. It is put in the place of the commit identity (`[data-changes-identity]`,
 * the pane's toolbar title and the phone's identity row) by a portal, so the mock shows the real
 * geometry without changing the viewer. A production `range` source replaces the portal with an
 * identity of its own (`ChangesIdentity` kind `range`), as #443 added `commit`.
 */

export type RangeKind = 'branch' | 'incoming' | 'start-point';

export interface RangeIdentityMock {
  readonly kind: RangeKind;
  /** The base: the merge base of the branch and the integration branch, or the start commit. */
  readonly base: string;
  /** What the base is, in the reader's words: "merge base with main" / "start point". */
  readonly head: string;
  /** The ref the head was resolved from (once, when the viewer opened). */
  readonly headRef: string;
  readonly integration: string;
  readonly additions: number;
  readonly deletions: number;
}

const short = (sha: string) => sha.slice(0, 7);

function useRangeWords(identity: RangeIdentityMock) {
  const { i18n } = useTranslation();
  const pl = i18n.language === 'pl';
  const title =
    identity.kind === 'branch'
      ? pl
        ? 'Zmiany gałęzi'
        : 'Branch changes'
      : identity.kind === 'incoming'
        ? pl
          ? 'Przychodzące zmiany'
          : 'Incoming changes'
        : pl
          ? `Zmiany ${identity.integration} od punktu startu`
          : `${identity.integration} since the start point`;
  const baseWord =
    identity.kind === 'start-point' ? (pl ? 'punkt startu' : 'start point') : pl ? 'baza' : 'base';
  const baseTooltip =
    identity.kind === 'start-point'
      ? pl
        ? `Punkt startu gałęzi: ${identity.base}`
        : `The branch's start point: ${identity.base}`
      : pl
        ? `Wspólna baza z ${identity.integration} (merge base): ${identity.base}`
        : `Merge base with ${identity.integration}: ${identity.base}`;

  return {
    pl,
    title,
    baseWord,
    baseTooltip,
    copyBase: pl ? 'Kopiuj identyfikator bazy' : 'Copy base commit id',
    copyHead: pl ? 'Kopiuj identyfikator końca' : 'Copy head commit id',
    copied: pl ? 'Skopiowano identyfikator commita' : 'Commit id copied',
    failed: pl ? 'Nie udało się skopiować' : 'Could not copy',
  };
}

/** The pane's toolbar: GitCompare, the title, then "base 3c1a2b4 → feature/x" muted (it truncates first). */
function PaneRangeIdentity({ identity }: { readonly identity: RangeIdentityMock }) {
  const words = useRangeWords(identity);
  const range = `${words.baseWord} ${short(identity.base)} → ${identity.headRef}`;

  return (
    <span className="flex min-w-0 flex-1 items-center gap-2" data-mock-range="">
      <productIcons.changes
        aria-hidden="true"
        className="block size-icon-sm shrink-0 text-content-secondary"
      />
      <span className="min-w-0 truncate text-label-md text-content-primary" title={words.title}>
        {words.title}
      </span>
      <span
        className="min-w-0 shrink-[100] truncate text-content-secondary"
        title={`${words.baseTooltip}\n${identity.headRef}: ${identity.head}`}
      >
        {words.baseWord} <span className="font-mono">{short(identity.base)}</span>
        {' → '}
        {identity.headRef}
      </span>
      <span className="sr-only">{range}</span>
    </span>
  );
}

/** The identity in a row of its own (a phone): the title, then base → head with both shas copyable. */
function RowRangeIdentity({ identity }: { readonly identity: RangeIdentityMock }) {
  const words = useRangeWords(identity);

  return (
    <span className="grid w-full min-w-0 gap-1" data-mock-range="">
      <span className="flex min-w-0 items-center gap-2">
        <productIcons.changes
          aria-hidden="true"
          className="block size-icon-sm shrink-0 text-content-secondary"
        />
        <span className="min-w-0 text-label-md text-content-primary [overflow-wrap:anywhere]">
          {words.title}
        </span>
      </span>
      <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
        <span title={words.baseTooltip}>{words.baseWord}</span>
        <CopyableIdentifier
          className="shrink-0"
          value={identity.base}
          displayValue={short(identity.base)}
          copyLabel={words.copyBase}
          copiedLabel={words.copied}
          failedLabel={words.failed}
        />
        <span aria-hidden="true">→</span>
        <span className="min-w-0 [overflow-wrap:anywhere]">{identity.headRef}</span>
        <CopyableIdentifier
          className="shrink-0"
          value={identity.head}
          displayValue={short(identity.head)}
          copyLabel={words.copyHead}
          copiedLabel={words.copied}
          failedLabel={words.failed}
        />
        <Counts additions={identity.additions} deletions={identity.deletions} />
      </span>
    </span>
  );
}

/**
 * Puts the range identity in place of every commit identity the viewer renders (the pane's toolbar
 * and the phone's identity row), followed as the viewer renders them.
 */
function RangeIdentityPortals({
  root,
  identity,
}: {
  readonly root: HTMLElement | null;
  readonly identity: RangeIdentityMock;
}) {
  const [targets, setTargets] = useState<readonly HTMLElement[]>([]);
  useLayoutEffect(() => {
    if (!root) {
      return undefined;
    }

    const holders = new Map<HTMLElement, HTMLElement>();
    const sync = () => {
      const found = [...root.querySelectorAll<HTMLElement>('[data-changes-identity]')];
      let changed = false;
      for (const host of found) {
        if (!holders.has(host)) {
          const holder = document.createElement('span');
          holder.setAttribute(
            'data-mock-range-holder',
            host.closest('[data-changes-toolbar]') ? 'pane' : 'row',
          );
          holder.className = 'flex min-w-0 flex-1';
          host.appendChild(holder);
          holders.set(host, holder);
          changed = true;
        } else if (holders.get(host)?.parentElement !== host) {
          host.appendChild(holders.get(host)!);
        }
      }

      for (const host of [...holders.keys()]) {
        if (!found.includes(host)) {
          holders.delete(host);
          changed = true;
        }
      }

      if (changed) {
        setTargets([...holders.values()]);
      }
    };

    sync();
    const observer = new MutationObserver(sync);
    observer.observe(root, { childList: true, subtree: true });

    return () => observer.disconnect();
  }, [root]);

  return (
    <>
      {targets.map((target, index) =>
        createPortal(
          target.getAttribute('data-mock-range-holder') === 'pane' ? (
            <PaneRangeIdentity identity={identity} />
          ) : (
            <RowRangeIdentity identity={identity} />
          ),
          target,
          String(index),
        ),
      )}
    </>
  );
}

export interface RangeStackParams {
  readonly identity: RangeIdentityMock;
  /** The fixture commit whose files stand in for the range's. */
  readonly fixtureSha: string;
  readonly initialPath?: string;
}

interface RangeScreenData extends RangeStackParams {
  readonly chrome: ChangesChrome;
  readonly opened: RangeStackParams;
}

function RangeHeader({ data }: { readonly data: RangeScreenData }) {
  const stacked = useWorkspaceLayout().mode === 'stacked';
  const title = translateNow('git.changes.title');
  const { setHeaderWithoutCommit } = data.chrome;
  useLayoutEffect(() => {
    if (stacked) {
      return undefined;
    }

    setHeaderWithoutCommit(true);

    return () => setHeaderWithoutCommit(false);
  }, [stacked, setHeaderWithoutCommit]);

  if (!stacked) {
    // A range's pushed screen: "Changes" with the GitCompare icon (a commit's has the Commit icon).
    return <WorkspaceHeaderIdentity headingLevel={2} icon={productIcons.changes} title={title} />;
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

function RangeCompactNavigation({
  data,
  leadingAction,
}: {
  readonly data: RangeScreenData;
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

function RangeViewer({ data }: { readonly data: RangeScreenData }) {
  const [root, setRoot] = useState<HTMLElement | null>(null);

  return (
    <div
      ref={setRoot}
      className="contents [&_[data-changes-identity]>:not([data-mock-range-holder])]:hidden"
      data-mock-range-viewer={data.identity.kind}
    >
      <ChangesViewer
        source={{ kind: 'commit', specId: STORY_SPEC_ID, sha: data.fixtureSha }}
        identity={{ step: 'Range', attempt: 1 }}
        initialPath={data.initialPath}
        openKey={data.opened}
        chrome={data.chrome}
      />
      <RangeIdentityPortals root={root} identity={data.identity} />
    </div>
  );
}

/** The mock's stack: `changesStack` with a range identity, opened over the Repository's history. */
export const rangeChangesMockStack = defineSecondaryStack<
  RangeStackParams,
  RangeScreenData,
  { changes: Record<never, never> }
>({
  id: 'mock-range-changes',
  initial: 'changes',
  instanceId: ({ identity }) => `range:${identity.base}..${identity.head}`,
  tabLabel: () => translateNow('git.changes.title'),
  useData: function useRangeScreenData(params) {
    const chrome = useChangesChrome();

    return useMemo(
      (): SecondaryData<RangeScreenData> => ({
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
      header: RangeHeader,
      compactNavigation: RangeCompactNavigation,
      component: ({ data }) => <RangeViewer data={data} />,
    },
  },
});
