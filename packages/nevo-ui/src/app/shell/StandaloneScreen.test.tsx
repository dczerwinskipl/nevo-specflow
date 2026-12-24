import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { StandaloneScreen, StandaloneScreenHeader } from './StandaloneScreen';

describe('StandaloneScreen', () => {
  it('draws the logo in the size of each header, with the action beside it', () => {
    const html = renderToStaticMarkup(
      <StandaloneScreen action={<i>Action</i>} brand={(size) => <b>Logo {size}</b>}>
        <StandaloneScreenHeader description="Use your work account." title="Sign in" />
      </StandaloneScreen>,
    );
    const [, mobile, desktop] = html.split(
      /data-standalone-shell-region="(?:mobile|desktop)-header"/,
    );

    expect(mobile).toMatch(/<b>Logo sm<\/b><i>Action<\/i>/);
    expect(desktop).toMatch(/<b>Logo lg<\/b><i>Action<\/i>/);
    expect(html).toMatch(/<h1[^>]*>Sign in<\/h1>/);
    expect(html).toContain('Use your work account.');
  });
});
