// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StoryLocalization } from '../../../../i18n/StoryLocalization';
import { startCatalogueFromProviders } from '../catalogue/fromProviderDescriptors';
import {
  managedProviders,
  claudeDescriptor,
} from '../catalogue/providerDescriptors.stories-support';
import { AgentSession, type FreshChoice } from './AgentSession';

afterEach(cleanup);
function show(choice: FreshChoice) {
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.scrollIntoView = () => undefined;
  const providers = [
    {
      ...claudeDescriptor,
      models: [
        ...claudeDescriptor.models,
        { modelId: 'other-reasoning', title: 'Other reasoning', efforts: ['medium', 'high'] },
      ],
    },
    ...managedProviders.slice(1),
  ];
  const onChoice = vi.fn();
  render(
    <StoryLocalization locale="en">
      <AgentSession
        mode="fresh"
        role="Implementer"
        launch={undefined}
        catalogue={{
          status: 'ready',
          catalogue: startCatalogueFromProviders(providers),
          providers,
        }}
        choice={choice}
        onChoice={onChoice}
      />
    </StoryLocalization>,
  );

  return onChoice;
}

describe('Create/Run controlled agent configuration', () => {
  it('preserves an offered effort on model edit and uses provider default when it is no longer offered', async () => {
    const changed = show({ providerId: 'claude', modelId: 'sonnet', effort: 'high' });
    fireEvent.keyDown(screen.getByRole('button', { name: 'Model: Sonnet 5.6' }), {
      key: 'Enter',
    });
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Other reasoning' }));
    expect(changed).toHaveBeenLastCalledWith({
      providerId: 'claude',
      modelId: 'other-reasoning',
      effort: 'high',
    });
    fireEvent.keyDown(screen.getByRole('button', { name: 'Model: Sonnet 5.6' }), {
      key: 'Enter',
    });
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Haiku 4.5' }));
    expect(changed).toHaveBeenLastCalledWith({
      providerId: 'claude',
      modelId: 'claude-haiku-4-5-20251001',
    });
  });
  it('keeps omitted effort as provider default instead of assigning the first listed effort', async () => {
    const changed = show({ providerId: 'claude', modelId: 'sonnet' });
    fireEvent.keyDown(screen.getByRole('button', { name: 'Model: Sonnet 5.6' }), {
      key: 'Enter',
    });
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Other reasoning' }));
    expect(changed).toHaveBeenLastCalledWith({ providerId: 'claude', modelId: 'other-reasoning' });
  });
  it('resets to the new provider first model with omitted effort', () => {
    const changed = show({ providerId: 'claude', modelId: 'sonnet', effort: 'high' });
    fireEvent.click(screen.getByRole('radio', { name: 'Antigravity' }));
    expect(changed).toHaveBeenLastCalledWith({
      providerId: 'antigravity',
      modelId: 'gemini-4-neon-high',
    });
  });
});
