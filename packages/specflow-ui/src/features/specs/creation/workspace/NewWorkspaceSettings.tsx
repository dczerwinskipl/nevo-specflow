import {
  useId,
  useRef,
  type Dispatch,
  type MutableRefObject,
  type ReactNode,
  type SetStateAction,
} from 'react';
import { Button, Typography, cn } from '@nevo/ui';
import { quietActionAtEnd } from '../createFormLayout';
import { Trans, useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { refDisplayName } from '@nevo/specflow-contracts/specs';
import type { CreateOptionsView } from './model/createOptionsView';
import { useMessage, type Message } from '../../../../i18n/message';
import { BaseRefField } from './BaseRefField';
import { BranchRef } from './BranchRef';
import { BranchField } from './BranchField';
import { MergeTargetField } from './MergeTargetField';
import { SlugField } from './SlugField';
import { WorkspaceRef } from './WorkspaceRef';
import type { SettingsFocusRequest } from './settingsTypes';
import {
  branchNameParts,
  branchPreview,
  createOverrides,
  effectiveSlug,
} from './model/createRequest';
import { mergeUnavailableNote } from './model/workspaceCopy';
import {
  baseOverride,
  baseUnchangeable,
  branchNameChanged,
  branchNameOverride,
  targetOverride,
  targetUnchangeable,
} from './model/workspaceOverrides';
import { BaseConfigDetails } from './BaseConfigDetails';
import {
  effectiveBaseName,
  noUsableBaseConfig,
  preferredBaseRef,
  selectedBaseConfig,
} from './model/baseConfig';
import { primaryWorkspace, targetStatus } from './model/workspaceTiles';
import {
  generatedBranchProblem,
  workspaceFieldErrors,
  type WorkspaceErrors,
} from './model/workspaceValidation';
import type { WorkspaceChoice } from './model/workspaceChoice';
import type { WorkspaceConflicts } from './model/workspaceConflicts';

/** Focusable controls of the settings, so an owner can focus an invalid one without DOM queries. */
export interface WorkspaceSettingsControls {
  base: MutableRefObject<HTMLElement | null>;
  target: MutableRefObject<HTMLElement | null>;
  branch: MutableRefObject<HTMLInputElement | null>;
  slug: MutableRefObject<HTMLInputElement | null>;
}

/** A quiet line under a row value: a caveat, or why the row cannot be changed. */
const rowNote = (children: ReactNode, tone: 'muted' | 'attention' | 'danger' = 'muted') => (
  <span
    className={
      tone === 'danger'
        ? 'mt-0.5 block text-body-sm text-status-danger'
        : tone === 'attention'
          ? 'mt-0.5 block text-body-sm text-status-attention'
          : 'mt-0.5 block text-body-sm text-content-muted'
    }
  >
    {children}
  </span>
);

/** The default merge target, as the row shows it while it is not changed. */
function mergeDefault(
  options: CreateOptionsView,
  t: TFunction,
  text: (message: Message) => string,
): { value: ReactNode; note?: ReactNode } {
  const status = targetStatus(options);
  switch (status.kind) {
    case 'ok':
      return { value: <WorkspaceRef workspace={status.workspace} /> };
    case 'unavailable':
      return {
        value: <WorkspaceRef workspace={status.workspace} />,
        note: text(mergeUnavailableNote(status.workspace.reason)),
      };
    case 'other-branch':
      return {
        value: t('create.workspace.merge.notAvailable'),
        note: status.primary?.branch ? (
          <Trans
            i18nKey="create.workspace.merge.noteOtherBranch"
            components={{
              target: <BranchRef name={status.branch} />,
              current: <BranchRef name={status.primary.branch} />,
            }}
          />
        ) : (
          <Trans
            i18nKey="create.workspace.merge.noteOtherBranchNone"
            components={{ target: <BranchRef name={status.branch} /> }}
          />
        ),
      };
    case 'none':
      return {
        value: t('create.workspace.merge.notConfigured'),
        note: t('create.workspace.merge.noteNoTarget'),
      };
  }
}

/** The default base, as the row shows it while it is not changed. */
function BaseDefault({ options }: { options: CreateOptionsView }) {
  const { t } = useTranslation();
  const primary = primaryWorkspace(options);
  const base = preferredBaseRef(options);
  if (base === 'HEAD') {
    return primary?.branch ? (
      <BranchRef name={primary.branch} />
    ) : (
      <>{t('create.workspace.baseHead')}</>
    );
  }

  return <BranchRef name={refDisplayName(base)} />;
}

/** What the pending parts of the preview mean, once each. */
function pendingNotes(name: string, t: TFunction): string[] {
  const pending = new Set(
    branchNameParts(name).flatMap((part) => (part.kind === 'pending' ? [part.part] : [])),
  );

  return (['key', 'id', 'slug'] as const)
    .filter((part) => pending.has(part))
    .map((part) => t(`create.workspace.rows.pendingNote.${part}`));
}

/**
 * One decision row: the label, the value (or, while it is `changed`, its field) and one quiet text
 * action. Wide, the action follows its value; on a narrow container it shares the first line with
 * the label and the value takes the second. `note` (a caveat) and `detail` (the fields of a changed
 * Branch name) sit under the value.
 */
function DecisionRow({
  label,
  value,
  changed = false,
  action,
  note,
  detail,
}: {
  label: string;
  value: ReactNode;
  /** The value is its field, which takes the free width before the action. */
  changed?: boolean;
  action?: ReactNode;
  note?: ReactNode;
  detail?: ReactNode;
}) {
  const labelId = useId();

  return (
    <div
      role="group"
      aria-labelledby={labelId}
      className="col-span-2 grid grid-cols-subgrid items-baseline gap-y-1"
    >
      {/* DOM order = the narrow reading order: label and action on the first line, then the value
          (or its field), then the details. Wide shows the action after the value; it still comes
          before the field it opens in the Tab order. */}
      <span id={labelId} className="row-start-1 text-body-sm text-content-secondary">
        {label}
      </span>
      <div className="contents @md/git:col-start-2 @md/git:row-start-1 @md/git:flex @md/git:min-w-0 @md/git:items-baseline @md/git:gap-1">
        {action ? (
          <div
            className={cn(
              // The line, not the button's box, sets the distance between the rows.
              'col-start-2 row-start-1 -my-1.5 shrink-0 justify-self-end @md/git:order-2',
              quietActionAtEnd,
              // After a value it is inside the line; after a field it ends on the section's edge.
              !changed && '@md/git:mr-0',
            )}
          >
            {action}
          </div>
        ) : null}
        <div
          className={cn(
            'col-span-2 col-start-1 row-start-2 min-w-0 text-body-sm text-content-primary',
            changed && '@md/git:flex-1',
          )}
        >
          {value}
        </div>
      </div>
      {note ? (
        <div className="col-span-2 col-start-1 row-start-3 -mt-1 min-w-0 empty:hidden @md/git:mt-0 @md/git:col-span-1 @md/git:col-start-2 @md/git:row-start-2">
          {note}
        </div>
      ) : null}
      {detail ? (
        <div className="col-span-2 col-start-1 row-start-4 mt-2 grid min-w-0 gap-4 @md/git:col-span-1 @md/git:col-start-2 @md/git:row-start-3">
          {detail}
        </div>
      ) : null}
    </div>
  );
}

/**
 * The three values Create will use, one line each, without their actions and explanations: the
 * collapsed form of the settings in one column. A merge target that cannot be used stays explained.
 */
export function NewWorkspaceSummary({
  options,
  choice,
  title,
}: {
  options: CreateOptionsView;
  choice: WorkspaceChoice;
  title: string;
}) {
  const { t } = useTranslation();
  const text = useMessage();
  const merge = mergeDefault(options, t, text);
  const target = options.workspaces.find((item) => item.workspaceId === choice.target.workspaceId);
  const branch =
    createOverrides(choice, options, title).branch ??
    branchPreview(options, effectiveSlug(choice, title));
  const line = (label: string, value: ReactNode) => (
    <p className="col-span-2 m-0 grid min-w-0 grid-cols-subgrid items-baseline">
      <span className="text-content-secondary">{label}</span>
      <span className="min-w-0 text-content-primary">{value}</span>
    </p>
  );

  return (
    <div className="grid min-w-0 grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-body-sm">
      {line(
        t('create.workspace.fact.base'),
        choice.base.on ? (
          <BranchRef name={refDisplayName(choice.base.ref)} />
        ) : (
          <BaseDefault options={options} />
        ),
      )}
      {line(
        t('create.workspace.fact.target'),
        choice.target.on && target ? <WorkspaceRef workspace={target} /> : merge.value,
      )}
      {!choice.target.on && merge.note ? (
        <div className="col-start-2 -mt-1.5">{rowNote(merge.note)}</div>
      ) : null}
      {line(t('create.workspace.fact.branch'), <BranchRef name={branch} />)}
    </div>
  );
}

/**
 * The settings of a new workspace as three decision rows: Start from, Merge into and Branch name.
 * Each row shows the value Create will use and one action: "Change" replaces the value with its
 * field, "Restore default" goes back. The actions use the transitions of `workspaceOverrides`, so an
 * untouched or default-equal value is never sent. The worktree folder is a last row without an
 * action. Under the rows, quietly: where the files are committed (Git enabled).
 */
export function NewWorkspaceSettings({
  options,
  choice,
  update,
  errors,
  conflicts,
  title,
  onAnnounce,
  controls,
  onRequestFocus,
}: {
  options: CreateOptionsView;
  choice: WorkspaceChoice;
  update: Dispatch<SetStateAction<WorkspaceChoice>>;
  errors: WorkspaceErrors;
  /** What the server refused about the typed branch or slug; shown at the field until it is edited. */
  conflicts?: WorkspaceConflicts;
  /** The specification name: the generated slug and branch preview derive from it. */
  title: string;
  onAnnounce: (message: string) => void;
  /** Owner-held refs; defaults to refs private to the settings. */
  controls?: WorkspaceSettingsControls;
  /** Focus a control once the render this event causes is done (its field may not exist yet). */
  onRequestFocus: SettingsFocusRequest;
}) {
  const { t } = useTranslation();
  const text = useMessage();
  const ownRefs = {
    base: useRef<HTMLElement | null>(null),
    target: useRef<HTMLElement | null>(null),
    branch: useRef<HTMLInputElement | null>(null),
    slug: useRef<HTMLInputElement | null>(null),
  };
  const refs = controls ?? ownRefs;
  const baseErrorId = useId();
  const set = (patch: Partial<WorkspaceChoice> | null) => {
    if (patch) {
      update((current) => ({ ...current, ...patch }));
    }
  };

  const settingsUpdate = { set, update };
  const fieldErrors = workspaceFieldErrors(choice, options, conflicts, title, errors);
  const overrides = createOverrides(choice, options, title);
  const slug = effectiveSlug(choice, title);
  const generatedProblem = generatedBranchProblem(choice, options, title);
  const branchOpen = branchNameChanged(choice);
  const merge = mergeDefault(options, t, text);
  const noUsableBases = noUsableBaseConfig(options);

  const branchName = overrides.branch ?? branchPreview(options, slug);
  // The visible word plus the row, so each action has its own name that starts with what is seen.
  const action = (row: string, changed: boolean, onPress: () => void) => {
    const label = changed
      ? t('create.workspace.rows.useDefault')
      : t('create.workspace.rows.change');

    return (
      <Button
        variant="ghost"
        size="sm"
        aria-label={t('create.workspace.rows.actionLabel', { action: label, row })}
        onClick={onPress}
      >
        {label}
      </Button>
    );
  };

  return (
    <div className="@container/git grid min-w-0 gap-3">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-3 pointer-coarse:gap-y-5 @md/git:grid-cols-[max-content_minmax(0,1fr)]">
        <DecisionRow
          label={t('create.workspace.fact.base')}
          value={
            choice.base.on ? (
              <BaseRefField
                options={options}
                choice={choice}
                error={errors.base}
                update={settingsUpdate}
                controlRef={refs.base}
                onAnnounce={onAnnounce}
                onRequestFocus={onRequestFocus}
              />
            ) : (
              <span
                ref={(element) => {
                  refs.base.current = element;
                }}
                tabIndex={-1}
                aria-invalid={errors.base ? true : undefined}
                aria-describedby={errors.base ? baseErrorId : undefined}
              >
                <BaseDefault options={options} />
              </span>
            )
          }
          changed={choice.base.on}
          note={
            choice.base.on ? undefined : (
              <>
                {errors.base ? (
                  <span id={baseErrorId}>
                    {rowNote(text(errors.base), noUsableBases ? 'danger' : 'attention')}
                  </span>
                ) : null}
                <BaseConfigDetails
                  base={effectiveBaseName(choice, options)}
                  config={selectedBaseConfig(choice, options)}
                  {...(noUsableBases ? { noUsableBases } : {})}
                />
                {baseUnchangeable(options, choice) &&
                  rowNote(t('create.workspace.settings.baseNone'))}
              </>
            )
          }
          action={
            baseUnchangeable(options, choice)
              ? undefined
              : action(t('create.workspace.fact.base'), choice.base.on, () => {
                  const on = !choice.base.on;
                  set(baseOverride(options, choice, on));
                  if (on) {
                    onRequestFocus('base');
                  }
                })
          }
        />
        <DecisionRow
          label={t('create.workspace.fact.target')}
          value={
            choice.target.on ? (
              <MergeTargetField
                options={options}
                choice={choice}
                error={errors.target}
                update={settingsUpdate}
                controlRef={refs.target}
              />
            ) : (
              merge.value
            )
          }
          changed={choice.target.on}
          note={
            choice.target.on ? undefined : (
              <>
                {merge.note ? rowNote(merge.note) : null}
                {targetUnchangeable(options, choice) &&
                  rowNote(t('create.workspace.settings.targetNone'))}
              </>
            )
          }
          action={
            targetUnchangeable(options, choice)
              ? undefined
              : action(t('create.workspace.fact.target'), choice.target.on, () => {
                  const on = !choice.target.on;
                  set(targetOverride(options, choice, on));
                  if (on) {
                    onRequestFocus('target');
                  }
                })
          }
        />
        <DecisionRow
          label={t('create.workspace.fact.branch')}
          // The generated name writes its pending parts as words; it wraps, never hides its end.
          value={<BranchRef name={branchName} />}
          note={
            <>
              {pendingNotes(branchName, t).map((note) => (
                <span key={note}>{rowNote(note)}</span>
              ))}
              {/* While changed, the branch field says it; otherwise the row does. */}
              {generatedProblem && !branchOpen
                ? rowNote(text(generatedProblem), 'attention')
                : null}
            </>
          }
          action={action(t('create.workspace.fact.branch'), branchOpen, () => {
            set(branchNameOverride(choice, !branchOpen));
            if (!branchOpen) {
              onRequestFocus('slug');
            }
          })}
          detail={
            branchOpen ? (
              <>
                <SlugField
                  choice={choice}
                  title={title}
                  error={fieldErrors.slug}
                  update={settingsUpdate}
                  inputRef={refs.slug}
                />
                <BranchField
                  options={options}
                  choice={choice}
                  title={title}
                  error={fieldErrors.branch}
                  update={settingsUpdate}
                  inputRef={refs.branch}
                />
              </>
            ) : undefined
          }
        />
        <DecisionRow
          label={t('create.workspace.rows.folder')}
          value={
            <Typography
              as="span"
              variant="code-md"
              className="block min-w-0 truncate text-content-secondary"
              title={options.worktreesRoot.path}
            >
              {options.worktreesRoot.path}
            </Typography>
          }
          note={
            options.worktreesRoot.exists
              ? undefined
              : rowNote(t('create.workspace.folderWillBeCreated'))
          }
        />
      </div>
      {options.commits ? (
        <p className="m-0 text-body-sm text-content-secondary">
          {t('create.workspace.rows.commit')}
        </p>
      ) : null}
    </div>
  );
}
