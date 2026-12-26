import { relative, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import {
  DefinitionSettingsSchema,
  DocumentationSettingsSchema,
  GitSettingsSchema,
  SettingsSchema,
  type DefinitionSettings,
  type GitSettings,
  type Settings,
} from '@nevo/specflow-contracts/settings';
import type { ProjectDefinitions } from '@nevo/specflow-engine';
import type { TSchema } from 'typebox';
import { Value } from 'typebox/value';

import type { ConfigurationDocuments, LoadedRuntimeConfig } from '../../config/types';
import { isRecord } from '../../config/parsing/value-parsers';
import { readHostingFacts, type ProgramRunner } from '../git';
import { readSkillProblems } from './agent-role-instructions/skill-problems';
import { signInSettings, usersSettings } from './pages/access';
import { agentSettings, executionSettings } from './pages/agents';
import { definitionSettings } from './pages/definitions';
import { documentationSettings, type Environment } from './pages/documentation';
import { gitProblem, gitSettings, type ProjectGit } from './pages/git';
import { projectSettings } from './pages/project';
import { serverSettings } from './pages/server';
import { withoutInvalidReplacedValues } from './preview/contract';
import { withoutUrlCredentials } from './preview/redact';

export interface SettingsSource {
  /** What the Runtime loaded when it started. */
  readonly loaded: LoadedRuntimeConfig;
  /** The files as they are now, not validated. */
  readonly readDocuments: () => Promise<Pick<LoadedRuntimeConfig, 'documents' | 'sources'>>;
  readonly projectRoot: string;
  /** Absent: this Runtime serves no Git (a demo). */
  readonly git?: () => Promise<ProjectGit>;
  /** Asks the program of the Git host whether it has a login; tests give their own. */
  readonly runProgram?: ProgramRunner;
  /** Absent: this Runtime has no definitions. */
  readonly definitions?: () => Promise<ProjectDefinitions | undefined>;
  readonly roles: Readonly<Record<string, readonly string[]>>;
  readonly environment: Environment;
  /** A part that could not be read. Its error can quote a file, so only its code is reported. */
  readonly unreadable: (part: SettingsPart, code: string) => void;
}

type SettingsPart = 'git' | 'definitions' | 'agent-skills' | 'documentation' | 'configuration';

/** `git` and `docs` are not here: the Engine and the documentation reader read them every time. */
const LOADED_AT_START = ['runtime', 'specs', 'sessions', 'ai'] as const;

export async function readSettings(source: SettingsSource): Promise<Settings> {
  const { loaded, projectRoot } = source;
  const [now, git, definitions, execution] = await Promise.all([
    source.readDocuments().catch((error: unknown) => {
      source.unreadable('configuration', codeOf(error));

      return undefined;
    }),
    readGit(source),
    readDefinitions(source),
    executionSettings(loaded, projectRoot),
  ]);
  const files = (now ?? loaded).sources;

  const answer = withoutUrlCredentials<Settings>({
    files: {
      project: inProject(projectRoot, files.project),
      ...(files.local === undefined ? {} : { local: inProject(projectRoot, files.local) }),
    },
    restartRequired:
      now === undefined ||
      !isDeepStrictEqual(loadedAtStart(now.documents), loadedAtStart(loaded.documents)),
    project: projectSettings(loaded, projectRoot),
    git,
    documentation: documentationSettings({
      loaded,
      projectRoot,
      environment: source.environment,
      failed: (error) => source.unreadable('documentation', codeOf(error)),
    }),
    definitions,
    execution,
    agents: agentSettings(loaded),
    signIn: signInSettings(loaded),
    users: usersSettings(loaded),
    roles: Object.entries(source.roles).map(([id, capabilities]) => ({
      id,
      capabilities: [...capabilities],
    })),
    server: serverSettings(loaded),
  });

  return withinContract(source, withoutInvalidReplacedValues(SettingsSchema, answer));
}

/**
 * The last guard. The serializer refuses the whole answer when a value matches no branch of a union,
 * so such a part becomes unavailable and the other pages stay.
 */
function withinContract(source: SettingsSource, answer: Settings): Settings {
  const part = <T>(name: SettingsPart, schema: TSchema, value: T, unavailable: T): T => {
    if (Value.Check(schema, value)) {
      return value;
    }

    source.unreadable(name, 'OUTSIDE_CONTRACT');

    return unavailable;
  };

  return {
    ...answer,
    git: part('git', GitSettingsSchema, answer.git, { status: 'unavailable', reason: 'invalid' }),
    definitions: part('definitions', DefinitionSettingsSchema, answer.definitions, {
      status: 'unavailable',
    }),
    documentation: {
      ...answer.documentation,
      content: part(
        'documentation',
        DocumentationSettingsSchema.properties.content,
        answer.documentation.content,
        { status: 'unavailable', reason: 'docs-file' },
      ),
    },
  };
}

async function readGit(source: SettingsSource): Promise<GitSettings> {
  if (source.git === undefined) {
    return { status: 'unavailable', reason: 'not-served' };
  }

  try {
    const git = await source.git();

    return gitSettings(
      git,
      await readHostingFacts(git.hosting, source.environment, source.runProgram),
    );
  } catch (error) {
    source.unreadable('git', codeOf(error));
    const problem = gitProblem(error);

    return {
      status: 'unavailable',
      reason: 'invalid',
      ...(problem === undefined ? {} : { problem }),
    };
  }
}

async function readDefinitions(source: SettingsSource): Promise<DefinitionSettings> {
  try {
    const definitions = await source.definitions?.();

    return definitionSettings(
      definitions,
      definitions && (await skillProblems(source, definitions)),
    );
  } catch (error) {
    source.unreadable('definitions', codeOf(error));

    return definitionSettings(undefined);
  }
}

/** A failed check leaves the roles without a problem, and their page says what cannot be read. */
async function skillProblems(source: SettingsSource, definitions: ProjectDefinitions) {
  try {
    return await readSkillProblems(source.projectRoot, definitions);
  } catch (error) {
    source.unreadable('agent-skills', codeOf(error));

    return undefined;
  }
}

function loadedAtStart({ project, local }: ConfigurationDocuments) {
  return [project, local].map((document) =>
    LOADED_AT_START.map((key) => (isRecord(document) ? document[key] : undefined)),
  );
}

function inProject(projectRoot: string, path: string): string {
  return relative(projectRoot, path).split(sep).join('/');
}

function codeOf(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    return String(error.code);
  }

  return error instanceof Error ? error.name : 'unknown';
}
