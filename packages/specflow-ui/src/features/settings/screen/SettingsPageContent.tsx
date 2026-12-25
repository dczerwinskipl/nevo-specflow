import { useTranslation } from 'react-i18next';
import type { Settings } from '@nevo/specflow-contracts/settings';
import { RolesPage } from '../access/RolesPage';
import { SignInPage } from '../access/SignInPage';
import { UsersPage } from '../access/UsersPage';
import { AgentPage } from '../agents/AgentPage';
import type { AgentPrograms } from '../agents/agentPrograms';
import { AgentRolePage } from '../agents/AgentRolePage';
import { ExecutionRulesPage } from '../agents/ExecutionRulesPage';
import { byId } from '../definitions/definitions';
import { DocumentTypePage } from '../definitions/DocumentTypePage';
import { SpecificationTypePage } from '../definitions/SpecificationTypePage';
import { TaskTypePage } from '../definitions/TaskTypePage';
import { WorkflowPage } from '../definitions/WorkflowPage';
import { DocumentationPage } from '../documentation/DocumentationPage';
import { ServerPage } from '../host/ServerPage';
import type { SettingsListPageId, SettingsPageId } from '../pages/settingsPages';
import { PageIntro } from '../parts/PageIntro';
import { GeneralPage } from '../project/GeneralPage';
import { GitPage } from '../project/GitPage';

/** A page that is one column. */
export function ConfigurationPage({
  page,
  settings,
}: {
  page: Exclude<SettingsPageId, SettingsListPageId>;
  settings: Settings;
}) {
  switch (page) {
    case 'general':
      return <GeneralPage settings={settings} />;
    case 'git':
      return <GitPage settings={settings} />;
    case 'documentation':
      return <DocumentationPage settings={settings} />;
    case 'execution-rules':
      return <ExecutionRulesPage settings={settings} />;
    case 'sign-in':
      return <SignInPage settings={settings} />;
    case 'users':
      return <UsersPage settings={settings} />;
    case 'roles':
      return <RolesPage settings={settings} />;
    case 'server':
      return <ServerPage settings={settings} />;
  }
}

/** The details of one entry; an address of an entry that is not there says so. */
export function EntryDetails({
  page,
  item,
  settings,
  programs,
}: {
  page: SettingsListPageId;
  item: string;
  settings: Settings;
  programs: AgentPrograms;
}) {
  const { t } = useTranslation();
  const missing = (
    <PageIntro
      title={t('settings.states.missingEntry', { name: item })}
      intro={t('settings.states.missingEntryHelp')}
    />
  );
  if (page === 'agents') {
    const agent = settings.agents.find((entry) => entry.providerId === item);

    return agent ? <AgentPage agent={agent} settings={settings} programs={programs} /> : missing;
  }

  const { definitions } = settings;
  if (definitions.status === 'unavailable') {
    return null;
  }

  switch (page) {
    case 'workflows': {
      const workflow = byId(definitions.workflows, item);

      return workflow ? <WorkflowPage workflow={workflow} definitions={definitions} /> : missing;
    }

    case 'specification-types': {
      const type = byId(definitions.specificationTypes, item);

      return type ? <SpecificationTypePage type={type} definitions={definitions} /> : missing;
    }

    case 'task-types': {
      const type = byId(definitions.taskTypes, item);

      return type ? <TaskTypePage type={type} definitions={definitions} /> : missing;
    }

    case 'document-types': {
      const type = byId(definitions.documentTypes, item);

      return type ? <DocumentTypePage type={type} definitions={definitions} /> : missing;
    }

    case 'agent-roles': {
      const role = byId(definitions.agentRoles, item);

      return role ? (
        <AgentRolePage
          role={role}
          settings={settings}
          definitions={definitions}
          programs={programs}
        />
      ) : (
        missing
      );
    }
  }
}
