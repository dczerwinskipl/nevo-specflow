import type { ReactNode } from 'react';

import { DesignMetadataBoundary } from '@nevo/figma-capture/metadata';
import { StandaloneScreen } from '@nevo/ui';
import { defaultNevoBrand, NevoBrandLogo } from '@nevo/ui/brand';

import { StandaloneLocaleMenu } from '../i18n';

type DesignAttributes = Readonly<Record<string, string>>;

export function SpecFlowStandaloneShell({
  children,
  rootAttributes,
  surfaceAttributes,
}: {
  readonly children: ReactNode;
  readonly rootAttributes?: DesignAttributes;
  readonly surfaceAttributes?: DesignAttributes;
}) {
  return (
    <DesignMetadataBoundary excludeComponents={['StandaloneShell']}>
      <StandaloneScreen
        {...rootAttributes}
        action={<StandaloneLocaleMenu />}
        brand={(size) => (
          <NevoBrandLogo brand="nevo" product="SpecFlow" size={size} type="horizontal" />
        )}
        brandPrimary={defaultNevoBrand.coreColor}
        surfaceProps={surfaceAttributes}
      >
        {children}
      </StandaloneScreen>
    </DesignMetadataBoundary>
  );
}
