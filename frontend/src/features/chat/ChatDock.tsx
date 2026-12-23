import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Drawer from '@mui/material/Drawer';
import { MessagesSquare } from 'lucide-react';
import { useEffect, useRef, type ReactNode, type Ref } from 'react';
import { color, layout, radius, shadow } from '../../theme/tokens';

/** The width of the chat beside the page on wide screens. */
export const DOCKED_WIDTH = 400;

interface ChatDockProps {
  isOpen: boolean;
  onOpen: () => void;
  onClose: () => void;
  /** Beside the page on wide screens. On others the chat opens as a sheet over it. */
  isDocked: boolean;
  unread: number;
  /** The panel, given the ref for its heading, which takes the focus when it opens. */
  children: (headingRef: Ref<HTMLHeadingElement>) => ReactNode;
}

/** A button that opens the chat, and the chat itself, beside the page or over it. */
export function ChatDock({ isOpen, onOpen, onClose, isDocked, unread, children }: ChatDockProps) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);

  // The sheet moves the focus by itself. Beside the page, this does it.
  useEffect(() => {
    if (isDocked && isOpen && !wasOpen.current) headingRef.current?.focus();
    if (isDocked && !isOpen && wasOpen.current) buttonRef.current?.focus();
    wasOpen.current = isOpen;
  }, [isOpen, isDocked]);

  if (isDocked && isOpen) {
    return (
      <Box
        component="aside"
        sx={{
          position: 'sticky',
          top: layout.headerHeight,
          height: `calc(100dvh - ${layout.headerHeight}px)`,
          borderLeft: 1,
          borderColor: 'divider',
        }}
      >
        {children(headingRef)}
      </Box>
    );
  }

  return (
    <>
      {/* Kept while the sheet is open, so that the focus can come back to it. */}
      <Button
        ref={buttonRef}
        variant="contained"
        onClick={onOpen}
        aria-label={
          unread > 0 ? `Fan chat, ${unread} new message${unread === 1 ? '' : 's'}` : undefined
        }
        startIcon={<MessagesSquare size={18} />}
        sx={{
          position: 'fixed',
          right: { xs: 16, md: 24 },
          bottom: {
            xs: `calc(${layout.tabBarHeight + 16}px + env(safe-area-inset-bottom))`,
            md: 24,
          },
          zIndex: 'fab',
          gap: 0.5,
          px: 2.25,
          py: 1.25,
          borderRadius: radius.pill,
          boxShadow: shadow.overlay,
        }}
      >
        Fan chat
        {unread > 0 && (
          <Box
            component="span"
            aria-hidden
            sx={{
              display: 'inline-grid',
              placeItems: 'center',
              minWidth: 22,
              height: 22,
              px: 0.75,
              ml: 0.5,
              borderRadius: radius.pill,
              typography: 'label',
              fontWeight: 700,
              fontVariantNumeric: 'tabular-nums',
              bgcolor: color.live,
              color: color.midnight,
            }}
          >
            {unread > 99 ? '99+' : unread}
          </Box>
        )}
      </Button>
      <Drawer
        anchor="bottom"
        open={!isDocked && isOpen}
        onClose={onClose}
        slotProps={{
          paper: {
            role: 'dialog',
            'aria-label': 'Fan chat',
            sx: {
              height: 'calc(100dvh - 24px)',
              overflow: 'hidden',
              borderRadius: `${radius.surface} ${radius.surface} 0 0`,
              bgcolor: color.surface,
            },
          },
        }}
      >
        {children(headingRef)}
      </Drawer>
    </>
  );
}
