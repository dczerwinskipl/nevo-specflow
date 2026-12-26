import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  IconButton,
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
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
import { useHtmlActions } from './html/htmlActions';
import { InlineHtml } from './html/InlineHtml';
import { useArtifactPreview } from './html/previewContext';
import { useArtifactVersion, useLatestVersion } from './sessionArtifacts';
import { menuOverArtifactClassName } from './VersionLine';

/** Which version this is, once there are two; from an older one, the way to the newest. */
function VersionFact({ shown, latest }: { shown: ShownArtifact; latest: number }) {
  const { t } = useTranslation();
  const open = useOpenArtifact();
  const preview = useArtifactPreview();
  const showLatest = async () => {
    const newest = { ...shown, version: latest };
    if (((await preview?.reveal(newest)) ?? 'missing') === 'missing') {
      open.artifact(newest);
    }
  };

  return (
    <p className="flex shrink-0 flex-wrap items-center gap-x-1.5 text-body-sm text-content-muted">
      <span>{t('managedSession.artifacts.version', { version: shown.version })}</span>
      {shown.version < latest && (
        <>
          <span aria-hidden="true">·</span>
          <TextAction className="text-body-sm" onClick={() => void showLatest()}>
            {t('managedSession.artifacts.showVersion', { version: latest })}
          </TextAction>
        </>
      )}
    </p>
  );
}

/** A link like the ones to files in an answer: the name of what opens, with its icon. */
function OpenLink({
  shown,
  type,
  label,
  onOpen,
}: {
  shown: ShownArtifact;
  type: ArtifactType;
  label: string;
  onOpen: () => void;
}) {
  return (
    <TooltipProvider delayDuration={400}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label={label}
            className={cn(iconLinkClassName, hitAreaBlockClassName, 'min-w-0 text-body-sm')}
            onClick={onOpen}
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
 * What can be done with an HTML proposal, in the order of its panel: the full preview, then the rest.
 * On touch each is a target of its own, never over the content.
 */
function HtmlControls({ shown, beside }: { shown: ShownArtifact; beside: boolean }) {
  const { t } = useTranslation();
  const preview = useArtifactPreview();
  const actions = useHtmlActions(shown);
  const size = 'shrink-0 pointer-coarse:size-11';

  return (
    <span className="flex shrink-0 items-center gap-1 pointer-coarse:gap-0">
      {beside && (
        <TooltipProvider delayDuration={400}>
          <Tooltip>
            <TooltipTrigger asChild>
              <IconButton
                aria-label={t('managedSession.artifacts.openPreviewNamed', { title: shown.title })}
                className={size}
                icon="fullscreen"
                size="xs"
                variant="ghost"
                onClick={() => preview?.open(shown)}
              />
            </TooltipTrigger>
            <TooltipContent>{t('managedSession.artifacts.openPreview')}</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      )}
      <Menu>
        <MenuTrigger asChild>
          <IconButton
            aria-label={t('managedSession.artifacts.moreActionsNamed', { title: shown.title })}
            className={size}
            icon="ellipsis"
            size="xs"
            variant="ghost"
          />
        </MenuTrigger>
        <MenuContent align="start" aria-label={shown.title} className={menuOverArtifactClassName}>
          {actions.map(({ id, label, icon, run }) => (
            <MenuItem key={id} leadingIcon={icon} onSelect={run}>
              {label}
            </MenuItem>
          ))}
        </MenuContent>
      </Menu>
    </span>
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
  const { t } = useTranslation();
  const { data } = useArtifactVersion(artifactId, version);
  // An image and a proposal get their height after the read.
  const [drawn, setDrawn] = useState(false);
  const onShown = () => setDrawn(true);
  const latest = useLatestVersion(artifactId, data?.versions[0]?.version ?? version);
  const open = useOpenArtifact();
  const preview = useArtifactPreview();
  // Beside the conversation there is no panel on a phone.
  const { supportsSplit } = useWorkspaceCapabilities();
  const type = data?.artifact.type;
  const html = type === 'html';
  const ready = !!data && ((type !== 'image' && !html) || drawn);
  const shown = { artifactId, version, title: data?.artifact.title ?? title };

  const row = (toggle?: ReactNode) =>
    ready &&
    (supportsSplit || html || latest > 1) && (
      <div
        className={cn('mt-1.5 flex items-center gap-x-2', html && 'flex-wrap pointer-coarse:mt-0')}
        data-artifact-row=""
      >
        {(supportsSplit || html) && (
          <OpenLink
            shown={shown}
            type={data.artifact.type}
            label={t(
              `managedSession.artifacts.${supportsSplit ? 'openBesideNamed' : 'openPreviewNamed'}`,
              { title: shown.title },
            )}
            onOpen={() => (supportsSplit ? open.artifact(shown) : preview?.open(shown))}
          />
        )}
        {html && <HtmlControls shown={shown} beside={supportsSplit} />}
        {latest > 1 && <VersionFact shown={shown} latest={latest} />}
        {toggle}
      </div>
    );

  return (
    <div
      data-artifact-block={artifactAddress(artifactId, version)}
      // "Show version N" of an older answer brings the reader here.
      tabIndex={-1}
      role="group"
      aria-label={title}
      aria-busy={!ready}
      // Between the header and the Composer, which lies over the end of the conversation.
      className="scroll-mt-4 scroll-mb-(--session-composer-height) rounded-control-inline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-focus-ring"
    >
      {html ? (
        <InlineHtml shown={shown} onSettled={onShown}>
          {row}
        </InlineHtml>
      ) : (
        <>
          <ArtifactContent
            artifactId={artifactId}
            version={version}
            title={title}
            // One look at a tall screenshot; it opens whole beside the conversation.
            imageClassName="max-h-[70svh]"
            onShown={onShown}
          />
          {row()}
        </>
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
