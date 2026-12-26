import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  MarkdownDocument,
  Spinner,
  cn,
  type MarkdownDocumentImageProps,
  type MarkdownDocumentLinkProps,
} from '@nevo/ui';
import type { SessionArtifactVersionRead } from '@nevo/specflow-contracts/sessions';
import { useMarkdownLabels } from '../../../../i18n/useMarkdownLabels';
import { ExternalLink, MessageImage, isForeignAddress } from '../messageLinks';
import { classifyMarkdownHref } from '../workspaceFiles/fileReferences';
import { ReadFailed } from './ReadFailed';
import { isArtifactUnavailable, useArtifactVersion, useSessionArtifacts } from './sessionArtifacts';

const quietLine = 'text-body-sm text-content-muted';

/** Said only when the wait is noticeable. */
export function ArtifactLoading() {
  const { t } = useTranslation();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 300);

    return () => clearTimeout(timer);
  }, []);

  return slow ? (
    <span className={cn('flex items-center gap-2', quietLine)}>
      <Spinner size="sm" />
      {t('managedSession.artifacts.loading')}
    </span>
  ) : null;
}

/** In place of an artifact that is missing or not allowed: which of the two is not said. */
export function ArtifactUnavailable({ title }: { title: string | undefined }) {
  const { t } = useTranslation();

  return (
    <p className="text-body-lg text-content-muted">
      {title
        ? t('managedSession.artifacts.unavailable', { title })
        : t('managedSession.artifacts.unavailableUntitled')}
    </p>
  );
}

function ArtifactImage({
  src,
  title,
  className,
  onShown,
}: {
  src: string;
  title: string;
  className?: string | undefined;
  onShown?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const [state, setState] = useState<'loading' | 'shown' | 'failed' | 'retrying'>('loading');

  return (
    <>
      {state === 'loading' && <ArtifactLoading />}
      {(state === 'failed' || state === 'retrying') && (
        <ReadFailed
          text={t('managedSession.artifacts.failed', { title })}
          retrying={state === 'retrying'}
          onRetry={() => setState('retrying')}
        />
      )}
      {/* A new element asks for the image again. */}
      {state !== 'failed' && (
        <img
          alt={title}
          className={cn('h-auto w-auto max-w-full', className, state !== 'shown' && 'hidden')}
          src={src}
          onLoad={() => {
            setState('shown');
            onShown?.();
          }}
          onError={() => setState('failed')}
        />
      )}
    </>
  );
}

/** An artifact is read without the checkout it was written in: only links that leave it work. */
function ArtifactLink(link: MarkdownDocumentLinkProps) {
  return classifyMarkdownHref(link.href).kind === 'external' ? (
    <ExternalLink {...link} />
  ) : (
    <span>{link.children}</span>
  );
}

function ArtifactMarkdownImage(image: MarkdownDocumentImageProps) {
  return image.src && isForeignAddress(image.src) ? (
    <MessageImage {...image} />
  ) : (
    <span>{image.alt}</span>
  );
}

const renderLink = (link: MarkdownDocumentLinkProps) => <ArtifactLink {...link} />;
const renderImage = (image: MarkdownDocumentImageProps) => <ArtifactMarkdownImage {...image} />;

/** The diagram as Markdown, in a fence longer than any run of backticks inside it. */
function diagramMarkdown(text: string): string {
  const runs = text.match(/`+/g) ?? [];
  const fence = '`'.repeat(Math.max(3, ...runs.map((run) => run.length + 1)));

  return `${fence}mermaid\n${text}\n${fence}`;
}

function ArtifactText({ read }: { read: SessionArtifactVersionRead }) {
  const labels = useMarkdownLabels();
  const text = read.text ?? '';

  return (
    <MarkdownDocument
      source={read.artifact.type === 'mermaid' ? diagramMarkdown(text) : text}
      labels={labels}
      headingOffset={1}
      diagrams="message"
      renderLink={renderLink}
      renderImage={renderImage}
    />
  );
}

/** One version of an artifact, the same in an answer and beside the conversation. */
export function ArtifactContent({
  artifactId,
  version,
  title,
  imageClassName,
  onShown,
}: {
  artifactId: string;
  version: number;
  /** The name to say while the artifact itself is not read. */
  title: string;
  imageClassName?: string;
  /** An image has its height. */
  onShown?: () => void;
}) {
  const { t } = useTranslation();
  const artifacts = useSessionArtifacts();
  const { data, error, errorUpdateCount, isFetching, refetch } = useArtifactVersion(
    artifactId,
    version,
  );
  if (!artifacts || isArtifactUnavailable(error)) {
    return <ArtifactUnavailable title={title} />;
  }

  if (data?.artifact.type === 'image') {
    return (
      <ArtifactImage
        src={artifacts.api.contentUrl(artifacts.sessionId, artifactId, version)}
        title={data.artifact.title}
        className={imageClassName}
        onShown={onShown}
      />
    );
  }

  if (data) {
    return <ArtifactText read={data} />;
  }

  return errorUpdateCount > 0 ? (
    <ReadFailed
      text={
        title
          ? t('managedSession.artifacts.failed', { title })
          : t('managedSession.artifacts.failedUntitled')
      }
      retrying={isFetching}
      onRetry={() => void refetch()}
    />
  ) : (
    <ArtifactLoading />
  );
}
