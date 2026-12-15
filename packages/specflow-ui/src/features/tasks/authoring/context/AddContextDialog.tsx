import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  CheckboxField,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  InlineNote,
  RadioGroup,
  RadioGroupOption,
  TextArea,
  TextInput,
  Typography,
} from '@nevo/ui';
import { referenceKey, type TaskContextEntry } from './contextModel';
import { ProjectDocumentPicker } from './ProjectDocumentPicker';
import { ItemPicker } from '../picker/ItemPicker';

/** The kinds the add menu offers (Task documents are added as documents of the Task). */
export type AddContextKind =
  'specification-document' | 'project-document' | 'path' | 'instructions';

export interface SpecificationDocumentOption {
  readonly id: string;
  readonly title: string;
  readonly filename?: string;
}

export interface AddContextDialogProps {
  /** Undefined: closed. */
  readonly kind: AddContextKind | undefined;
  readonly onClose: () => void;
  readonly taskId: string;
  readonly specTitle: string;
  /** The current list: references already in it are shown as added. */
  readonly existing: readonly TaskContextEntry[];
  readonly specificationDocuments: readonly SpecificationDocumentOption[];
  /** The list is the default: adding saves it as the task's own list, said before the confirm. */
  readonly firstChange: boolean;
  readonly pending: boolean;
  readonly error?: ReactNode;
  /** The new entries, appended at the end of the list by the caller. */
  readonly onAdd: (entries: readonly TaskContextEntry[]) => void;
}

/**
 * One dialog per kind (UX contract, Task authoring): whether the item is created earlier in the
 * process comes first (it decides whether the item is picked or named), then the item, when the
 * step needs it and why.
 */
export function AddContextDialog(props: AddContextDialogProps) {
  const { t } = useTranslation();

  return (
    <Dialog open={props.kind !== undefined} onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent closeLabel={t('common.close')}>
        {props.kind ? <AddContextForm {...props} kind={props.kind} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function AddContextForm({
  kind,
  onClose,
  taskId,
  specTitle,
  existing,
  specificationDocuments,
  firstChange,
  pending,
  error,
  onAdd,
}: AddContextDialogProps & { kind: AddContextKind }) {
  const { t } = useTranslation();
  const formId = useId();
  const [artifact, setArtifact] = useState(false);
  const [required, setRequired] = useState('required');
  const [note, setNote] = useState('');
  const [value, setValue] = useState('');
  const [section, setSection] = useState('');
  const [picked, setPicked] = useState<readonly string[]>([]);
  const [submitted, setSubmitted] = useState(false);
  const added = new Set(existing.map(referenceKey));
  const named = kind === 'path' || kind === 'instructions' || artifact;
  // A section names a part of one document: the Engine checks that it resolves when the list is saved.
  const sectioned = kind === 'specification-document' || kind === 'project-document';
  const sectionFor = sectioned && section.trim() !== '' ? section.trim() : undefined;
  // A document is already added only for the exact reference this adds: the whole document without
  // a section, `<id>#<section>` with one, so a section of a listed document can still be added.
  const isAdded = (id: string) =>
    added.has(
      referenceKey({
        kind: kind === 'project-document' ? kind : 'specification-document',
        id,
        required: true,
        ...(sectionFor !== undefined ? { section: sectionFor } : {}),
      }),
    );
  const adding = picked.filter((id) => !isAdded(id));
  const missing = named ? value.trim() === '' : adding.length === 0;
  const sectionOfMany = sectionFor !== undefined && !named && adding.length > 1;

  const entryFor = (reference: string): TaskContextEntry => {
    const common = {
      required: required === 'required',
      ...(note.trim() ? { note: note.trim() } : {}),
    };
    switch (kind) {
      case 'instructions':
        return { kind, text: reference, ...common };
      case 'path':
        return { kind, path: reference, ...common, ...(artifact ? { artifact } : {}) };
      default:
        return {
          kind,
          id: reference,
          ...(sectionFor !== undefined ? { section: sectionFor } : {}),
          ...common,
          ...(artifact ? { artifact } : {}),
        };
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    if (missing || sectionOfMany || pending) {
      return;
    }

    onAdd(named ? [entryFor(value.trim())] : adding.map(entryFor));
  };

  const togglePicked = (id: string, checked: boolean) =>
    setPicked((current) => (checked ? [...current, id] : current.filter((other) => other !== id)));

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t(`taskAuthoring.context.addTitle.${kind}`)}</DialogTitle>
        <DialogDescription>
          {t('taskAuthoring.context.addDescription', { id: taskId })}
        </DialogDescription>
      </DialogHeader>
      <DialogBody>
        <form id={formId} noValidate onSubmit={submit} className="grid gap-6">
          {/* First, under the description: a long picker scrolls, the confirm does not. */}
          {firstChange ? (
            <InlineNote icon="info">{t('taskAuthoring.context.firstChangeAddNote')}</InlineNote>
          ) : null}
          {error}
          {kind !== 'instructions' ? (
            <CheckboxField
              label={t('taskAuthoring.context.artifactLabel')}
              description={t('taskAuthoring.context.artifactDescription')}
              checked={artifact}
              onCheckedChange={(checked) => setArtifact(checked === true)}
            />
          ) : null}
          {kind === 'instructions' ? (
            <Field invalid={submitted && missing}>
              <Field.Label>{t('taskAuthoring.context.instructionsLabel')}</Field.Label>
              <TextArea rows={4} value={value} onChange={(event) => setValue(event.target.value)} />
              {submitted && missing ? (
                <Field.Error>{t('taskAuthoring.context.valueRequired')}</Field.Error>
              ) : null}
            </Field>
          ) : kind === 'path' ? (
            <Field invalid={submitted && missing}>
              <Field.Label>{t('taskAuthoring.context.pathLabel')}</Field.Label>
              <TextInput
                className="font-mono"
                value={value}
                spellCheck={false}
                onChange={(event) => setValue(event.target.value)}
              />
              {submitted && missing ? (
                <Field.Error>{t('taskAuthoring.context.valueRequired')}</Field.Error>
              ) : (
                <Field.Description>{t('taskAuthoring.context.pathDescription')}</Field.Description>
              )}
            </Field>
          ) : artifact ? (
            // An artifact does not exist yet: it is named instead of picked.
            <Field invalid={submitted && missing}>
              <Field.Label>{t('taskAuthoring.context.documentIdLabel')}</Field.Label>
              <TextInput
                className="font-mono"
                value={value}
                spellCheck={false}
                onChange={(event) => setValue(event.target.value)}
              />
              {submitted && missing ? (
                <Field.Error>{t('taskAuthoring.context.valueRequired')}</Field.Error>
              ) : (
                <Field.Description>
                  {t('taskAuthoring.context.documentIdDescription')}
                </Field.Description>
              )}
            </Field>
          ) : kind === 'specification-document' ? (
            <ItemPicker
              items={specificationDocuments.map((document) => ({
                id: document.id,
                title: document.title,
                ...(document.filename
                  ? { description: document.filename, searchText: document.filename }
                  : {}),
                ...(isAdded(document.id)
                  ? { unavailable: t('taskAuthoring.context.alreadyInContext'), added: true }
                  : {}),
              }))}
              picked={picked}
              onToggle={togglePicked}
              labels={{
                available: t('taskAuthoring.context.specificationLegend', { spec: specTitle }),
                unavailable: t('taskAuthoring.picker.unavailableDocuments'),
                noneAvailable: t('taskAuthoring.context.noneAvailable'),
                search: t('taskAuthoring.picker.searchDocuments'),
              }}
            />
          ) : (
            <ProjectDocumentPicker picked={picked} added={isAdded} onToggle={togglePicked} />
          )}
          {submitted && missing && !named ? (
            <InlineNote tone="danger">{t('taskAuthoring.context.nothingChosen')}</InlineNote>
          ) : null}
          {sectioned ? (
            <Field invalid={submitted && sectionOfMany}>
              <Field.Label>{t('taskAuthoring.context.sectionLabel')}</Field.Label>
              <TextInput
                className="font-mono"
                value={section}
                spellCheck={false}
                onChange={(event) => setSection(event.target.value)}
              />
              {submitted && sectionOfMany ? (
                <Field.Error>{t('taskAuthoring.context.sectionOneDocument')}</Field.Error>
              ) : (
                <Field.Description>
                  {t('taskAuthoring.context.sectionDescription')}
                </Field.Description>
              )}
            </Field>
          ) : null}
          <div className="grid gap-2">
            <Typography as="p" variant="label-sm" id={`${formId}-required`}>
              {t('taskAuthoring.context.whenStarts')}
            </Typography>
            <RadioGroup
              value={required}
              onValueChange={setRequired}
              aria-labelledby={`${formId}-required`}
            >
              <RadioGroupOption
                value="required"
                label={t('taskAuthoring.context.required')}
                description={t('taskAuthoring.context.requiredDescription')}
              />
              <RadioGroupOption
                value="optional"
                label={t('taskAuthoring.context.optional')}
                description={t('taskAuthoring.context.optionalDescription')}
              />
            </RadioGroup>
          </div>
          <Field>
            <Field.Label>{t('taskAuthoring.context.noteLabel')}</Field.Label>
            <TextInput value={note} onChange={(event) => setNote(event.target.value)} />
          </Field>
        </form>
      </DialogBody>
      <DialogFooter>
        <Button variant="secondary" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" form={formId} disabled={pending}>
          {named || adding.length === 0
            ? t('taskAuthoring.context.confirm')
            : t('taskAuthoring.context.confirmCount', { count: adding.length })}
        </Button>
      </DialogFooter>
    </>
  );
}
