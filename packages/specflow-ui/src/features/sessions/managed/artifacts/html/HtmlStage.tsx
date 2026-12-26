import { useEffect, useState } from 'react';
import { cn, useTheme } from '@nevo/ui';
import type { ArtifactFrameTheme } from '@nevo/specflow-contracts/sessions';
import { AnswerControl } from '../answer/AnswerControl';
import type { ShownArtifact } from '../artifactsPanel';
import { ArtifactFrame, FrameProblemNote, type FrameProblem } from './ArtifactFrame';

/** The window the content is shown in: all of the free space, a phone in it, or a computer's. */
export type StageWidth = 'free' | 'phone' | 'desktop';

const PHONE_WIDTH = 390;
const DESKTOP_WIDTH = 1280;
/** As the full screen of a diagram: 14 px text opens no smaller than 10 px. */
const DESKTOP_SCALE = 10 / 14;

/**
 * An HTML version that fills its place and scrolls inside. Where a computer's window has no room,
 * on a phone, it stands at a readable scale from its top left corner and is as tall as its page: only
 * the stage scrolls, so one finger moves it both ways and a tap still works in it.
 */
export function HtmlStage({
  shown,
  width = 'free',
  theme,
  onEscape,
  onAnswered,
}: {
  shown: ShownArtifact;
  width?: StageWidth;
  /** Of the content only; the application's without it. */
  theme?: ArtifactFrameTheme | undefined;
  onEscape?: () => void;
  /** The person sent what they chose here; without it the stage takes no answers. */
  onAnswered?: (() => void) | undefined;
}) {
  const { resolvedTheme } = useTheme();
  const [stage, setStage] = useState<HTMLDivElement | null>(null);
  const [stageHeight, setStageHeight] = useState(0);
  const [pageHeight, setPageHeight] = useState(0);
  const [problem, setProblem] = useState<FrameProblem>();
  const [answer, setAnswer] = useState<string>();
  useEffect(() => {
    if (!stage) {
      return undefined;
    }

    const observer = new ResizeObserver(() => setStageHeight(stage.clientHeight));
    observer.observe(stage);

    return () => observer.disconnect();
  }, [stage]);

  const desktop = width === 'desktop';
  const phone = width === 'phone';
  const height = Math.max(Math.ceil(stageHeight / DESKTOP_SCALE), pageHeight);

  return (
    <>
      <div
        ref={setStage}
        data-artifact-stage={width}
        className={cn(
          // Opaque: content without a background must not show what lies behind the preview.
          'relative min-h-0 flex-1 bg-surface',
          desktop ? 'overflow-auto overscroll-contain' : 'overflow-hidden',
          phone && 'flex justify-center bg-canvas py-4',
        )}
      >
        <ArtifactFrame
          // A page as tall as its content cannot become one that scrolls inside, and back.
          key={desktop ? 'desktop' : 'free'}
          shown={shown}
          view="window"
          theme={theme ?? resolvedTheme}
          onSize={desktop ? (size) => setPageHeight(size.height) : undefined}
          onProblem={setProblem}
          onStopped={() => setProblem(undefined)}
          onAnswer={setAnswer}
          onEscape={onEscape}
          boxClassName={cn(
            !desktop && 'h-full',
            !desktop && !phone && 'w-full',
            phone &&
              'max-w-full shrink-0 rounded-composite bg-surface outline outline-border-strong',
          )}
          boxStyle={
            desktop
              ? { width: DESKTOP_WIDTH * DESKTOP_SCALE, height: height * DESKTOP_SCALE }
              : phone
                ? { width: PHONE_WIDTH }
                : undefined
          }
          style={
            desktop
              ? {
                  width: DESKTOP_WIDTH,
                  height,
                  transform: `scale(${DESKTOP_SCALE})`,
                  transformOrigin: 'top left',
                }
              : undefined
          }
        />
      </div>
      {problem && (
        <FrameProblemNote
          problem={problem}
          className="shrink-0 border-t border-divider px-5 py-3"
        />
      )}
      {onAnswered && <AnswerControl shown={shown} text={answer} docked onSent={onAnswered} />}
    </>
  );
}
