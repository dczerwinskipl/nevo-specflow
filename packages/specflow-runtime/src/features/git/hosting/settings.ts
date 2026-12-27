import type { HostingProvider } from '@nevo/specflow-contracts/specs';
import type { ProjectHosting } from '@nevo/specflow-engine';

import type { RuntimeEnvironment } from '../../../config/local-environment';
import { readHostingCredential, type ProgramRunner } from './credentials';
import { chooseHosting, type HostingChoice } from './registry';

type Named = Pick<HostingFacts, 'provider' | 'host'>;

/** What Settings says of the Git host. It never has the token. */
export interface HostingFacts {
  readonly status: HostingChoice['status'];
  readonly provider?: HostingProvider;
  /** The host in use, or the one that is not recognised. */
  readonly host?: string;
  /** What the remote alone gives, without `git.hosting`. */
  readonly fromRemote: Named;
  /** Only with `ready`. */
  readonly signIn?:
    | {
        readonly kind: 'program';
        readonly name: string;
        readonly signedIn: boolean;
        readonly command: string;
      }
    | { readonly kind: 'variable'; readonly variable: string; readonly present: boolean };
}

/** Looks for a token on this computer and sends no request: whether the host takes it is not asked. */
export async function readHostingFacts(
  hosting: ProjectHosting,
  environment: RuntimeEnvironment,
  run?: ProgramRunner,
): Promise<HostingFacts> {
  const choice = chooseHosting(hosting);
  const fromRemote = namedBy(chooseHosting({ ...hosting, settings: {} }));
  if (choice.status !== 'ready') {
    return { status: choice.status, ...namedBy(choice), fromRemote };
  }

  const { program } = choice.provider;
  const { host } = choice.repository;
  const found = await readHostingCredential(host, hosting.settings, program, environment, run);
  const has = found.token !== undefined;

  return {
    status: 'ready',
    ...namedBy(choice),
    fromRemote,
    signIn:
      found.kind === 'variable'
        ? { kind: 'variable', variable: found.variable, present: has }
        : {
            kind: 'program',
            name: program.name,
            signedIn: has,
            command: program.signInCommand(host),
          },
  };
}

function namedBy(choice: HostingChoice): Named {
  if (choice.status === 'ready') {
    return { provider: choice.provider.identity, host: choice.repository.host };
  }

  const { provider, host } = choice;

  return {
    ...(provider !== undefined ? { provider } : {}),
    ...(host !== undefined ? { host } : {}),
  };
}
