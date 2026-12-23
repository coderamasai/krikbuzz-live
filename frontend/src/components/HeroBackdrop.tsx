import Box from '@mui/material/Box';
import ballLarge from '../assets/ball-1200.webp';
import ballSmall from '../assets/ball-640.webp';
import { color } from '../theme/tokens';

/** Holds the image back where a scoreboard covers it, so that the text stays readable. */
const FADE = 'linear-gradient(90deg, rgba(0, 0, 0, 0.06) 780px, rgba(0, 0, 0, 0.7) 1080px)';

interface HeroBackdropProps {
  /** Fades the image on the side where the text is. */
  behindText?: boolean;
}

/**
 * The brand image: a match ball lit like a planet, with field lines around it.
 * Fills its nearest positioned parent.
 */
export function HeroBackdrop({ behindText = false }: HeroBackdropProps) {
  return (
    <Box
      aria-hidden
      sx={{
        position: 'absolute',
        inset: 0,
        overflow: 'hidden',
        pointerEvents: 'none',
        maskImage: behindText ? FADE : undefined,
      }}
    >
      <Box
        sx={{
          position: 'absolute',
          width: { xs: 'min(108vw, 420px)', sm: 560, md: 'min(58vw, 820px)' },
          aspectRatio: '1',
          top: { xs: -96, md: '50%' },
          right: { xs: '-38vw', sm: -140, md: '-9%' },
          transform: { md: 'translateY(-50%)' },
        }}
      >
        <Box
          component="svg"
          viewBox="-100 -100 200 200"
          sx={{ position: 'absolute', top: '-40%', left: '-40%', width: '180%', height: '180%' }}
        >
          <g fill="none" stroke={color.text} strokeWidth="0.25">
            <circle r="67" strokeOpacity="0.2" strokeDasharray="1.6 1.6" />
            <circle r="82" strokeOpacity="0.14" />
            <circle r="98" strokeOpacity="0.07" />
          </g>
        </Box>
        <Box
          component="img"
          src={ballLarge}
          srcSet={`${ballSmall} 640w, ${ballLarge} 1200w`}
          sizes="(min-width: 900px) 58vw, 560px"
          width={1200}
          height={1200}
          alt=""
          fetchPriority="high"
          sx={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%' }}
        />
      </Box>
    </Box>
  );
}
