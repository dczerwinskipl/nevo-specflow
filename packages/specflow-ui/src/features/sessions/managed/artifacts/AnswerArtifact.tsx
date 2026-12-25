import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  cn,
  hitAreaBlockClassName,
  useWorkspaceCapabilities,
  type MarkdownDocumentEmbeds,
} from '@nevo/ui';
import {
  artifactAddress,
  parseArtifactAddress,
  type ArtifactType,
} from '@nevo/specflow-contracts/sessions';
import { IconLinkContent, iconLinkClassName } from '../../../../shared/controls/IconLink';
import { TextAction } from '../../../../shared/actions/TextAction';
import { ArtifactContent, ArtifactUnavailable } from './ArtifactContent';
import { artifactIcon } from './artifactIcon';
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
      // At once, as to the latest message: a smooth scroll keeps its first target, and closing the
      // panel meanwhile lays the text out again, so the version would stop under the header.
      block.scrollIntoView({ block: fitsFreeArea(block) ? 'center' : 'start' });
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

/** A link like the ones to files in an answer: the name of what opens, with its icon. */
function OpenBeside({ shown, type }: { shown: ShownArtifact; type: ArtifactType }) {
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
            className={cn(iconLinkClassName, hitAreaBlockClassName, 'min-w-0 text-body-sm')}
            onClick={() => open.artifact(shown)}
          >
            <IconLinkContent icon={artifactIcon(type)}>{shown.title}</IconLinkContent>
          </button>
        </TooltipTrigger>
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
            <OpenBeside
              shown={{ artifactId, version, title: data.artifact.title }}
              type={data.artifact.type}
            />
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
