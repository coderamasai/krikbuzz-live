import Box from '@mui/material/Box';
import IconButton from '@mui/material/IconButton';
import InputAdornment from '@mui/material/InputAdornment';
import TextField from '@mui/material/TextField';
import { ASK_QUESTION_MAX_LENGTH, askQuestionSchema } from '@krikbuzz/shared';
import { ArrowUp, Mic } from 'lucide-react';
import { useCallback, useRef, useState, type FormEvent } from 'react';
import { visuallyHidden } from '../../components/visuallyHidden';
import { color } from '../../theme/tokens';
import { useSpeechInput } from './useSpeechInput';

interface AskComposerProps {
  /** Leave out when questions cannot be asked, which disables the field. */
  onAsk?: (question: string) => void;
  /** Explains the field, and why it is disabled if it is. */
  helperText: string;
  /** The field stays open, but nothing is sent: an answer is on its way, or it is too soon. */
  isWaiting?: boolean;
}

export function AskComposer({ onAsk, helperText, isWaiting = false }: AskComposerProps) {
  const [question, setQuestion] = useState('');
  /** The question in the field was spoken, and has not been sent or changed since. */
  const [wasSpoken, setWasSpoken] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const handleTranscript = useCallback((text: string) => {
    setQuestion(text);
    setWasSpoken(true);
    // The fan checks what was heard, and sends it with Enter or the send button.
    field.current?.focus();
  }, []);
  const voice = useSpeechInput(handleTranscript);
  const canSend =
    onAsk !== undefined && !isWaiting && askQuestionSchema.safeParse(question).success;

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!canSend) return;
    onAsk(question.trim());
    setQuestion('');
    setWasSpoken(false);
  };

  const voiceStatus =
    voice.problem ??
    (voice.isListening
      ? 'Listening. Ask your question.'
      : wasSpoken
        ? 'Your spoken question is in the field. Check it, then send it.'
        : '');

  return (
    <form onSubmit={handleSubmit} aria-label="Ask a question">
      <TextField
        id="ask-question"
        fullWidth
        label="Your question"
        value={question}
        inputRef={field}
        onChange={(event) => {
          setQuestion(event.target.value);
          setWasSpoken(false);
          voice.dismiss();
        }}
        disabled={onAsk === undefined}
        error={voice.problem !== null}
        helperText={
          voice.problem ?? (voice.isListening ? 'Listening… ask your question.' : helperText)
        }
        slotProps={{
          htmlInput: { maxLength: ASK_QUESTION_MAX_LENGTH, autoComplete: 'off' },
          input: {
            endAdornment: (
              <InputAdornment position="end">
                {voice.isSupported && onAsk !== undefined && (
                  <IconButton
                    aria-label="Ask by voice"
                    aria-pressed={voice.isListening}
                    onClick={voice.isListening ? voice.stop : voice.start}
                    sx={{
                      mr: 0.5,
                      color: voice.isListening ? 'primary.contrastText' : 'text.secondary',
                      bgcolor: voice.isListening ? 'primary.main' : 'transparent',
                      '&:hover': { bgcolor: voice.isListening ? 'primary.light' : color.raised },
                    }}
                  >
                    <Mic size={20} />
                  </IconButton>
                )}
                <IconButton
                  type="submit"
                  aria-label="Send question"
                  disabled={!canSend}
                  edge="end"
                  sx={{
                    mr: -0.75,
                    bgcolor: 'primary.main',
                    color: 'primary.contrastText',
                    '&:hover': { bgcolor: 'primary.light' },
                    '&.Mui-disabled': { bgcolor: color.raised, color: 'text.secondary' },
                  }}
                >
                  <ArrowUp size={20} />
                </IconButton>
              </InputAdornment>
            ),
          },
        }}
      />
      {/* Screen readers hear when listening starts, what happened, and what to do next. */}
      {voice.isSupported && onAsk !== undefined && (
        <Box component="span" role="status" aria-label="Voice question" sx={visuallyHidden}>
          {voiceStatus}
        </Box>
      )}
    </form>
  );
}
