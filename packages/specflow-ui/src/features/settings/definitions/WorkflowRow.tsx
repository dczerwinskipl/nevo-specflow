import { useTranslation } from 'react-i18next';
import { SettingRow } from '../parts/SettingRow';
import { byId, unusableDefinition, type Definitions } from './definitions';

/** The workflow a type names. */
export function WorkflowRow({ id, definitions }: { id: string; definitions: Definitions }) {
  const { t } = useTranslation();
  const workflow = byId(definitions.workflows, id);
  const unusable = unusableDefinition(definitions, 'workflows', id);

  return (
    <SettingRow
      label={t('settings.types.workflow')}
      value={
        unusable
          ? t(`settings.types.unusableWorkflow.${unusable.reason}`, { workflow: id })
          : workflow?.title
      }
      problem={unusable ? 'error' : undefined}
      help={
        unusable
          ? t(`settings.types.unusableWorkflowHelp.${unusable.reason}`, { path: unusable.path })
          : undefined
      }
      opens={workflow ? { page: 'workflows', item: id } : undefined}
    />
  );
}
