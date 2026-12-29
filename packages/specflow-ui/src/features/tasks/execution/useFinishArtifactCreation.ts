import type { CreateDocumentsInput } from '@nevo/specflow-contracts/documents';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAppServices } from '../../../app/useAppServices';
import { useMessage } from '../../../i18n/message';
import { sendRetained, type RequestAttempt } from '../../../shared/operations/retainedRequest';
import {
  documentMutationError,
  pathCollides,
  planImport,
  useDocumentsApi,
  writeRetention,
} from '../../documents';

export interface FinishArtifactCreation {
  readonly importing: boolean;
  readonly importError?: string | undefined;
  readonly importCanRetry: boolean;
  readonly importSkipped?: string | undefined;
  readonly savingFeedback: boolean;
  readonly saveFeedbackError?: string | undefined;
  readonly saveFeedbackCanRetry: boolean;
  readonly importedPaths: readonly string[];
  readonly savedFeedbackPaths: readonly string[];
  readonly importFiles: (files: readonly File[]) => Promise<void>;
  readonly retryImport: () => Promise<void>;
  readonly saveFeedbackAsArtifact: (content: string) => Promise<void>;
  readonly retrySaveFeedback: () => Promise<void>;
}

const slugify = (value: string) => {
  const cleaned = value
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/^-+|-+$/g, '');

  return cleaned || 'step';
};

function nextFeedbackPath(
  stepId: string,
  tree: {
    readonly documents: readonly { readonly path: string }[];
    readonly folders: readonly { readonly path: string }[];
    readonly dangling: readonly { readonly path: string }[];
  },
): string {
  const base = `${slugify(stepId)}-feedback`;
  const hasNotesFolder = tree.folders.some((folder) => folder.path === 'notes');
  const prefix = hasNotesFolder ? 'notes/' : '';
  const occupiedDocs = [...tree.documents, ...tree.dangling].map((doc) => doc.path);
  const occupiedFolders = tree.folders.map((folder) => folder.path);

  for (let index = 1; index < 100; index++) {
    const candidate = `${prefix}${base}${index === 1 ? '' : `-${index}`}.md`;
    if (!pathCollides(candidate, occupiedDocs, occupiedFolders)) {
      return candidate;
    }
  }

  return `${prefix}${base}-${Date.now()}.md`;
}

/**
 * Handles importing files and saving oversized feedback as an artifact directly inside the Finish
 * step dialog, for both Specification and Task subjects. Retains failed writes with the same
 * `operationId` when the outcome is unknown or recovery is required, and never discards the
 * user's FinishDraft.
 */
export function useFinishArtifactCreation({
  specId,
  taskId,
  stepId,
  onImported,
  onFeedbackSaved,
}: {
  readonly specId: string;
  readonly taskId?: string | undefined;
  readonly stepId: string;
  readonly onImported: (paths: readonly string[]) => void;
  readonly onFeedbackSaved: (path: string) => void;
}): FinishArtifactCreation {
  const { t } = useTranslation();
  const text = useMessage();
  const queryClient = useQueryClient();
  const { api: documentsApi } = useDocumentsApi();
  const { taskAuthoringApi } = useAppServices();

  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string>();
  const [importCanRetry, setImportCanRetry] = useState(false);
  const [importSkipped, setImportSkipped] = useState<string>();

  const [savingFeedback, setSavingFeedback] = useState(false);
  const [saveFeedbackError, setSaveFeedbackError] = useState<string>();
  const [saveFeedbackCanRetry, setSaveFeedbackCanRetry] = useState(false);

  const [importedPaths, setImportedPaths] = useState<readonly string[]>([]);
  const [savedFeedbackPaths, setSavedFeedbackPaths] = useState<readonly string[]>([]);

  const importAttempt = useRef<RequestAttempt<CreateDocumentsInput> | null>(null);
  const feedbackAttempt = useRef<RequestAttempt<CreateDocumentsInput> | null>(null);

  const readTree = useCallback(async () => {
    const raw = taskId
      ? await taskAuthoringApi.documentTree(specId, taskId)
      : await documentsApi.documentTree(specId);

    return {
      documents: raw.documents,
      capabilities: {
        formats: 'formats' in raw.capabilities ? raw.capabilities.formats : ['md', 'txt'],
      },
      folders: 'folders' in raw ? raw.folders : [],
      dangling: 'dangling' in raw ? raw.dangling : [],
    };
  }, [documentsApi, specId, taskAuthoringApi, taskId]);

  const addDocuments = useCallback(
    (input: CreateDocumentsInput) =>
      taskId
        ? taskAuthoringApi.addDocuments(specId, taskId, input)
        : documentsApi.addDocuments(specId, input),
    [documentsApi, specId, taskAuthoringApi, taskId],
  );

  const refresh = useCallback(
    () => queryClient.invalidateQueries({ queryKey: ['specifications', specId] }),
    [queryClient, specId],
  );

  const definiteRefusal = (failure: unknown) => writeRetention(failure) === undefined;

  const sendImport = async (documents: CreateDocumentsInput['documents']) => {
    setImporting(true);
    setImportError(undefined);
    setImportCanRetry(false);
    try {
      const result = await sendRetained(
        importAttempt,
        { documents },
        addDocuments,
        'operationId',
        definiteRefusal,
      );
      const added = result.documents.map((doc: { path: string }) => doc.path);
      const paths = added.length > 0 ? added : documents.map((doc) => doc.path);
      setImportedPaths((prev) => [...new Set([...prev, ...paths])]);
      onImported(paths);
      await refresh().catch(() => undefined);
    } catch (failure) {
      const retained = writeRetention(failure) !== undefined;
      setImportCanRetry(retained);
      setImportError(
        retained
          ? t('workflowExecution.finish.importUnconfirmed')
          : t('workflowExecution.finish.importFailed', {
              reason: documentMutationError(failure, t),
            }),
      );
    } finally {
      setImporting(false);
    }
  };

  const importFiles = async (files: readonly File[]) => {
    if (importing || files.length === 0) {
      return;
    }

    setImporting(true);
    setImportError(undefined);
    setImportCanRetry(false);
    setImportSkipped(undefined);
    importAttempt.current = null;
    try {
      const tree = await readTree();
      const plan = await planImport(files, '', tree);
      const skipped = plan.skipped.map(({ name, reason }) =>
        t('documents.tree.skippedItem', { name, reason: text(reason) }),
      );
      if (skipped.length > 0) {
        setImportSkipped(
          t('workflowExecution.finish.importSkipped', { details: skipped.join('; ') }),
        );
      }

      if (plan.accepted.length === 0) {
        setImporting(false);

        return;
      }

      await sendImport(plan.accepted);
    } catch (failure) {
      setImportError(
        t('workflowExecution.finish.importFailed', {
          reason: documentMutationError(failure, t),
        }),
      );
      setImporting(false);
    }
  };

  const retryImport = async () => {
    if (importing || !importAttempt.current) {
      return;
    }

    await sendImport(importAttempt.current.input.documents);
  };

  const sendFeedback = async (documents: CreateDocumentsInput['documents']) => {
    setSavingFeedback(true);
    setSaveFeedbackError(undefined);
    setSaveFeedbackCanRetry(false);
    try {
      const result = await sendRetained(
        feedbackAttempt,
        { documents },
        addDocuments,
        'operationId',
        definiteRefusal,
      );
      const path = result.documents[0]?.path ?? documents[0]!.path;
      setSavedFeedbackPaths((prev) => [...new Set([...prev, path])]);
      onFeedbackSaved(path);
      await refresh().catch(() => undefined);
    } catch (failure) {
      const retained = writeRetention(failure) !== undefined;
      setSaveFeedbackCanRetry(retained);
      setSaveFeedbackError(
        retained
          ? t('workflowExecution.finish.saveFeedbackUnconfirmed')
          : t('workflowExecution.finish.saveFeedbackFailed', {
              reason: documentMutationError(failure, t),
            }),
      );
    } finally {
      setSavingFeedback(false);
    }
  };

  const saveFeedbackAsArtifact = async (content: string) => {
    if (savingFeedback) {
      return;
    }

    setSavingFeedback(true);
    setSaveFeedbackError(undefined);
    setSaveFeedbackCanRetry(false);
    feedbackAttempt.current = null;
    try {
      const tree = await readTree();
      const path = nextFeedbackPath(stepId, tree);
      await sendFeedback([{ path, content }]);
    } catch (failure) {
      setSaveFeedbackError(
        t('workflowExecution.finish.saveFeedbackFailed', {
          reason: documentMutationError(failure, t),
        }),
      );
      setSavingFeedback(false);
    }
  };

  const retrySaveFeedback = async () => {
    if (savingFeedback || !feedbackAttempt.current) {
      return;
    }

    await sendFeedback(feedbackAttempt.current.input.documents);
  };

  return {
    importing,
    importError,
    importCanRetry,
    importSkipped,
    savingFeedback,
    saveFeedbackError,
    saveFeedbackCanRetry,
    importedPaths,
    savedFeedbackPaths,
    importFiles,
    retryImport,
    saveFeedbackAsArtifact,
    retrySaveFeedback,
  };
}
