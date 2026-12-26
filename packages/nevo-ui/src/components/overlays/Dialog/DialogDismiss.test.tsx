import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DialogDismiss } from './DialogDismiss';

describe('DialogDismiss', () => {
  it('is a secondary button that loses its outline only while the footer is stacked', () => {
    const markup = renderToStaticMarkup(<DialogDismiss>Cancel</DialogDismiss>);
    expect(markup).toContain('max-sm:border-transparent');
    expect(markup).toContain('max-sm:shadow-none');
    // From `sm` up nothing differs from the secondary button of every other place.
    expect(markup).not.toMatch(/class="[^"]*(?<!max-)sm:/u);
  });

  it('passes the button behaviour through', () => {
    const markup = renderToStaticMarkup(
      <DialogDismiss disabled data-initial-focus="">
        Cancel
      </DialogDismiss>,
    );
    expect(markup).toContain('disabled=""');
    expect(markup).toContain('data-initial-focus=""');
  });
});
