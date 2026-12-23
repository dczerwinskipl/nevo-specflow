import { ArchetypeAvailabilityHelp } from '../../ArchetypeAvailabilityHelp';
import type { ArchetypeCatalogue } from '@nevo/specflow-contracts/documents';
import { useId, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../../i18n/message';
import { archetypeAvailabilityProblem } from '../../archetypeAvailability';
import {
  Alert,
  Button,
  CheckboxField,
  Collapsible,
  Icon,
  InlineNote,
  IconButton,
  TextInput,
  Typography,
} from '@nevo/ui';
import {
  alwaysTemplates,
  chooseArchetype,
  optionalTemplates,
  selectedArchetype,
  tickedTemplates,
  toggleTemplate,
  unmetWhenUnticked,
  type ArchetypeChoice,
} from './archetypeChoice';
import {
  ChoiceTile,
  ChoiceTileGroup,
  ChoiceTileRadioMark,
} from '../../../../shared/controls/ChoiceTile';
import { createSectionSplit } from '../createFormLayout';

/** The catalogue as the section shows it: loading, failed (with Retry) or ready. */
export type ArchetypeCatalogueState =
  | { status: 'loading' }
  | { status: 'error'; retry: () => void }
  | { status: 'ready'; catalogue: ArchetypeCatalogue };

/** A document's name with its file, which stays secondary. */
function DocumentName({ title, file }: { title: string; file: string }) {
  return (
    <span className="min-w-0 wrap-anywhere text-content-primary">
      {title} <span className="ml-1 font-mono text-content-muted">{file}</span>
    </span>
  );
}

/**
 * The Archetype section of Create: the archetypes as compact choice tiles (title and "use when"), then for
 * the selected one its instructions behind a disclosure and the documents Create makes (the
 * `always` ones as a note, the optional suggestions as checkboxes). Catalogue texts are shown as
 * delivered. The details share one start edge: no surface, no box, no rule.
 */
export function ArchetypeSection({
  state,
  choice,
  locked,
  onChange,
  error,
  onRefresh,
  refreshing = false,
  unavailableReasonId,
  firstStepNotice,
}: {
  state: ArchetypeCatalogueState;
  choice: ArchetypeChoice;
  locked: boolean;
  onChange: (choice: ArchetypeChoice) => void;
  /** Why the choice blocks Create (none chosen once Create was tried), shown under the options. */
  error?: string;
  onRefresh?: () => void;
  refreshing?: boolean;
  unavailableReasonId?: string;
  firstStepNotice?: ReactNode;
}) {
  const { t } = useTranslation();
  const text = useMessage();
  const headingId = useId();
  const errorId = useId();
  const groupName = useId();
  const catalogue = state.status === 'ready' ? state.catalogue : undefined;
  const archetype = selectedArchetype(catalogue, choice);
  const unavailable = archetypeAvailabilityProblem(catalogue);
  const typeTitle = (typeId: string) =>
    catalogue?.documentTypes.find((type) => type.id === typeId)?.title ?? typeId;
  const typeUseWhen = (typeId: string) =>
    catalogue?.documentTypes.find((type) => type.id === typeId)?.useWhen;
  const ticked = archetype ? tickedTemplates(archetype, choice) : [];

  return (
    <section aria-labelledby={headingId} className="grid gap-4">
      <header>
        <Typography as="h2" id={headingId} variant="title-md">
          {t('create.archetype.title')}
        </Typography>
      </header>
      {state.status === 'loading' && (
        <p role="status" className="text-body-sm text-content-muted">
          {t('create.archetype.loading')}
        </p>
      )}
      {state.status === 'error' && (
        <Alert
          tone="attention"
          title={t('create.archetype.loadFailed')}
          className="max-w-content-narrow"
        >
          <Button size="sm" variant="secondary" leadingIcon="refresh" onClick={state.retry}>
            {t('common.retry')}
          </Button>
        </Alert>
      )}
      {unavailable && (
        <div className="grid gap-2">
          <TextInput
            aria-labelledby={headingId}
            aria-describedby={unavailableReasonId}
            value={t('create.archetype.unavailable')}
            disabled
          />
          <div className="grid gap-1">
            <InlineNote id={unavailableReasonId}>{text(unavailable)}</InlineNote>
            <div className="flex items-center justify-between gap-3">
              <ArchetypeAvailabilityHelp problem={unavailable} />
              {onRefresh && (
                <IconButton
                  icon="refresh"
                  aria-label={t('create.archetype.refresh')}
                  size="sm"
                  variant="ghost"
                  disabled={refreshing}
                  onClick={onRefresh}
                />
              )}
            </div>
          </div>
        </div>
      )}
      {catalogue && catalogue.archetypes.length > 0 && (
        <div className={createSectionSplit}>
          <div className="grid min-w-0 gap-3">
            {/* Catalogue default or sole option is selected; otherwise the first radio is the Tab stop. */}
            <ChoiceTileGroup
              aria-labelledby={headingId}
              invalid={Boolean(error)}
              {...(error ? { describedBy: errorId } : {})}
              className="gap-2"
            >
              {catalogue.archetypes.map((item) => (
                <ChoiceTile
                  key={item.id}
                  name={groupName}
                  value={item.id}
                  dense
                  checked={archetype?.id === item.id}
                  disabled={locked}
                  onSelect={() => onChange(chooseArchetype(choice, item.id))}
                  icon={<ChoiceTileRadioMark checked={archetype?.id === item.id} />}
                  title={item.title}
                  description={item.useWhen}
                />
              ))}
            </ChoiceTileGroup>
            {error && (
              <p id={errorId} className="m-0 text-body-sm text-content-error">
                {error}
              </p>
            )}
            {archetype?.instructions?.trim() && (
              <Collapsible key={archetype.id} className="-ml-control-padding-compact">
                <Collapsible.Trigger className="px-0">
                  {t('create.archetype.guidance', { archetype: archetype.title })}
                </Collapsible.Trigger>
                <Collapsible.Content>
                  <p className="whitespace-pre-line text-body-sm text-content-secondary">
                    {archetype.instructions}
                  </p>
                </Collapsible.Content>
              </Collapsible>
            )}
          </div>
          {!archetype ? (
            // A neutral state, not an error: the documents follow from the archetype.
            <p className="m-0 text-body-sm text-content-muted">
              {t('create.archetype.choosePrompt')}
            </p>
          ) : (
            // What the choice causes, quieter than the choice: in one column on the line the settings
            // of the workplace use, beside it a narrow column, so "Required" stays by its document.
            <div className="grid min-w-0 gap-4 border-l border-border-subtle pl-4 @min-[56rem]:max-w-104 @min-[56rem]:border-l-0 @min-[56rem]:pt-2.5 @min-[56rem]:pl-0">
              <fieldset className="m-0 grid min-w-0 gap-2.5 border-0 p-0" disabled={locked}>
                <legend className="mb-2.5 p-0 text-body-sm text-content-secondary">
                  {t('create.archetype.documents')}
                </legend>
                {alwaysTemplates(archetype).map((template) => (
                  // The check takes the checkbox's slot, so every document name starts on one edge.
                  <div
                    key={template.id}
                    className="flex min-w-0 items-baseline gap-2.5 text-body-sm"
                  >
                    <span className="flex w-4 shrink-0 self-center text-content-secondary">
                      <Icon name="check" size="sm" />
                    </span>
                    <DocumentName title={typeTitle(template.type)} file={template.filename} />
                    <span className="ml-auto shrink-0 text-content-muted">
                      {t('create.archetype.required')}
                    </span>
                  </div>
                ))}
                {optionalTemplates(archetype).map((template) => {
                  const checked = ticked.includes(template.id);
                  const useWhen = typeUseWhen(template.type);

                  return (
                    <CheckboxField
                      key={`${archetype.id}:${template.id}`}
                      className="mt-0"
                      checked={checked}
                      disabled={locked}
                      onCheckedChange={(value) =>
                        onChange(toggleTemplate(choice, archetype, template.id, value === true))
                      }
                      label={<DocumentName title={template.title} file={template.filename} />}
                      description={
                        <>
                          {useWhen}
                          {unmetWhenUnticked(archetype, template, ticked) && (
                            <span className="mt-1 block text-content-secondary">
                              {t('create.archetype.expectedUnticked', {
                                archetype: archetype.title,
                                type: typeTitle(template.type),
                              })}
                            </span>
                          )}
                        </>
                      }
                    />
                  );
                })}
              </fieldset>
              {firstStepNotice}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
