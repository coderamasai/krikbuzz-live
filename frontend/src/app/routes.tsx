import type { RouteObject } from 'react-router';
import { AuthLayout } from '../layout/AuthLayout';
import { LiveAppShell } from '../layout/LiveAppShell';
import { AskPage } from '../pages/AskPage';
import { AuthPage } from '../pages/AuthPage';
import { MatchCentrePage } from '../pages/MatchCentrePage';
import { MatchDetailsPage } from '../pages/MatchDetailsPage';
import { MatchesPage } from '../pages/MatchesPage';
import { NotFoundPage } from '../pages/NotFoundPage';
import { PredictionsPage } from '../pages/PredictionsPage';
import { RouteErrorPage } from '../pages/RouteErrorPage';

export const authRoutes: RouteObject = {
  element: <AuthLayout />,
  errorElement: <RouteErrorPage />,
  children: [
    // Keyed, so that moving between the two starts with an empty form.
    { path: 'login', element: <AuthPage key="login" mode="login" /> },
    { path: 'signup', element: <AuthPage key="signup" mode="signup" /> },
  ],
};

export const routes: RouteObject[] = [
  {
    path: '/',
    element: <LiveAppShell />,
    errorElement: <RouteErrorPage />,
    children: [
      {
        // A page that throws is replaced here, so the shell and navigation survive.
        errorElement: <RouteErrorPage />,
        children: [
          { index: true, element: <MatchCentrePage /> },
          { path: 'matches', element: <MatchesPage /> },
          { path: 'matches/:matchId', element: <MatchDetailsPage /> },
          { path: 'predictions', element: <PredictionsPage /> },
          { path: 'ask', element: <AskPage /> },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
  authRoutes,
];
