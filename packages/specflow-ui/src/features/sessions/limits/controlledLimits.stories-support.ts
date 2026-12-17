import type { ProviderLimits } from '@nevo/specflow-contracts/sessions';
import { ApiError } from '../../../api';
import { providerLimitsScenario } from './providerLimits.stories-support';

/** A typed service-port gate, exclusively for controlled first/refresh delivery in real hosts. */
export function readControlledLimits(): Promise<ProviderLimits> {
  return new Promise((resolve, reject) => {
    window.addEventListener(
      'nevo-probe-resolve-limits',
      (event) => {
        const detail = (
          event as CustomEvent<{
            scenario?: Parameters<typeof providerLimitsScenario>[0];
            shape?: 'one' | 'three' | 'mixed';
            longGroup?: boolean;
            empty?: boolean;
            denied?: boolean;
          }>
        ).detail;
        if (detail?.denied) {
          reject(
            new ApiError({
              kind: 'forbidden',
              operation: 'sessions',
              outcome: 'not-applied',
              retryable: false,
            }),
          );

          return;
        }

        if (detail?.empty) {
          resolve({ items: [] });

          return;
        }

        const limits = providerLimitsScenario(detail?.scenario ?? 'typical');
        resolve({
          items: limits.items.map((item, index) => {
            if (item.limits.status !== 'available' || !detail?.shape) {
              return item;
            }

            const windows = item.limits.value.windows;
            const count = detail.shape === 'one' ? 1 : detail.shape === 'mixed' ? index + 1 : 3;
            const first = windows[0];

            return {
              ...item,
              limits: {
                ...item.limits,
                value: {
                  ...item.limits.value,
                  windows: [
                    ...windows.slice(0, count === 1 ? 1 : 2),
                    ...(count === 3 && first
                      ? [{ ...first, windowId: `${first.windowId}-daily`, windowSeconds: 86400 }]
                      : []),
                  ].map((window) =>
                    window.scope === 'model' && detail.longGroup
                      ? {
                          ...window,
                          modelGroup:
                            'Gemini Models — organisation production and extended research allocation',
                        }
                      : window,
                  ),
                },
              },
            };
          }),
        });
      },
      { once: true },
    );
  });
}
