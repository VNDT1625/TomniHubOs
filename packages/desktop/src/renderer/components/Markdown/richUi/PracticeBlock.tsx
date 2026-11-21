/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { useTranslation } from 'react-i18next';
import useNarration from '@/renderer/hooks/system/useNarration';
import { useSpeechInput } from '@/renderer/hooks/system/useSpeechInput';
import type { RichUiPractice } from './richUiSpec';

type Props = { practice: RichUiPractice };

const PRACTICE_TEXT_LIMIT = 600;

export const normalizePracticeText = (text: string): string =>
  text
    .slice(0, PRACTICE_TEXT_LIMIT)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const words = (text: string): string[] => {
  const normalized = normalizePracticeText(text)
    || text.slice(0, PRACTICE_TEXT_LIMIT).toLowerCase().replace(/[.,!?;:"'()[\]{}]/g, ' ').replace(/\s+/g, ' ').trim();
  return normalized ? normalized.split(' ') : [];
};

const levenshtein = (left: string, right: string): number => {
  if (left === right) return 0;
  if (!left) return right.length;
  if (!right) return left.length;
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let row = 1; row <= left.length; row += 1) {
    const current = [row];
    for (let column = 1; column <= right.length; column += 1) {
      const cost = left[row - 1] === right[column - 1] ? 0 : 1;
      current[column] = Math.min(
        (previous[column] ?? 0) + 1,
        (current[column - 1] ?? 0) + 1,
        (previous[column - 1] ?? 0) + cost
      );
    }
    previous = current;
  }
  return previous[right.length] ?? 0;
};

export type SpokenScore = {
  score: number;
  matched: string[];
  missing: string[];
};

/**
 * Local, transparent estimate: 70% word recall + 30% character similarity.
 * This is not phoneme scoring and must be presented as an approximation.
 */
export const scoreSpokenAnswer = (target: string, transcript: string): SpokenScore | null => {
  const targetWords = words(target);
  if (targetWords.length === 0) return null;
  const spokenWords = new Set(words(transcript));
  const matched: string[] = [];
  const missing: string[] = [];
  for (const word of targetWords) {
    if (spokenWords.has(word)) {
      if (!matched.includes(word)) matched.push(word);
    } else if (!missing.includes(word)) {
      missing.push(word);
    }
  }
  const normalizedTarget = normalizePracticeText(target);
  const normalizedTranscript = normalizePracticeText(transcript);
  const longest = Math.max(normalizedTarget.length, normalizedTranscript.length, 1);
  const similarity = Math.max(0, 1 - levenshtein(normalizedTarget, normalizedTranscript) / longest);
  const recall = matched.length / targetWords.length;
  return { score: Math.round((recall * 0.7 + similarity * 0.3) * 100), matched, missing };
};

const SPEECH_ERROR_KEY: Record<string, string> = {
  'aborted': 'genericError',
  'audio-capture': 'audioCaptureError',
  'empty-transcript': 'emptyTranscript',
  'file-too-large': 'fileTooLarge',
  'network': 'networkError',
  'not-configured': 'notConfigured',
  'permission-denied': 'permissionDenied',
  'recording-unsupported': 'recordingUnsupported',
  'transcription-failed': 'transcriptionFailed',
  'unknown': 'genericError',
};

const MODE_LABEL_KEY: Record<RichUiPractice['mode'], string> = {
  choice: 'messages.richUiPracticeChoiceLabel',
  type: 'messages.richUiPracticeTypeLabel',
  speak: 'messages.richUiPracticeSpeakLabel',
  order: 'messages.richUiPracticeOrderLabel',
};

const PracticeBlock: React.FC<Props> = ({ practice }) => {
  const { t, i18n } = useTranslation();
  const narration = useNarration();
  const [selected, setSelected] = React.useState<number | null>(null);
  const [typed, setTyped] = React.useState('');
  const [ordered, setOrdered] = React.useState<number[]>([]);
  const [checked, setChecked] = React.useState(false);
  const [showHint, setShowHint] = React.useState(false);
  const [transcript, setTranscript] = React.useState('');
  const [spokenScore, setSpokenScore] = React.useState<SpokenScore | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);

  const speech = useSpeechInput({
    locale: i18n?.language,
    onTranscript: (text) => {
      setTranscript(text);
      if (practice.mode === 'speak') {
        setSpokenScore(scoreSpokenAnswer(practice.target ?? practice.answer ?? '', text));
        setChecked(true);
      }
    },
  });

  const reset = React.useCallback(() => {
    setSelected(null);
    setTyped('');
    setOrdered([]);
    setChecked(false);
    setTranscript('');
    setSpokenScore(null);
    speech.clearError();
  }, [speech.clearError]);

  React.useEffect(() => {
    setSelected(null);
    setTyped('');
    setOrdered([]);
    setChecked(false);
    setShowHint(false);
    setTranscript('');
    setSpokenScore(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [practice.mode, practice.prompt, practice.target, practice.answer]);

  const isChoiceCorrect = practice.mode === 'choice' && selected !== null && practice.options?.[selected] === practice.answer;
  const isTypeCorrect = practice.mode === 'type' &&
    normalizePracticeText(typed) === normalizePracticeText(practice.target ?? practice.answer ?? '');
  const isOrderCorrect = practice.mode === 'order' &&
    ordered.length === (practice.options?.length ?? 0) &&
    ordered.every((value, index) => value === practice.answerOrder?.[index]);

  const checkType = () => {
    if (!normalizePracticeText(typed)) return;
    setChecked(true);
  };
  const checkOrder = () => {
    if (ordered.length !== (practice.options?.length ?? 0)) return;
    setChecked(true);
  };
  const selectChoice = (index: number) => {
    setSelected(index);
    setChecked(true);
  };
  const toggleSpoken = () => {
    if (speech.availability === 'unsupported') return;
    if (speech.availability === 'file') {
      fileInputRef.current?.click();
      return;
    }
    if (speech.status === 'recording') {
      speech.stopRecording();
      return;
    }
    if (speech.status === 'transcribing') return;
    void speech.startRecording();
  };

  const canCheck = practice.mode === 'type'
    ? normalizePracticeText(typed).length > 0
    : practice.mode === 'order'
      ? ordered.length === (practice.options?.length ?? 0)
      : false;

  const correct = practice.mode === 'choice' ? isChoiceCorrect
    : practice.mode === 'order' ? isOrderCorrect
    : practice.mode === 'type' ? isTypeCorrect
    : (spokenScore?.score ?? 0) >= 70;

  return <div className='tomni-practice' data-testid='tomni-practice' data-mode={practice.mode}>
    <div className='tomni-practice-head'>
      <span className='tomni-practice-mode'>
        {t(MODE_LABEL_KEY[practice.mode], { defaultValue: practice.mode })}
      </span>
      <strong>{practice.prompt}</strong>
    </div>

    {practice.mode === 'choice' && practice.options && <div className='tomni-practice-options'>
      {practice.options.map((option, index) => {
        const isSelected = selected === index;
        const stateClass = !checked || !isSelected ? '' : option === practice.answer ? ' is-correct' : ' is-wrong';
        return <button type='button' key={option} className={`tomni-practice-option${isSelected ? ' is-selected' : ''}${stateClass}`}
          aria-pressed={isSelected} disabled={checked && correct}
          onClick={() => selectChoice(index)}>
          <span className='tomni-practice-option-index'>{String.fromCharCode(65 + index)}</span>
          <span>{option}</span>
        </button>;
      })}
    </div>}

    {practice.mode === 'type' && <form className='tomni-practice-type' onSubmit={(event) => { event.preventDefault(); checkType(); }}>
      <input type='text' value={typed} disabled={checked && isTypeCorrect}
        placeholder={t('messages.richUiPracticeTypePlaceholder', { defaultValue: 'Nhập câu trả lời…' })}
        aria-label={practice.prompt}
        onChange={(event) => { setTyped(event.target.value); setChecked(false); }} />
      <button type='submit' disabled={!canCheck}>
        {t('messages.richUiPracticeCheck', { defaultValue: 'Kiểm tra' })}
      </button>
    </form>}

    {practice.mode === 'order' && practice.options && <>
      <p className='tomni-practice-help'>
        {t('messages.richUiPracticeOrderHelp', { defaultValue: 'Chạm theo thứ tự đúng để xếp lại.' })}
      </p>
      <ol className='tomni-practice-order' aria-label={practice.prompt}>
        {ordered.map((value, position) => <li key={`picked-${value}`}>
          <span>{practice.options?.[value]}</span>
          <button type='button' aria-label={`Bỏ mục ${position + 1}`} disabled={checked && isOrderCorrect}
            onClick={() => { setOrdered((current) => current.filter((item) => item !== value)); setChecked(false); }}>×</button>
        </li>)}
        {ordered.length === 0 && <li className='tomni-practice-order-empty'>—</li>}
      </ol>
      <div className='tomni-practice-chips'>
        {practice.options.map((option, index) => ordered.includes(index) ? null : <button type='button' key={`chip-${index}`}
          className='tomni-practice-chip' disabled={checked && isOrderCorrect}
          onClick={() => { setOrdered((current) => [...current, index]); setChecked(false); }}>
          {option}
        </button>)}
      </div>
      <button type='button' className='tomni-practice-action' disabled={!canCheck} onClick={checkOrder}>
        {t('messages.richUiPracticeCheck', { defaultValue: 'Kiểm tra' })}
      </button>
    </>}

    {practice.mode === 'speak' && <>
      <div className='tomni-practice-target'>
        <span>{practice.target}</span>
        <button type='button' className='tomni-practice-action' disabled={!narration.supported}
          onClick={() => narration.speak(practice.target ?? '', { force: true })}>
          {t('messages.richUiPracticeListen', { defaultValue: 'Nghe mẫu' })}
        </button>
      </div>
      <input ref={fileInputRef} type='file' accept='audio/*' capture='user' className='hidden'
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void speech.transcribeFile(file);
        }} />
      <button type='button' className={`tomni-practice-mic${speech.status === 'recording' ? ' is-recording' : ''}`}
        disabled={speech.availability === 'unsupported' || speech.status === 'transcribing'}
        aria-pressed={speech.status === 'recording'}
        onClick={toggleSpoken}>
        {speech.status === 'recording'
          ? t('messages.richUiPracticeStop', { defaultValue: 'Dừng và chấm' })
          : speech.status === 'transcribing'
            ? t('conversation.chat.speech.processing', { defaultValue: 'Đang nhận dạng…' })
            : t('messages.richUiPracticeSpeak', { defaultValue: 'Nhấn để nói' })}
      </button>
      {speech.availability === 'unsupported' && <p className='tomni-practice-error'>
        {t('conversation.chat.speech.unsupported', { defaultValue: 'Thiết bị chưa hỗ trợ ghi âm.' })}
      </p>}
      {speech.errorCode && <p className='tomni-practice-error' role='alert'>
        {t(`conversation.chat.speech.${SPEECH_ERROR_KEY[speech.errorCode] ?? 'genericError'}`, {
          defaultValue: t('conversation.chat.speech.genericError', { defaultValue: 'Không thể nhận dạng giọng nói.' }),
        })}
        {speech.errorMessage ? `: ${speech.errorMessage}` : ''}
        {' '}
        <button type='button' onClick={speech.clearError}>{t('common.retry', { defaultValue: 'Thử lại' })}</button>
      </p>}
      {transcript && <p className='tomni-practice-transcript'>
        {t('messages.richUiPracticeTranscript', { defaultValue: 'Bạn đã nói:' })} <q>{transcript}</q>
      </p>}
      {spokenScore && <div className='tomni-practice-score'>
        <strong>{t('messages.richUiPracticeScore', { defaultValue: 'Ước lượng khớp: {{score}}%', score: spokenScore.score })}</strong>
        {spokenScore.matched.length > 0 && <span>{t('messages.richUiPracticeMatched', { defaultValue: 'Từ khớp:' })} {spokenScore.matched.join(', ')}</span>}
        {spokenScore.missing.length > 0 && <span>{t('messages.richUiPracticeMissing', { defaultValue: 'Còn thiếu:' })} {spokenScore.missing.join(', ')}</span>}
        <small>{t('messages.richUiPracticeScoreNote', { defaultValue: 'Điểm chỉ là ước lượng theo từ, không phải chấm âm vị.' })}</small>
      </div>}
    </>}

    {practice.mode !== 'speak' && checked && <div className={`tomni-practice-feedback${correct ? ' is-correct' : ' is-wrong'}`} role='status' aria-live='polite'>
      <strong>{correct
        ? t('messages.richUiPracticeCorrect', { defaultValue: 'Chính xác!' })
        : t('messages.richUiPracticeIncorrect', { defaultValue: 'Chưa đúng.' })}</strong>
      {!correct && practice.mode === 'type' && practice.target && <span>
        {t('messages.richUiPracticeAnswerIs', { defaultValue: 'Đáp án:' })} {practice.target}
      </span>}
      {practice.explanation && <p>{practice.explanation}</p>}
    </div>}

    {practice.mode === 'speak' && checked && spokenScore && <div className={`tomni-practice-feedback${correct ? ' is-correct' : ' is-wrong'}`} role='status' aria-live='polite'>
      <strong>{correct
        ? t('messages.richUiPracticeCorrect', { defaultValue: 'Chính xác!' })
        : t('messages.richUiPracticeIncorrect', { defaultValue: 'Chưa đúng.' })}</strong>
      {practice.explanation && <p>{practice.explanation}</p>}
    </div>}

    <div className='tomni-practice-foot'>
      {practice.hint && <button type='button' className='tomni-practice-secondary' aria-expanded={showHint}
        onClick={() => setShowHint(!showHint)}>
        {t('messages.richUiPracticeHint', { defaultValue: 'Gợi ý' })}
      </button>}
      <button type='button' className='tomni-practice-secondary' onClick={reset}>
        {t('messages.richUiPracticeRetry', { defaultValue: 'Làm lại' })}
      </button>
    </div>
    {showHint && practice.hint && <p className='tomni-practice-hint'>{practice.hint}</p>}
  </div>;
};

export default PracticeBlock;
