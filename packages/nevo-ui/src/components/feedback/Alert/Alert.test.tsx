import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { InlineNote } from '../InlineNote';
import { Alert } from './Alert';

describe('Alert', () => {
  it('keeps visual danger independent from live-region semantics', () => {
    const markup = renderToStaticMarkup(<Alert tone="danger">Failed</Alert>);
    expect(markup).not.toContain('role=');
    expect(markup).toContain('data-design-slot="icon"');
    expect(markup).toContain('text-status-danger');
  });

  it('supports explicit polite and assertive live-region roles for any tone', () => {
    expect(renderToStaticMarkup(<Alert role="status">Saved</Alert>)).toContain('role="status"');
    expect(
      renderToStaticMarkup(
        <Alert role="alert" tone="neutral">
          Failed
        </Alert>,
      ),
    ).toContain('role="alert"');
  });

  it('puts the actions below the text on a narrow Alert and keeps a gap between them', () => {
    const markup = renderToStaticMarkup(
      <Alert title="Not saved" actions={<button type="button">Copy</button>}>
        Body
      </Alert>,
    );
    expect(markup).toContain('@container/alert');
    expect(markup).toContain('flex-col gap-3 @2xl/alert:flex-row');
    expect(markup).toMatch(
      /class="flex shrink-0 flex-wrap items-center gap-2" data-design-slot="actions"/,
    );
  });

  it('keeps the neutral tone icon-free by default', () => {
    expect(renderToStaticMarkup(<Alert tone="neutral">Notice</Alert>)).not.toContain(
      'data-design-slot="icon"',
    );
  });

  it('allows the semantic icon to be explicitly hidden', () => {
    expect(
      renderToStaticMarkup(
        <Alert icon={null} tone="success">
          Saved
        </Alert>,
      ),
    ).not.toContain('data-design-slot="icon"');
  });

  it('has the icon size and gap of an inline note', () => {
    const icon = /<svg[^>]*class="([^"]*)"/u;
    const alert = renderToStaticMarkup(<Alert tone="danger">Failed</Alert>);
    const note = renderToStaticMarkup(<InlineNote tone="danger">Failed</InlineNote>);
    expect(alert).toContain('flex items-start gap-2');
    expect(icon.exec(alert)?.[1]).toContain('size-icon-sm');
    expect(icon.exec(note)?.[1]).toContain('size-icon-sm');
  });

  it('centres the icon on the first line: the title line, else the body line', () => {
    const titled = renderToStaticMarkup(
      <Alert tone="attention" title="Not saved">
        Body
      </Alert>,
    );
    expect(titled).toMatch(/flex h-\[1lh\] shrink-0 items-center text-label-md/);
    const untitled = renderToStaticMarkup(<Alert tone="attention">Body only</Alert>);
    expect(untitled).toMatch(/flex h-\[1lh\] shrink-0 items-center text-body-sm/);
  });
});
