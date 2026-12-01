import { useMemo, useState, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { CheckoutFile } from '@nevo/specflow-contracts/documents';
import {
  Alert,
  Button,
  Checkbox,
  Drawer,
  DrawerBody,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
  Field,
  TextArea,
  TooltipProvider,
  Typography,
} from '@nevo/ui';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { isApiError } from '../../../api';
import { useAppServices } from '../../../app/useAppServices';
import { newId } from '../../../shared/ids/newId';
import { productIcons } from '../../../shared/product-icons';
import {
  TreeDocumentRow,
  TreeFolderRow,
  TreeLevel,
  TreeSearchField,
} from '../../../shared/document-tree';
import { useCheckoutGitState } from '../read-model';
import {
  buildCommitTree,
  filesUnder,
  folderPaths,
  nameOf,
  selectionOf,
  toggled,
  type CommitFolder,
} from './commitTree';

/** The refusal of a commit in plain words (nothing was committed). */
function failureText(t: TFunction, error: unknown): string {
  const code = isApiError(error) ? error.code : undefined;
  switch (code) {
    case 'MANUAL_COMMIT_STALE':
      return t('git.commit.errorStale');
    case 'MANUAL_COMMIT_SUBSET_INVALID':
      return t('git.commit.errorTogether');
    case 'SPEC_BUSY':
    case 'MANUAL_COMMIT_UNAVAILABLE':
      return t('git.commit.errorBusy');
    case 'MANUAL_COMMIT_CONFLICT':
      return t('git.commit.errorConflict');
    case 'COMMIT_BLOCKED':
      return t('git.commit.errorBlocked');
    case 'BRANCH_PROTECTED':
      return t('git.commit.errorProtected');
    default:
      return t('git.commit.errorGeneric');
  }
}

/** Every file that can be committed, chosen (the panel opens with all of them). */
const committable = (files: readonly CheckoutFile[]) =>
  new Set(files.filter((file) => !file.locked).map((file) => file.path));

/**
 * The Commit panel (ADR 0029, owner review 2026-11-30): an overlay side panel from the right on a
 * desktop (it never squeezes the screen under it), full screen below 64rem and on a phone. The
 * uncommitted files on the shared document tree (folders, files, status letter, a checkbox per file
 * and per folder, Select all with "N of M", Find files); the list scrolls on its own between the
 * fixed find row and the message and Commit at the bottom. Files saved together are chosen
 * together. A refusal commits nothing and keeps the files and message.
 */
export function CommitPanel({
  specId,
  open,
  onOpenChange,
  defaultMessage,
}: {
  readonly specId: string;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** The prefilled message, from the number of files chosen. */
  readonly defaultMessage: (count: number) => string;
}) {
  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      {open ? (
        <CommitPanelContent
          specId={specId}
          onClose={() => onOpenChange(false)}
          defaultMessage={defaultMessage}
        />
      ) : null}
    </Drawer>
  );
}

function CommitPanelContent({
  specId,
  onClose,
  defaultMessage,
}: {
  readonly specId: string;
  readonly onClose: () => void;
  readonly defaultMessage: (count: number) => string;
}) {
  const { t } = useTranslation();
  const { checkoutGitApi } = useAppServices();
  const queryClient = useQueryClient();
  const { state } = useCheckoutGitState(specId);
  const files = useMemo(() => state?.files ?? [], [state]);
  // The state the owner chose from: a commit quotes its revision.
  const [chosenFrom, setChosenFrom] = useState(state?.revision);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => committable(files));
  if (state && state.revision !== chosenFrom) {
    // The list changed under the panel: the choice keeps the files that are still there.
    const still = committable(state.files);
    setChosenFrom(state.revision);
    setChosen(new Set([...chosen].filter((path) => still.has(path))));
  }

  const [query, setQuery] = useState('');
  const [message, setMessage] = useState<string | undefined>(undefined);
  const [operationId, setOperationId] = useState(newId);
  const tree = useMemo(() => buildCommitTree(files, query), [files, query]);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const expanded = useMemo(
    () => new Set(folderPaths(tree).filter((path) => query || !collapsed.has(path))),
    [tree, collapsed, query],
  );
  const shown = filesUnder(tree);
  const picked = files.filter((file) => chosen.has(file.path));
  const text = message ?? defaultMessage(picked.length);
  const commit = useMutation({
    mutationFn: () =>
      checkoutGitApi.commit(specId, {
        operationId,
        paths: picked.map((file) => file.path),
        revision: state!.revision,
        ...(text.trim() ? { message: text } : {}),
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['git', 'state', specId] });
      // The Now, the Tasks and the history: a released attempt continues.
      await queryClient.invalidateQueries({ queryKey: ['workflow'] });
      await queryClient.invalidateQueries({ queryKey: ['specifications', specId] });
      onClose();
    },
    onError: async () => {
      // A refusal took nothing: the next try is another request.
      setOperationId(newId());
      await queryClient.invalidateQueries({ queryKey: ['git', 'state', specId] });
    },
  });
  const busy = commit.isPending;
  const toggle = (subset: readonly CheckoutFile[]) => setChosen(toggled(files, subset, chosen));

  const level = (folder: CommitFolder, top: boolean): ReactNode => (
    <TreeLevel top={top} flat={top && folder.folders.length === 0}>
      {folder.folders.map((child) => {
        const open = expanded.has(child.path);
        const under = filesUnder(child);
        const selection = selectionOf(under, chosen);

        return (
          <TreeFolderRow
            key={child.path}
            name={child.name}
            expanded={open}
            onToggle={() =>
              setCollapsed((current) => {
                const next = new Set(current);
                if (next.has(child.path)) {
                  next.delete(child.path);
                } else {
                  next.add(child.path);
                }

                return next;
              })
            }
            leading={
              <Checkbox
                aria-label={t('git.commit.folder', { name: child.name })}
                checked={selection === true}
                indeterminate={selection === 'indeterminate'}
                disabled={busy || under.every((file) => file.locked)}
                onCheckedChange={() => toggle(under)}
              />
            }
          >
            {open ? level(child, false) : null}
          </TreeFolderRow>
        );
      })}
      {folder.files.map((file) => (
        <TreeDocumentRow
          key={file.path}
          name={nameOf(file.path)}
          glyph={productIcons.document.item}
          details={[file.path]}
          current={false}
          state={
            file.locked
              ? { text: `${file.status} · ${t('git.commit.locked')}`, tone: 'muted' }
              : { text: file.status, tone: file.status === 'D' ? 'muted' : 'secondary' }
          }
          leading={
            <Checkbox
              aria-label={t('git.commit.file', { path: file.path })}
              checked={chosen.has(file.path)}
              disabled={busy || file.locked !== undefined}
              onCheckedChange={() => toggle([file])}
            />
          }
        />
      ))}
    </TreeLevel>
  );

  const all = selectionOf(shown, chosen);

  return (
    <DrawerContent
      side="right"
      closeLabel={t('git.commit.close')}
      // An overlay side panel on a wide screen; full screen on a narrower one and on a phone.
      className="sm:w-full md:w-full lg:w-[32rem] xl:w-[35rem]"
      data-commit-panel=""
    >
      <DrawerHeader>
        <DrawerTitle className="flex items-center gap-2">
          <productIcons.commit aria-hidden="true" className="size-4 shrink-0 text-content-muted" />
          {t('git.commit.title')}
        </DrawerTitle>
        {state ? (
          <DrawerDescription className="[overflow-wrap:anywhere]">
            {t('git.commit.onBranch', { branch: state.branch })}
          </DrawerDescription>
        ) : null}
      </DrawerHeader>
      <div className="grid shrink-0 gap-2 border-b border-divider px-5 py-3">
        <TreeSearchField
          label={t('git.commit.find')}
          value={query}
          onChange={setQuery}
          onClear={() => setQuery('')}
        />
        <div className="flex items-center justify-between gap-3 pl-control-padding-inline text-body-sm">
          <label className="flex items-center gap-2 text-content-primary">
            <Checkbox
              checked={all === true}
              indeterminate={all === 'indeterminate'}
              disabled={busy || shown.length === 0}
              onCheckedChange={() => toggle(shown)}
            />
            {t('git.commit.selectAll')}
          </label>
          <span className="text-content-muted" data-commit-count="">
            {t('git.commit.count', { selected: picked.length, total: files.length })}
          </span>
        </div>
      </div>
      <DrawerBody className="px-3 py-2">
        <fieldset disabled={busy} className="m-0 min-w-0 border-0 p-0">
          <legend className="sr-only">{t('git.commit.files')}</legend>
          {shown.length > 0 ? (
            <TooltipProvider delayDuration={300}>{level(tree, true)}</TooltipProvider>
          ) : (
            <Typography as="p" variant="body-sm" className="px-2 py-3 text-content-muted">
              {t('git.commit.noMatch')}
            </Typography>
          )}
        </fieldset>
      </DrawerBody>
      <div className="grid shrink-0 gap-3 border-t border-divider px-5 py-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
        {commit.isError ? (
          <Alert tone="danger" role="alert" title={t('git.commit.failedTitle')}>
            {failureText(t, commit.error)} {t('git.commit.kept')}
          </Alert>
        ) : null}
        <Field>
          <Field.Label>{t('git.commit.message')}</Field.Label>
          <TextArea
            rows={2}
            value={text}
            disabled={busy}
            onChange={(event) => setMessage(event.target.value)}
          />
        </Field>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t('git.commit.cancel')}
          </Button>
          <Button
            onClick={() => commit.mutate()}
            disabled={busy || !state || picked.length === 0}
            aria-busy={busy}
          >
            {busy
              ? t('git.commit.committing')
              : commit.isError
                ? t('git.commit.tryAgain')
                : t('git.commit.submit', { count: picked.length })}
          </Button>
        </div>
      </div>
    </DrawerContent>
  );
}
