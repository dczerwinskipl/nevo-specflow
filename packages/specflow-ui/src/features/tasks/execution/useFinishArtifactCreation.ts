import type { CreateDocumentsInput } from '@nevo/specflow-contracts/documents';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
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
import { readCheckoutAgain } from '../../git/read-model';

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
  /** Paths whose Runtime write confirmed `commit.state === 'committed'`. */
  readonly committedPaths: readonly string[];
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
 * `operationId` when the outcome is unknown or recovery is required, ignores stale responses from
 * earlier attempts, and never discards the user's FinishDraft.
 */
export function useFinishArtifactCreation({
  specId,
  taskId,
  stepId,
  attemptKey,
  onImported,
  onFeedbackSaved,
}: {
  readonly specId: string;
  readonly taskId?: string | undefined;
  readonly stepId: string;
  readonly attemptKey: string;
  readonly onImported: (paths: readonly string[]) => void;
  readonly onFeedbackSaved: (path: string, savedContent: string) => void;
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
  const [committedPaths, setCommittedPaths] = useState<readonly string[]>([]);

  const importAttempt = useRef<RequestAttempt<CreateDocumentsInput> | null>(null);
  const feedbackAttempt = useRef<RequestAttempt<CreateDocumentsInput> | null>(null);
  const importInFlightRef = useRef(false);
  const feedbackInFlightRef = useRef(false);
  const activeAttemptRef = useRef(attemptKey);
  activeAttemptRef.current = attemptKey;

  useEffect(() => {
    importAttempt.current = null;
    feedbackAttempt.current = null;
    importInFlightRef.current = false;
    feedbackInFlightRef.current = false;
    setImporting(false);
    setImportError(undefined);
    setImportCanRetry(false);
    setImportSkipped(undefined);
    setSavingFeedback(false);
    setSaveFeedbackError(undefined);
    setSaveFeedbackCanRetry(false);
    setImportedPaths([]);
    setSavedFeedbackPaths([]);
    setCommittedPaths([]);
  }, [attemptKey]);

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
        ? taskAuthoringApi.addDocuments(specId, taskId, {
            ...input,
            documents: input.documents.map((doc) => ({
              ...doc,
              type: doc.type ?? 'note',
            })),
          })
        : documentsApi.addDocuments(specId, input),
    [documentsApi, specId, taskAuthoringApi, taskId],
  );

  const refresh = useCallback(
    () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ['specifications', specId] }),
        readCheckoutAgain(queryClient, specId),
      ]),
    [queryClient, specId],
  );

  const definiteRefusal = (failure: unknown) => writeRetention(failure) === undefined;

  const sendImport = async (
    documents: CreateDocumentsInput['documents'],
    requestAttemptKey: string,
  ) => {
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
      if (activeAttemptRef.current !== requestAttemptKey) {
        return;
      }

      const added = result.documents.map((doc: { path: string }) => doc.path);
      const paths = added.length > 0 ? added : documents.map((doc) => doc.path);
      setImportedPaths((prev) => [...new Set([...prev, ...paths])]);
      if (result.commit.state === 'committed') {
        setCommittedPaths((prev) => [...new Set([...prev, ...paths])]);
      }

      onImported(paths);
      await refresh().catch(() => undefined);
    } catch (failure) {
      if (activeAttemptRef.current !== requestAttemptKey) {
        return;
      }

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
      if (activeAttemptRef.current === requestAttemptKey) {
        setImporting(false);
      }
    }
  };

  const importFiles = async (files: readonly File[]) => {
    if (importInFlightRef.current || files.length === 0) {
      return;
    }

    const requestAttemptKey = activeAttemptRef.current;
    importInFlightRef.current = true;
    setImporting(true);
    try {
      // If an unconfirmed import attempt is still retained, re-selecting the exact same files
      // (matching both name and content) replays that retained operationId instead of re-planning
      // against the server tree (which could treat an already-written file as a collision).
      // If a file's content changed locally, do not silently import the stale version or drop the
      // unresolved operationId.
      const retainedDocs = importAttempt.current?.input.documents;
      if (retainedDocs) {
        const fileTexts = await Promise.all(files.map((file) => file.text()));
        if (activeAttemptRef.current !== requestAttemptKey) {
          return;
        }

        const sameSelection =
          files.length === retainedDocs.length &&
          retainedDocs.every((doc, index) => {
            const base = doc.path.split('/').pop();
            const nameMatches = doc.path === files[index]!.name || base === files[index]!.name;
            const contentMatches = 'content' in doc && doc.content === fileTexts[index];

            return nameMatches && contentMatches;
          });
        if (sameSelection) {
          await sendImport(retainedDocs, requestAttemptKey);

          return;
        }

        setImportCanRetry(true);
        setImportError(t('workflowExecution.finish.importUnconfirmed'));

        return;
      }

      setImportError(undefined);
      setImportCanRetry(false);
      setImportSkipped(undefined);
      const tree = await readTree();
      if (activeAttemptRef.current !== requestAttemptKey) {
        return;
      }

      const plan = await planImport(files, '', tree);
      if (activeAttemptRef.current !== requestAttemptKey) {
        return;
      }

      const skipped = plan.skipped.map(({ name, reason }) =>
        t('documents.tree.skippedItem', { name, reason: text(reason) }),
      );
      if (skipped.length > 0) {
        setImportSkipped(
          t('workflowExecution.finish.importSkipped', { details: skipped.join('; ') }),
        );
      }

      if (plan.accepted.length === 0) {
        return;
      }

      await sendImport(plan.accepted, requestAttemptKey);
    } catch (failure) {
      if (activeAttemptRef.current !== requestAttemptKey) {
        return;
      }

      setImportError(
        t('workflowExecution.finish.importFailed', {
          reason: documentMutationError(failure, t),
        }),
      );
    } finally {
      if (activeAttemptRef.current === requestAttemptKey) {
        importInFlightRef.current = false;
        setImporting(false);
      }
    }
  };

  const retryImport = async () => {
    if (importInFlightRef.current || !importAttempt.current) {
      return;
    }

    const requestAttemptKey = activeAttemptRef.current;
    importInFlightRef.current = true;
    setImporting(true);
    try {
      await sendImport(importAttempt.current.input.documents, requestAttemptKey);
    } finally {
      if (activeAttemptRef.current === requestAttemptKey) {
        importInFlightRef.current = false;
        setImporting(false);
      }
    }
  };

  const sendFeedback = async (
    documents: CreateDocumentsInput['documents'],
    savedContent: string,
    requestAttemptKey: string,
  ) => {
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
      if (activeAttemptRef.current !== requestAttemptKey) {
        return;
      }

      const path = result.documents[0]?.path ?? documents[0]!.path;
      setSavedFeedbackPaths((prev) => [...new Set([...prev, path])]);
      if (result.commit.state === 'committed') {
        setCommittedPaths((prev) => [...new Set([...prev, path])]);
      }

      onFeedbackSaved(path, savedContent);
      await refresh().catch(() => undefined);
    } catch (failure) {
      if (activeAttemptRef.current !== requestAttemptKey) {
        return;
      }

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
      if (activeAttemptRef.current === requestAttemptKey) {
        setSavingFeedback(false);
      }
    }
  };

  const saveFeedbackAsArtifact = async (content: string) => {
    if (feedbackInFlightRef.current) {
      return;
    }

    const requestAttemptKey = activeAttemptRef.current;
    feedbackInFlightRef.current = true;
    setSavingFeedback(true);
    try {
      // If an unconfirmed save exists, keep its retained operationId and target path even if the
      // feedback text changed after the failure, so the unresolved operation is settled first.
      if (feedbackAttempt.current) {
        const docs = feedbackAttempt.current.input.documents;
        const retainedContent =
          docs[0] && 'content' in docs[0] && typeof docs[0].content === 'string'
            ? docs[0].content
            : content;
        await sendFeedback(docs, retainedContent, requestAttemptKey);

        return;
      }

      setSaveFeedbackError(undefined);
      setSaveFeedbackCanRetry(false);
      const tree = await readTree();
      if (activeAttemptRef.current !== requestAttemptKey) {
        return;
      }

      const path = nextFeedbackPath(stepId, tree);
      await sendFeedback([{ path, content }], content, requestAttemptKey);
    } catch (failure) {
      if (activeAttemptRef.current !== requestAttemptKey) {
        return;
      }

      setSaveFeedbackError(
        t('workflowExecution.finish.saveFeedbackFailed', {
          reason: documentMutationError(failure, t),
        }),
      );
    } finally {
      if (activeAttemptRef.current === requestAttemptKey) {
        feedbackInFlightRef.current = false;
        setSavingFeedback(false);
      }
    }
  };

  const retrySaveFeedback = async () => {
    if (feedbackInFlightRef.current || !feedbackAttempt.current) {
      return;
    }

    const requestAttemptKey = activeAttemptRef.current;
    feedbackInFlightRef.current = true;
    setSavingFeedback(true);
    try {
      const first = feedbackAttempt.current.input.documents[0];
      const savedContent = first && 'content' in first ? first.content : '';
      await sendFeedback(feedbackAttempt.current.input.documents, savedContent, requestAttemptKey);
    } finally {
      if (activeAttemptRef.current === requestAttemptKey) {
        feedbackInFlightRef.current = false;
        setSavingFeedback(false);
      }
    }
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
    committedPaths,
    importFiles,
    retryImport,
    saveFeedbackAsArtifact,
    retrySaveFeedback,
  };
}
