import { useCallback, useEffect, useState } from 'react';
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
import { Monitor, Smartphone, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { useWorkspaceLabels } from '../../app/navigation/useWorkspaceLabels';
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
  const { t } = useTranslation();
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
  }, [t]);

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
      const sub = await subscribeCurrentBrowser(settings.vapidPublicKey);
      const registered = await registerPushSubscription({
        ...sub,
        label: deviceLabel,
      });
      writeStoredSubscriptionId(registered.id);
      setCurrentSubId(registered.id);
      setHasBrowserSub(true);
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
      const res = await sendTestPushNotification(currentSubId);
      setFeedback(
        res.sent > 0 ? t('notifications.testSent') : t('notifications.errors.testFailed'),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : t('notifications.errors.testFailed'));
    } finally {
      setBusy(false);
    }
  };

  const handleToggleCategory = async (key: keyof NotificationPreferences, checked: boolean) => {
    if (!settings) {
      return;
    }

    const nextPrefs: NotificationPreferences = {
      ...settings.preferences,
      [key]: checked,
    };
    setSettings({ ...settings, preferences: nextPrefs });
    setError(undefined);

    try {
      const updated = await updateNotificationPreferences(nextPrefs);
      setSettings(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('notifications.errors.saveFailed'));
      await load();
    }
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

  const statusBadge = (() => {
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
      return <Badge tone="success">{t('notifications.status.enabled')}</Badge>;
    }

    return <Badge tone="neutral">{t('notifications.status.disabled')}</Badge>;
  })();

  const categories: {
    readonly key: keyof NotificationPreferences;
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
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-8">
      <header className="grid gap-1">
        <Typography
          as="h1"
          variant="title-lg"
          tabIndex={-1}
          data-page-title
          className="text-content-primary outline-none"
        >
          {title}
        </Typography>
        <p className="m-0 text-body-md text-content-secondary">{t('notifications.description')}</p>
      </header>

      {loading && !settings ? (
        <div className="flex items-center justify-center py-12">
          <Spinner />
        </div>
      ) : (
        <div className="flex flex-col gap-8">
          {/* 1. Current device */}
          <section className="flex flex-col gap-4">
            <Typography as="h2" variant="title-sm" className="text-content-primary">
              {t('notifications.thisDevice')}
            </Typography>

            <div className="flex flex-col gap-4 rounded-lg border border-border-default bg-surface-subtle p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  {isMobileLabel ? (
                    <Smartphone className="h-5 w-5 shrink-0 text-content-secondary" />
                  ) : (
                    <Monitor className="h-5 w-5 shrink-0 text-content-secondary" />
                  )}
                  <div className="min-w-0">
                    <div className="truncate text-body-md font-medium text-content-primary">
                      {deviceLabel}
                    </div>
                    <div className="text-caption text-content-secondary">
                      {isEnabledOnThisDevice
                        ? t('notifications.deviceEnabled')
                        : t('notifications.deviceNotEnabled')}
                    </div>
                  </div>
                </div>
                {statusBadge}
              </div>

              {browserState.kind === 'insecure-context' && (
                <InlineNote tone="attention">
                  {t('notifications.warnings.insecureContext')}
                </InlineNote>
              )}
              {browserState.kind === 'unsupported' && (
                <InlineNote tone="attention">{t('notifications.warnings.unsupported')}</InlineNote>
              )}
              {browserState.kind === 'denied' && (
                <InlineNote tone="danger">{t('notifications.warnings.denied')}</InlineNote>
              )}
              {settings && !settings.available && browserState.kind === 'ready' && (
                <InlineNote tone="info">{t('notifications.warnings.unavailable')}</InlineNote>
              )}

              {settings?.available && browserState.kind === 'ready' && (
                <div className="flex flex-wrap items-center gap-2">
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
          </section>

          {/* 2. Notification preferences */}
          {settings && (
            <section className="flex flex-col gap-3 border-t border-divider pt-6">
              <Typography as="h2" variant="title-sm" className="text-content-primary">
                {t('notifications.notifyWhen')}
              </Typography>
              <div className="flex flex-col divide-y divide-divider">
                {categories.map((cat) => (
                  <label
                    key={cat.key}
                    className="flex cursor-pointer items-center justify-between gap-4 py-3"
                  >
                    <div className="min-w-0">
                      <div className="text-body-sm font-medium text-content-primary">
                        {cat.title}
                      </div>
                      <div className="text-caption text-content-secondary">{cat.description}</div>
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
              </div>
            </section>
          )}

          {/* 3. Other registered devices */}
          <section className="flex flex-col gap-3 border-t border-divider pt-6">
            <Typography as="h2" variant="title-sm" className="text-content-primary">
              {t('notifications.otherDevices')}
            </Typography>
            {otherDevices.length === 0 ? (
              <p className="m-0 text-body-sm text-content-secondary">
                {t('notifications.noOtherDevices')}
              </p>
            ) : (
              <div className="flex flex-col divide-y divide-divider rounded-lg border border-border-default">
                {otherDevices.map((device) => (
                  <div
                    key={device.id}
                    className="flex items-center justify-between gap-3 px-4 py-3"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      {device.label.includes('Android') || device.label.includes('iOS') ? (
                        <Smartphone className="h-4 w-4 shrink-0 text-content-secondary" />
                      ) : (
                        <Monitor className="h-4 w-4 shrink-0 text-content-secondary" />
                      )}
                      <div className="min-w-0">
                        <div className="truncate text-body-sm font-medium text-content-primary">
                          {device.label}
                        </div>
                        <div className="text-caption text-content-secondary">
                          {t('notifications.deviceEnabled')}
                        </div>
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
                ))}
              </div>
            )}
          </section>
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
