// @vitest-environment jsdom
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StoryLocalization } from '../../../../i18n/StoryLocalization';
import { startCatalogueFromProviders } from '../catalogue/fromProviderDescriptors';
import { managedProviders } from '../catalogue/providerDescriptors.stories-support';
import { AgentConfiguration } from './AgentConfiguration';

afterEach(cleanup);
const catalogue = startCatalogueFromProviders(managedProviders);
function Harness({
  onSelect,
  onSubmit,
}: {
  onSelect: (provider: string) => void;
  onSubmit?: () => void;
}) {
  const [providerId, setProviderId] = useState('claude');
  const [modelId, setModelId] = useState('sonnet');
  const provider = catalogue.providers.find((item) => item.id === providerId)!;

  return (
    <StoryLocalization locale="en">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit?.();
        }}
      >
        <h2 id="agent">Agent</h2>
        <AgentConfiguration
          catalogue={catalogue}
          providerId={providerId}
          labelledBy="agent"
          onSelect={(id) => {
            onSelect(id);
            setProviderId(id);
            setModelId(catalogue.providers.find((item) => item.id === id)!.models[0]?.id ?? '');
          }}
          settings={{
            models: provider.models,
            modelId,
            mode: { kind: 'fixed', title: 'Auto' },
            onModelChange: setModelId,
            onEffortChange: vi.fn(),
          }}
        />
      </form>
    </StoryLocalization>
  );
}

const card = (name: string) =>
  screen.getByRole('radio', { name }).closest<HTMLElement>('[data-choice-card]')!;

describe('selected provider configuration', () => {
  it('associates settings with the selected provider outside its label, and keeps radio identity and focus on selection', () => {
    render(<Harness onSelect={vi.fn()} />);
    const claude = screen.getByRole('radio', { name: 'Claude' });
    const codex = screen.getByRole('radio', { name: 'Codex' });
    const firstFrame = card('Claude');
    expect(within(firstFrame).getByRole('group', { name: 'Claude' })).toBeTruthy();
    expect(
      within(firstFrame).getByRole('button', { name: 'Model: Sonnet 5.6' }).closest('label'),
    ).toBeNull();
    expect(within(card('Codex')).queryByRole('button')).toBeNull();
    codex.focus();
    fireEvent.click(codex);
    expect(document.activeElement).toBe(codex);
    expect(screen.getByRole('radio', { name: 'Codex' })).toBe(codex);
    expect(screen.getByRole('radio', { name: 'Claude' })).toBe(claude);
    expect(card('Claude')).toBe(firstFrame);
    expect(within(card('Claude')).queryByRole('button')).toBeNull();
    expect(within(card('Codex')).getByRole('group', { name: 'Codex' })).toBeTruthy();
  });
  it('opens and edits a model without reselecting a provider or submitting the form', async () => {
    Element.prototype.hasPointerCapture = () => false;
    Element.prototype.scrollIntoView = () => undefined;
    const selected = vi.fn();
    const submitted = vi.fn();
    render(<Harness onSelect={selected} onSubmit={submitted} />);
    fireEvent.keyDown(screen.getByRole('button', { name: 'Model: Sonnet 5.6' }), {
      key: 'Enter',
    });
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Haiku 4.5' }));
    expect(screen.queryByRole('menu')).toBeNull();
    expect(within(card('Claude')).getByRole('button', { name: 'Model: Haiku 4.5' })).toBeTruthy();
    expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Claude' }).checked).toBe(true);
    expect(selected).not.toHaveBeenCalled();
    expect(submitted).not.toHaveBeenCalled();
  });
});
