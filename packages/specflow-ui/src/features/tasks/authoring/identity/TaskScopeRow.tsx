import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { Button, Icon, IconButton, InlineNote, Typography } from '@nevo/ui';
import { TextAction } from '../../../../shared/actions';
import { productIcons } from '../../../../shared/product-icons';
import { DocumentContent, taskDocumentScope } from '../../../documents';
import { useTaskDocumentTree } from '../useTaskAuthoring';
// MOCK (#361): "Use as scope" and its states; without the mock's provider nothing changes.
import { useTaskScopeMock } from '../../../../mocks/task-scope-readiness/TaskScopeMock.stories-support';

/**
 * The Task scope row of the Task screen's identity (spec §5.2, §6): direct access to the Task's
 * existing `task.md`. The document glyph, the link-style "Task scope", the edit pencil and the
 * disclosure chevron (down; up while open, `aria-expanded`), the file name beside the label. Expanding shows `task.md` in place,
 * rendered as markdown. A `task.md` that still holds only its
 * initial content (`contentState: baseline`) says "Initial content only" instead and keeps the
 * pencil. The pencil opens the existing document editor in the Secondary; where the Task's documents
 * cannot be saved (an archived Specification) the existing reason shows in place instead. Nothing
 * here changes what the Task is or who may edit it.
 */
export function TaskScopeRow({
  specId,
  taskId,
  taskTitle,
  onEdit,
}: {
  readonly specId: string;
  readonly taskId: string;
  /** The Task's title: the rendered `task.md` omits a first heading that only repeats it. */
  readonly taskTitle: string;
  /** Opens a Task document in the Secondary editor (the Documents rows' action). */
  readonly onEdit: (documentId: string) => void;
}) {
  const { t } = useTranslation();
  const contentId = useId();
  const [expanded, setExpanded] = useState(false);
  const tree = useTaskDocumentTree(specId, taskId);
  const mock = useTaskScopeMock()?.scopeRow;
  const found = tree.data?.documents.find((candidate) => candidate.required);
  // MOCK (#361): the mocked state decides the content state the row reads.
  const document =
    found && mock
      ? {
          ...found,
          contentState: mock.state === 'accepted' ? ('authored' as const) : ('baseline' as const),
        }
      : found;
  if (!document?.file) {
    // No readable `task.md` (yet): the Documents section says what is missing.
    return null;
  }

  const baseline = document.contentState === 'baseline';
  const saveRefused =
    mock?.state === 'archived' || tree.data?.capabilities.save === false || !document.file.editable;
  const toggle = () => setExpanded(!expanded);
  // MOCK (#361): Use as scope is offered while the content is initial and it can be saved; the
  // agent's uncommitted work on task.md holds it (said before the action, never after).
  const held = mock?.state === 'held-by-agent';
  const pending = mock?.state === 'pending';
  const offerUse = mock !== undefined && baseline && !saveRefused && !held;
  const useLabel = pending ? t('taskAuthoring.scope.using') : t('taskAuthoring.scope.useAsScope');
  const stateText = baseline
    ? mock?.neededToFinish
      ? t('documents.state.withContent', {
          content: t('documents.state.initialContent'),
          relation: t('documents.state.afterContent.neededToFinishStep', {
            step: mock.neededToFinish,
          }),
        })
      : t('documents.state.initialContent')
    : (document.path.split('/').at(-1) ?? document.path);

  return (
    <div className="mt-3 grid min-w-0 border-y border-divider" data-task-scope="">
      <div className="flex min-h-11 min-w-0 items-center gap-2 py-1.5">
        <Icon
          name={productIcons.document.item}
          size="sm"
          aria-hidden="true"
          className="shrink-0 text-content-secondary"
        />
        <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
          {baseline ? (
            <Typography as="span" variant="body-md" className="font-medium text-content-primary">
              {t('taskAuthoring.scope.label')}
            </Typography>
          ) : (
            <TextAction
              className="text-body-md"
              aria-expanded={expanded}
              aria-controls={contentId}
              onClick={toggle}
            >
              {t('taskAuthoring.scope.label')}
            </TextAction>
          )}
          <Typography
            as="span"
            variant="body-sm"
            className={
              baseline && mock?.neededToFinish ? 'text-status-attention' : 'text-content-muted'
            }
          >
            {/* The file it is, on the collapsed row already (owner, 2026-12-11). */}
            {stateText}
          </Typography>
          {offerUse && mock.variant === 'inline' ? (
            <TextAction
              className="text-body-sm"
              title={t('taskAuthoring.scope.useAsScopeHint')}
              disabled={pending}
              aria-busy={pending}
            >
              {useLabel}
            </TextAction>
          ) : null}
        </span>
        {offerUse && mock.variant === 'button' ? (
          <Button
            size="sm"
            variant="secondary"
            title={t('taskAuthoring.scope.useAsScopeHint')}
            disabled={pending}
            aria-busy={pending}
          >
            {useLabel}
          </Button>
        ) : null}
        {saveRefused || held ? null : (
          <IconButton
            icon="edit"
            size="sm"
            variant="ghost"
            aria-label={t('taskAuthoring.scope.edit')}
            title={t('taskAuthoring.scope.edit')}
            onClick={() => onEdit(document.id)}
          />
        )}
        {baseline ? null : (
          <IconButton
            icon={expanded ? ChevronUp : ChevronDown}
            size="sm"
            variant="ghost"
            aria-expanded={expanded}
            aria-controls={contentId}
            aria-label={expanded ? t('taskAuthoring.scope.hide') : t('taskAuthoring.scope.show')}
            onClick={toggle}
          />
        )}
      </div>
      {saveRefused ? (
        <InlineNote className="pb-2">{t('taskAuthoring.documents.readOnly')}</InlineNote>
      ) : null}
      {held ? (
        <InlineNote className="pb-2">
          {t('documents.attemptCommit.held', { step: mock.heldStep ?? '' })}
        </InlineNote>
      ) : null}
      {mock?.state === 'refused-busy' ? (
        <InlineNote tone="danger" icon="circle-alert" className="pb-2">
          {t('taskAuthoring.scope.useRefusedBusy')}
        </InlineNote>
      ) : null}

      {baseline ? null : (
        <div id={contentId} hidden={!expanded} className="min-w-0 pb-3">
          {expanded ? (
            <div className="grid min-w-0 gap-2">
              <DocumentContent
                specId={taskDocumentScope(specId, taskId)}
                documentId={document.id}
                omitTitle={taskTitle}
                headingOffset={1}
              />
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
