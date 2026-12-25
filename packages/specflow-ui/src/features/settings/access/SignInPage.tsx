import type { Setting, Settings, SignInSettings } from '@nevo/specflow-contracts/settings';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../i18n/message';
import { PageIntro } from '../parts/PageIntro';
import { Section } from '../parts/Section';
import { ConfigurationFiles } from '../parts/TechnicalDetails';
import type { ProblemLevel } from '../parts/ProblemMark';
import { ValueRow } from '../parts/ValueRow';
import { companyProviders } from './companyProviders';
import { assignmentText } from './userRoles';

// The answer gives these without a source, because only one file can set them: the company accounts
// the project's, the user of this computer and the client secrets the local one.
const inProject = <T,>(value: T | undefined): Setting<T> =>
  value === undefined ? { source: 'unset' } : { value, source: 'project' };
const onHost = <T,>(value: T | undefined): Setting<T> =>
  value === undefined ? { source: 'unset' } : { value, source: 'local' };

/** With sign-in off: whom everyone who opens SpecFlow works as. */
function WorksAs({ settings }: { settings: Settings }) {
  const { t } = useTranslation();
  const text = useMessage();
  const { localUserId } = settings.signIn;
  const user = settings.users.items.find((item) => item.id === localUserId);

  return (
    <ValueRow
      label={t('settings.access.worksAs')}
      setting={onHost(localUserId)}
      show={(id) =>
        [
          user?.name ?? id,
          ...(user?.assignments ?? []).map((assignment) =>
            text(assignmentText(assignment, 'inSentence')),
          ),
        ].join(', ')
      }
      problem={localUserId === undefined ? 'warning' : undefined}
      byDefault={t('settings.access.nobodyNamed')}
      unsetHelp={t('settings.access.nobodyNamedHelp')}
    />
  );
}

/** One company sign-in: where it is and whether the host can use it. */
function CompanyAccount({
  provider,
  gap,
}: {
  provider: SignInSettings['oidc'][number];
  /** What it means that something this sign-in needs is missing. */
  gap: ProblemLevel;
}) {
  const { t } = useTranslation();
  const { enabled, clientSecretPresent } = provider;
  // What is missing matters only to a sign-in that is on.
  const needed = (label: string, value: string | undefined) =>
    value === undefined && !enabled ? null : (
      <ValueRow
        label={label}
        setting={inProject(value)}
        code
        problem={value === undefined ? gap : undefined}
      />
    );

  return (
    <Section title={provider.name} text={t('settings.access.companyText')}>
      <ValueRow
        label={t('settings.access.use')}
        setting={inProject(enabled)}
        show={(on) => t(on ? 'settings.value.on' : 'settings.value.off')}
      />
      {needed(t('settings.access.issuer'), provider.issuer)}
      {needed(t('settings.access.clientId'), provider.clientId)}
      {clientSecretPresent || enabled ? (
        <ValueRow
          label={t('settings.access.clientSecret')}
          setting={onHost(clientSecretPresent || undefined)}
          show={() => t('settings.access.secretPresent')}
          notSet={t('settings.access.secretMissing')}
          problem={clientSecretPresent ? undefined : gap}
          help={t(
            clientSecretPresent
              ? 'settings.access.secretPresentHelp'
              : 'settings.access.secretMissingHelp',
          )}
        />
      ) : null}
    </Section>
  );
}

export function SignInPage({ settings }: { settings: Settings }) {
  const { t } = useTranslation();
  const { mode, passwordEnabled, oidc, yaml, localUserId } = settings.signIn;
  const required = mode.value === 'required';
  const byPassword = passwordEnabled.value === true;
  const company = companyProviders(oidc);
  // Nobody signs in while sign-in is off, so nothing fails yet.
  const gap = required ? 'error' : 'warning';
  const accounts = settings.users.items.reduce(
    (count, user) => count + user.passwordAccounts.length,
    0,
  );

  return (
    <>
      <PageIntro title={t('settings.menu.pages.sign-in')} />
      <Section>
        <ValueRow
          label={t('settings.access.signIn')}
          setting={mode}
          show={(value) =>
            t(value === 'required' ? 'settings.access.required' : 'settings.access.off')
          }
          help={
            required
              ? t('settings.access.requiredHelp')
              : localUserId === undefined
                ? undefined
                : t('settings.access.offHelp')
          }
        />
        {required ? null : <WorksAs settings={settings} />}
      </Section>
      <Section title={t('settings.access.ways')}>
        <ValueRow
          label={t('settings.access.password')}
          setting={passwordEnabled}
          show={(on) => t(on ? 'settings.access.passwordOn' : 'settings.access.off')}
          problem={required && byPassword && accounts === 0 ? 'error' : undefined}
          help={
            byPassword
              ? accounts > 0
                ? t('settings.access.accounts', { count: accounts })
                : t('settings.access.noAccounts')
              : undefined
          }
        />
        <ValueRow
          label={t('settings.access.company')}
          setting={inProject(oidc.length > 0 ? company : undefined)}
          show={(providers) =>
            providers.length > 0
              ? providers
                  .map(({ name, complete }) =>
                    complete ? name : t('settings.access.companyIncomplete', { name }),
                  )
                  .join(', ')
              : t('settings.access.off')
          }
          byDefault={t('settings.access.off')}
          problem={company.some(({ complete }) => !complete) ? gap : undefined}
          help={company.length > 0 ? undefined : t('settings.access.companyHelp')}
        />
      </Section>
      {oidc.map((provider) => (
        <CompanyAccount key={provider.id} provider={provider} gap={gap} />
      ))}
      <ConfigurationFiles
        files={settings.files}
        yaml={yaml}
        keys={[
          'runtime.authentication.mode',
          'runtime.authentication.localUserId',
          'runtime.authentication.providers.password.enabled',
          'runtime.authentication.providers.password.accounts',
          'runtime.authentication.providers.oidc.instances',
        ]}
        limits={t('settings.access.signInLimits')}
      />
    </>
  );
}
