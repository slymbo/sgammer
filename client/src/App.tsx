import { lazy, Suspense, useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './state/auth';
import { ToastProvider, FullScreenLoader } from './components/ui';
import { I18nProvider } from './i18n';
import { getSocket } from './lib/socket';
import Landing from './pages/Landing';
import { BASE } from './lib/base';

// Pages are code-split: the landing page doesn't download the charting library.
const GamePage = lazy(() => import('./pages/GamePage'));
const Home = lazy(() => import('./pages/Home'));
const LeaderboardPage = lazy(() => import('./pages/LeaderboardPage'));
const Profile = lazy(() => import('./pages/Profile'));
const Rules = lazy(() => import('./pages/Rules'));
const Legal = lazy(() => import('./pages/Legal'));

/** Session loss on the socket → re-check the token (shows the landing page if signed out). */
function SessionWatch() {
  const { refresh } = useAuth();
  useEffect(() => {
    const s = getSocket();
    const onErr = (e: Error) => { if (e.message === 'UNAUTHENTICATED') void refresh(); };
    s.on('connect_error', onErr);
    return () => { s.off('connect_error', onErr); };
  }, []);
  return null;
}

function Routed() {
  const { user, loading } = useAuth();
  const { pathname } = useLocation();
  // The legal pages are public: signed in or not.
  if (pathname === '/privacy' || pathname === '/terms') {
    return <Suspense fallback={<FullScreenLoader />}><Legal page={pathname === '/privacy' ? 'privacy' : 'terms'} /></Suspense>;
  }
  if (loading) return <FullScreenLoader />;
  if (!user) return <Landing />;
  return (
    <>
      <SessionWatch />
      <Suspense fallback={<FullScreenLoader />}>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/play" element={<GamePage />} />
          <Route path="/leaderboard" element={<LeaderboardPage />} />
          <Route path="/profile/:id" element={<Profile />} />
          <Route path="/rules" element={<Rules />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </>
  );
}

export default function App() {
  return (
    <BrowserRouter basename={BASE || undefined}>
      <I18nProvider>
        <ToastProvider>
          <AuthProvider>
            <Routed />
          </AuthProvider>
        </ToastProvider>
      </I18nProvider>
    </BrowserRouter>
  );
}
