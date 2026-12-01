import { useTranslation } from 'react-i18next';
import { useNavigate } from '@tanstack/react-router';
import { Icon, InformationList } from '@nevo/ui';
import { OperationalRow } from '../../../../shared/operational-list';
import { productIcons } from '../../../../shared/product-icons';
import { WorkspaceSection } from '../../../../shared/workspace-section';
import { useWorkspaces } from '../../../workspaces/read-model';
import { currentDocsWorkspace } from '../../current-workspace/currentWorkspaceStore';

/**
 * The contextual entry from a Specification: a section like every other Overview section (its
 * title and icon, owner review 2026-12-01), whose one row is the documentation workspace the
 * Specification is bound to, after the Specification's own work. Opening it makes that workspace the
 * tab's current one.
 */
export function SpecificationDocsSection({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const workspace = useWorkspaces().data?.workspaces.find(
    (item) => item.workspaceId === workspaceId,
  );

  const label = t('docs.entry.specification.label');

  return (
    <WorkspaceSection aria-label={label}>
      <WorkspaceSection.Header title={label} icon={productIcons.documentation} />
      <InformationList>
        <OperationalRow
          // The workspace is the row's name; until it is known the row says where it leads (never
          // the section title again).
          primary={workspace?.name ?? t('docs.entry.specification.open')}
          primaryAriaLabel={
            workspace?.name ? `${label}: ${workspace.name}` : t('docs.entry.specification.open')
          }
          // A way into the documentation, like the Session Context's rows: the chevron says so.
          trailing={<Icon name="chevron-right" size="sm" className="text-content-muted" />}
          titleAs="span"
          onPrimaryClick={() => {
            currentDocsWorkspace.enterSpecification(workspaceId);
            void navigate({ to: '/workspaces/$workspaceId/docs', params: { workspaceId } });
          }}
          dataAttributes={{ 'data-focus-key': 'specification-docs' }}
        />
      </InformationList>
    </WorkspaceSection>
  );
}
