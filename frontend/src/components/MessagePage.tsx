import Box from '@mui/material/Box';
import type { ReactNode } from 'react';
import { FieldPlan } from './FieldPlan';
import { PageContainer } from './PageContainer';
import { PageHeader } from './PageHeader';

interface MessagePageProps {
  title: string;
  description: string;
  /** The way out: a link or a button. */
  action: ReactNode;
}

/** A page that has nothing to show, and says why and where to go. */
export function MessagePage({ title, description, action }: MessagePageProps) {
  return (
    <PageContainer>
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: { md: 'minmax(0, 1fr) 420px' },
          alignItems: 'start',
          gap: { xs: 5, md: 8 },
        }}
      >
        <Box>
          <PageHeader title={title} description={description} />
          {action}
        </Box>
        <FieldPlan
          sx={{ width: { xs: 260, md: '100%' }, mt: { md: 7 }, mx: 'auto', opacity: 0.7 }}
        />
      </Box>
    </PageContainer>
  );
}
