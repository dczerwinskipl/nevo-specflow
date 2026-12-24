import type { ReactNode } from 'react';
import type { TFunction } from 'i18next';
import type { Settings } from '@nevo/specflow-contracts/settings';
import { Icon } from '@nevo/ui';
import { productIcons } from '../../../shared/product-icons';
import { catalogueModelTitle, SessionProviderIcon } from '../../sessions';
import { AgentStateLabel } from '../agents/AgentStateLabel';
import type { AgentPrograms } from '../agents/agentPrograms';
import {
  needsAttention,
  roleAgents,
  rolesInOrderOfWork,
  startingDocuments,
  titleOf,
  workflowSubjects,
} from '../definitions/definitions';
import { DocumentTypeGlyph } from '../definitions/DocumentTypeGlyph';
import type { SettingsListPageId } from '../pages/settingsPages';

/** An entry of a List + Details page: a definition or an agent. */
export interface SettingsEntry {
  readonly id: string;
  readonly title: string;
  readonly icon: ReactNode;
  readonly note?: ReactNode;
  /** The heading it stands under; absent: the list has no headings. */
  readonly group?: string;
  /** The definition's file, and whether the details say what to correct. */
  readonly file?: string;
  readonly needsAttention?: boolean;
}

/**
 * The entries of a page in the order the files have them; workflows by what they are for, agent
 * roles in the order of the work. Nothing while the definitions cannot be read.
 */
export function settingsEntries(
  page: SettingsListPageId,
  settings: Settings,
  programs: AgentPrograms,
  t: TFunction,
): readonly SettingsEntry[] {
  if (page === 'agents') {
    return settings.agents.map(({ providerId }) => ({
      id: providerId,
      title: programs.name(providerId),
      icon: <SessionProviderIcon providerId={providerId} />,
      note: <AgentStateLabel state={programs.state(providerId)} />,
    }));
  }

  const { definitions } = settings;
  if (definitions.status === 'unavailable') {
    return [];
  }

  const { workflows, documentTypes } = definitions;
  const kept = (definition: Parameters<typeof needsAttention>[1]) => ({
    file: definition.file,
    needsAttention: needsAttention(definitions, definition),
  });
  switch (page) {
    case 'workflows':
      return workflowSubjects.flatMap((subject) =>
        workflows
          .filter((workflow) => workflow.subject === subject)
          .map(({ id, title, steps, file }) => ({
            id,
            title,
            ...kept({ file, steps }),
            icon: <Icon name={productIcons.workflowStep} size="sm" />,
            note: t('settings.workflows.stepCount', { count: steps.length }),
            group: t(`settings.workflows.subject.${subject}`),
          })),
      );
    case 'specification-types':
      return definitions.specificationTypes.map((type) => ({
        id: type.id,
        title: type.title,
        ...kept(type),
        icon: <Icon name={productIcons.specification.item} size="sm" />,
        note: startingDocuments(type)
          .filter(({ selection }) => selection !== 'optional')
          .map((document) => document.title ?? titleOf(documentTypes, document.documentType))
          .join(', '),
      }));
    case 'task-types':
      return definitions.taskTypes.map(({ id, title, workflow, file }) => ({
        id,
        title,
        ...kept({ file, workflow }),
        icon: <Icon name={productIcons.task.item} size="sm" />,
        note: titleOf(workflows, workflow),
      }));
    case 'document-types':
      return documentTypes.map(({ id, title, icon, defaultFilename, file }) => ({
        id,
        title,
        ...kept({ file }),
        icon: <DocumentTypeGlyph icon={icon} />,
        note: defaultFilename,
      }));
    case 'agent-roles':
      return rolesInOrderOfWork(definitions).map((role) => {
        const [first] = role.preferredProvider === undefined ? [] : roleAgents(role);

        return {
          id: role.id,
          title: role.title,
          ...kept(role),
          icon: <Icon name={productIcons.agent} size="sm" />,
          note: first
            ? [
                programs.name(first.provider),
                first.model === undefined
                  ? undefined
                  : (catalogueModelTitle(programs.providers, first.provider, first.model) ??
                    first.model),
              ]
                .filter(Boolean)
                .join(' · ')
            : t('settings.roles.noPreferred'),
        };
      });
  }
}
