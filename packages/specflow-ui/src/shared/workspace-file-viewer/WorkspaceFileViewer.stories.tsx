import type { Meta, StoryObj } from '@storybook/react-vite';
import { AppBackground, Icon, MarkdownDocument } from '@nevo/ui';
import { StoryLocalization } from '../../i18n/StoryLocalization';
import { productIcons } from '../product-icons';
import { WorkspaceFileViewer } from './WorkspaceFileViewer';

const SAMPLE_PNG_DATA_URI =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360"><rect width="640" height="360" fill="#182235"/><rect x="32" y="32" width="576" height="64" rx="10" fill="#25344f"/><text x="56" y="72" fill="#e2e8f0" font-family="sans-serif" font-size="22">Nevo SpecFlow Screenshot Preview</text><rect x="32" y="120" width="272" height="208" rx="10" fill="#1e293b"/><rect x="336" y="120" width="272" height="208" rx="10" fill="#1e293b"/></svg>',
  );

const meta = {
  title: 'SpecFlow/Shared/WorkspaceFileViewer',
  component: WorkspaceFileViewer,
  decorators: [
    (Story) => (
      <StoryLocalization>
        <AppBackground className="flex h-[560px] w-full flex-col overflow-hidden rounded-composite border border-border-subtle">
          <Story />
        </AppBackground>
      </StoryLocalization>
    ),
  ],
} satisfies Meta<typeof WorkspaceFileViewer>;

export default meta;
type Story = StoryObj<typeof meta>;

export const SourceCodeWithLineHighlight: Story = {
  args: {
    requestedPath: 'src/Services/OrderService.cs',
    line: 6,
    endLine: 8,
    onDownload: () => undefined,
    state: {
      status: 'ready',
      file: {
        relativePath: 'src/Services/OrderService.cs',
        name: 'OrderService.cs',
        kind: 'text',
        mediaType: 'text/x-csharp',
        size: 312,
        tooLarge: false,
        text: [
          'namespace Nevo.Orders.Services;',
          '',
          'public sealed class OrderService',
          '{',
          '    public OrderResult Submit(OrderRequest request)',
          '    {',
          '        ArgumentNullException.ThrowIfNull(request);',
          '        return new OrderResult(request.Id, OrderStatus.Accepted);',
          '    }',
          '}',
        ].join('\n'),
      },
    },
  },
};

export const MarkdownDocumentView: Story = {
  args: {
    requestedPath: 'docs/architecture/workspace-viewer.md',
    onDownload: () => undefined,
    state: {
      status: 'ready',
      file: {
        relativePath: 'docs/architecture/workspace-viewer.md',
        name: 'workspace-viewer.md',
        kind: 'text',
        mediaType: 'text/markdown',
        size: 240,
        tooLarge: false,
        text: [
          '---',
          'id: architecture.workspace-viewer',
          'status: current',
          '---',
          '',
          '# Workspace File Viewer',
          '',
          'Files are resolved against the **originating session workspace**.',
          '',
          '- Read-only presentation',
          '- No silent fallback to another worktree',
          '- Built-in sensitive file exclusions',
        ].join('\n'),
      },
    },
  },
};

export const ImagePreview: Story = {
  args: {
    requestedPath: 'screenshots/session-overview.png',
    rawUrl: SAMPLE_PNG_DATA_URI,
    onDownload: () => undefined,
    state: {
      status: 'ready',
      file: {
        relativePath: 'screenshots/session-overview.png',
        name: 'session-overview.png',
        kind: 'image',
        mediaType: 'image/png',
        size: 18420,
        tooLarge: false,
      },
    },
  },
};

export const AccessDenied: Story = {
  args: {
    requestedPath: '.env.local',
    state: {
      status: 'error',
      code: 'WORKSPACE_FILE_ACCESS_DENIED',
      message: 'Access to this file is denied.',
    },
  },
};

/** A failure that can pass, unlike a refusal, offers another read. */
export const ReadFailed: Story = {
  args: {
    requestedPath: 'docs/development/agents-and-skills.md',
    state: {
      status: 'error',
      message: 'The server did not answer. Check your connection and try again.',
      onRetry: () => undefined,
    },
  },
};

export const NarrowPaneSourceCode: Story = {
  args: SourceCodeWithLineHighlight.args,
  decorators: [
    (Story) => (
      <div className="mx-auto w-[360px]">
        <Story />
      </div>
    ),
  ],
};

export const AgentMessageWithReferences: Story = {
  args: SourceCodeWithLineHighlight.args,
  render: () => (
    <div className="p-6">
      <MarkdownDocument
        source={[
          'I updated the order validation in [`src/Services/OrderService.cs:6-8`](#workspace-file:src/Services/OrderService.cs) and documented the flow in [workspace-viewer.md](#workspace-file:docs/architecture/workspace-viewer.md).',
          '',
          'See also the captured screenshot at [`screenshots/session-overview.png`](#workspace-file:screenshots/session-overview.png) or the [external spec](https://example.com).',
        ].join('\n')}
        renderLink={({ children, href }) => {
          if (!href?.startsWith('#workspace-file:')) {
            return undefined;
          }

          return (
            <button
              type="button"
              className="inline-flex cursor-pointer items-baseline gap-1 rounded-control-inline text-left text-content-link underline decoration-border-strong underline-offset-2"
            >
              <Icon
                name={productIcons.document.item}
                size="sm"
                className="shrink-0 self-center opacity-80"
              />
              <span>{children}</span>
            </button>
          );
        }}
      />
    </div>
  ),
};
