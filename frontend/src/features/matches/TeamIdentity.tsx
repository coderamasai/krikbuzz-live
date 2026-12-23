import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { TeamCrest } from './TeamCrest';
import type { Team } from './types';

const SIZE = {
  small: { crest: 36, variant: 'h3', gap: 1.5 },
  large: { crest: 52, variant: 'h2', gap: 2 },
} as const;

interface TeamIdentityProps {
  team: Team;
  size?: keyof typeof SIZE;
  /** De-emphasises the side that lost or is not batting. */
  muted?: boolean;
}

export function TeamIdentity({ team, size = 'small', muted = false }: TeamIdentityProps) {
  const { crest, variant, gap } = SIZE[size];

  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap, minWidth: 0 }}>
      <TeamCrest code={team.code} size={crest} />
      <Typography
        component="span"
        variant={variant}
        sx={{ minWidth: 0, color: muted ? 'text.secondary' : 'text.primary' }}
      >
        {team.name}
      </Typography>
    </Box>
  );
}
