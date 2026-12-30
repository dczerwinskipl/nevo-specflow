import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  NotificationPreferences,
  NotificationSettingsResponse,
} from '@nevo/specflow-contracts/notifications';
import {
  AppContent,
  AppWorkspace,
  AppWorkspaceBody,
  Badge,
  BreadcrumbItem,
  Breadcrumbs,
  Button,
  InlineNote,
  ScrollArea,
  Spinner,
  Switch,
  Typography,
  WorkspaceHeader,
  useWorkspaceCapabilities,
} from '@nevo/ui';
import { CheckCircle2, Monitor, Smartphone, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { useWorkspaceLabels } from '../../app/navigation/useWorkspaceLabels';
import { PageIntro } from '../settings/parts/PageIntro';
import { Section } from '../settings/parts/Section';
import {
  deletePushSubscription,
  fetchNotificationSettings,
  registerPushSubscription,
  sendTestPushNotification,
  updateNotificationPreferences,
} from './api';
import {
  describeCurrentDevice,
  getCurrentPushSubscription,
  getPushBrowserState,
  subscribeCurrentBrowser,
  unsubscribeCurrentBrowser,
} from './pushBrowser';

const CURRENT_SUBSCRIPTION_STORAGE_KEY = 'nevo-specflow.push-subscription-id';

function readStoredSubscriptionId(): string | undefined {
  try {
    return window.localStorage.getItem(CURRENT_SUBSCRIPTION_STORAGE_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

function writeStoredSubscriptionId(id: string | undefined): void {
  try {
    if (id) {
      window.localStorage.setItem(CURRENT_SUBSCRIPTION_STORAGE_KEY, id);
    } else {
      window.localStorage.removeItem(CURRENT_SUBSCRIPTION_STORAGE_KEY);
    }
  } catch {
    // Ignore storage failures.
  }
}

export function NotificationsPage() {
  const { t, i18n } = useTranslation();
  const uiLocale = i18n.language.toLowerCase().startsWith('pl') ? 'pl' : 'en';
  const { supportsSplit } = useWorkspaceCapabilities();
  const title = t('notifications.title');
  const accountSettingsLabel = t('notifications.accountSettings');
  const labels = useWorkspaceLabels(title);

  const [settings, setSettings] = useState<NotificationSettingsResponse | undefined>();
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [feedback, setFeedback] = useState<string | undefined>();
  const [currentSubId, setCurrentSubId] = useState<string | undefined>(() =>
    readStoredSubscriptionId(),
  );
  const [hasBrowserSub, setHasBrowserSub] = useState(false);
  const prefsRef = useRef<NotificationPreferences | undefined>(undefined);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const saveSeqRef = useRef(0);

  const browserState = getPushBrowserState();
  const deviceLabel = describeCurrentDevice();
  const isMobileLabel = deviceLabel.includes('Android') || deviceLabel.includes('iOS');

  const load = useCallback(async () => {
    setLoading(true);
    setError(undefined);
    try {
      const [data, browserSub] = await Promise.all([
        fetchNotificationSettings(),
        getCurrentPushSubscription().catch(() => null),
      ]);
      setSettings(data);
      prefsRef.current = data.preferences;
      if (data.available && data.subscriptions.length > 0 && data.preferences.locale !== uiLocale) {
        void updateNotificationPreferences({ ...data.preferences, locale: uiLocale })
          .then((updated) => {
            prefsRef.current = updated.preferences;
            setSettings(updated);
          })
          .catch(() => undefined);
      }

      const activeInBrowser = browserSub !== null;
      setHasBrowserSub(activeInBrowser);

      const storedId = readStoredSubscriptionId();
      if (!activeInBrowser) {
        setCurrentSubId(undefined);
        writeStoredSubscriptionId(undefined);
      } else if (storedId && data.subscriptions.some((s) => s.id === storedId)) {
        setCurrentSubId(storedId);
      } else {
        setCurrentSubId(undefined);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('notifications.errors.loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [t, uiLocale]);

  useEffect(() => {
    void load();
  }, [load]);

  const isEnabledOnThisDevice =
    settings?.available === true &&
    browserState.kind === 'ready' &&
    browserState.permission === 'granted' &&
    hasBrowserSub &&
    currentSubId !== undefined;

  const otherDevices = (settings?.subscriptions ?? []).filter((sub) => sub.id !== currentSubId);

  const handleEnable = async () => {
    if (!settings?.vapidPublicKey) {
      return;
    }

    setBusy(true);
    setError(undefined);
    setFeedback(undefined);
    try {
      if (hasBrowserSub && currentSubId === undefined) {
        // Clear any leftover browser subscription from a prior account before registering.
        await unsubscribeCurrentBrowser().catch(() => undefined);
      }

      const sub = await subscribeCurrentBrowser(settings.vapidPublicKey);
      const registered = await registerPushSubscription({
        ...sub,
        label: deviceLabel,
      });
      writeStoredSubscriptionId(registered.id);
      setCurrentSubId(registered.id);
      setHasBrowserSub(true);
      await updateNotificationPreferences({
        ...(prefsRef.current ?? settings.preferences),
        locale: uiLocale,
      }).catch(() => undefined);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('notifications.errors.enableFailed'));
    } finally {
      setBusy(false);
    }
  };

  const handleDisable = async () => {
    setBusy(true);
    setError(undefined);
    setFeedback(undefined);
    try {
      await unsubscribeCurrentBrowser();
      if (currentSubId) {
        await deletePushSubscription(currentSubId).catch(() => undefined);
      }

      writeStoredSubscriptionId(undefined);
      setCurrentSubId(undefined);
      setHasBrowserSub(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('notifications.errors.disableFailed'));
    } finally {
      setBusy(false);
    }
  };

  const handleSendTest = async () => {
    setBusy(true);
    setError(undefined);
    setFeedback(undefined);
    try {
      const res = await sendTestPushNotification(currentSubId, uiLocale);
      setFeedback(
        res.sent > 0 ? t('notifications.testSent') : t('notifications.errors.testFailed'),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : t('notifications.errors.testFailed'));
    } finally {
      setBusy(false);
    }
  };

  type PreferenceCategoryKey =
    'agentAttention' | 'automationAttention' | 'manualStepFinished' | 'automationCompleted';

  const handleToggleCategory = (key: PreferenceCategoryKey, checked: boolean) => {
    const base = prefsRef.current ?? settings?.preferences;
    if (!base) {
      return;
    }

    const nextPrefs: NotificationPreferences = {
      ...base,
      [key]: checked,
      locale: uiLocale,
    };
    prefsRef.current = nextPrefs;
    setSettings((prev) => (prev ? { ...prev, preferences: nextPrefs } : prev));
    setError(undefined);

    const seq = ++saveSeqRef.current;
    saveQueueRef.current = saveQueueRef.current
      .catch(() => undefined)
      .then(async () => {
        try {
          const updated = await updateNotificationPreferences(nextPrefs);
          if (seq === saveSeqRef.current) {
            prefsRef.current = updated.preferences;
            setSettings(updated);
          }
        } catch (err) {
          if (seq === saveSeqRef.current) {
            setError(err instanceof Error ? err.message : t('notifications.errors.saveFailed'));
            await load();
          }
        }
      });
  };

  const handleRemoveOtherDevice = async (id: string) => {
    setBusy(true);
    setError(undefined);

    try {
      await deletePushSubscription(id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('notifications.errors.removeFailed'));
    } finally {
      setBusy(false);
    }
  };

  const deviceStatusText = (() => {
    if (settings && !settings.available) {
      return t('notifications.deviceUnavailable');
    }

    if (browserState.kind === 'insecure-context') {
      return t('notifications.deviceInsecure');
    }

    if (browserState.kind === 'unsupported') {
      return t('notifications.deviceUnsupported');
    }

    if (browserState.kind === 'denied') {
      return t('notifications.deviceDenied');
    }

    if (isEnabledOnThisDevice) {
      return t('notifications.deviceEnabled');
    }

    return t('notifications.deviceNotEnabled');
  })();

  const statusIndicator = (() => {
    if (settings && !settings.available) {
      return <Badge tone="neutral">{t('notifications.status.unavailable')}</Badge>;
    }

    if (browserState.kind === 'insecure-context' || browserState.kind === 'unsupported') {
      return <Badge tone="attention">{t('notifications.status.unsupported')}</Badge>;
    }

    if (browserState.kind === 'denied') {
      return <Badge tone="danger">{t('notifications.status.denied')}</Badge>;
    }

    if (isEnabledOnThisDevice) {
      return (
        <CheckCircle2
          className="h-4 w-4 shrink-0 text-status-success"
          aria-label={t('notifications.status.enabled')}
        />
      );
    }

    return null;
  })();

  const diagnosticNote = (() => {
    if (browserState.kind === 'insecure-context') {
      return (
        <InlineNote tone="attention">{t('notifications.warnings.insecureContext')}</InlineNote>
      );
    }

    if (browserState.kind === 'unsupported') {
      return <InlineNote tone="attention">{t('notifications.warnings.unsupported')}</InlineNote>;
    }

    if (browserState.kind === 'denied') {
      return <InlineNote tone="danger">{t('notifications.warnings.denied')}</InlineNote>;
    }

    if (settings && !settings.available) {
      return <InlineNote tone="info">{t('notifications.warnings.unavailable')}</InlineNote>;
    }

    return undefined;
  })();

  const categories: {
    readonly key: PreferenceCategoryKey;
    readonly title: string;
    readonly description: string;
  }[] = [
    {
      key: 'agentAttention',
      title: t('notifications.categories.agentAttention'),
      description: t('notifications.categories.agentAttentionDescription'),
    },
    {
      key: 'automationAttention',
      title: t('notifications.categories.automationAttention'),
      description: t('notifications.categories.automationAttentionDescription'),
    },
    {
      key: 'manualStepFinished',
      title: t('notifications.categories.manualStepFinished'),
      description: t('notifications.categories.manualStepFinishedDescription'),
    },
    {
      key: 'automationCompleted',
      title: t('notifications.categories.automationCompleted'),
      description: t('notifications.categories.automationCompletedDescription'),
    },
  ];

  const identity = (
    <Breadcrumbs aria-label={accountSettingsLabel}>
      <BreadcrumbItem>{accountSettingsLabel}</BreadcrumbItem>
      <BreadcrumbItem current>{title}</BreadcrumbItem>
    </Breadcrumbs>
  );

  const pageBody = (
    <div className="@container/notifications w-full">
      <PageIntro title={title} />

      {loading && !settings ? (
        <div className="flex items-center justify-center py-12">
          <Spinner />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-8 @min-[48rem]/notifications:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] @min-[48rem]/notifications:gap-12">
          {/* Left column: Devices */}
          <div className="flex min-w-0 flex-col">
            <Section title={t('notifications.thisDevice')} as="div" notice={diagnosticNote}>
              <div className="flex flex-col gap-3 py-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    {isMobileLabel ? (
                      <Smartphone className="h-4 w-4 shrink-0 text-content-secondary" />
                    ) : (
                      <Monitor className="h-4 w-4 shrink-0 text-content-secondary" />
                    )}
                    <div className="min-w-0">
                      <Typography
                        as="div"
                        variant="body-md"
                        className="truncate font-medium text-content-primary"
                      >
                        {deviceLabel}
                      </Typography>
                      <Typography as="div" variant="body-sm" className="text-content-secondary">
                        {deviceStatusText}
                      </Typography>
                    </div>
                  </div>
                  {statusIndicator}
                </div>

                {settings?.available && browserState.kind === 'ready' && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {isEnabledOnThisDevice ? (
                      <>
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={busy}
                          onClick={() => void handleSendTest()}
                        >
                          {t('notifications.actions.sendTest')}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busy}
                          onClick={() => void handleDisable()}
                        >
                          {t('notifications.actions.disable')}
                        </Button>
                      </>
                    ) : (
                      <Button
                        variant="primary"
                        size="sm"
                        disabled={busy}
                        onClick={() => void handleEnable()}
                      >
                        {t('notifications.actions.enable')}
                      </Button>
                    )}
                  </div>
                )}

                {feedback && <InlineNote tone="success">{feedback}</InlineNote>}
                {error && <InlineNote tone="danger">{error}</InlineNote>}
              </div>
            </Section>

            <Section title={t('notifications.otherDevices')} as="div">
              {otherDevices.length === 0 ? (
                <div className="py-3">
                  <Typography as="p" variant="body-sm" className="m-0 text-content-muted">
                    {t('notifications.noOtherDevices')}
                  </Typography>
                </div>
              ) : (
                otherDevices.map((device) => (
                  <div key={device.id} className="flex items-center justify-between gap-3 py-2.5">
                    <div className="flex min-w-0 items-center gap-3">
                      {device.label.includes('Android') || device.label.includes('iOS') ? (
                        <Smartphone className="h-4 w-4 shrink-0 text-content-secondary" />
                      ) : (
                        <Monitor className="h-4 w-4 shrink-0 text-content-secondary" />
                      )}
                      <div className="min-w-0">
                        <Typography
                          as="div"
                          variant="body-md"
                          className="truncate font-medium text-content-primary"
                        >
                          {device.label}
                        </Typography>
                        <Typography as="div" variant="body-sm" className="text-content-secondary">
                          {t('notifications.deviceEnabled')}
                        </Typography>
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={t('notifications.actions.removeDevice')}
                      disabled={busy}
                      onClick={() => void handleRemoveOtherDevice(device.id)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                ))
              )}
            </Section>
          </div>

          {/* Right column: Preferences */}
          {settings && (
            <div className="flex min-w-0 flex-col">
              <Section title={t('notifications.notifyWhen')} as="div">
                {categories.map((cat) => (
                  <label
                    key={cat.key}
                    className="flex cursor-pointer items-center justify-between gap-4 py-2.5"
                  >
                    <div className="min-w-0">
                      <Typography
                        as="div"
                        variant="body-md"
                        className="font-medium text-content-primary"
                      >
                        {cat.title}
                      </Typography>
                      <Typography as="div" variant="body-sm" className="text-content-secondary">
                        {cat.description}
                      </Typography>
                    </div>
                    <Switch
                      checked={settings.preferences[cat.key]}
                      disabled={!settings.available}
                      onCheckedChange={(checked) =>
                        void handleToggleCategory(cat.key, checked === true)
                      }
                    />
                  </label>
                ))}
              </Section>
            </div>
          )}
        </div>
      )}
    </div>
  );

  return (
    <AppWorkspace fit="bounded" scroll={supportsSplit ? 'content' : 'workspace'} labels={labels}>
      <AppWorkspace.Primary
        header={<WorkspaceHeader as="span" title={title} identityContent={identity} />}
      >
        <AppContent className="w-full">
          {supportsSplit ? (
            <ScrollArea className="min-h-0 w-full flex-1" contentClassName="px-8 py-6">
              {pageBody}
            </ScrollArea>
          ) : (
            <AppWorkspaceBody>{pageBody}</AppWorkspaceBody>
          )}
        </AppContent>
      </AppWorkspace.Primary>
    </AppWorkspace>
  );
}
