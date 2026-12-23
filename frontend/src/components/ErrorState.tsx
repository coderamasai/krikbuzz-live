import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import { CircleAlert, RotateCw } from 'lucide-react';
import { color, radius } from '../theme/tokens';

interface ErrorStateProps {
  title: string;
  description: string;
  onRetry?: () => void;
}

export function ErrorState({ title, description, onRetry }: ErrorStateProps) {
  return (
    <Box
      role="alert"
      sx={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: 2,
        p: 2.5,
        borderRadius: radius.surface,
        bgcolor: color.liveWash,
      }}
    >
      <Box
        component={CircleAlert}
        aria-hidden
        size={24}
        sx={{ color: 'error.main', flexShrink: 0 }}
      />
      <Box sx={{ flex: '1 1 240px' }}>
        <Typography variant="h3" component="p">
          {title}
        </Typography>
        <Typography variant="body2">{description}</Typography>
      </Box>
      {onRetry && (
        <Button variant="outlined" startIcon={<RotateCw size={18} />} onClick={onRetry}>
          Try again
        </Button>
      )}
    </Box>
  );
}
