import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ASK_QUESTION_MAX_LENGTH } from '@krikbuzz/shared';
import { AskComposer } from './AskComposer';
import type { SpeechRecognizer } from './useSpeechInput';

/** Stands in for the browser's speech recognition, and lets a test say what was heard. */
class FakeRecognizer implements SpeechRecognizer {
  static made: FakeRecognizer[] = [];
  lang = '';
  continuous = true;
  interimResults = true;
  maxAlternatives = 0;
  onresult: SpeechRecognizer['onresult'] = null;
  onerror: SpeechRecognizer['onerror'] = null;
  onend: SpeechRecognizer['onend'] = null;
  calls: string[] = [];

  constructor() {
    FakeRecognizer.made.push(this);
  }
  start() {
    this.calls.push('start');
  }
  stop() {
    this.calls.push('stop');
    this.onend?.();
  }
  abort() {
    this.calls.push('abort');
    this.onend?.();
  }
  /** The browser heard this, and stopped listening. */
  hear(transcript: string) {
    act(() => {
      this.onresult?.({ results: [[{ transcript }]] } as unknown as SpeechRecognitionEvent);
      this.onend?.();
    });
  }
  fail(error: string) {
    act(() => {
      this.onerror?.({ error } as SpeechRecognitionErrorEvent);
      this.onend?.();
    });
  }
}

type Scope = Partial<Record<'SpeechRecognition' | 'webkitSpeechRecognition', unknown>>;
const scope = window as unknown as Scope;

const offerSpeech = (name: keyof Scope = 'webkitSpeechRecognition') => {
  scope[name] = FakeRecognizer;
};

afterEach(() => {
  cleanup();
  delete scope.SpeechRecognition;
  delete scope.webkitSpeechRecognition;
  FakeRecognizer.made = [];
});

const voiceButton = () => screen.getByRole('button', { name: 'Ask by voice' });
const field = () => screen.getByRole('textbox', { name: 'Your question' });
const voiceStatus = () => screen.getByRole('status', { name: 'Voice question' });

describe('voice questions', () => {
  it('are not offered by a browser without speech recognition', () => {
    render(<AskComposer onAsk={() => {}} helperText="Ask about the match." />);

    expect(screen.queryByRole('button', { name: 'Ask by voice' })).not.toBeInTheDocument();
    expect(screen.queryByRole('status', { name: 'Voice question' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send question' })).toBeInTheDocument();
  });

  it('are not offered while questions cannot be asked', () => {
    offerSpeech();
    render(<AskComposer helperText="Log in to ask questions." />);

    expect(screen.queryByRole('button', { name: 'Ask by voice' })).not.toBeInTheDocument();
  });

  it('put what was heard into the field, and send it only when the fan does', async () => {
    offerSpeech();
    const onAsk = jest.fn();
    render(<AskComposer onAsk={onAsk} helperText="Ask about the match." />);

    await userEvent.click(voiceButton());
    const [recognizer] = FakeRecognizer.made;
    expect(recognizer).toMatchObject({
      calls: ['start'],
      continuous: false,
      interimResults: false,
      maxAlternatives: 1,
    });
    expect(recognizer!.lang).toMatch(/^en/);
    expect(voiceButton()).toHaveAttribute('aria-pressed', 'true');
    expect(voiceStatus()).toHaveTextContent('Listening. Ask your question.');
    expect(screen.getByText('Listening… ask your question.')).toBeInTheDocument();

    recognizer!.hear('  Great match!   Who is winning? ');

    expect(field()).toHaveValue('Great match! Who is winning?');
    expect(field()).toHaveFocus();
    expect(voiceButton()).toHaveAttribute('aria-pressed', 'false');
    expect(voiceStatus()).toHaveTextContent(
      'Your spoken question is in the field. Check it, then send it.',
    );
    expect(onAsk).not.toHaveBeenCalled();

    await userEvent.keyboard('{Enter}');
    expect(onAsk).toHaveBeenCalledWith('Great match! Who is winning?');
    expect(field()).toHaveValue('');
    expect(voiceStatus()).toHaveTextContent('');
  });

  it('use the standard name of speech recognition too', async () => {
    offerSpeech('SpeechRecognition');
    render(<AskComposer onAsk={() => {}} helperText="Ask about the match." />);

    await userEvent.click(voiceButton());
    FakeRecognizer.made[0]!.hear('What is the score?');

    expect(field()).toHaveValue('What is the score?');
  });

  it('stop listening when the button is pressed again', async () => {
    offerSpeech();
    render(<AskComposer onAsk={() => {}} helperText="Ask about the match." />);

    await userEvent.click(voiceButton());
    await userEvent.click(voiceButton());

    expect(FakeRecognizer.made).toHaveLength(1);
    expect(FakeRecognizer.made[0]!.calls).toEqual(['start', 'stop']);
    expect(voiceButton()).toHaveAttribute('aria-pressed', 'false');
  });

  it.each([
    ['not-allowed', 'The microphone is blocked. Allow it for this site, or type your question.'],
    ['audio-capture', 'No microphone was found. Type your question instead.'],
    ['no-speech', 'No question was heard. Try again, or type your question.'],
    ['network', 'Voice questions need an internet connection. Type your question instead.'],
    ['language-not-supported', 'Voice input did not work. Type your question instead.'],
  ])('say what went wrong when the browser reports %s', async (error, message) => {
    offerSpeech();
    const onAsk = jest.fn();
    render(<AskComposer onAsk={onAsk} helperText="Ask about the match." />);
    await userEvent.type(field(), 'Who is batting?');

    await userEvent.click(voiceButton());
    FakeRecognizer.made[0]!.fail(error);

    // Shown under the field as its description, and announced.
    expect(field()).toHaveAccessibleDescription(message);
    expect(field()).toHaveAttribute('aria-invalid', 'true');
    expect(voiceStatus()).toHaveTextContent(message);
    // What the fan typed stays, and nothing is sent.
    expect(field()).toHaveValue('Who is batting?');
    expect(onAsk).not.toHaveBeenCalled();
  });

  it('stop showing a problem once the fan types instead', async () => {
    offerSpeech();
    render(<AskComposer onAsk={() => {}} helperText="Ask about the match." />);

    await userEvent.click(voiceButton());
    FakeRecognizer.made[0]!.fail('not-allowed');
    await userEvent.type(field(), 'W');

    expect(field()).toHaveAccessibleDescription('Ask about the match.');
    expect(field()).toHaveAttribute('aria-invalid', 'false');
    expect(voiceStatus()).toHaveTextContent('');
  });

  it('keep a long question within the limit of the field', async () => {
    offerSpeech();
    render(<AskComposer onAsk={() => {}} helperText="Ask about the match." />);

    await userEvent.click(voiceButton());
    FakeRecognizer.made[0]!.hear('runs '.repeat(100));

    expect((field() as HTMLInputElement).value).toHaveLength(ASK_QUESTION_MAX_LENGTH);
  });

  it('turn the microphone off when the page is left', async () => {
    offerSpeech();
    const { unmount } = render(<AskComposer onAsk={() => {}} helperText="Ask about the match." />);

    await userEvent.click(voiceButton());
    unmount();

    expect(FakeRecognizer.made[0]!.calls).toEqual(['start', 'abort']);
  });
});
