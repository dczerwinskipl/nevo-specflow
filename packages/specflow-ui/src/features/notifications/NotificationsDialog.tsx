import { useCallback, useEffect, useState } from 'react';
import type {
  NotificationPreferences,
  NotificationSettingsResponse,
} from '@nevo/specflow-contracts/notifications';
import {
  Badge,
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  InlineNote,
  Spinner,
} from '@nevo/ui';
import { Monitor, Smartphone, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';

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

export function NotificationsDialog({
  open,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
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
  const isMobileLabel = /Android|iOS/u.test(deviceLabel);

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
    if (open) {
      setFeedback(undefined);
      void load();
    }
  }, [open, load]);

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
    readonly label: string;
  }[] = [
    { key: 'agentAttention', label: t('notifications.categories.agentAttention') },
    { key: 'automationAttention', label: t('notifications.categories.automationAttention') },
    { key: 'manualStepFinished', label: t('notifications.categories.manualStepFinished') },
    { key: 'automationCompleted', label: t('notifications.categories.automationCompleted') },
  ];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md" closeLabel={t('common.close')}>
        <DialogHeader>
          <DialogTitle>{t('notifications.title')}</DialogTitle>
          <DialogDescription className="sr-only">
            {t('notifications.description')}
          </DialogDescription>
        </DialogHeader>

        {loading && !settings ? (
          <div className="flex items-center justify-center py-8">
            <Spinner />
          </div>
        ) : (
          <div className="flex flex-col gap-5 pt-2">
            {/* This device */}
            <section className="flex flex-col gap-3 rounded-lg border border-border-default bg-surface-subtle p-3.5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  {isMobileLabel ? (
                    <Smartphone className="h-4 w-4 shrink-0 text-content-secondary" />
                  ) : (
                    <Monitor className="h-4 w-4 shrink-0 text-content-secondary" />
                  )}
                  <div className="min-w-0">
                    <div className="text-body-sm font-medium text-content-primary">
                      {t('notifications.thisDevice')}
                    </div>
                    <div className="truncate text-caption text-content-secondary">
                      {deviceLabel}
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
                        className="flex-1"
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
                      className="w-full"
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
            </section>

            {/* Categories */}
            {settings && (
              <section className="flex flex-col gap-2.5">
                <h3 className="text-label-md font-medium text-content-primary">
                  {t('notifications.notifyWhen')}
                </h3>
                <div className="flex flex-col gap-2">
                  {categories.map((cat) => (
                    <label
                      key={cat.key}
                      className="flex cursor-pointer items-center gap-2.5 rounded-md py-1 text-body-sm text-content-primary"
                    >
                      <Checkbox
                        checked={settings.preferences[cat.key]}
                        disabled={!settings.available}
                        onCheckedChange={(checked) =>
                          void handleToggleCategory(cat.key, checked === true)
                        }
                      />
                      <span>{cat.label}</span>
                    </label>
                  ))}
                </div>
              </section>
            )}

            {/* Other devices */}
            {otherDevices.length > 0 && (
              <section className="flex flex-col gap-2 border-t border-border-default pt-3">
                <h3 className="text-label-md font-medium text-content-primary">
                  {t('notifications.otherDevices')}
                </h3>
                <div className="flex flex-col gap-2">
                  {otherDevices.map((device) => (
                    <div
                      key={device.id}
                      className="flex items-center justify-between gap-3 rounded-md border border-border-default px-3 py-2"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {/Android|iOS/u.test(device.label) ? (
                          <Smartphone className="h-4 w-4 shrink-0 text-content-secondary" />
                        ) : (
                          <Monitor className="h-4 w-4 shrink-0 text-content-secondary" />
                        )}
                        <div className="min-w-0">
                          <div className="truncate text-body-sm text-content-primary">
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
              </section>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
