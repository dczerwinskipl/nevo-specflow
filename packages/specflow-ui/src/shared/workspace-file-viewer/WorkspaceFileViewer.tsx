import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Check,
  Code2,
  Copy,
  Download,
  FileCode2,
  Maximize2,
  Minimize2,
  WrapText,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  Button,
  DescriptionList,
  IconButton,
  InlineNote,
  MarkdownDocument,
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
  ScrollArea,
  Spinner,
  Typography,
  cn,
  type MarkdownDocumentLinkProps,
} from '@nevo/ui';
import { RangeSetBuilder, Text } from '@codemirror/state';
import { Decoration, EditorView, keymap } from '@codemirror/view';
import { defaultKeymap } from '@codemirror/commands';
import type {
  WorkspaceFileContent,
  WorkspaceFileErrorCode,
} from '@nevo/specflow-contracts/workspaces';
import { useMarkdownLabels } from '../../i18n/useMarkdownLabels';
import { copyText } from '../clipboard/copyText';
import {
  CodeView,
  codeSurfaceClassName,
  type CodeLanguage,
  type CodeViewSetup,
} from '../code-view';
import { DocumentProperties } from '../document-reading/DocumentProperties';
import { parseFrontmatter } from '../document-reading/frontmatter';
import { formatFileSize } from '../file-size/formatFileSize';

/** One function for every render: a new one would build the document, and the focused link in it, again. */
const noImage = () => null;

export type WorkspaceFileViewerState =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly file: WorkspaceFileContent }
  | {
      readonly status: 'error';
      readonly code?: WorkspaceFileErrorCode;
      readonly message: string;
      /** Reads the file again, for a failure that can pass. */
      readonly onRetry?: () => void;
    };

export interface WorkspaceFileViewerProps {
  readonly state: WorkspaceFileViewerState;
  readonly requestedPath: string;
  readonly line?: number;
  readonly endLine?: number;
  readonly column?: number;
  readonly rawUrl?: string;
  readonly onDownload?: () => void;
  /**
   * Decides the links of a shown Markdown file, as `MarkdownDocument` does. Without it only links out
   * of the application and anchors work.
   */
  readonly renderLink?: (props: MarkdownDocumentLinkProps) => ReactNode;
}

const ZOOM_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;
const COMPACT_PANE_WIDTH_PX = 420;

const HUMAN_FILE_TYPES: Readonly<Record<string, string>> = {
  '.ts': 'TypeScript',
  '.mts': 'TypeScript',
  '.cts': 'TypeScript',
  '.tsx': 'TypeScript JSX',
  '.js': 'JavaScript',
  '.mjs': 'JavaScript',
  '.cjs': 'JavaScript',
  '.jsx': 'JavaScript JSX',
  '.cs': 'C#',
  '.py': 'Python',
  '.rb': 'Ruby',
  '.go': 'Go',
  '.rs': 'Rust',
  '.java': 'Java',
  '.kt': 'Kotlin',
  '.swift': 'Swift',
  '.c': 'C',
  '.h': 'C',
  '.cpp': 'C++',
  '.hpp': 'C++',
  '.php': 'PHP',
  '.sh': 'Shell',
  '.bash': 'Shell',
  '.zsh': 'Shell',
  '.ps1': 'PowerShell',
  '.sql': 'SQL',
  '.css': 'CSS',
  '.scss': 'SCSS',
  '.less': 'Less',
  '.json': 'JSON',
  '.jsonc': 'JSON',
  '.yaml': 'YAML',
  '.yml': 'YAML',
  '.xml': 'XML',
  '.md': 'Markdown',
  '.mdx': 'Markdown',
  '.html': 'HTML',
  '.htm': 'HTML',
  '.svg': 'SVG',
  '.csv': 'CSV',
  '.tsv': 'TSV',
  '.log': 'Log',
  '.txt': 'Plain text',
  '.toml': 'TOML',
  '.ini': 'INI',
  '.cfg': 'Config',
  '.conf': 'Config',
  '.png': 'PNG image',
  '.jpg': 'JPEG image',
  '.jpeg': 'JPEG image',
  '.webp': 'WebP image',
  '.gif': 'GIF image',
};

function fileNameOf(path: string): string {
  return path.replaceAll('\\', '/').split('/').at(-1) ?? path;
}

function humanFileType(file: WorkspaceFileContent): string {
  const lower = file.name.toLowerCase();
  const dot = lower.lastIndexOf('.');
  const ext = dot >= 0 ? lower.slice(dot) : '';
  const mapped = HUMAN_FILE_TYPES[ext];
  if (mapped) {
    return mapped;
  }

  return file.kind === 'image' ? 'Image' : file.kind === 'binary' ? 'Binary' : 'Text';
}

function codeLanguageForFile(file: WorkspaceFileContent): CodeLanguage {
  const lower = file.name.toLowerCase();
  const ext = lower.includes('.') ? lower.slice(lower.lastIndexOf('.')) : '';

  if (ext === '.md' || ext === '.mdx') {
    return 'markdown';
  }

  if (ext === '.json' || ext === '.jsonc') {
    return 'json';
  }

  if (ext === '.yaml' || ext === '.yml') {
    return 'yaml';
  }

  if (ext === '.xml' || ext === '.html' || ext === '.htm' || ext === '.svg') {
    return 'xml';
  }

  if (ext === '.txt' || ext === '.log' || ext === '.csv' || ext === '.tsv') {
    return 'plain';
  }

  if (file.mediaType === 'text/plain') {
    return 'plain';
  }

  return 'code';
}

function isMarkdownFile(file: WorkspaceFileContent): boolean {
  const lower = file.name.toLowerCase();

  return lower.endsWith('.md') || lower.endsWith('.mdx');
}

const highlightedLineDecoration = Decoration.line({
  attributes: {
    'data-highlighted-line': 'true',
    style:
      'background-color: var(--color-surface-selected); box-shadow: inset 2px 0 0 var(--color-action-primary);',
  },
});

function createCodeSetup(line?: number, endLine?: number): (doc: string) => CodeViewSetup {
  return (doc: string) => {
    const extensions = [keymap.of(defaultKeymap)];
    if (line === undefined || line < 1) {
      return { extensions };
    }

    // Use CodeMirror's Text model so CRLF / LF line endings map to exact document offsets.
    const cmDoc = Text.of(doc.split(/\r\n|\r|\n/));
    const clampedStart = Math.min(line, Math.max(1, cmDoc.lines));
    const clampedEnd = Math.min(Math.max(clampedStart, endLine ?? clampedStart), cmDoc.lines);
    const startOffset = cmDoc.line(clampedStart).from;

    const lineHighlightField = EditorView.decorations.of((view) => {
      const builder = new RangeSetBuilder<Decoration>();
      const totalLines = view.state.doc.lines;
      const fromLine = Math.min(clampedStart, totalLines);
      const toLine = Math.min(clampedEnd, totalLines);
      for (let ln = fromLine; ln <= toLine; ln++) {
        const lineInfo = view.state.doc.line(ln);
        builder.add(lineInfo.from, lineInfo.from, highlightedLineDecoration);
      }

      return builder.finish();
    });

    extensions.push(lineHighlightField);

    return {
      extensions,
      scrollTo: EditorView.scrollIntoView(startOffset, { y: 'center' }),
    };
  };
}

function safeMarkdownLink({ children, href }: MarkdownDocumentLinkProps): ReactNode {
  if (!href) {
    return <span>{children}</span>;
  }

  const lower = href.trim().toLowerCase();
  if (
    lower.startsWith('http://') ||
    lower.startsWith('https://') ||
    lower.startsWith('mailto:') ||
    lower.startsWith('#')
  ) {
    return undefined;
  }

  // Block unsafe or relative links inside previewed Markdown documents.
  return <span>{children}</span>;
}

export function WorkspaceFileViewer({
  state,
  requestedPath,
  line,
  endLine,
  column,
  rawUrl,
  onDownload,
  renderLink = safeMarkdownLink,
}: WorkspaceFileViewerProps) {
  const { t, i18n } = useTranslation();
  const markdownLabels = useMarkdownLabels();
  const containerRef = useRef<HTMLDivElement>(null);
  const [paneWidth, setPaneWidth] = useState(0);
  const [wrapLines, setWrapLines] = useState(false);
  const [markdownMode, setMarkdownMode] = useState<'rendered' | 'source'>(
    line !== undefined ? 'source' : 'rendered',
  );
  const [fitImage, setFitImage] = useState(true);
  const [zoomIndex, setZoomIndex] = useState(2); // 100%
  const [imageError, setImageError] = useState(false);
  const [copiedPath, setCopiedPath] = useState(false);
  const [copiedContent, setCopiedContent] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') {
      return;
    }

    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 0;
      setPaneWidth(width);
    });
    observer.observe(el);

    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    setCopiedPath(false);
    setCopiedContent(false);
    setCopyFailed(false);
    setFitImage(true);
    setZoomIndex(2);
    setImageError(false);
    setMarkdownMode(line !== undefined ? 'source' : 'rendered');
  }, [requestedPath, line, rawUrl]);

  const compactPane = paneWidth > 0 && paneWidth < COMPACT_PANE_WIDTH_PX;
  const file = state.status === 'ready' ? state.file : undefined;
  const displayPath = file?.relativePath ?? requestedPath;
  const displayName = file?.name ?? fileNameOf(requestedPath);
  const locationLabel =
    line !== undefined
      ? endLine !== undefined && endLine > line
        ? `:${line}-${endLine}`
        : column !== undefined
          ? `:${line}:${column}`
          : `:${line}`
      : '';

  const isMarkdown = file ? isMarkdownFile(file) : false;
  const hasTextContent = file?.kind === 'text' && file.text !== undefined;
  const showCodeToolbar = hasTextContent && (!isMarkdown || markdownMode === 'source');
  const showImageToolbar = file?.kind === 'image' && !file.tooLarge;

  const frontmatter = useMemo(
    () => (isMarkdown && file?.text ? parseFrontmatter(file.text) : null),
    [isMarkdown, file?.text],
  );
  const renderedMarkdownSource = frontmatter ? frontmatter.body : (file?.text ?? '');

  const codeSetup = useMemo(() => createCodeSetup(line, endLine), [line, endLine]);

  const handleCopyPath = async () => {
    if (await copyText(displayPath)) {
      setCopyFailed(false);
      setCopiedPath(true);
      setTimeout(() => setCopiedPath(false), 1500);
    } else {
      setCopyFailed(true);
      setTimeout(() => setCopyFailed(false), 2500);
    }
  };

  const handleCopyContent = async () => {
    if (file?.text !== undefined) {
      if (await copyText(file.text)) {
        setCopyFailed(false);
        setCopiedContent(true);
        setTimeout(() => setCopiedContent(false), 1500);
      } else {
        setCopyFailed(true);
        setTimeout(() => setCopyFailed(false), 2500);
      }
    }
  };

  return (
    <div
      ref={containerRef}
      className="flex min-h-0 min-w-0 flex-1 flex-col"
      data-workspace-file-viewer=""
      data-pane-compact={compactPane ? 'true' : 'false'}
    >
      {/* Compact, predictable header: filename + path prioritized over icon-only toolbar actions */}
      <div className="flex min-h-14 shrink-0 items-center justify-between gap-3 border-b border-border-subtle px-4 py-2">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <FileCode2 aria-hidden className="size-4 shrink-0 text-content-muted" />
            <Typography as="span" variant="label-md" className="truncate text-content-primary">
              {displayName}
              {locationLabel}
            </Typography>
          </div>
          <Typography
            as="p"
            variant="body-sm"
            className="mt-0.5 truncate text-content-muted"
            title={`${displayPath}${locationLabel}`}
          >
            {displayPath}
          </Typography>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {hasTextContent && isMarkdown ? (
            <IconButton
              size="sm"
              variant="ghost"
              icon={markdownMode === 'rendered' ? Code2 : 'eye'}
              aria-label={
                markdownMode === 'rendered'
                  ? t('workspaceFileViewer.sourceView')
                  : t('workspaceFileViewer.renderedView')
              }
              title={
                markdownMode === 'rendered'
                  ? t('workspaceFileViewer.sourceView')
                  : t('workspaceFileViewer.renderedView')
              }
              onClick={() => setMarkdownMode((m) => (m === 'rendered' ? 'source' : 'rendered'))}
            />
          ) : null}

          {showCodeToolbar && !compactPane ? (
            <IconButton
              size="sm"
              variant={wrapLines ? 'secondary' : 'ghost'}
              icon={WrapText}
              aria-label={t('workspaceFileViewer.wrapLines')}
              aria-pressed={wrapLines}
              title={t('workspaceFileViewer.wrapLines')}
              onClick={() => setWrapLines((w) => !w)}
            />
          ) : null}

          {showImageToolbar ? (
            <>
              <IconButton
                size="sm"
                variant="ghost"
                icon={fitImage ? Maximize2 : Minimize2}
                aria-label={
                  fitImage
                    ? t('workspaceFileViewer.actualSize')
                    : t('workspaceFileViewer.fitToScreen')
                }
                title={
                  fitImage
                    ? t('workspaceFileViewer.actualSize')
                    : t('workspaceFileViewer.fitToScreen')
                }
                onClick={() => setFitImage((f) => !f)}
              />
              {!fitImage && !compactPane ? (
                <>
                  <IconButton
                    size="sm"
                    variant="ghost"
                    icon={ZoomOut}
                    disabled={zoomIndex <= 0}
                    aria-label={t('workspaceFileViewer.zoomOut')}
                    title={t('workspaceFileViewer.zoomOut')}
                    onClick={() => setZoomIndex((i) => Math.max(0, i - 1))}
                  />
                  <IconButton
                    size="sm"
                    variant="ghost"
                    icon={ZoomIn}
                    disabled={zoomIndex >= ZOOM_STEPS.length - 1}
                    aria-label={t('workspaceFileViewer.zoomIn')}
                    title={t('workspaceFileViewer.zoomIn')}
                    onClick={() => setZoomIndex((i) => Math.min(ZOOM_STEPS.length - 1, i + 1))}
                  />
                </>
              ) : null}
            </>
          ) : null}

          {hasTextContent ? (
            <IconButton
              size="sm"
              variant="ghost"
              icon={copiedContent ? Check : Copy}
              aria-label={
                copiedContent
                  ? t('workspaceFileViewer.copied')
                  : t('workspaceFileViewer.copyContent')
              }
              title={
                copiedContent
                  ? t('workspaceFileViewer.copied')
                  : t('workspaceFileViewer.copyContent')
              }
              onClick={() => void handleCopyContent()}
            />
          ) : null}

          {file && onDownload ? (
            <IconButton
              size="sm"
              variant="ghost"
              icon={Download}
              aria-label={t('workspaceFileViewer.download')}
              title={t('workspaceFileViewer.download')}
              onClick={onDownload}
            />
          ) : null}

          <Menu>
            <MenuTrigger asChild>
              <IconButton
                size="sm"
                variant="ghost"
                icon="ellipsis"
                aria-label={t('common.moreActions')}
                title={t('common.moreActions')}
              />
            </MenuTrigger>
            <MenuContent align="end" aria-label={t('common.moreActions')}>
              <MenuItem onSelect={() => void handleCopyPath()}>
                {copiedPath ? t('workspaceFileViewer.copied') : t('workspaceFileViewer.copyPath')}
              </MenuItem>
              {showCodeToolbar && compactPane ? (
                <MenuItem onSelect={() => setWrapLines((w) => !w)}>
                  {t('workspaceFileViewer.wrapLines')}
                </MenuItem>
              ) : null}
              {showImageToolbar && !fitImage && compactPane ? (
                <>
                  <MenuItem
                    disabled={zoomIndex >= ZOOM_STEPS.length - 1}
                    onSelect={() => setZoomIndex((i) => Math.min(ZOOM_STEPS.length - 1, i + 1))}
                  >
                    {t('workspaceFileViewer.zoomIn')}
                  </MenuItem>
                  <MenuItem
                    disabled={zoomIndex <= 0}
                    onSelect={() => setZoomIndex((i) => Math.max(0, i - 1))}
                  >
                    {t('workspaceFileViewer.zoomOut')}
                  </MenuItem>
                </>
              ) : null}
              {file ? (
                <MenuItem disabled>
                  {t('workspaceFileViewer.sizeItem', {
                    size: formatFileSize(file.size, i18n.resolvedLanguage),
                  })}
                </MenuItem>
              ) : null}
            </MenuContent>
          </Menu>
        </div>
      </div>

      {copyFailed ? (
        <div
          role="status"
          className="border-b border-border-default bg-surface-subtle px-4 py-1.5 text-body-xs text-content-muted"
        >
          {t('workspaceFileViewer.copyFailed')}
        </div>
      ) : null}

      {/* Body */}
      {state.status === 'loading' ? (
        <div className="flex flex-1 items-center justify-center p-8">
          <Spinner size="md" label={t('common.loading')} />
        </div>
      ) : state.status === 'error' ? (
        <ScrollArea className="min-h-0 flex-1" scrollMemoryId="file">
          <div
            className="max-w-content-narrow p-6"
            data-workspace-file-error={state.code ?? 'error'}
          >
            <InlineNote tone="attention">
              <span className="grid gap-1">
                <span className="text-label-md font-medium text-content-primary">
                  {state.code === 'WORKSPACE_FILE_NOT_FOUND'
                    ? t('workspaceFileViewer.error.notFoundTitle')
                    : state.code === 'WORKSPACE_UNAVAILABLE'
                      ? t('workspaceFileViewer.error.workspaceUnavailableTitle')
                      : state.code === 'WORKSPACE_FILE_ACCESS_DENIED'
                        ? t('workspaceFileViewer.error.accessDeniedTitle')
                        : state.code === 'WORKSPACE_FILE_TOO_LARGE'
                          ? t('workspaceFileViewer.error.tooLargeTitle')
                          : t('workspaceFileViewer.error.genericTitle')}
                </span>
                <span className="text-body-sm text-content-secondary">
                  {state.code === 'WORKSPACE_FILE_NOT_FOUND'
                    ? t('workspaceFileViewer.error.notFoundBody')
                    : state.code === 'WORKSPACE_UNAVAILABLE'
                      ? t('workspaceFileViewer.error.workspaceUnavailableBody')
                      : state.code === 'WORKSPACE_FILE_ACCESS_DENIED'
                        ? t('workspaceFileViewer.error.accessDeniedBody')
                        : state.message}
                </span>
                {state.onRetry ? (
                  <span className="mt-2">
                    <Button size="sm" variant="secondary" onClick={state.onRetry}>
                      {t('common.retry')}
                    </Button>
                  </span>
                ) : null}
              </span>
            </InlineNote>
          </div>
        </ScrollArea>
      ) : file!.tooLarge || file!.kind === 'binary' ? (
        <ScrollArea className="min-h-0 flex-1" scrollMemoryId="file">
          <div className="grid max-w-content-narrow gap-4 p-6">
            <Typography as="p" variant="body-md" className="text-content-secondary">
              {file!.tooLarge
                ? t('workspaceFileViewer.tooLargePreview')
                : t('workspaceFileViewer.binaryNoPreview')}
            </Typography>
            <DescriptionList aria-label={displayName}>
              <DescriptionList.Item>
                <DescriptionList.Term>{t('workspaceFileViewer.pathLabel')}</DescriptionList.Term>
                <DescriptionList.Detail emphasis="secondary">
                  {file!.relativePath}
                </DescriptionList.Detail>
              </DescriptionList.Item>
              <DescriptionList.Item>
                <DescriptionList.Term>{t('workspaceFileViewer.sizeLabel')}</DescriptionList.Term>
                <DescriptionList.Detail emphasis="secondary">
                  {formatFileSize(file!.size, i18n.resolvedLanguage)}
                </DescriptionList.Detail>
              </DescriptionList.Item>
              <DescriptionList.Item>
                <DescriptionList.Term>{t('workspaceFileViewer.typeLabel')}</DescriptionList.Term>
                <DescriptionList.Detail emphasis="secondary">
                  {humanFileType(file!)}
                </DescriptionList.Detail>
              </DescriptionList.Item>
            </DescriptionList>
            {onDownload ? (
              <div>
                <Button size="sm" variant="secondary" onClick={onDownload}>
                  <Download className="size-3.5" />
                  <span>{t('workspaceFileViewer.download')}</span>
                </Button>
              </div>
            ) : null}
          </div>
        </ScrollArea>
      ) : file!.kind === 'image' ? (
        imageError ? (
          <ScrollArea className="min-h-0 flex-1" scrollMemoryId="file">
            <div className="max-w-content-narrow p-6" data-workspace-file-error="IMAGE_LOAD_FAILED">
              <InlineNote tone="attention">
                <span className="grid gap-1">
                  <span className="text-label-md font-medium text-content-primary">
                    {t('workspaceFileViewer.error.imageLoadFailedTitle')}
                  </span>
                  <span className="text-body-sm text-content-secondary">
                    {t('workspaceFileViewer.error.imageLoadFailedBody')}
                  </span>
                </span>
              </InlineNote>
            </div>
          </ScrollArea>
        ) : fitImage ? (
          <div className="flex min-h-0 flex-1 items-start justify-start overflow-hidden p-6">
            <img
              src={rawUrl}
              alt={file!.name}
              onError={() => setImageError(true)}
              className="max-h-full max-w-full rounded-control object-contain"
            />
          </div>
        ) : (
          <ScrollArea
            direction="both"
            className="min-h-0 flex-1"
            contentClassName="p-6"
            scrollMemoryId="file"
          >
            <img
              src={rawUrl}
              alt={file!.name}
              onError={() => setImageError(true)}
              style={{
                transform: `scale(${ZOOM_STEPS[zoomIndex] ?? 1})`,
                transformOrigin: 'top left',
              }}
              className="max-w-none rounded-control"
            />
          </ScrollArea>
        )
      ) : isMarkdown && markdownMode === 'rendered' ? (
        <ScrollArea className="min-h-0 flex-1" scrollMemoryId="file">
          <div className="max-w-content-standard p-6">
            {frontmatter ? (
              <DocumentProperties properties={frontmatter.properties} anchored={false} />
            ) : null}
            <MarkdownDocument
              source={renderedMarkdownSource}
              labels={markdownLabels}
              renderLink={renderLink}
              renderImage={noImage}
            />
          </div>
        </ScrollArea>
      ) : (
        <ScrollArea
          // Opened at a line, the code reveals that line itself on every mount (`codeSetup`), so
          // the workspace does not restore it as well.
          scrollMemoryId={line === undefined ? 'file' : false}
          className={cn('min-h-0 min-w-0 flex-1 overflow-hidden', codeSurfaceClassName)}
          direction={wrapLines ? 'vertical' : 'both'}
          startEdge="hidden"
          indicatorColor="var(--color-canvas)"
          style={{ '--scroll-edge-size': '3rem' } as CSSProperties}
          tabIndex={-1}
        >
          <CodeView
            key={`${file!.relativePath}:${line ?? ''}:${endLine ?? ''}`}
            value={file!.text ?? ''}
            language={codeLanguageForFile(file!)}
            label={file!.name}
            readOnly
            wrapLines={wrapLines}
            activeLine={false}
            lineNumbers
            scrolling="container"
            setup={codeSetup}
          />
        </ScrollArea>
      )}
    </div>
  );
}
