import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { color, radius } from '../theme/tokens';

interface EmptyStateProps {
  title: string;
  description: string;
  icon?: LucideIcon;
  /** A button or link that helps the reader move on. */
  action?: ReactNode;
  /** `inline` sits in a section; `page` stands in for a whole view. */
  variant?: 'inline' | 'page';
}

export function EmptyState({
  title,
  description,
  icon: Icon,
  action,
  variant = 'inline',
}: EmptyStateProps) {
  const isPage = variant === 'page';

  return (
    <Box
      sx={{
        display: 'flex',
        flexDirection: isPage ? 'column' : 'row',
        gap: isPage ? 3 : 2,
        py: isPage ? { xs: 6, md: 10 } : 3,
        maxWidth: '60ch',
      }}
    >
      {Icon && (
        <Box
          aria-hidden
          sx={{
            display: 'grid',
            placeItems: 'center',
            flexShrink: 0,
            width: isPage ? 56 : 44,
            height: isPage ? 56 : 44,
            borderRadius: radius.control,
            border: `1px solid ${color.line}`,
            bgcolor: 'background.paper',
            color: 'text.secondary',
          }}
        >
          <Icon size={isPage ? 26 : 20} strokeWidth={1.75} />
        </Box>
      )}
      <Box>
        <Typography variant={isPage ? 'h2' : 'h3'} component={isPage ? 'h2' : 'p'}>
          {title}
        </Typography>
        <Typography variant={isPage ? 'body1' : 'body2'} sx={{ mt: 0.5, color: 'text.secondary' }}>
          {description}
        </Typography>
        {action && <Box sx={{ mt: 3 }}>{action}</Box>}
      </Box>
    </Box>
  );
}
