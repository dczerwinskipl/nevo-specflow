import { useMemo, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { CheckoutFile } from '@nevo/specflow-contracts/documents';
import {
  Button,
  Checkbox,
  Drawer,
  DrawerBody,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
  Field,
  IconButton,
  InlineNote,
  TextArea,
  Typography,
  useVisualViewportInset,
} from '@nevo/ui';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { isApiError } from '../../../api';
import { useAppServices } from '../../../app/useAppServices';
import { newId } from '../../../shared/ids/newId';
import { productIcons } from '../../../shared/product-icons';
import { TreeSearchField } from '../../../shared/document-tree';
import { CommitFileTree } from './CommitFileTree';
import { readAfterOperation, readCheckoutAgain, useCheckoutGitState } from '../read-model';
import {
  buildCommitTree,
  filesUnder,
  folderPaths,
  followers,
  nameOf,
  selectionOf,
  toggled,
} from './commitTree';

/** Below the wide-screen width the panel is a full screen (`lg`). */
const NARROW = '(max-width: 63.999rem)';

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
  onCloseAutoFocus,
}: {
  readonly specId: string;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** The prefilled message, from the number of files chosen. */
  readonly defaultMessage: (count: number) => string;
  readonly onCloseAutoFocus?: ((event: Event) => void) | undefined;
}) {
  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      {open ? (
        <CommitPanelContent
          specId={specId}
          onClose={() => onOpenChange(false)}
          defaultMessage={defaultMessage}
          onCloseAutoFocus={onCloseAutoFocus}
        />
      ) : null}
    </Drawer>
  );
}

function CommitPanelContent({
  specId,
  onClose,
  defaultMessage,
  onCloseAutoFocus,
}: {
  readonly specId: string;
  readonly onClose: () => void;
  readonly defaultMessage: (count: number) => string;
  readonly onCloseAutoFocus: ((event: Event) => void) | undefined;
}) {
  const { t } = useTranslation();
  const { checkoutGitApi } = useAppServices();
  const queryClient = useQueryClient();
  const { state, isAwaited } = useCheckoutGitState(specId);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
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
    onSuccess: () => {
      readAfterOperation(queryClient, specId, () =>
        Promise.all([
          readCheckoutAgain(queryClient, specId),
          // The Now, the Tasks and the history: a released attempt continues.
          queryClient.invalidateQueries({ queryKey: ['workflow'] }),
          queryClient.invalidateQueries({ queryKey: ['specifications', specId] }),
        ]),
      );
      onClose();
    },
    onError: () => {
      // A refusal took nothing: the next try is another request.
      setOperationId(newId());
      readAfterOperation(queryClient, specId, () => readCheckoutAgain(queryClient, specId));
    },
  });
  const busy = commit.isPending;
  // The files saved together that followed the last toggle, and whether they were chosen or left
  // out: tinted in the tree and named in one note, replaced by the next toggle (no toasts).
  const [follow, setFollow] = useState<{ paths: readonly string[]; chosen: boolean }>();
  const toggle = (subset: readonly CheckoutFile[]) => {
    const next = toggled(files, subset, chosen);
    const moved = followers(subset, chosen, next);
    setFollow(moved.length > 0 ? { paths: moved, chosen: next.has(moved[0]!) } : undefined);
    setChosen(next);
  };

  const followed = useMemo(() => new Set(follow?.paths ?? []), [follow]);
  // One count: the file count while every file is chosen, "N of M" once the choice is partial.
  const partial = picked.length !== files.length;

  const toggleFolder = (path: string) =>
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(path)) {
        next.delete(path);
      } else {
        next.add(path);
      }

      return next;
    });
  const all = selectionOf(shown, chosen);
  // The on-screen keyboard covers the bottom of a fixed panel: the panel keeps to what is visible.
  const keyboard = useVisualViewportInset();

  return (
    <DrawerContent
      side="right"
      showClose={false}
      // An overlay side panel on a wide screen; full screen on a narrower one and on a phone.
      className="sm:w-full md:w-full lg:w-[32rem] xl:w-[35rem]"
      style={keyboard ? { top: keyboard.offsetTop, bottom: 'auto', height: keyboard.height } : {}}
      data-commit-panel=""
      {...(onCloseAutoFocus ? { onCloseAutoFocus } : {})}
      onOpenAutoFocus={(event) => {
        // No keyboard popping up on a phone: the panel opens on its title. Beside a wide screen's
        // content it opens on Find files.
        event.preventDefault();
        if (window.matchMedia(NARROW).matches) {
          titleRef.current?.focus();
        } else {
          searchRef.current?.focus();
        }
      }}
    >
      {/* The header, Find files and Select all are one area, with one divider under it. */}
      <div className="grid shrink-0 gap-3 border-b border-divider px-5 pt-4 pb-3">
        <div className="flex min-w-0 items-center gap-2">
          {/* One way out: Back on a full-screen panel, Close beside a wide screen's content. */}
          <span className="contents lg:hidden">
            <IconButton
              icon="arrow-right"
              size="sm"
              variant="ghost"
              aria-label={t('git.commit.back')}
              className="-ms-1.5 rotate-180"
              onClick={onClose}
            />
          </span>
          <DrawerTitle
            ref={titleRef}
            tabIndex={-1}
            className="min-w-0 flex-1 truncate outline-none"
          >
            {t('git.commit.title')}
          </DrawerTitle>
          {partial ? null : (
            <span className="shrink-0 text-body-sm text-content-muted" data-commit-file-count="">
              {t('git.commit.fileCount', { count: files.length })}
            </span>
          )}
          <span className="hidden lg:contents">
            <IconButton
              icon="close"
              size="sm"
              variant="ghost"
              aria-label={t('git.commit.close')}
              onClick={onClose}
            />
          </span>
        </div>
        {state ? (
          <DrawerDescription className="mt-0 flex min-w-0 items-center gap-1.5">
            <productIcons.repository aria-hidden="true" className="size-4 shrink-0" />
            <span className="min-w-0 [overflow-wrap:anywhere]">{state.branch}</span>
          </DrawerDescription>
        ) : (
          <DrawerDescription className="sr-only">{t('git.commit.title')}</DrawerDescription>
        )}
        {commit.isError ? (
          <InlineNote tone="danger" role="alert" title={t('git.commit.failedTitle')}>
            {failureText(t, commit.error)} {t('git.commit.kept')}
          </InlineNote>
        ) : null}
        <TreeSearchField
          inputRef={searchRef}
          label={t('git.commit.find')}
          value={query}
          onChange={setQuery}
          onClear={() => setQuery('')}
        />
        <div className="flex items-center justify-between gap-3 text-body-sm">
          <label className="flex items-center gap-2 ps-8 text-content-primary">
            <Checkbox
              checked={all === true}
              indeterminate={all === 'indeterminate'}
              disabled={busy || shown.length === 0}
              onCheckedChange={() => toggle(shown)}
            />
            {t('git.commit.selectAll')}
          </label>
          {partial ? (
            <span className="text-content-muted" data-commit-count="">
              {t('git.commit.count', { selected: picked.length, total: files.length })}
            </span>
          ) : null}
        </div>
        <div role="status" aria-live="polite" className="empty:hidden">
          {follow ? (
            <InlineNote icon={null} data-commit-follow-note="">
              {t(follow.chosen ? 'git.commit.followedOn' : 'git.commit.followedOff', {
                names: follow.paths.map(nameOf).join(', '),
              })}
            </InlineNote>
          ) : null}
        </div>
      </div>
      <DrawerBody className="px-3 py-2">
        <fieldset disabled={busy} className="m-0 min-w-0 border-0 p-0">
          <legend className="sr-only">{t('git.commit.files')}</legend>
          {shown.length > 0 ? (
            <CommitFileTree
              tree={tree}
              expanded={expanded}
              chosen={chosen}
              busy={busy}
              onToggleFolder={toggleFolder}
              onToggleFiles={toggle}
              files={files}
              followed={followed}
            />
          ) : (
            <Typography as="p" variant="body-sm" className="px-2 py-3 text-content-muted">
              {t('git.commit.noMatch')}
            </Typography>
          )}
        </fieldset>
      </DrawerBody>
      <div className="grid shrink-0 gap-3 border-t border-divider px-5 py-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
        <Field>
          <Field.Label>{t('git.commit.message')}</Field.Label>
          <TextArea
            rows={2}
            value={text}
            disabled={busy}
            // No native resize handle where the panel is a full screen.
            className="max-lg:resize-none"
            onChange={(event) => setMessage(event.target.value)}
          />
        </Field>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {/* A full-screen panel has Back; Cancel beside it would be the same action twice. */}
          <span className="hidden lg:contents">
            <Button variant="ghost" onClick={onClose} disabled={busy}>
              {t('git.commit.cancel')}
            </Button>
          </span>
          <Button
            className="max-lg:w-full"
            {...(isAwaited ? { variant: 'secondary' as const } : {})}
            onClick={() => commit.mutate()}
            disabled={busy || isAwaited || !state || picked.length === 0}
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
