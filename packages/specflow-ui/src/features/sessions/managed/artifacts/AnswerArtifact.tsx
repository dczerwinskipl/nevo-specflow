import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Icon,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  cn,
  hitAreaBlockClassName,
  useWorkspaceCapabilities,
  type MarkdownDocumentEmbeds,
} from '@nevo/ui';
import { artifactAddress, parseArtifactAddress } from '@nevo/specflow-contracts/sessions';
import { TextAction } from '../../../../shared/actions/TextAction';
import { ArtifactContent, ArtifactUnavailable } from './ArtifactContent';
import type { ShownArtifact } from './artifactsPanel';
import { useOpenArtifact } from './artifactsStack';
import { useArtifactVersion, useLatestVersion } from './sessionArtifacts';

/** The answer that shows a version, where it is rendered now. */
const blockOf = (address: string) =>
  document.querySelector<HTMLElement>(`[data-artifact-block="${CSS.escape(address)}"]`);

/** Whether all of it fits between what covers the conversation at the top and the Composer. */
function fitsFreeArea(block: HTMLElement) {
  const scroller = block.closest<HTMLElement>('[data-session-scroller]');
  if (!scroller) {
    return true;
  }

  const { scrollMarginTop, scrollMarginBottom } = getComputedStyle(block);
  const covered = [getComputedStyle(scroller).scrollPaddingTop, scrollMarginTop, scrollMarginBottom]
    // `auto` covers nothing.
    .map((length) => parseFloat(length) || 0)
    .reduce((sum, length) => sum + length);

  return block.offsetHeight <= scroller.clientHeight - covered;
}

/** Which version this is, once there are two; from an older one, the way to the newest. */
function VersionFact({ shown, latest }: { shown: ShownArtifact; latest: number }) {
  const { t } = useTranslation();
  const open = useOpenArtifact();
  const showLatest = () => {
    const block = blockOf(artifactAddress(shown.artifactId, latest));
    if (block) {
      block.scrollIntoView({
        block: fitsFreeArea(block) ? 'center' : 'start',
        behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      });
      block.focus({ preventScroll: true });
    } else {
      open.artifact({ ...shown, version: latest });
    }
  };

  return (
    <p className="flex shrink-0 flex-wrap items-center gap-x-1.5 text-body-sm text-content-muted">
      <span>{t('managedSession.artifacts.version', { version: shown.version })}</span>
      {shown.version < latest && (
        <>
          <span aria-hidden="true">·</span>
          <TextAction className="text-body-sm" onClick={showLatest}>
            {t('managedSession.artifacts.showVersion', { version: latest })}
          </TextAction>
        </>
      )}
    </p>
  );
}

/** The name says what opens, also under a text, which has no look of its own. */
function OpenBeside({ shown }: { shown: ShownArtifact }) {
  const { t } = useTranslation();
  const open = useOpenArtifact();
  const label = t('managedSession.artifacts.openBesideNamed', { title: shown.title });

  return (
    <TooltipProvider delayDuration={400}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label={label}
            // As high as Copy under the answer, with its icon on the same line down.
            className={cn(
              hitAreaBlockClassName,
              'flex h-control-height-inline min-w-0 cursor-pointer items-center gap-1.5 rounded-control-inline px-[5px] text-body-sm text-content-muted hover:bg-surface-hover hover:text-content-primary focus-visible:outline-2 focus-visible:outline-focus-ring',
            )}
            onClick={() => open.artifact(shown)}
          >
            <Icon name="panel-right" size="sm" aria-hidden="true" className="shrink-0" />
            <span className="truncate">{shown.title}</span>
          </button>
        </TooltipTrigger>
        {/* The whole name: the button may cut it. */}
        <TooltipContent className="[overflow-wrap:anywhere]">{label}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/**
 * An artifact as a part of the answer: nothing around it, and what the application adds in one
 * quiet row under it.
 */
function AnswerArtifact({
  artifactId,
  version,
  title,
}: {
  artifactId: string;
  version: number;
  title: string;
}) {
  const { data } = useArtifactVersion(artifactId, version);
  const [imageShown, setImageShown] = useState(false);
  const latest = useLatestVersion(artifactId, data?.versions[0]?.version ?? version);
  // Beside the conversation there is no panel on a phone.
  const { supportsSplit } = useWorkspaceCapabilities();
  const ready = data && (data.artifact.type !== 'image' || imageShown);

  return (
    <div
      data-artifact-block={artifactAddress(artifactId, version)}
      // "Show version N" of an older answer brings the reader here.
      tabIndex={-1}
      role="group"
      aria-label={title}
      // Between the header and the Composer, which lies over the end of the conversation.
      className="scroll-mt-4 scroll-mb-(--session-composer-height) rounded-control-inline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-focus-ring"
    >
      <ArtifactContent
        artifactId={artifactId}
        version={version}
        title={title}
        // One look at a tall screenshot; it opens whole beside the conversation.
        imageClassName="max-h-[70svh]"
        onShown={() => setImageShown(true)}
      />
      {ready && (supportsSplit || latest > 1) && (
        <div className="mt-1.5 flex items-center gap-x-2" data-artifact-row="">
          {supportsSplit && (
            <OpenBeside shown={{ artifactId, version, title: data.artifact.title }} />
          )}
          {latest > 1 && (
            <VersionFact
              shown={{ artifactId, version, title: data.artifact.title }}
              latest={latest}
            />
          )}
        </div>
      )}
    </div>
  );
}

/** The artifacts an agent's answer shows (`![Title](artifact:<id>@<version>)` on its own line). */
export const artifactEmbeds: MarkdownDocumentEmbeds = {
  owns: (src) => src.startsWith('artifact:'),
  render: ({ alt, src }) => {
    const address = parseArtifactAddress(src ?? '');

    return address ? (
      <AnswerArtifact key={src} {...address} title={alt ?? ''} />
    ) : (
      <ArtifactUnavailable title={alt} />
    );
  },
};
