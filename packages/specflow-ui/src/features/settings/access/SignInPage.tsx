import type { Settings, SignInSettings } from '@nevo/specflow-contracts/settings';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../i18n/message';
import { PageIntro } from '../parts/PageIntro';
import { ScopeLabel } from '../parts/ScopeLabel';
import { Section } from '../parts/Section';
import { SettingRow } from '../parts/SettingRow';
import { isHidden } from '../parts/hidden';
import { ConfigurationFiles } from '../parts/TechnicalDetails';
import type { ProblemLevel } from '../parts/ProblemMark';
import { DefaultLabel, ValueRow } from '../parts/ValueRow';
import { companyProviders } from './companyProviders';
import { assignmentText } from './userRoles';

/** With sign-in off: whom everyone who opens SpecFlow works as. */
function WorksAs({ settings }: { settings: Settings }) {
  const { t } = useTranslation();
  const text = useMessage();
  const { localUserId } = settings.signIn;
  const user = settings.users.items.find((item) => item.id === localUserId);

  return localUserId === undefined ? (
    <SettingRow
      label={t('settings.access.worksAs')}
      value={t('settings.access.nobodyNamed')}
      problem="warning"
      help={t('settings.access.nobodyNamedHelp')}
      origin={<ScopeLabel scope="host" />}
    />
  ) : (
    <SettingRow
      label={t('settings.access.worksAs')}
      value={[
        user?.name ?? localUserId,
        ...(user?.assignments ?? []).map((assignment) =>
          text(assignmentText(assignment, 'inSentence')),
        ),
      ].join(', ')}
      origin={<ScopeLabel scope="host" />}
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
      <SettingRow
        label={label}
        value={isHidden(value) ? t('settings.value.hidden') : (value ?? t('settings.value.notSet'))}
        help={isHidden(value) ? t('settings.value.hiddenHelp') : undefined}
        code={value !== undefined && !isHidden(value)}
        muted={value === undefined || isHidden(value)}
        problem={value === undefined ? gap : undefined}
      />
    );

  return (
    <Section title={provider.name} text={t('settings.access.companyText')}>
      <SettingRow
        label={t('settings.access.use')}
        value={t(enabled ? 'settings.value.yes' : 'settings.value.no')}
      />
      {needed(t('settings.access.issuer'), provider.issuer)}
      {needed(t('settings.access.clientId'), provider.clientId)}
      {clientSecretPresent || enabled ? (
        <SettingRow
          label={t('settings.access.clientSecret')}
          value={
            clientSecretPresent
              ? t('settings.access.secretPresent')
              : t('settings.access.secretMissing')
          }
          muted={!clientSecretPresent}
          problem={clientSecretPresent ? undefined : gap}
          help={t(
            clientSecretPresent
              ? 'settings.access.secretPresentHelp'
              : 'settings.access.secretMissingHelp',
          )}
          origin={<ScopeLabel scope="host" />}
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
      <PageIntro
        title={t('settings.menu.pages.sign-in')}
        intro={t('settings.access.signInIntro')}
        aside={<ScopeLabel scope="server" />}
      />
      <Section title={t('settings.access.now')}>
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
        <SettingRow
          label={t('settings.access.company')}
          value={
            company.length > 0
              ? company
                  .map(({ name, complete }) =>
                    complete ? name : t('settings.access.companyIncomplete', { name }),
                  )
                  .join(', ')
              : t('settings.access.off')
          }
          problem={company.some(({ complete }) => !complete) ? gap : undefined}
          help={company.length > 0 ? undefined : t('settings.access.companyHelp')}
          origin={oidc.length === 0 ? <DefaultLabel /> : undefined}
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
        host={t('settings.access.signInHostRule')}
      />
    </>
  );
}
