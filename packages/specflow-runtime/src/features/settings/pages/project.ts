import { hostname } from 'node:os';
import { basename } from 'node:path';

import type { ProjectSettings } from '@nevo/specflow-contracts/settings';

import type { LoadedRuntimeConfig } from '../../../config/types';
import { defaultSpecsFeatureConfig } from '../../specs';
import { settingOf } from '../preview/setting';
import { yamlPreview } from '../preview/yaml-preview';

const SHAPE = { specs: { overview: { current: { sections: 'text' } } } } as const;

export function projectSettings(loaded: LoadedRuntimeConfig, projectRoot: string): ProjectSettings {
  const { config, documents } = loaded;
  const defaults = defaultSpecsFeatureConfig();

  return {
    name: basename(projectRoot) || projectRoot,
    path: projectRoot,
    hostName: hostname(),
    overviewSections: settingOf({
      documents,
      path: 'specs.overview.current.sections',
      value: [...(config.specs ?? defaults).overview.current.sections],
      defaultValue: [...defaults.overview.current.sections],
    }),
    yaml: yamlPreview(documents, SHAPE),
  };
}
