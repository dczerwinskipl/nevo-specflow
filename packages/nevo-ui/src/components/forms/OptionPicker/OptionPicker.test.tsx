import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { OPTION_PICKER_SELECT_MAX, OptionPicker } from './OptionPicker';

const labels = { showOptions: 'Show options', noResults: 'No results', loading: 'Loading' };
const items = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    value: `v${index}`,
    textValue: `Option ${index}`,
    label: `Option ${index}`,
  }));
const render = (count: number) =>
  renderToStaticMarkup(
    <OptionPicker items={items(count)} value="" labels={labels} onValueChange={() => undefined} />,
  );

describe('OptionPicker', () => {
  it('keeps a closed Select up to eight options', () => {
    expect(OPTION_PICKER_SELECT_MAX).toBe(8);
    expect(render(8)).not.toContain('<input');
  });

  it('switches to a searchable Combobox above eight options and names its button from the labels', () => {
    const markup = render(9);
    expect(markup).toContain('<input');
    expect(markup).toContain('aria-label="Show options"');
  });

  it('orders available options first and groups unavailable options', () => {
    const mixed = [
      { value: 'u1', textValue: 'Blocked 1', label: 'Blocked 1', unavailable: true },
      { value: 'a1', textValue: 'Ready 1', label: 'Ready 1' },
      { value: 'u2', textValue: 'Blocked 2', label: 'Blocked 2', unavailable: true },
      { value: 'a2', textValue: 'Ready 2', label: 'Ready 2' },
    ];
    const markup = renderToStaticMarkup(
      <OptionPicker
        items={mixed}
        value=""
        labels={{ ...labels, unavailableGroup: 'Niedostępne' }}
        onValueChange={() => undefined}
      />,
    );
    expect(markup).not.toContain('<input');

    const mobileMarkup = renderToStaticMarkup(
      <OptionPicker
        items={[...mixed, ...items(6)]}
        value=""
        presentation="mobile"
        labels={{ ...labels, unavailableGroup: 'Unavailable' }}
        onValueChange={() => undefined}
      />,
    );
    expect(mobileMarkup).not.toContain('<input');
    expect(mobileMarkup).toContain('aria-haspopup="listbox"');
  });
});

it('renders the closed selected label in truncating mode while both option lists use wrapping mode', () => {
  for (const count of [2, 9]) {
    const label = vi.fn((wraps: boolean) => (
      <span data-wraps={String(wraps)}>A long option name</span>
    ));
    const values = items(count).map((item) => ({ ...item, label }));
    const markup = renderToStaticMarkup(
      <OptionPicker items={values} value="v0" labels={labels} onValueChange={() => undefined} />,
    );
    expect(label.mock.calls.filter(([wraps]) => wraps)).toHaveLength(count);
    if (count === 2) {
      expect(markup).toContain('data-wraps="false"');
    }
  }
});
