import Box from '@mui/material/Box';
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Outlet, useLocation } from 'react-router';
import { visuallyHidden } from '../components/visuallyHidden';
import { pageEntrance } from '../theme/tokens';

const prefersLessMotion = () =>
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

/**
 * Where the pages go. A page that navigation brings in fades up briefly: it is there and can be
 * used at once, and nothing is mounted again for it. Not on the first page, and not for anybody
 * who asks for less motion.
 */
export const PageArea = memo(function PageArea() {
  const { pathname } = useLocation();
  const main = useRef<HTMLElement>(null);
  const shown = useRef(pathname);

  // Before the browser paints the new page, so that it never shows at full strength first.
  useLayoutEffect(() => {
    if (shown.current === pathname) return;
    shown.current = pathname;
    const element = main.current;
    // Not every browser can animate an element from script, and test environments cannot.
    if (!element || typeof element.animate !== 'function' || prefersLessMotion()) return;
    element.animate([{ opacity: pageEntrance.fromOpacity }, { opacity: 1 }], {
      duration: pageEntrance.durationMs,
      easing: pageEntrance.easing,
    });
  }, [pathname]);

  return (
    <>
      <Box
        ref={main}
        component="main"
        id="main"
        tabIndex={-1}
        sx={{ flexGrow: 1, minWidth: 0, outline: 'none' }}
      >
        <Outlet />
      </Box>
      <RouteAnnouncer pathname={pathname} />
    </>
  );
});

/**
 * Tells screen reader users which page navigation has brought them to, as a full page load
 * would. Focus stays where it was, such as on the link in the navigation.
 */
function RouteAnnouncer({ pathname }: { pathname: string }) {
  const [announcement, setAnnouncement] = useState('');
  const announced = useRef(pathname);

  useEffect(() => {
    if (announced.current === pathname) return;
    announced.current = pathname;
    // The new page has set its title by now.
    setAnnouncement(document.title);
  }, [pathname]);

  return (
    <Box aria-live="polite" aria-atomic="true" sx={visuallyHidden}>
      {announcement}
    </Box>
  );
}
