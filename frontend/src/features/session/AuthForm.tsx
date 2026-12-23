import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import IconButton from '@mui/material/IconButton';
import InputAdornment from '@mui/material/InputAdornment';
import TextField from '@mui/material/TextField';
import { PASSWORD_MIN_LENGTH } from '@krikbuzz/shared';
import { CircleAlert, Eye, EyeOff } from 'lucide-react';
import { useRef, useState, type FormEvent } from 'react';
import { color } from '../../theme/tokens';
import {
  validate,
  type AuthField,
  type AuthMode,
  type AuthRequest,
  type AuthValues,
} from './validation';

const FIELDS: Record<AuthMode, AuthField[]> = {
  login: ['email', 'password'],
  signup: ['name', 'email', 'password'],
};

const SIGNUP_HINT: Partial<Record<AuthField, string>> = {
  name: 'Others see it on the leaderboard',
  password: `At least ${PASSWORD_MIN_LENGTH} characters`,
};

const LABEL: Record<AuthField, string> = { name: 'Name', email: 'Email', password: 'Password' };

interface AuthFormProps {
  mode: AuthMode;
  onSubmit: (request: AuthRequest) => void;
  isPending: boolean;
  /** Why the last attempt failed, ready to show. */
  error?: string;
}

export function AuthForm({ mode, onSubmit, isPending, error }: AuthFormProps) {
  const [values, setValues] = useState<AuthValues>({ name: '', email: '', password: '' });
  const [touched, setTouched] = useState<Partial<Record<AuthField, boolean>>>({});
  const [showPassword, setShowPassword] = useState(false);
  const inputs = useRef<Partial<Record<AuthField, HTMLInputElement | null>>>({});
  const { errors, request } = validate(mode, values);

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (request) {
      onSubmit(request);
      return;
    }
    setTouched({ name: true, email: true, password: true });
    const firstInvalid = FIELDS[mode].find((field) => errors[field]);
    if (firstInvalid) inputs.current[firstInvalid]?.focus();
  };

  const autoComplete = {
    name: 'name',
    email: 'email',
    password: mode === 'signup' ? 'new-password' : 'current-password',
  };

  return (
    <Box component="form" noValidate onSubmit={handleSubmit} sx={{ display: 'grid', gap: 2.5 }}>
      {error && (
        <Alert
          severity="error"
          icon={<CircleAlert size={20} />}
          sx={{ bgcolor: color.liveWash, color: 'text.primary' }}
        >
          {error}
        </Alert>
      )}

      {FIELDS[mode].map((field) => {
        const isPassword = field === 'password';
        const message = touched[field] ? errors?.[field] : undefined;
        const hint = mode === 'signup' ? SIGNUP_HINT[field] : undefined;
        return (
          <TextField
            key={field}
            id={`auth-${field}`}
            name={field}
            label={LABEL[field]}
            type={
              isPassword
                ? showPassword
                  ? 'text'
                  : 'password'
                : field === 'email'
                  ? 'email'
                  : 'text'
            }
            value={values[field]}
            onChange={(event) => setValues({ ...values, [field]: event.target.value })}
            onBlur={() => {
              // Leaving an empty field is not a mistake yet; submitting it is.
              if (values[field] !== '') setTouched({ ...touched, [field]: true });
            }}
            inputRef={(element: HTMLInputElement | null) => {
              inputs.current[field] = element;
            }}
            autoComplete={autoComplete[field]}
            required
            fullWidth
            error={message !== undefined}
            helperText={message ?? hint}
            slotProps={{
              inputLabel: { required: false },
              input: isPassword
                ? {
                    endAdornment: (
                      <InputAdornment position="end">
                        <IconButton
                          aria-label={showPassword ? 'Hide password' : 'Show password'}
                          onClick={() => setShowPassword(!showPassword)}
                          edge="end"
                          sx={{ color: 'text.secondary', mr: -0.75 }}
                        >
                          {showPassword ? <EyeOff size={20} /> : <Eye size={20} />}
                        </IconButton>
                      </InputAdornment>
                    ),
                  }
                : undefined,
            }}
          />
        );
      })}

      <Button type="submit" variant="contained" size="large" loading={isPending} fullWidth>
        {mode === 'signup' ? 'Create account' : 'Log in'}
      </Button>
    </Box>
  );
}
