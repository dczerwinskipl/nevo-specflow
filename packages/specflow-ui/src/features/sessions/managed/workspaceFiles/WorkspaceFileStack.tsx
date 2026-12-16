import { useEffect, useState, useSyncExternalStore } from 'react';
import { AppContent, defineSecondaryStack } from '@nevo/ui';
import { translateNow } from '../../../../i18n/message';
import { readServerCode } from '../../../../api';
import {
  WorkspaceFileViewer,
  type WorkspaceFileViewerState,
} from '../../../../shared/workspace-file-viewer';
import type { ManagedSessionsApi, WorkspaceFileErrorCode } from '../api';
import type { WorkspaceFileReference } from './fileReferences';

export interface WorkspaceFileRoot extends WorkspaceFileReference {
  readonly sessionId: string;
}

interface LineSelection {
  readonly line?: number;
  readonly endLine?: number;
  readonly column?: number;
}

type WorkspaceFileData = WorkspaceFileRoot & {
  readonly api: ManagedSessionsApi;
  readonly selectionStore: SelectionStore;
};

interface SelectionStore {
  set: (key: string, selection: LineSelection) => void;
  get: (key: string) => LineSelection | undefined;
  subscribe: (listener: () => void) => () => void;
}

function createSelectionStore(): SelectionStore {
  const map = new Map<string, LineSelection>();
  const listeners = new Set<() => void>();

  return {
    set: (key, selection) => {
      map.set(key, selection);
      listeners.forEach((listener) => listener());
    },
    get: (key) => map.get(key),
    subscribe: (listener) => {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
  };
}

function fileNameOf(path: string): string {
  return path.replaceAll('\\', '/').split('/').at(-1) ?? path;
}

function WorkspaceFileScreen({ data }: { readonly data: WorkspaceFileData }) {
  const [state, setState] = useState<WorkspaceFileViewerState>({ status: 'loading' });
  const key = `${data.sessionId}:${data.path}`;
  const storedSelection = useSyncExternalStore(
    data.selectionStore.subscribe,
    () => data.selectionStore.get(key),
    () => data.selectionStore.get(key),
  );
  const line = storedSelection ? storedSelection.line : data.line;
  const endLine = storedSelection ? storedSelection.endLine : data.endLine;
  const column = storedSelection ? storedSelection.column : data.column;

  useEffect(() => {
    const controller = new AbortController();
    setState({ status: 'loading' });

    if (!data.api.workspaceFile) {
      setState({
        status: 'error',
        code: 'WORKSPACE_UNAVAILABLE',
        message: 'Workspace file viewing is unavailable in this environment.',
      });

      return () => controller.abort();
    }

    data.api
      .workspaceFile(data.sessionId, data.path, controller.signal)
      .then((file) => {
        if (!controller.signal.aborted) {
          setState({ status: 'ready', file });
        }
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) {
          return;
        }

        const code = readServerCode(error) as WorkspaceFileErrorCode | undefined;
        const message =
          error instanceof Error ? error.message : 'Unable to load the requested workspace file.';
        setState({
          status: 'error',
          ...(code ? { code } : {}),
          message,
        });
      });

    return () => controller.abort();
  }, [data.api, data.sessionId, data.path]);

  const rawUrl = data.api.workspaceFileRawUrl?.(data.sessionId, data.path, false);
  const handleDownload = () => {
    const url = data.api.workspaceFileRawUrl?.(data.sessionId, data.path, true);
    if (!url) {
      return;
    }

    const link = globalThis.document.createElement('a');
    link.href = url;
    link.download = fileNameOf(data.path);
    link.click();
  };

  return (
    <AppContent className="flex h-full w-full flex-col">
      <WorkspaceFileViewer
        state={state}
        requestedPath={data.path}
        {...(line !== undefined ? { line } : {})}
        {...(endLine !== undefined ? { endLine } : {})}
        {...(column !== undefined ? { column } : {})}
        {...(rawUrl ? { rawUrl } : {})}
        onDownload={handleDownload}
      />
    </AppContent>
  );
}

export function createWorkspaceFileStack(api: ManagedSessionsApi) {
  const selectionStore = createSelectionStore();
  const stack = defineSecondaryStack<
    WorkspaceFileRoot,
    WorkspaceFileData,
    { file: Record<string, never> }
  >({
    id: 'managed-session-workspace-file',
    initial: 'file',
    instanceId: (root) => `${root.sessionId}:${root.path}`,
    tabLabel: (root) => fileNameOf(root.path),
    useData: (root) => ({ status: 'ready', data: { ...root, api, selectionStore } }),
    screens: {
      file: {
        get title() {
          return translateNow('workspaceFileViewer.title');
        },
        component: WorkspaceFileScreen,
      },
    },
  });

  return Object.assign(stack, {
    selectLine(root: WorkspaceFileRoot) {
      selectionStore.set(`${root.sessionId}:${root.path}`, {
        ...(root.line !== undefined ? { line: root.line } : {}),
        ...(root.endLine !== undefined ? { endLine: root.endLine } : {}),
        ...(root.column !== undefined ? { column: root.column } : {}),
      });
    },
  });
}
