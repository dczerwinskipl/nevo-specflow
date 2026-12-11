import type { TFunction } from 'i18next';
import type { IconGlyph } from '@nevo/ui';
import type { TreeRowState } from '../../../../shared/document-tree';
import { isArtifact, referenceOf, type ContextRow, type TaskContextEntry } from './contextModel';
import { productIcons } from '../../../../shared/product-icons';

/** What the context rows know about the documents they name. */
export interface ContextNames {
  /** Task documents by id: their path in the Task folder (`task.md`). */
  readonly taskDocuments: ReadonlyMap<string, string>;
  /** Specification documents by id: their file name (`overview.md`), else their title. */
  readonly specificationDocuments: ReadonlyMap<string, string>;
}

export const kindIcon: Record<TaskContextEntry['kind'], IconGlyph> = {
  'task-document': productIcons.document.item,
  'specification-document': productIcons.document.item,
  'project-document': productIcons.documentation,
  path: 'folder',
  instructions: productIcons.instructions,
};

/**
 * The row's name: a document's file name (`document › section` for one of its sections), the path,
 * or the instruction text.
 */
export function entryName(entry: TaskContextEntry, names: ContextNames): string {
  switch (entry.kind) {
    case 'path':
    case 'instructions':
      return referenceOf(entry);
    default: {
      const document =
        entry.kind === 'task-document'
          ? (names.taskDocuments.get(entry.id) ?? entry.id)
          : entry.kind === 'specification-document'
            ? (names.specificationDocuments.get(entry.id) ?? entry.id)
            : entry.id;

      return entry.section !== undefined ? `${document} › ${entry.section}` : document;
    }
  }
}

/**
 * Whether a reference fails on its section: the document is there, but the section names none or
 * several of its sections, so the entry needs attention rather than being missing.
 */
export function isSectionProblem(reason: string): boolean {
  return reason === 'section-not-found' || reason === 'section-ambiguous';
}

/** The short label of a reference that does not resolve. */
const UNRESOLVED_LABEL = {
  'not-found': 'taskAuthoring.context.notFoundLabel',
  'not-registered': 'taskAuthoring.context.notRegisteredLabel',
  'section-not-found': 'taskAuthoring.context.sectionNotFoundLabel',
  'section-ambiguous': 'taskAuthoring.context.sectionAmbiguousLabel',
} as const;

/** The explanation of a required reference that does not resolve. */
const UNRESOLVED_DETAILS = {
  'not-found': 'taskAuthoring.context.notFound',
  'not-registered': 'taskAuthoring.context.notRegistered',
  'section-not-found': 'taskAuthoring.context.sectionNotFound',
  'section-ambiguous': 'taskAuthoring.context.sectionAmbiguous',
} as const;

/**
 * The row's trailing label (the shared document row's state): the problem the projection reports
 * with its short reason, visible at every width ("Not found · required"), else when the step needs
 * the entry. An entry that does not resolve is attention; an awaited artifact is expected, so it
 * stays quiet. In a narrow row (the 320 px side column) the label sits under the name: the name is
 * the entry's identity and never gives way to it.
 */
export function entryState(row: ContextRow, t: TFunction): TreeRowState | undefined {
  const { entry, problem } = row;
  const need = entry.required
    ? t('taskAuthoring.context.requiredShort')
    : t('taskAuthoring.context.optionalShort');
  if (problem?.kind === 'awaited') {
    return { text: t('taskAuthoring.context.awaitedLabel'), stack: true };
  }

  if (problem?.kind === 'unresolved') {
    return {
      text: `${t(UNRESOLVED_LABEL[problem.reason])} · ${need}`,
      attention: true,
      stack: true,
    };
  }

  // An ordinary entry is required: only the exception, Optional, is said (owner, 2026-12-11).
  return entry.required ? undefined : { text: t('taskAuthoring.context.optional'), stack: true };
}

/**
 * What the row's tooltip says and a screen reader hears with the name: the kind, then the
 * problem's explanation, or else the entry's note.
 */
export function entryDetails(row: ContextRow, t: TFunction): string[] {
  const { entry, problem } = row;
  const ref = referenceOf(entry);
  const kind = t(`taskAuthoring.context.kind.${entry.kind}`);
  const artifact = isArtifact(entry) ? [t('taskAuthoring.context.processArtifact')] : [];
  if (problem?.kind === 'awaited') {
    return [kind, t('taskAuthoring.context.awaited', { ref }), ...artifact];
  }

  if (problem?.kind === 'unresolved') {
    return [
      kind,
      !entry.required
        ? isSectionProblem(problem.reason)
          ? t('taskAuthoring.context.sectionOptional', { ref })
          : t('taskAuthoring.context.notFoundOptional', { ref })
        : t(UNRESOLVED_DETAILS[problem.reason], {
            ref,
            section: 'section' in entry ? entry.section : undefined,
          }),
      ...artifact,
    ];
  }

  return [kind, ...(entry.note ? [entry.note] : []), ...artifact];
}
