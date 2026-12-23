import type { RouteObject } from 'react-router';
import { authRoutes } from '../app/routes';
import { AppShell } from '../layout/AppShell';
import { NotFoundPage } from '../pages/NotFoundPage';
import { RouteErrorPage } from '../pages/RouteErrorPage';
import {
  PreviewAsk,
  PreviewBanner,
  PreviewMatchCentre,
  PreviewMatchDetails,
  PreviewMatches,
  PreviewPredictions,
  PreviewState,
} from './PreviewPages';
import { sampleMatches } from './sampleMatches';

const liveMatches = sampleMatches.filter(({ status }) => status === 'live').length;

/** The same screens as the application, filled with sample data. Served at /preview by `npm run dev`. */
export const previewRoutes: RouteObject[] = [
  {
    path: '/',
    element: <AppShell liveMatches={liveMatches} banner={<PreviewBanner />} />,
    errorElement: <RouteErrorPage />,
    children: [
      { index: true, element: <PreviewMatchCentre /> },
      { path: 'matches', element: <PreviewMatches /> },
      { path: 'matches/:matchId', element: <PreviewMatchDetails /> },
      { path: 'predictions', element: <PreviewPredictions /> },
      { path: 'ask', element: <PreviewAsk /> },
      { path: 'loading', element: <PreviewState status="loading" /> },
      { path: 'error', element: <PreviewState status="error" /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
  authRoutes,
];
