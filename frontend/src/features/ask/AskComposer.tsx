import IconButton from '@mui/material/IconButton';
import InputAdornment from '@mui/material/InputAdornment';
import TextField from '@mui/material/TextField';
import { ASK_QUESTION_MAX_LENGTH, askQuestionSchema } from '@krikbuzz/shared';
import { ArrowUp } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { color } from '../../theme/tokens';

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
  const canSend =
    onAsk !== undefined && !isWaiting && askQuestionSchema.safeParse(question).success;

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!canSend) return;
    onAsk(question.trim());
    setQuestion('');
  };

  return (
    <form onSubmit={handleSubmit} aria-label="Ask a question">
      <TextField
        id="ask-question"
        fullWidth
        label="Your question"
        value={question}
        onChange={(event) => setQuestion(event.target.value)}
        disabled={onAsk === undefined}
        helperText={helperText}
        slotProps={{
          htmlInput: { maxLength: ASK_QUESTION_MAX_LENGTH, autoComplete: 'off' },
          input: {
            endAdornment: (
              <InputAdornment position="end">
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
    </form>
  );
}
