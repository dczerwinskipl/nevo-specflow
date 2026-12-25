import type { DocumentTypeSettings } from '@nevo/specflow-contracts/settings';
import { useTranslation } from 'react-i18next';
import { Icon } from '@nevo/ui';
import { productIcons } from '../../../shared/product-icons';
import { Named } from '../parts/Named';
import { PageIntro } from '../parts/PageIntro';
import { ScopeLabel } from '../parts/ScopeLabel';
import { Section } from '../parts/Section';
import { SettingRow } from '../parts/SettingRow';
import { DefinitionFile } from '../parts/TechnicalDetails';
import { documentUseIn, type Definitions } from './definitions';
import { DocumentTypeGlyph } from './DocumentTypeGlyph';
import { Purpose } from './Purpose';

export function DocumentTypePage({
  type,
  definitions,
}: {
  type: DocumentTypeSettings;
  definitions: Definitions;
}) {
  const { t } = useTranslation();
  const offered = definitions.specificationTypes.flatMap((specificationType) => {
    const use = documentUseIn(specificationType, type.id);

    return use ? [{ specificationType, use }] : [];
  });

  return (
    <>
      <PageIntro
        title={type.title}
        icon={<DocumentTypeGlyph icon={type.icon} />}
        aside={<ScopeLabel scope="project" />}
        intro={type.description}
      />
      <Section title={t('settings.types.purpose')}>
        <Purpose useWhen={type.useWhen} instructions={type.instructions} />
        <SettingRow
          label={t('settings.types.filename')}
          value={type.defaultFilename ?? t('settings.value.notSet')}
          code={type.defaultFilename !== undefined}
          muted={type.defaultFilename === undefined}
          help={type.defaultFilename ? undefined : t('settings.types.filenameUnset')}
        />
      </Section>
      <Section title={t('settings.types.inSpecificationTypes')}>
        {offered.map(({ specificationType, use }) => (
          <SettingRow
            key={specificationType.id}
            label={
              <Named icon={<Icon name={productIcons.specification.item} size="sm" />}>
                {specificationType.title}
              </Named>
            }
            value={t(`settings.types.documentUse.${use}`)}
            opens={{ page: 'specification-types', item: specificationType.id }}
          />
        ))}
        {offered.length === 0 ? (
          <SettingRow
            label={t('settings.types.startingDocument')}
            value={t('settings.types.inNoType')}
            muted
          />
        ) : null}
      </Section>
      <DefinitionFile file={type.file} yaml={type.yaml} />
    </>
  );
}
