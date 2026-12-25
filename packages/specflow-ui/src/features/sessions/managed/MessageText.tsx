import {
  createContext,
  forwardRef,
  useCallback,
  useContext,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  Icon,
  Link,
  MarkdownDocument,
  Spinner,
  type MarkdownDocumentImageProps,
  type MarkdownDocumentLinkProps,
} from '@nevo/ui';
import { utf8Bytes, type ContentRef, type TextPreview } from '@nevo/specflow-contracts/sessions';
import { useMarkdownLabels } from '../../../i18n/useMarkdownLabels';
import type { ManagedSessionsApi } from './api';
import { copyText } from '../../../shared/clipboard/copyText';
import { iconLinkClassName, IconLinkContent } from '../../../shared/controls/IconLink';
import { productIcons } from '../../../shared/product-icons';
import {
  classifyMarkdownHref,
  linkifyWorkspaceFileReferences,
  type WorkspaceFileReference,
} from './workspaceFiles/fileReferences';

/** Imperative handle exposed by {@link ReadableText}: the one owner of the message's fully
 * resolved text (initial preview plus every auto-stitched page), for actions that need the whole
 * authored message rather than just the capped initial preview — e.g. the Copy message action in
 * `ManagedSession`'s `EntryRow` (full-session.md "Conversation"). */
export interface ReadableTextHandle {
  /** Writes the full resolved text to the clipboard. Resolves to whether it succeeded; resolves to
   * `false`, writing nothing, while the text is still loading or after its load failed, so a
   * partial message is never copied as if it were whole. */
  copy: () => Promise<boolean>;
}

/** Whether the Markdown being rendered is already inside a link. */
const InsideLink = createContext(false);

function ExternalLink({ children, href, title }: MarkdownDocumentLinkProps) {
  return (
    <Link href={href} rel="noreferrer noopener" target="_blank" title={title}>
      <InsideLink.Provider value>{children}</InsideLink.Provider>
    </Link>
  );
}

/** An image at a foreign address: the owner opens it; showing the message never requests it. */
function ForeignImageLink({ alt, src, title }: MarkdownDocumentImageProps) {
  const insideLink = useContext(InsideLink);
  const name = (
    <>
      {/* The no-break space keeps the icon on the line of the first word. */}
      <span className="whitespace-nowrap">
        <Icon name="image" size="sm" className="inline align-[-2px]" />
        {'\u00a0'}
      </span>
      {alt && alt.length > 0 ? alt : src}
    </>
  );

  return insideLink ? (
    name
  ) : (
    <ExternalLink href={src} title={title}>
      {name}
    </ExternalLink>
  );
}

const isForeignAddress = (src: string) => /^(?:https?:|\/\/)/i.test(src);

/** The shown text of a message as revisions of its content arrive. */
interface TextIdentity {
  readonly sessionId: string;
  readonly value: TextPreview;
  /** A new one starts the text over. */
  readonly generation: number;
}

/**
 * Whether `next` is the same content, only longer: content is append-only, so what is already
 * shown stays (with a drawn diagram and its zoom) and only the rest is read.
 */
function continuesText(previous: TextIdentity, sessionId: string, next: TextPreview): boolean {
  const { value } = previous;
  if (sessionId !== previous.sessionId || next.content?.contentId !== value.content?.contentId) {
    return false;
  }

  return (
    next.content === undefined ||
    (next.content.byteLength >= value.content!.byteLength &&
      (value.complete ? next.text.startsWith(value.text) : next.text === value.text))
  );
}

export const ReadableText = forwardRef<
  ReadableTextHandle,
  {
    api: ManagedSessionsApi;
    sessionId: string;
    value: TextPreview;
    /** Session Chat V10: the agent's final answer is borderless-first Markdown, not plain text. */
    markdown?: boolean;
    /** Draws the Mermaid diagrams of the Markdown, each once its fence is closed. */
    diagrams?: boolean;
    /** Renders the resolved text itself (the agent's brief, read as labelled parts). */
    render?: (text: string) => ReactNode;
    /**
     * Called synchronously, in the same commit as every text growth (initial render plus each
     * auto-stitched page below), right after the DOM has grown but before the browser paints.
     * `ManagedSession.tsx` uses this to correct the floating composer overlay against this exact
     * mutation instead of waiting for a `ResizeObserver` to notice it: a `ResizeObserver`
     * notification is a separate, best-effort browser scheduling step (one per rendered frame),
     * not guaranteed to land inside the same task as this specific DOM write, which can leave a page
     * landing without its correction having caught up yet. A direct call from this component's own layout effect has no such gap: it is
     * part of the very React commit that grew the text.
     */
    onGrow?: () => void;
    /** Opens a recognized workspace file reference when clicked by the user. */
    onOpenWorkspaceFile?: (reference: WorkspaceFileReference) => void;
  }
>(function ReadableText(
  {
    api,
    sessionId,
    value,
    markdown = false,
    diagrams = false,
    render,
    onGrow,
    onOpenWorkspaceFile,
  },
  ref,
) {
  const [identity, setIdentity] = useState<TextIdentity>({ sessionId, value, generation: 0 });
  let generation = identity.generation;
  if (sessionId !== identity.sessionId || value !== identity.value) {
    generation += continuesText(identity, sessionId, value) ? 0 : 1;
    setIdentity({ sessionId, value, generation });
  }

  return (
    <ContentText
      key={generation}
      ref={ref}
      api={api}
      sessionId={sessionId}
      value={value}
      markdown={markdown}
      diagrams={diagrams}
      render={render}
      onGrow={onGrow}
      onOpenWorkspaceFile={onOpenWorkspaceFile}
    />
  );
});

/**
 * A `TextPreview` with `complete: false` is a transport limit (the initial preview is capped,
 * per the real API, to a couple of KiB), not something to surface to the user: it is not the
 * agent choosing to paginate its answer. So this stitches every remaining page into one
 * continuous string and renders the full answer as a single block — no "previous/next/read
 * more" controls. Fetching is sequential (each page's `nextOffset` drives the next request,
 * per the ContentPage contract) and progressive: each page is appended to the rendered text as
 * it arrives, so a long answer grows in place instead of leaving the user looking at nothing
 * while every page loads.
 */
const ContentText = forwardRef<
  ReadableTextHandle,
  {
    api: ManagedSessionsApi;
    sessionId: string;
    value: TextPreview;
    markdown: boolean;
    diagrams: boolean;
    render?: ((text: string) => ReactNode) | undefined;
    onGrow?: (() => void) | undefined;
    onOpenWorkspaceFile?: ((reference: WorkspaceFileReference) => void) | undefined;
  }
>(function ContentText(
  { api, sessionId, value, markdown, diagrams, render, onGrow, onOpenWorkspaceFile },
  ref,
) {
  const { t } = useTranslation();
  const markdownLabels = useMarkdownLabels();
  // Text fetched beyond the initial preview, appended page by page as the auto-fetch progresses.
  const [rest, setRest] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  // The revision whose every remaining page has been stitched in.
  const [loadedRevision, setLoadedRevision] = useState<string>();
  const lifetime = useRef<AbortController | undefined>(undefined);
  // The offset the fetch sequence last attempted; a retry resumes there instead of from scratch.
  // Content offsets are UTF-8 byte offsets from the start of the full content and the preview is
  // its byte prefix, so the first request continues exactly where the preview ends.
  const resumeFrom = useRef(utf8Bytes(value.text));

  async function fetchRest(ref: ContentRef) {
    const controller = lifetime.current;
    if (!controller || controller.signal.aborted) {
      return;
    }

    setBusy(true);
    setFailed(false);
    try {
      let offset: number | undefined = resumeFrom.current;
      while (offset !== undefined) {
        const result = await api.content(sessionId, ref, offset, controller.signal);
        if (controller.signal.aborted) {
          return;
        }

        // Validate the whole page before any state change: a rejected page never reaches the shown
        // text, and `resumeFrom` still points at the last valid offset for Retry.
        if (
          result.contentId !== ref.contentId ||
          result.revision !== ref.revision ||
          result.offset !== offset
        ) {
          throw new Error('Content page does not belong to the requested offset');
        }

        if (result.nextOffset !== undefined && result.nextOffset <= offset) {
          // A cursor that does not advance would loop forever (or re-append the same page).
          throw new Error('Content cursor did not advance');
        }

        setRest((text) => text + result.text);
        // Only a page that was accepted moves the resume point forward; past the last page it is the
        // end of the text, where a longer revision reads on.
        resumeFrom.current = result.nextOffset ?? offset + utf8Bytes(result.text);
        offset = result.nextOffset;
      }

      setLoadedRevision(ref.revision);
    } catch {
      if (!controller.signal.aborted) {
        setFailed(true);
      }
    } finally {
      if (!controller.signal.aborted) {
        setBusy(false);
      }
    }
  }

  const revision = value.content?.revision;
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    if (!value.complete && value.content) {
      // A longer revision is read on from the text already shown.
      resumeFrom.current = Math.max(resumeFrom.current, utf8Bytes(value.text));
      void fetchRest(value.content);
    }

    return () => controller.abort();
    // One automatic fetch sequence per revision; `ReadableText` remounts this component (via its
    // `key`) for any other content, so there is nothing else to react to.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revision]);

  const text = value.text + rest;
  const complete = value.complete || (revision !== undefined && loadedRevision === revision);
  // Runs in the same commit as every `text` growth (see `onGrow`'s own doc comment above) —
  // `useLayoutEffect`, not `useEffect`, specifically so this fires before the browser paints the
  // newly grown text, not merely sometime after.
  useLayoutEffect(() => {
    onGrow?.();
    // `onGrow` itself is intentionally not a dependency: `ManagedSession.tsx` passes a stable
    // `useCallback`, and this must re-run on every `text` growth regardless of whether that
    // specific render also happened to receive a new (but equal-behavior) callback instance.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);
  // The Copy message action (full-session.md "Conversation") acts on this exact resolved text —
  // the whole stitched text — not the capped initial preview alone — and only once it is complete.
  useImperativeHandle(
    ref,
    () => ({
      copy: async () => complete && copyText(text),
    }),
    [text, complete],
  );

  const onOpenWorkspaceFileRef = useRef(onOpenWorkspaceFile);
  onOpenWorkspaceFileRef.current = onOpenWorkspaceFile;

  const markdownSource = useMemo(
    () => (markdown && onOpenWorkspaceFile ? linkifyWorkspaceFileReferences(text) : text),
    [markdown, onOpenWorkspaceFile, text],
  );

  const renderLink = useCallback(({ children, href, title }: MarkdownDocumentLinkProps) => {
    const classified = classifyMarkdownHref(href);
    if (!onOpenWorkspaceFileRef.current || classified.kind === 'external') {
      return (
        <ExternalLink href={href} title={title}>
          {children}
        </ExternalLink>
      );
    }

    if (classified.kind === 'blocked') {
      return <span>{children}</span>;
    }

    const { reference } = classified;
    const lineSuffix =
      reference.line !== undefined
        ? reference.endLine !== undefined && reference.endLine > reference.line
          ? `:${reference.line}-${reference.endLine}`
          : `:${reference.line}`
        : '';

    return (
      <button
        type="button"
        data-workspace-file-ref={reference.path}
        title={title ?? `${reference.path}${lineSuffix}`}
        onClick={() => onOpenWorkspaceFileRef.current?.(reference)}
        className={iconLinkClassName}
      >
        <IconLinkContent icon={productIcons.document.item}>
          <InsideLink.Provider value>{children}</InsideLink.Provider>
        </IconLinkContent>
      </button>
    );
  }, []);

  const renderImage = useCallback(({ alt, src, title }: MarkdownDocumentImageProps) => {
    if (!src) {
      return alt ? <span>{alt}</span> : null;
    }

    if (isForeignAddress(src)) {
      return <ForeignImageLink alt={alt} src={src} title={title} />;
    }

    const classified = classifyMarkdownHref(src);
    if (!onOpenWorkspaceFileRef.current || classified.kind === 'external') {
      return <img alt={alt ?? ''} className="my-3 h-auto max-w-full" src={src} title={title} />;
    }

    if (classified.kind === 'blocked') {
      return alt ? <span>{alt}</span> : null;
    }

    const { reference } = classified;

    return (
      <button
        type="button"
        data-workspace-file-ref={reference.path}
        title={title ?? reference.path}
        onClick={() => onOpenWorkspaceFileRef.current?.(reference)}
        className={iconLinkClassName}
      >
        <IconLinkContent icon={productIcons.document.item}>
          {alt && alt.length > 0 ? alt : reference.path}
        </IconLinkContent>
      </button>
    );
  }, []);

  return (
    <div className="grid min-w-0 gap-2">
      {render ? (
        render(text)
      ) : markdown ? (
        <MarkdownDocument
          source={markdownSource}
          labels={markdownLabels}
          headingOffset={1}
          diagrams={diagrams && 'closed'}
          sourceLines
          renderLink={renderLink}
          renderImage={renderImage}
        />
      ) : (
        // `wrap-anywhere`, not `break-words`: a long unbroken token (a JSON blob or a path in an
        // agent brief) must not set the message's minimum width, or it widens the conversation
        // past a phone's viewport.
        <p className="whitespace-pre-wrap wrap-anywhere text-body-md">{text}</p>
      )}
      {(busy || failed) && (
        <span className="flex flex-wrap items-center gap-2">
          {busy && <Spinner size="sm" label={t('common.loading')} />}
          {failed && (
            <>
              <span role="alert" className="text-body-sm text-content-muted">
                {t('managedSession.failed')}
              </span>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  if (value.content) {
                    void fetchRest(value.content);
                  }
                }}
              >
                {t('common.retry')}
              </Button>
            </>
          )}
        </span>
      )}
    </div>
  );
});
