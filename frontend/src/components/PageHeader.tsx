import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import type { ReactNode } from 'react';

interface PageHeaderProps {
  title: string;
  description?: string;
  /** A short remark beside the title, or below it on a small screen. */
  aside?: ReactNode;
}

export function PageHeader({ title, description, aside }: PageHeaderProps) {
  return (
    <Box
      component="header"
      sx={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'flex-end',
        justifyContent: 'space-between',
        columnGap: 3,
        rowGap: 1.5,
        pt: { xs: 4, md: 7 },
        pb: { xs: 3, md: 5 },
      }}
    >
      <Box>
        <Typography variant="h1">{title}</Typography>
        {description && (
          <Typography sx={{ mt: 1.5, maxWidth: '56ch', color: 'text.secondary' }}>
            {description}
          </Typography>
        )}
      </Box>
      {aside}
    </Box>
  );
}
