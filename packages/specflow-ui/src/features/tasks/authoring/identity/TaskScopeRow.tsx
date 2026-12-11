import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { Icon, IconButton, InlineNote, Typography } from '@nevo/ui';
import { useMessage } from '../../../../i18n/message';
import { TextAction } from '../../../../shared/actions';
import { productIcons } from '../../../../shared/product-icons';
import { DocumentContent, documentMutationError, taskDocumentScope } from '../../../documents';
import { useTaskDocumentRelations } from '../taskDocumentRelations';
import { useTaskDocumentOperations } from '../useTaskDocumentOperations';
import { useTaskDocumentTree } from '../useTaskAuthoring';
import { taskScopeRowModel } from './taskScopeRowModel';

const toneClass = {
  muted: 'text-content-muted',
  secondary: 'text-content-secondary',
  attention: 'text-status-attention',
} as const;

/**
 * The Task scope row of the Task screen's identity (spec §5.2, §6): direct access to the Task's
 * existing `task.md`. The document glyph, the link-style "Task scope", the edit pencil and the
 * disclosure chevron (down; up while open, `aria-expanded`), the file name beside the label.
 * Expanding shows `task.md` in place, rendered as markdown. A `task.md` that still holds only its
 * initial content says "Initial content only" instead (with the step a gate needs it for) and offers
 * "Use as scope" after it: the initial content is accepted as it is, with no confirmation (nothing
 * is lost: the scope can be edited at any time); its disclosure shows the text it would accept. The
 * pencil opens the existing document editor in the Secondary; where the Task's documents cannot be
 * saved (an archived Specification) the existing reason shows in place instead. Nothing here
 * changes what the Task is or who may edit it.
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
  const text = useMessage();
  const contentId = useId();
  const [expanded, setExpanded] = useState(false);
  const tree = useTaskDocumentTree(specId, taskId);
  const found = tree.data?.documents.find((candidate) => candidate.required);
  const relationOf = useTaskDocumentRelations(specId, taskId, found?.contentState === 'baseline');
  const { acceptInitial } = useTaskDocumentOperations(specId, taskId);
  const file = found?.file;
  if (!tree.data || !found || !file) {
    // No readable `task.md` (yet): the Documents section says what is missing.
    return null;
  }

  const document = { ...found, file };
  const row = taskScopeRowModel(tree.data, document, relationOf(document.id)?.relation);
  const toggle = () => setExpanded(!expanded);
  const pending = acceptInitial.isPending;
  const useAsScope = () => {
    if (!pending) {
      acceptInitial.mutate({ documentId: document.id, revision: file.revision });
    }
  };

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
          <TextAction
            className="text-body-md"
            aria-expanded={expanded}
            aria-controls={contentId}
            onClick={toggle}
          >
            {t('taskAuthoring.scope.label')}
          </TextAction>
          <Typography
            as="span"
            variant="body-sm"
            className={`min-w-0 [overflow-wrap:anywhere] ${toneClass[row.tone]}`}
          >
            {/* The file it is, on the collapsed row already (owner, 2026-12-11). */}
            {text(row.state)}
          </Typography>
          {row.useAsScope.kind === 'offered' ? (
            <TextAction
              className="text-body-sm"
              title={t('taskAuthoring.scope.useAsScopeHint')}
              disabled={pending}
              aria-busy={pending}
              onClick={useAsScope}
            >
              {pending ? t('taskAuthoring.scope.using') : t('taskAuthoring.scope.useAsScope')}
            </TextAction>
          ) : null}
        </span>
        {row.editable ? (
          <IconButton
            icon="edit"
            size="sm"
            variant="ghost"
            aria-label={t('taskAuthoring.scope.edit')}
            title={t('taskAuthoring.scope.edit')}
            onClick={() => onEdit(document.id)}
          />
        ) : null}
        <IconButton
          icon={expanded ? ChevronUp : ChevronDown}
          size="sm"
          variant="ghost"
          aria-expanded={expanded}
          aria-controls={contentId}
          aria-label={expanded ? t('taskAuthoring.scope.hide') : t('taskAuthoring.scope.show')}
          onClick={toggle}
        />
      </div>
      {row.editable ? null : (
        <InlineNote className="pb-2">{t('taskAuthoring.documents.readOnly')}</InlineNote>
      )}
      {row.useAsScope.kind === 'unavailable' ? (
        <InlineNote className="pb-2" data-use-as-scope-unavailable="">
          {text(row.useAsScope.note)}
          {row.useAsScope.remedy ? ` ${text(row.useAsScope.remedy)}` : null}
        </InlineNote>
      ) : null}
      {/* Refused after the press (another change won, the document moved on): the row stays and
          Use as scope is offered again for the retry. */}
      {row.baseline && acceptInitial.isError ? (
        <InlineNote tone="danger" icon="circle-alert" role="alert" className="pb-2">
          {documentMutationError(acceptInitial.error, t)}
        </InlineNote>
      ) : null}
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
    </div>
  );
}
