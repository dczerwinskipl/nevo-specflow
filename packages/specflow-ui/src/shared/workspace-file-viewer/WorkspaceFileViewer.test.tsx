// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { StoryLocalization } from '../../i18n/StoryLocalization';
import { WorkspaceFileViewer } from './WorkspaceFileViewer';

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe = () => undefined;
    unobserve = () => undefined;
    disconnect = () => undefined;
  };
});

afterEach(() => {
  cleanup();
});

function renderWithI18n(ui: React.ReactElement) {
  return render(<StoryLocalization>{ui}</StoryLocalization>);
}

describe('WorkspaceFileViewer', () => {
  it('renders source code with read-only indicator, line numbers, and highlighted line', () => {
    const { container } = renderWithI18n(
      <WorkspaceFileViewer
        requestedPath="src/Services/OrderService.cs"
        line={2}
        endLine={3}
        state={{
          status: 'ready',
          file: {
            relativePath: 'src/Services/OrderService.cs',
            name: 'OrderService.cs',
            kind: 'text',
            mediaType: 'text/x-csharp',
            size: 64,
            tooLarge: false,
            text: 'namespace App;\npublic class OrderService {\n  public void Run() {}\n}',
          },
        }}
        onDownload={vi.fn()}
      />,
    );

    expect(screen.getByText('OrderService.cs:2-3')).toBeTruthy();
    expect(screen.getByText('src/Services/OrderService.cs')).toBeTruthy();
    expect(container.querySelector('[data-workspace-file-status]')).toBeNull();
    expect(container.querySelectorAll('[data-highlighted-line="true"]').length).toBeGreaterThan(0);
  });

  it('lets its owner draw the links of a Markdown file', () => {
    renderWithI18n(
      <WorkspaceFileViewer
        requestedPath="AGENTS.md"
        state={{
          status: 'ready',
          file: {
            relativePath: 'AGENTS.md',
            name: 'AGENTS.md',
            kind: 'text',
            mediaType: 'text/markdown',
            size: 20,
            tooLarge: false,
            text: '[Rules](docs/rules.md)',
          },
        }}
        renderLink={({ children, href }) => <a href={`/open/${href}`}>{children}</a>}
      />,
    );

    expect(screen.getByRole('link', { name: 'Rules' }).getAttribute('href')).toBe(
      '/open/docs/rules.md',
    );
  });

  it('navigates and highlights lines accurately in CRLF files', () => {
    const { container } = renderWithI18n(
      <WorkspaceFileViewer
        requestedPath="src/crlf.ts"
        line={3}
        state={{
          status: 'ready',
          file: {
            relativePath: 'src/crlf.ts',
            name: 'crlf.ts',
            kind: 'text',
            mediaType: 'text/typescript',
            size: 40,
            tooLarge: false,
            text: 'const a = 1;\r\nconst b = 2;\r\nconst c = 3;\r\n',
          },
        }}
      />,
    );

    const highlighted = container.querySelector('[data-highlighted-line="true"]');
    expect(highlighted?.textContent).toContain('const c = 3;');
  });

  it('renders Markdown with YAML front matter safely without external images and toggles to source', () => {
    const { container } = renderWithI18n(
      <WorkspaceFileViewer
        requestedPath="docs/guide.md"
        state={{
          status: 'ready',
          file: {
            relativePath: 'docs/guide.md',
            name: 'guide.md',
            kind: 'text',
            mediaType: 'text/markdown',
            size: 84,
            tooLarge: false,
            text: '---\nid: docs.guide\nstatus: current\n---\n# Title\n\n![ext](https://evil.example/a.png)\n\nHello',
          },
        }}
      />,
    );

    expect(screen.getByRole('heading', { name: 'Title' })).toBeTruthy();
    expect(container.querySelector('[data-document-properties]')).not.toBeNull();
    expect(container.querySelector('img')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Source' }));
    expect(screen.getByRole('button', { name: 'Rendered' })).toBeTruthy();
  });

  it('renders image preview with fit/actual-size toggle, download, and error fallback', () => {
    const onDownload = vi.fn();
    const { container } = renderWithI18n(
      <WorkspaceFileViewer
        requestedPath="screenshots/home.png"
        rawUrl="/api/sessions/s1/workspace/file/raw?path=screenshots%2Fhome.png"
        onDownload={onDownload}
        state={{
          status: 'ready',
          file: {
            relativePath: 'screenshots/home.png',
            name: 'home.png',
            kind: 'image',
            mediaType: 'image/png',
            size: 2048,
            tooLarge: false,
          },
        }}
      />,
    );

    const img = screen.getByRole('img', { name: 'home.png' });
    expect(img.getAttribute('src')).toContain('/api/sessions/s1/workspace/file/raw');

    fireEvent.click(screen.getByRole('button', { name: 'Actual size' }));
    expect(screen.getByRole('button', { name: 'Fit' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    expect(onDownload).toHaveBeenCalledOnce();

    fireEvent.error(screen.getByRole('img', { name: 'home.png' }));
    expect(
      container.querySelector('[data-workspace-file-error="IMAGE_LOAD_FAILED"]'),
    ).not.toBeNull();
  });

  it('renders clear states for denied, unavailable, and missing files', () => {
    const { rerender } = renderWithI18n(
      <WorkspaceFileViewer
        requestedPath=".env"
        state={{ status: 'error', code: 'WORKSPACE_FILE_ACCESS_DENIED', message: 'Denied' }}
      />,
    );
    expect(screen.getByText('Access denied')).toBeTruthy();

    rerender(
      <StoryLocalization>
        <WorkspaceFileViewer
          requestedPath="src/a.ts"
          state={{ status: 'error', code: 'WORKSPACE_UNAVAILABLE', message: 'Unavailable' }}
        />
      </StoryLocalization>,
    );
    expect(screen.getByText('Workspace unavailable')).toBeTruthy();

    rerender(
      <StoryLocalization>
        <WorkspaceFileViewer
          requestedPath="src/deleted.ts"
          state={{ status: 'error', code: 'WORKSPACE_FILE_NOT_FOUND', message: 'Missing' }}
        />
      </StoryLocalization>,
    );
    expect(screen.getByText('File not found')).toBeTruthy();
  });

  it('toggles line wrapping without recreating the editor instance', () => {
    const { container } = renderWithI18n(
      <WorkspaceFileViewer
        requestedPath="src/Services/OrderService.cs"
        line={2}
        state={{
          status: 'ready',
          file: {
            relativePath: 'src/Services/OrderService.cs',
            name: 'OrderService.cs',
            kind: 'text',
            mediaType: 'text/x-csharp',
            size: 64,
            tooLarge: false,
            text: 'namespace App;\npublic class OrderService {\n  public void Run() {}\n}',
          },
        }}
      />,
    );

    const initialEditor = container.querySelector('.cm-editor');
    expect(initialEditor).not.toBeNull();
    expect(container.querySelector('.cm-lineWrapping')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Wrap' }));

    expect(container.querySelector('.cm-editor')).toBe(initialEditor);
    expect(container.querySelector('.cm-lineWrapping')).not.toBeNull();
  });

  it('shows feedback when copying content fails', async () => {
    vi.stubGlobal('navigator', {});
    renderWithI18n(
      <WorkspaceFileViewer
        requestedPath="src/Services/OrderService.cs"
        state={{
          status: 'ready',
          file: {
            relativePath: 'src/Services/OrderService.cs',
            name: 'OrderService.cs',
            kind: 'text',
            mediaType: 'text/x-csharp',
            size: 64,
            tooLarge: false,
            text: 'namespace App;',
          },
        }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Copy content' }));

    expect((await screen.findByRole('status')).textContent).toBe(
      'Could not copy to the clipboard.',
    );
    vi.unstubAllGlobals();
  });
});
