import type { GitHostingSettings, Setting, Settings } from '@nevo/specflow-contracts/settings';
import { useTranslation } from 'react-i18next';
import { Section } from '../parts/Section';
import { ValueRow } from '../parts/ValueRow';

/** The names the providers call themselves by, in every language. */
const PROVIDER_NAMES = { github: 'GitHub', gitlab: 'GitLab' } as const;

/** What a project adds to have its own server read. */
const PROVIDER_EXAMPLE = 'git:\n  hosting:\n    provider: github';

const Code = ({ children }: { children: string }) => (
  <pre lang="en" className="m-0 font-mono whitespace-pre-wrap text-content-primary">
    {children}
  </pre>
);

function Provider({
  hosting: { status, provider },
  files,
}: {
  hosting: GitHostingSettings;
  files: Settings['files'];
}) {
  const { t } = useTranslation();

  return (
    <ValueRow
      label={t('settings.git.hosting.provider')}
      setting={provider}
      show={(id) => (id === 'none' ? t('settings.value.offMasculine') : PROVIDER_NAMES[id])}
      byDefault={status === 'unknown-host' ? t('settings.git.hosting.unknown') : undefined}
      help={status === 'unsupported' ? t('settings.git.hosting.unsupported') : undefined}
      notes={{
        // Recognised from the remote, or not: no built-in value.
        default: null,
        ...(status === 'unknown-host'
          ? {
              project: (
                <div className="grid gap-0.5 text-content-muted">
                  {t('settings.git.hosting.addTo', { file: files.project })}
                  <Code>{PROVIDER_EXAMPLE}</Code>
                </div>
              ),
            }
          : {}),
      }}
    />
  );
}

function SignIn({ signIn }: { signIn: NonNullable<GitHostingSettings['signIn']> }) {
  const { t } = useTranslation();
  const label = t('settings.git.hosting.signIn');
  if (signIn.kind === 'variable') {
    return (
      <ValueRow
        label={label}
        setting={signIn.variable}
        code
        help={t(
          signIn.present
            ? 'settings.git.hosting.variableSet'
            : 'settings.git.hosting.variableMissing',
        )}
      />
    );
  }

  const program: Setting<string> = {
    source: 'default',
    value: signIn.signedIn ? signIn.name : t('settings.git.hosting.signedOut'),
  };

  return (
    <ValueRow
      label={label}
      setting={program}
      notes={{ default: signIn.signedIn ? null : <Code>{signIn.command}</Code> }}
    />
  );
}

/**
 * The host SpecFlow reads pull requests and checks from. Left out where there is nothing to know: no
 * remote or no Git, and nobody named a provider.
 */
export function GitHosting({
  hosting,
  files,
}: {
  hosting: GitHostingSettings;
  files: Settings['files'];
}) {
  const { t } = useTranslation();
  const { status, provider, host, signIn } = hosting;
  const named = provider.source === 'project' || provider.source === 'local';
  if ((status === 'git-off' || status === 'no-remote') && !named) {
    return null;
  }

  return (
    <Section title={t('settings.git.hosting.title')}>
      <Provider hosting={hosting} files={files} />
      {status !== 'switched-off' && host.value !== undefined ? (
        <ValueRow
          label={t('settings.git.hosting.server')}
          setting={host}
          code
          notes={{ default: null }}
        />
      ) : null}
      {signIn ? <SignIn signIn={signIn} /> : null}
    </Section>
  );
}
