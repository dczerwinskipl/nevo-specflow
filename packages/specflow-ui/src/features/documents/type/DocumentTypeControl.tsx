import { useContext } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  Button,
  Icon,
  InlineNote,
  Menu,
  MenuContent,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
  Typography,
  hitAreaClassName,
} from '@nevo/ui';
import { documentTypeIcon, productIcons } from '../../../shared/product-icons';
import { apiErrorCode } from '../../../shared/http/apiErrorCode';
import { useMessage } from '../../../i18n/message';
import { isTaskDocumentScope } from '../api';
import { useDocumentCatalogue } from '../catalogue/useDocumentCatalogue';
import {
  archetypeTitle,
  declaredTypeIcon,
  documentRowGlyph,
  reasonFragment,
  typeChoices,
  typeTitle,
  type TypeChoice,
} from '../catalogue/documentTypePolicy';
import { documentTreeKeys } from '../read-model/queries';
import { useDocumentsApi } from '../useDocumentsApi';
import type { DocumentEditorSession } from '../editor/DocumentEditorProvider';
import { DocumentTypeContext } from './useDocumentRetype';

function TypeMenuItem({ choice }: { choice: TypeChoice }) {
  const { t } = useTranslation();
  const icon = documentTypeIcon(choice.type.icon) ?? productIcons.document.item;
  const { fact } = choice;

  return (
    <MenuRadioItem
      value={choice.type.id}
      className="py-1 data-[state=checked]:bg-surface-hover/60 focus-visible:ring-2 focus-visible:ring-focus-ring"
    >
      {/* Two-column track so description aligns directly under the title, not under the icon. */}
      <span className="grid min-w-0 flex-1 grid-cols-[var(--spacing-icon-sm)_minmax(0,1fr)] items-start gap-x-2">
        <Icon name={icon} size="sm" className="mt-0.5 shrink-0 text-content-secondary" />
        <span className="grid min-w-0 gap-0.5">
          <span className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
            <Typography as="span" variant="label-sm" className="text-content-primary">
              {choice.type.title}
            </Typography>
            {fact && (
              <span className="text-body-sm font-normal text-content-muted">
                ·{' '}
                {fact.kind === 'expected'
                  ? t('documents.newDocument.expected', { count: fact.count, min: fact.min })
                  : t('documents.newDocument.present', { count: fact.count })}
              </span>
            )}
          </span>
          {choice.type.useWhen && (
            <span className="text-body-sm font-normal text-content-secondary">
              {choice.type.useWhen}
            </span>
          )}
        </span>
      </span>
    </MenuRadioItem>
  );
}

/**
 * Type dropdown beside the Draft/Ready picker in the document metadata row.
 * Uses the same lightweight ghost Button + Menu pattern as DocumentAuthoringControl;
 * falls back to a static type label when the document is protected or outside scope.
 */
export function DocumentTypeControl({
  session,
}: {
  session: Pick<DocumentEditorSession, 'specId' | 'document' | 'saving'>;
}) {
  const { t } = useTranslation();
  const message = useMessage();
  const operation = useContext(DocumentTypeContext);
  const { api } = useDocumentsApi();
  const catalogue = useDocumentCatalogue();
  const taskScope = isTaskDocumentScope(session.specId);
  const tree = useQuery({
    enabled: operation !== null && !taskScope,
    queryKey: documentTreeKeys.tree(session.specId),
    queryFn: ({ signal }) => api.documentTree(session.specId, signal),
  });

  const { document } = session;
  if (document.classification !== 'registered' || !document.type) {
    return null;
  }

  const label = typeTitle(catalogue.data, document.type);
  const icon = documentRowGlyph(
    { kind: document.kind },
    declaredTypeIcon(catalogue.data, document.type),
  );
  const treeDoc = tree.data?.documents.find((entry) => entry.id === document.id);
  const action = treeDoc?.actions.retype;
  const isProtected = treeDoc?.protected === true || action?.reason === 'protected';

  // Static label when there is no retype context (e.g. Task scope without provider) or protected.
  if (operation === null || taskScope || isProtected) {
    return (
      <Typography
        as="p"
        variant="label-sm"
        className="m-0 flex min-w-0 items-center gap-1.5 text-content-muted"
      >
        <Icon name={icon} size="sm" className="shrink-0" />
        <span className="truncate">{label}</span>
      </Typography>
    );
  }

  const registryRevision = tree.data?.registryRevision ?? document.registryRevision;
  const choices = tree.data ? typeChoices(catalogue.data, tree.data) : { suggested: [], other: [] };
  const isKnownInCatalogue =
    catalogue.data?.documentTypes.some((entry) => entry.id === document.type) ?? true;
  const currentRequirement = tree.data?.completeness.requirements.find(
    (req) => req.documentType === document.type && req.minCount > 0 && req.count <= req.minCount,
  );
  const owned = operation.documentId === document.id;
  const error = owned && !operation.request ? operation.error : undefined;
  const reason = action?.reason
    ? message(reasonFragment(action.reason))
    : t('documents.retype.unavailable');
  const available =
    Boolean(registryRevision) &&
    Boolean(catalogue.data) &&
    action?.available === true &&
    !session.saving &&
    !operation.locked;

  return (
    <div className="min-w-0" aria-live="polite">
      <Menu>
        <MenuTrigger asChild>
          <Button
            size="sm"
            variant="ghost"
            className={`${hitAreaClassName} min-w-0 max-w-full focus-visible:bg-surface-hover focus-visible:text-content-primary data-[state=open]:bg-surface-hover data-[state=open]:text-content-primary`}
            leadingIcon={icon}
            trailingIcon="chevron-down"
            disabled={!available}
            aria-label={t('documents.retype.accessible', { type: label })}
            title={action?.available === false ? reason : undefined}
          >
            <span className="truncate">{label}</span>
          </Button>
        </MenuTrigger>
        <MenuContent
          align="start"
          className="w-80 max-w-[calc(100vw-1rem)]"
          aria-label={t('documents.retype.menuLabel')}
        >
          {!isKnownInCatalogue && (
            <>
              <div className="flex items-start gap-2 px-2 py-1.5 text-body-sm text-content-secondary">
                <Icon name="info" size="sm" className="mt-0.5 shrink-0 text-content-muted" />
                <span>{t('documents.retype.retiredNotice')}</span>
              </div>
              <MenuSeparator />
            </>
          )}

          {currentRequirement && (
            <>
              <div className="flex items-start gap-2 px-2 py-1.5 text-body-sm text-content-secondary">
                <Icon name="info" size="sm" className="mt-0.5 shrink-0 text-content-muted" />
                <span>
                  {t('documents.retype.requirementWarning', {
                    type: typeTitle(catalogue.data, currentRequirement.documentType),
                    min: currentRequirement.minCount,
                  })}
                </span>
              </div>
              <MenuSeparator />
            </>
          )}

          <MenuRadioGroup
            value={isKnownInCatalogue ? document.type : ''}
            onValueChange={(nextType) => {
              if (!available || !registryRevision || !nextType || nextType === document.type) {
                return;
              }

              void operation.run({
                action: 'retype',
                kind: 'document',
                documentId: document.id,
                type: nextType,
                expectedRegistryRevision: registryRevision,
                ...(catalogue.data?.revision ? { catalogueRevision: catalogue.data.revision } : {}),
              });
            }}
          >
            {choices.suggested.length > 0 && tree.data && (
              <Typography
                as="p"
                variant="label-sm"
                className="m-0 px-2 py-1 whitespace-normal text-content-muted"
              >
                {t('documents.newDocument.suggestedBy', {
                  archetype: archetypeTitle(tree.data, catalogue.data),
                })}
              </Typography>
            )}
            {choices.suggested.map((choice) => (
              <TypeMenuItem key={choice.type.id} choice={choice} />
            ))}

            {choices.suggested.length > 0 && choices.other.length > 0 && <MenuSeparator />}
            {choices.other.length > 0 && (
              <Typography
                as="p"
                variant="label-sm"
                className="m-0 px-2 py-1 whitespace-normal text-content-muted"
              >
                {t('documents.newDocument.otherTypes')}
              </Typography>
            )}
            {choices.other.map((choice) => (
              <TypeMenuItem key={choice.type.id} choice={choice} />
            ))}
          </MenuRadioGroup>
        </MenuContent>
      </Menu>
      {owned && operation.running && <InlineNote>{t('documents.retype.changing')}</InlineNote>}
      {error !== undefined && (
        <div role="alert" className="text-body-sm text-content-secondary">
          {apiErrorCode(error) === 'forbidden'
            ? t('documents.retype.permission')
            : apiErrorCode(error) === 'DOCUMENT_REVISION_CONFLICT' ||
                apiErrorCode(error) === 'CATALOGUE_STALE'
              ? t('documents.retype.conflict')
              : t('documents.retype.refused')}
        </div>
      )}
      {action?.available === false && <InlineNote>{reason}</InlineNote>}
      {tree.isError && (
        <InlineNote>
          {t('documents.retype.unavailable')}{' '}
          <Button size="sm" variant="ghost" onClick={() => void tree.refetch()}>
            {t('common.retry')}
          </Button>
        </InlineNote>
      )}
    </div>
  );
}
