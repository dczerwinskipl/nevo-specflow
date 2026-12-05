import { useCallback, useMemo, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, waitFor, within } from 'storybook/test';
import { Icon, Typography } from '@nevo/ui';
import { documentTypeIcons } from '../../../shared/product-icons';
import type { DocumentAuthoringState } from '@nevo/specflow-contracts/documents';
import {
  documentContentFixture,
  documentTreeFixture,
} from '../../../../test-support/documents/fixtures';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import { createSpecFlowAppServices } from '../../../services';
import { withLocale } from '../../../i18n/StoryLocalization';
import { runtimeKeys } from '../../../app/useRuntimeMode';
import { documentTreeKeys } from '../read-model/queries';
import type { DocumentTreeOperations } from '../workspace/useDocumentTreeOperations';
import { DocumentAuthoringControl } from './DocumentAuthoringControl';
import { DocumentAuthoringContext, useDocumentAuthoring } from './useDocumentAuthoring';

interface Scenario {
  state: DocumentAuthoringState | 'unspecified';
  readOnly: boolean;
  previewOnly: boolean;
  dirty: boolean;
}

/** A deterministic API seam for the control; production uses the workspace writer and Runtime. */
function Fixture({ state, readOnly, previewOnly, dirty }: Scenario) {
  const [busy, setBusy] = useState(false);
  const [client] = useState(() => {
    const cache = new QueryClient();
    cache.setQueryData(runtimeKeys.info, { dataMode: 'demo' });

    return cache;
  });
  const [server] = useState(() => ({
    version: 1,
    authoring: {
      ...(state === 'unspecified' ? {} : { state }),
      revision: '1'.padStart(64, '0'),
    },
  }));
  const tree = useCallback(
    () =>
      documentTreeFixture({
        documents: [
          {
            id: 'behaviour',
            path: 'zachowanie.md',
            type: 'behaviour',
            authoring: server.authoring,
            actions: {
              rename: { available: true },
              move: { available: true },
              delete: { available: true },
              classify: { available: false },
              authoring: readOnly ? { available: false, reason: 'archived' } : { available: true },
            },
          },
        ],
      }),
    [server, readOnly],
  );
  const services = useMemo(() => {
    const base = createSpecFlowAppServices();

    return {
      ...base,
      demoDocumentsApi: { ...base.demoDocumentsApi, documentTree: () => Promise.resolve(tree()) },
    };
  }, [tree]);
  const operations: DocumentTreeOperations = {
    busy,
    setBusy,
    add: () => Promise.resolve(),
    refresh: () => client.invalidateQueries({ queryKey: documentTreeKeys.tree('sso') }),
    operate: (request) => {
      if (request.state) {
        server.authoring = {
          state: request.state,
          revision: (++server.version).toString(16).padStart(64, '0'),
        };
      }

      client.setQueryData(documentTreeKeys.tree('sso'), tree());

      return Promise.resolve({
        operationId: '00000000-0000-4000-8000-000000000001',
        revision: 'tree',
        documents: [],
        removedDocumentIds: [],
        folders: [],
        commit: { state: 'not-applicable' },
      });
    },
  };
  const controller = useDocumentAuthoring(operations);

  return (
    <QueryClientProvider client={client}>
      <TestServicesRouterContext services={services}>
        <DocumentAuthoringContext.Provider value={controller}>
          <div className="p-6">
            <div className="flex max-w-content-narrow items-center gap-2">
              <Typography
                as="p"
                variant="label-sm"
                className="flex items-center gap-1.5 text-content-muted"
              >
                <Icon name={documentTypeIcons['list-ordered']} size="sm" />
                <span>Zachowanie</span>
              </Typography>
              <DocumentAuthoringControl
                session={{
                  specId: 'sso',
                  saving: false,
                  dirty,
                  document: documentContentFixture({
                    id: 'behaviour',
                    path: previewOnly ? 'config.json' : 'zachowanie.md',
                    editable: !previewOnly,
                    authoring: server.authoring,
                  }),
                }}
              />
            </div>
          </div>
        </DocumentAuthoringContext.Provider>
      </TestServicesRouterContext>
    </QueryClientProvider>
  );
}

function ScenarioControl(args: Scenario) {
  return (
    <Fixture key={`${args.state}/${args.readOnly}/${args.previewOnly}/${args.dirty}`} {...args} />
  );
}

const meta = {
  title: 'SpecFlow/Features/Document authoring',
  component: ScenarioControl,
  decorators: [withLocale('pl')],
  args: { state: 'draft', readOnly: false, previewOnly: false, dirty: false },
  argTypes: { state: { control: 'select', options: ['draft', 'ready', 'unspecified'] } },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof ScenarioControl>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Default: Story = {};
export const ExplicitSavedContentChoice: Story = {
  tags: ['contract'],
  play: async ({ canvas, userEvent, args }) => {
    const trigger = await canvas.findByRole('button', { name: 'Status dokumentu: Draft' });
    await waitFor(() => expect(trigger).toBeEnabled());
    const type = canvas.getByText('Zachowanie').parentElement!;
    const gap = trigger.getBoundingClientRect().left - type.getBoundingClientRect().right;
    await expect(gap).toBeGreaterThanOrEqual(4);
    await expect(gap).toBeLessThan(20);
    await expect(canvas.queryByText('Stan autora', { exact: true })).not.toBeInTheDocument();
    await userEvent.click(trigger);
    const menu = await within(document.body).findByRole('menu');
    if (args.dirty) {
      await waitFor(() =>
        expect(within(menu).getByText('Zmiana statusu nie zapisuje dokumentu.')).toBeVisible(),
      );
    } else {
      await expect(
        within(menu).queryByText('Zmiana statusu nie zapisuje dokumentu.'),
      ).not.toBeInTheDocument();
      await expect(menu.getAttribute('aria-describedby')).toBeNull();
    }

    await expect(within(menu).queryByText('Dotyczy zapisanej treści.')).not.toBeInTheDocument();
    await expect(menu.getBoundingClientRect().width).toBeLessThan(190);
    await waitFor(() =>
      expect(
        Math.abs(menu.getBoundingClientRect().left - trigger.getBoundingClientRect().left),
      ).toBeLessThan(2),
    );
    await expect(within(menu).getByRole('menuitemradio', { name: 'Draft' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await userEvent.click(within(menu).getByRole('menuitemradio', { name: 'Ready' }));
    await waitFor(() =>
      expect(canvas.getByRole('button', { name: 'Status dokumentu: Ready' })).toBeEnabled(),
    );
    await waitFor(() =>
      expect(canvas.getByRole('button', { name: 'Status dokumentu: Ready' })).toHaveFocus(),
    );
  },
};
export const DirtyEditor: Story = {
  tags: ['contract'],
  args: { dirty: true },
  play: ExplicitSavedContentChoice.play,
};
export const PreviewOnlyText: Story = {
  ...ExplicitSavedContentChoice,
  args: { previewOnly: true },
};
export const ReadOnlyDeclaration: Story = {
  tags: ['contract'],
  args: { readOnly: true, state: 'ready' },
  play: async ({ canvas }) => {
    await waitFor(() =>
      expect(canvas.getByRole('button', { name: 'Status dokumentu: Ready' })).toBeDisabled(),
    );
    await expect(canvas.getByText(/zarchiwizowana/i)).toBeVisible();
  },
};
