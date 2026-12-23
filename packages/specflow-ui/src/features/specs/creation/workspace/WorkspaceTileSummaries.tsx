import {
  useId,
  type Dispatch,
  type MutableRefObject,
  type ReactNode,
  type SetStateAction,
} from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { useMessage } from '../../../../i18n/message';
import { Badge, Button, DescriptionList, Field, InlineNote, Typography, cn } from '@nevo/ui';
import { LocalizedOptionPicker } from '../../../../shared/controls/LocalizedOptionPicker';
import type { CreateOptionsView, CreateWorkspace } from './model/createOptionsView';
import { BranchRef } from './BranchRef';
import {
  NewWorkspaceSettings,
  NewWorkspaceSummary,
  type WorkspaceSettingsControls,
} from './NewWorkspaceSettings';
import { WorkspaceLabel } from './WorkspaceRef';
import type { SettingsFocusRequest } from './settingsTypes';
import { inheritedTarget, primaryWorkspace } from './model/workspaceTiles';
import {
  noBranchLabel,
  reasonText,
  settingsSummary,
  sharedUseNote,
  specCountLabel,
} from './model/workspaceCopy';
import { quietActionAtEnd } from '../createFormLayout';
import { newWorkspaceProblem, type revalidate } from './model/workspaceValidation';
import type { WorkspaceChoice } from './model/workspaceChoice';
import type { WorkspaceConflicts } from './model/workspaceConflicts';

/** Neutral facts stay quiet; only consequential caveats carry a warning marker. */
const note = (children: ReactNode, tone: 'info' | 'attention' = 'info') =>
  tone === 'attention' ? (
    <InlineNote tone="attention">{children}</InlineNote>
  ) : (
    <Typography as="p" variant="body-sm" className="min-w-0 text-content-secondary">
      {children}
    </Typography>
  );

/**
 * One row of the "default settings" list: label, value and an optional quiet note under the value.
 * A value the owner changed reads as primary, a default as secondary.
 */
export function SummaryRow({
  label,
  override,
  note: rowNote,
  children,
}: {
  label: string;
  override: boolean;
  note?: ReactNode;
  children: ReactNode;
}) {
  return (
    <DescriptionList.Item>
      <DescriptionList.Term>{label}</DescriptionList.Term>
      <DescriptionList.Detail emphasis={override ? 'primary' : 'secondary'} note={rowNote}>
        {children}
      </DescriptionList.Detail>
    </DescriptionList.Item>
  );
}

/**
 * The new workspace: its settings as three decision rows (`NewWorkspaceSettings`) under a quiet
 * label that says whether Create uses the defaults or which of them were changed. No accent
 * container: the rows sit in the section like the rest of the form.
 *
 * Beside the tiles the rows are always shown. In one column they start as a summary of the three
 * values with "Change settings", so the default case does not push the agent off the screen; a
 * problem in any of them keeps them open.
 */
export function NewSummary({
  options,
  choice,
  update,
  errors,
  title,
  conflicts,
  onAnnounce,
  controls,
  onRequestFocus,
  open,
  onOpenChange,
}: {
  options: CreateOptionsView;
  choice: WorkspaceChoice;
  update: Dispatch<SetStateAction<WorkspaceChoice>>;
  errors: ReturnType<typeof revalidate>;
  /** The specification name; the generated branch preview derives from it. */
  title: string;
  conflicts?: WorkspaceConflicts;
  onAnnounce: (message: string) => void;
  controls: WorkspaceSettingsControls;
  onRequestFocus: SettingsFocusRequest;
  /** One column only: the rows are shown instead of their summary. */
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const text = useMessage();
  const rowsId = useId();
  const problem = newWorkspaceProblem(choice, options, conflicts, title, errors);
  const expanded = open || problem;

  return (
    <div
      role="group"
      aria-label={t('create.workspace.summaryLabel')}
      className="grid min-w-0 gap-3"
    >
      <div className="flex min-w-0 items-center justify-between gap-3">
        <Typography as="p" variant="body-sm" className="text-content-muted">
          {text(settingsSummary(choice, options, title))}
        </Typography>
        {problem ? null : (
          <Button
            variant="ghost"
            size="sm"
            className={cn('-my-1.5 shrink-0 @min-[56rem]:hidden', quietActionAtEnd)}
            aria-expanded={expanded}
            aria-controls={rowsId}
            onClick={() => onOpenChange(!expanded)}
          >
            {expanded ? t('create.workspace.compact.hide') : t('create.workspace.compact.show')}
          </Button>
        )}
      </div>
      {expanded ? null : (
        <div className="@min-[56rem]:hidden">
          <NewWorkspaceSummary options={options} choice={choice} title={title} />
        </div>
      )}
      {/* Whoever works in the rows keeps them: a corrected problem or a narrower window never hides
          the field in use. */}
      <div
        id={rowsId}
        className={cn(!expanded && 'hidden @min-[56rem]:block')}
        onFocusCapture={() => onOpenChange(true)}
      >
        <NewWorkspaceSettings
          options={options}
          choice={choice}
          update={update}
          errors={errors}
          title={title}
          conflicts={conflicts}
          onAnnounce={onAnnounce}
          controls={controls}
          onRequestFocus={onRequestFocus}
        />
      </div>
    </div>
  );
}

export function MainSummary({ options }: { options: CreateOptionsView }) {
  const { t } = useTranslation();
  const text = useMessage();
  const primary = primaryWorkspace(options);

  return (
    <>
      {note(t('create.workspace.main.noBranch'))}
      {options.commits && primary?.branch && note(t('create.workspace.rows.commit'))}
      {primary?.state === 'dirty' && note(t('create.workspace.dirtyNote'), 'attention')}
      {primary && primary.specCount > 0 && note(text(sharedUseNote(primary.specCount, 'folder')))}
    </>
  );
}

/**
 * Integration target the chosen existing workspace brings along. Read-only: an existing workspace
 * keeps its own pin and cannot be given another. Never shows the instance id.
 */
function InheritedTargetNote({
  options,
  workspace,
}: {
  options: CreateOptionsView;
  workspace: CreateWorkspace;
}): ReactNode {
  const { t } = useTranslation();
  const target = inheritedTarget(options, workspace);
  if (target.kind === 'pinned') {
    return (
      <>
        {note(
          <Trans
            i18nKey="create.workspace.inherited.pinned"
            components={{ branch: <BranchRef name={target.branch} /> }}
          />,
        )}
        {target.drift &&
          note(
            target.drift === 'branch-changed'
              ? t('create.workspace.inherited.branchChanged')
              : t('create.workspace.inherited.unavailable'),
            'attention',
          )}
      </>
    );
  }

  if (target.kind === 'project') {
    return note(
      <Trans
        i18nKey="create.workspace.inherited.project"
        components={{ branch: <BranchRef name={target.branch} /> }}
      />,
    );
  }

  return note(t('create.workspace.inherited.none'));
}

export function ExistingSummary({
  options,
  choice,
  update,
  errors,
  controlRef,
}: {
  options: CreateOptionsView;
  choice: WorkspaceChoice;
  update: Dispatch<SetStateAction<WorkspaceChoice>>;
  errors: ReturnType<typeof revalidate>;
  controlRef: MutableRefObject<HTMLElement | null>;
}) {
  const { t } = useTranslation();
  const text = useMessage();
  const linked = options.workspaces.filter((w) => w.kind === 'linked');
  const selected = linked.find((w) => w.workspaceId === choice.existingWorkspaceId);

  return (
    <>
      <div className="min-w-0 max-w-content-narrow">
        <Field invalid={Boolean(errors.existing)}>
          <Field.Label>{t('create.workspace.existing.label')}</Field.Label>
          <LocalizedOptionPicker
            value={choice.existingWorkspaceId}
            invalid={Boolean(errors.existing)}
            controlRef={controlRef}
            placeholder={t('create.workspace.existing.placeholder')}
            onValueChange={(existingWorkspaceId) => update((c) => ({ ...c, existingWorkspaceId }))}
            items={linked.map((workspace) => {
              const blocked = !workspace.selectable;
              const reason = blocked
                ? text(reasonText(workspace.reason))
                : workspace.state === 'dirty'
                  ? text(reasonText('dirty'))
                  : undefined;

              return {
                value: workspace.workspaceId,
                textValue: workspace.branch ?? text(noBranchLabel),
                unavailable: blocked,
                description:
                  reason ??
                  (workspace.managed ? undefined : t('create.workspace.existing.unmanaged')),
                meta: (
                  <span className="inline-flex items-center gap-2">
                    {!workspace.managed && (
                      <Badge tone="neutral">{t('create.workspace.existing.outside')}</Badge>
                    )}
                    {text(specCountLabel(workspace.specCount))}
                  </span>
                ),
                label: () => <WorkspaceLabel workspace={workspace} truncate={false} />,
              };
            })}
          />
          {errors.existing && <Field.Error>{text(errors.existing)}</Field.Error>}
        </Field>
      </div>
      {selected && !errors.existing && (
        <>
          {options.commits && selected.branch && note(t('create.workspace.rows.commit'))}
          {selected.specCount > 0 && note(text(sharedUseNote(selected.specCount, 'workspace')))}
          <InheritedTargetNote options={options} workspace={selected} />
          {!selected.managed && note(t('create.workspace.existing.unmanagedNote'))}
          {selected.state === 'dirty' && note(t('create.workspace.dirtyNote'), 'attention')}
        </>
      )}
    </>
  );
}
