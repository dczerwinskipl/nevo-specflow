import { useTranslation } from 'react-i18next';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Button,
  Drawer,
  DrawerContent,
  DrawerTitle,
  Icon,
  IconButton,
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
  Surface,
  TextArea,
  Typography,
  useVisualViewportInset,
} from '@nevo/ui';
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Maximize2,
  MessageCircleQuestion,
  Minimize2,
  Pencil,
  Send,
} from 'lucide-react';
import { copyText } from '../../../../shared/clipboard/copyText';
import {
  answered,
  formatQuestions,
  tooLong,
  type Answer,
  type Draft,
  type Question,
} from './draft';
import { QuestionChoices } from './QuestionChoices';
import { QuestionSteps } from './QuestionSteps';
import { QuestionTitle, QuestionDescription, questionParts, preview } from './QuestionText';

interface Props {
  questions: readonly Question[];
  draft: Draft;
  onDraftChange: (next: Draft) => void;
  onSubmit: () => void;
  busy: boolean;
  sendError: boolean;
  presentation?: 'mobile' | 'desktop';
}

function useMedia(query: string) {
  const [media] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia?.(query) : undefined,
  );
  const [matches, setMatches] = useState(media?.matches ?? false);
  useEffect(() => {
    if (!media) {
      return;
    }

    const sync = () => setMatches(media.matches);
    media.addEventListener('change', sync);

    return () => media.removeEventListener('change', sync);
  }, [media]);

  return matches;
}

export function QuestionPanel({
  questions,
  draft,
  onDraftChange,
  onSubmit,
  busy,
  sendError,
  presentation,
}: Props) {
  const { t } = useTranslation();
  const narrow = useMedia('(max-width: 767px)');
  const compact = presentation ? presentation === 'mobile' : narrow;
  const tall = useMedia('(min-height: 520px)');
  const landscape = useMedia('(min-width: 540px) and (max-height: 459px)');
  const shortViewport = useMedia('(max-height: 369px)');
  const keyboard = useVisualViewportInset(compact);
  const cramped = keyboard ? keyboard.height < 370 : shortViewport;
  const [mode, setMode] = useState<'dock' | 'panel' | 'full'>('dock');
  const [writing, setWriting] = useState(false);
  const [validate, setValidate] = useState(false);
  const [feedback, setFeedback] = useState('');
  const body = useRef<HTMLDivElement>(null);
  const focusQuestion = useRef(false);
  const { index, answers } = draft;
  const answer = answers[index]!;
  const update = (patch: Partial<Answer>) =>
    onDraftChange({
      index,
      answers: answers.map((a, i) => (i === index ? { ...a, ...patch } : a)),
    });
  const go = (next: number) => onDraftChange({ ...draft, index: next });
  const question = questions[index]!;
  const many = questions.length > 1;
  const last = index === questions.length - 1;
  const full = compact && mode === 'full';
  const editing = compact && writing;
  // Keep the text field mounted when the keyboard opens, even if Done must move alongside it.
  const inlineDone = editing && keyboard && keyboard.height < 224;
  const inlineTitle = inlineDone && landscape && keyboard.height < 172;
  const nearNavigation = !full && keyboard && keyboard.height < 288;
  const [moreBelow, setMoreBelow] = useState(false);
  const [scrollable, setScrollable] = useState(false);
  const docked = compact && mode === 'dock';
  // A full-screen Drawer can mount its portal after the panel layout effect.
  const observeBody = useCallback((node: HTMLDivElement | null) => {
    body.current = node;
    if (!node) {
      return;
    }

    const measure = () => {
      setMoreBelow(node.scrollHeight - node.clientHeight - node.scrollTop > 1);
      setScrollable(node.scrollHeight > node.clientHeight + 1);
    };

    const observer =
      typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure);
    observer?.observe(node);

    if (node.firstElementChild) {
      observer?.observe(node.firstElementChild);
    }

    node.addEventListener('scroll', measure);
    measure();

    return () => {
      body.current = null;
      node.removeEventListener('scroll', measure);
      observer?.disconnect();
    };
  }, []);
  const selected = (question.options ?? [])
    .filter((option) => answer.optionIds.includes(option.id))
    .map((option) => option.label);
  const placeholder = selected.length
    ? t('managedSession.questions.comment')
    : t('managedSession.questions.write');
  const current = t('managedSession.questions.current', {
    number: index + 1,
    total: questions.length,
  });
  const heading = many ? current : t('managedSession.agentQuestion');
  const invalid = tooLong(answer) || (validate && !answered(answer));
  const parts = questionParts(question, editing);

  useEffect(() => {
    if (!feedback) {
      return;
    }

    const timer = setTimeout(() => setFeedback(''), 2300);

    return () => clearTimeout(timer);
  }, [feedback]);
  useEffect(() => {
    if (!compact) {
      setWriting(false);
      setMode('dock');
    }
  }, [compact]);

  const finishWriting = () => {
    setWriting(false);
  };

  const collapse = () => {
    finishWriting();
    setMode('dock');
  };

  useLayoutEffect(() => {
    if (focusQuestion.current) {
      focusQuestion.current = false;
      body.current?.focus({ preventScroll: true });
    }
  });

  const navigate = (next: number) => {
    focusQuestion.current = true;
    finishWriting();
    go(next);
  };

  const send = () => {
    setValidate(true);
    const first = answers.findIndex((a) => !answered(a) || tooLong(a));
    if (first >= 0) {
      navigate(first);

      return;
    }

    onSubmit();
  };

  const copy = async (text: string) => {
    const copied = await copyText(text);
    setFeedback(t(copied ? 'managedSession.copy.copied' : 'managedSession.copy.failed'));
  };

  const title = (
    <span className="flex items-center gap-2 text-body-sm text-content-secondary">
      <Icon name={MessageCircleQuestion} size="sm" aria-hidden="true" />
      {compact ? heading : t('managedSession.questions.awaiting')}
    </span>
  );
  const surface = 'min-w-0 shrink-0 rounded-surface border border-border-subtle';
  if (docked) {
    const resume = answers.some(answered);

    return (
      <Surface
        data-interaction-prompt="true"
        tone="raised"
        className={surface + ' flex items-center justify-between gap-3 p-3'}
      >
        <div className="grid min-w-0 gap-1">
          {title}
          <Typography as="p" variant="label-md" className="line-clamp-2 wrap-anywhere">
            {preview(question.text)}
          </Typography>
        </div>
        <Button className="shrink-0" onClick={() => setMode('panel')}>
          {resume ? t('managedSession.questions.resume') : t('managedSession.answerAgent')}
        </Button>
      </Surface>
    );
  }

  const field = (
    <TextArea
      spellCheck={false}
      disabled={busy}
      autoGrow
      minRows={editing && tall && !keyboard ? 2 : 1}
      maxRows={editing ? (cramped ? 1 : !tall || keyboard ? 3 : 5) : 3}
      autoFocus={editing}
      value={answer.text}
      placeholder={placeholder}
      aria-label={question.options?.length ? placeholder : t('managedSession.answer')}
      onChange={(event) => update({ text: event.target.value })}
    />
  );
  const steps = many && (!editing || (!keyboard && tall)) && (
    <QuestionSteps
      draft={draft}
      questions={questions}
      current={current}
      validate={validate}
      busy={busy}
      onSelect={(next) => {
        finishWriting();
        go(next);
      }}
    />
  );
  const contents = (
    <>
      <div
        className={
          nearNavigation
            ? 'flex shrink-0 items-center gap-1 px-10'
            : 'flex shrink-0 items-center gap-1 px-3 pt-1'
        }
      >
        {many ? (
          <Typography variant="label-sm" aria-live="polite" className="whitespace-nowrap">
            {current}
          </Typography>
        ) : (
          title
        )}
        {inlineTitle && parts.title && (
          <Typography as="h2" variant="title-sm" className="min-w-0 truncate ps-2">
            {preview(parts.title)}
          </Typography>
        )}
        {landscape && steps && <div className="min-w-0 flex-1">{steps}</div>}
        <div className="ms-auto -me-3 flex shrink-0 items-center [&_button]:size-target-touch">
          <Menu modal={false}>
            <MenuTrigger asChild>
              <IconButton
                className={compact ? (editing ? 'ps-2' : 'ps-4') : undefined}
                icon={Copy}
                aria-label={t('managedSession.questions.copy')}
                size="sm"
              />
            </MenuTrigger>
            <MenuContent align="end">
              <MenuItem onSelect={() => void copy(formatQuestions([question]))}>
                {t('managedSession.questions.copyOne')}
              </MenuItem>
              {many && (
                <MenuItem onSelect={() => void copy(formatQuestions(questions))}>
                  {t('managedSession.questions.copyAll')}
                </MenuItem>
              )}
              <MenuItem onSelect={() => void copy(formatQuestions(questions, answers))}>
                {t('managedSession.questions.copyAnswers')}
              </MenuItem>
            </MenuContent>
          </Menu>
          {compact && !editing && (
            <IconButton
              size="sm"
              icon={full ? Minimize2 : Maximize2}
              aria-label={
                full
                  ? t('managedSession.questions.panel')
                  : t('managedSession.questions.fullscreen')
              }
              onClick={() => setMode(full ? 'panel' : 'full')}
            />
          )}
          {compact && (
            <IconButton
              size="sm"
              className={editing ? 'pe-2' : 'pe-4'}
              icon={ChevronDown}
              aria-label={t('managedSession.questions.collapse')}
              onClick={collapse}
            />
          )}
        </div>
      </div>
      {!landscape && steps}
      {parts.title && !inlineTitle && (
        <QuestionTitle
          key={question.id}
          text={parts.title}
          compact={compact}
          editing={editing}
          cramped={cramped}
        />
      )}
      {sendError && !editing && (
        <div role="alert" className="px-3 py-1 text-body-sm text-status-danger">
          {t('managedSession.sendErrorDraftKept')}
        </div>
      )}
      {feedback && !editing && (
        <div role="status" className="px-3 pb-2 text-body-sm text-content-secondary">
          {feedback}
        </div>
      )}
      <div
        ref={observeBody}
        role="group"
        aria-label={heading}
        tabIndex={scrollable ? 0 : -1}
        key={question.id + String(editing)}
        className="scrollbar-subtle min-h-0 overflow-y-auto overscroll-contain px-3 py-0.5 wrap-anywhere"
      >
        <div className="grid min-w-0 grid-cols-1 gap-1.5">
          {feedback && editing && (
            <div role="status" className="text-body-sm text-content-secondary">
              {feedback}
            </div>
          )}
          {parts.description && !editing && (
            <QuestionDescription text={parts.description} compact={compact} />
          )}
          {editing ? (
            question.options?.length ? (
              <div
                className={
                  'flex items-center gap-2 rounded-control bg-surface-selected ps-2 pe-1' +
                  (cramped ? '' : ' py-1')
                }
              >
                {selected.length > 0 && (
                  <Icon name={Check} size="sm" className="shrink-0 text-status-success" />
                )}
                <Typography
                  variant="label-md"
                  className={
                    cramped
                      ? 'truncate min-w-0 flex-1 text-content-primary'
                      : 'line-clamp-2 min-w-0 flex-1 text-content-primary'
                  }
                >
                  {selected.length ? selected.join(', ') : t('managedSession.questions.custom')}
                </Typography>
                <Button size="sm" variant="ghost" className="shrink-0" onClick={finishWriting}>
                  {t('managedSession.questions.change')}
                </Button>
              </div>
            ) : null
          ) : (
            <QuestionChoices
              answer={answer}
              question={question}
              busy={busy}
              onChange={(optionIds) => update({ optionIds })}
            />
          )}
          <div className="flex items-center empty:hidden">
            {question.allowText &&
              !editing &&
              (compact ? (
                <Button
                  variant="ghost"
                  disabled={busy}
                  leadingIcon={Pencil}
                  className="px-1"
                  size="sm"
                  onClick={() => setWriting(true)}
                >
                  {answer.text.trim()
                    ? selected.length
                      ? t('managedSession.questions.editComment')
                      : t('managedSession.questions.editAnswer')
                    : placeholder}
                </Button>
              ) : (
                field
              ))}
          </div>
          {!editing && compact && answer.text.trim() && (
            <Typography as="p" className="line-clamp-2 text-content-secondary" variant="body-sm">
              {answer.text}
            </Typography>
          )}
        </div>
      </div>
      {moreBelow && !editing && (
        <div aria-hidden="true" className="pointer-events-none relative shrink-0">
          <div className="absolute inset-x-0 bottom-0 h-5 bg-linear-to-t from-surface-raised to-transparent" />
          <Icon
            name={ChevronDown}
            size="sm"
            className="absolute -bottom-2 left-1/2 -translate-x-1/2 text-content-secondary"
          />
        </div>
      )}

      {invalid && !editing && (
        <div role="alert" className="px-3 pt-1 text-body-sm text-status-danger">
          {tooLong(answer)
            ? t('managedSession.questions.tooLong')
            : t('managedSession.questions.missing')}
        </div>
      )}
      <div
        className={
          editing
            ? inlineDone
              ? 'flex shrink-0 items-center gap-2 px-3 pb-0.5'
              : 'flex shrink-0 flex-col items-end gap-2 px-3 pt-1 pb-2'
            : cramped
              ? 'mt-auto flex shrink-0 items-center justify-end gap-2 px-3 py-1'
              : 'mt-auto flex shrink-0 items-center justify-end gap-2 px-3 pt-2 pb-3'
        }
      >
        {editing ? (
          <>
            <div className={inlineDone ? 'min-w-0 flex-1' : 'w-full'}>{field}</div>
            <Button onClick={finishWriting}>{t('managedSession.questions.done')}</Button>
          </>
        ) : (
          <>
            {index > 0 && (
              <Button
                variant="ghost"
                disabled={busy}
                iconLayout="chevron"
                leadingIcon={ChevronLeft}
                onClick={() => navigate(index - 1)}
              >
                {t('managedSession.questions.back')}
              </Button>
            )}
            {last ? (
              <Button
                disabled={busy || (!many && (!answered(answer) || tooLong(answer)))}
                leadingIcon={Send}
                onClick={send}
              >
                {many ? t('managedSession.questions.sendAll') : t('managedSession.questions.send')}
              </Button>
            ) : (
              <Button
                disabled={busy}
                iconLayout="chevron"
                trailingIcon={ChevronRight}
                onClick={() => navigate(index + 1)}
              >
                {t('managedSession.questions.next')}
              </Button>
            )}
          </>
        )}
      </div>
    </>
  );

  return full ? (
    <Drawer
      open
      onOpenChange={(open) => {
        if (!open) {
          setMode('panel');
        }
      }}
    >
      <DrawerContent
        data-interaction-prompt="true"
        side="right"
        showClose={false}
        aria-describedby={undefined}
        className="border-0 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] sm:w-full"
        style={keyboard ? { top: keyboard.offsetTop, height: keyboard.height } : undefined}
      >
        <DrawerTitle className="sr-only">{heading}</DrawerTitle>
        {contents}
      </DrawerContent>
    </Drawer>
  ) : (
    <Surface
      data-interaction-prompt="true"
      role="region"
      aria-label={heading}
      tone="raised"
      className={
        surface +
        ' flex flex-col overflow-hidden ' +
        (editing || shortViewport || landscape
          ? 'max-h-[calc(100dvh-5.5rem)]'
          : 'max-h-[60dvh] md:max-h-[56dvh]')
      }
      style={
        keyboard
          ? { maxHeight: editing ? keyboard.height : Math.max(0, keyboard.height - 88) }
          : undefined
      }
    >
      {contents}
    </Surface>
  );
}
