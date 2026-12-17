import { WorkspaceHeaderIdentity, defineSecondaryStack } from '@nevo/ui';
import { translateNow } from '../../../i18n/message';
import { productIcons } from '../../../shared/product-icons';
import { ChangesViewer } from './ChangesViewer';
import { shortSha, type ChangesIdentity } from './identity/identity';
import { sourceKey, type ChangesSource } from './source';

/** What a host opens the viewer with: the source, its identity and the host's capabilities. */
export interface ChangesStackParams {
  readonly source: ChangesSource;
  readonly identity: ChangesIdentity;
  /** See `ChangesViewerProps.onOpenCurrentVersion`. */
  readonly onOpenCurrentVersion?: (path: string) => void;
}

/**
 * The viewer as a Secondary stack (changes-viewer.md, "Where the viewer opens"): a Session's root tab per commit (the same
 * commit opened again activates its tab: the instance is the source's key), or pushed onto a
 * history's stack. It opens wide. Its tab reads "Changes · 37ca67b", a pushed or stacked
 * header "Changes"; the viewer's identity row names the attempt in every layout, once.
 */
export const changesStack = defineSecondaryStack<
  ChangesStackParams,
  ChangesStackParams,
  { changes: Record<never, never> }
>({
  id: 'git-changes',
  initial: 'changes',
  instanceId: ({ source }) => sourceKey(source),
  tabLabel: ({ source }) => translateNow('git.changes.tabLabel', { sha: shortSha(source.sha) }),
  useData: (params) => ({ status: 'ready', data: params }),
  screens: {
    changes: {
      get title() {
        return translateNow('git.changes.title');
      },
      opensWide: true,
      // Generic on purpose: the viewer's identity row names the attempt in every layout (a root
      // tab has no header), so the header says only which screen this is.
      header: () => (
        <WorkspaceHeaderIdentity
          headingLevel={2}
          icon={productIcons.commit}
          title={translateNow('git.changes.title')}
        />
      ),
      component: ({ data }) => (
        <ChangesViewer
          source={data.source}
          identity={data.identity}
          onOpenCurrentVersion={data.onOpenCurrentVersion}
        />
      ),
    },
  },
});
