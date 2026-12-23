import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { useApiHealth } from './useApiHealth';

const DISPLAY = {
  pending: { label: 'Checking API', color: 'text.secondary' },
  success: { label: 'API online', color: 'success.main' },
  error: { label: 'API offline', color: 'error.main' },
} as const;

export function ApiStatus() {
  const { status } = useApiHealth();
  const { label, color } = DISPLAY[status];

  return (
    <Box role="status" sx={{ display: 'flex', alignItems: 'center', gap: 1, flexShrink: 0 }}>
      <Box aria-hidden sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: color }} />
      <Typography variant="body2" sx={{ color: 'text.secondary' }}>
        {label}
      </Typography>
    </Box>
  );
}
