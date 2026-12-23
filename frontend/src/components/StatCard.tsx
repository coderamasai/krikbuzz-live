import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';

interface StatCardProps {
  label: string;
  value: string;
  /** Context for the value, such as "needed" or "from 7 balls". */
  detail?: string;
}

/** One figure in a definition list. Wrap several in a <dl>. */
export function StatCard({ label, value, detail }: StatCardProps) {
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75, minWidth: 0 }}>
      <Typography component="dt" variant="label" sx={{ color: 'text.secondary' }}>
        {label}
      </Typography>
      <Box component="dd" sx={{ m: 0 }}>
        <Typography component="span" variant="score" sx={{ display: 'block', fontSize: '1.75rem' }}>
          {value}
        </Typography>
        {detail && (
          <Typography variant="label" sx={{ display: 'block', mt: 0.5, color: 'text.secondary' }}>
            {detail}
          </Typography>
        )}
      </Box>
    </Box>
  );
}
