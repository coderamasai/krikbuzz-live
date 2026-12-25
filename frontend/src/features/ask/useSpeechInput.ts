import { ASK_QUESTION_MAX_LENGTH } from '@krikbuzz/shared';
import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * The part of the browser's speech recognition that voice questions use. It is not in
 * TypeScript's DOM types; Chrome and Edge offer it as `webkitSpeechRecognition`.
 */
export interface SpeechRecognizer {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionEvent) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type SpeechRecognizerConstructor = new () => SpeechRecognizer;

/** Null in browsers without speech recognition, such as Firefox: there is no voice button. */
function findRecognizer(): SpeechRecognizerConstructor | null {
  const scope = window as unknown as Partial<
    Record<'SpeechRecognition' | 'webkitSpeechRecognition', SpeechRecognizerConstructor>
  >;
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null;
}

/** English as the fan's browser speaks it, or else Indian English. */
const language = () => (navigator.language.startsWith('en') ? navigator.language : 'en-IN');

/** What went wrong, in words, by the browser's error code. */
const PROBLEMS: Partial<Record<string, string>> = {
  'not-allowed': 'The microphone is blocked. Allow it for this site, or type your question.',
  'service-not-allowed':
    'The microphone is blocked. Allow it for this site, or type your question.',
  'audio-capture': 'No microphone was found. Type your question instead.',
  'no-speech': 'No question was heard. Try again, or type your question.',
  network: 'Voice questions need an internet connection. Type your question instead.',
};
const OTHER_PROBLEM = 'Voice input did not work. Type your question instead.';

/** One line of plain text that fits the question field. */
export const toQuestion = (transcript: string) =>
  transcript.replace(/\s+/g, ' ').trim().slice(0, ASK_QUESTION_MAX_LENGTH);

/**
 * Turns one spoken question into text with the browser's own speech recognition. The text goes
 * to `onTranscript`, never straight to the API: the fan reads it and sends it like a typed one.
 * The browser may send the audio to its maker's speech service; this app receives only the text.
 */
export function useSpeechInput(onTranscript: (text: string) => void) {
  const [Recognizer] = useState(findRecognizer);
  const [isListening, setListening] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const current = useRef<SpeechRecognizer | null>(null);

  // Leaving the page turns the microphone off.
  useEffect(() => () => current.current?.abort(), []);

  const start = useCallback(() => {
    if (!Recognizer || current.current) return;
    const recognizer = new Recognizer();
    recognizer.lang = language();
    recognizer.continuous = false;
    recognizer.interimResults = false;
    recognizer.maxAlternatives = 1;
    recognizer.onresult = (event) => {
      const text = toQuestion(event.results[0]?.[0]?.transcript ?? '');
      if (text) onTranscript(text);
      else setProblem(PROBLEMS['no-speech']!);
    };
    recognizer.onerror = (event) => {
      // `aborted` is the page itself turning the microphone off.
      if (event.error !== 'aborted') setProblem(PROBLEMS[event.error] ?? OTHER_PROBLEM);
    };
    recognizer.onend = () => {
      current.current = null;
      setListening(false);
    };
    current.current = recognizer;
    setProblem(null);
    setListening(true);
    try {
      recognizer.start();
    } catch {
      current.current = null;
      setListening(false);
      setProblem(OTHER_PROBLEM);
    }
  }, [Recognizer, onTranscript]);

  /** Stops listening. What was said so far still becomes the question. */
  const stop = useCallback(() => current.current?.stop(), []);

  /** Clears what went wrong, once the fan types the question instead. */
  const dismiss = useCallback(() => setProblem(null), []);

  return { isSupported: Recognizer !== null, isListening, problem, start, stop, dismiss };
}
