import { useEffect, useState } from 'react';
import { useConnection } from './state/ConnectionProvider';
import { Home } from './pages/Home';
import { Join } from './pages/Join';
import { Session } from './pages/Session';

export function navigate(to: string): void {
  if (window.location.pathname + window.location.search === to) return;
  window.history.pushState({}, '', to);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

function usePathname(): string {
  const [path, setPath] = useState(() => window.location.pathname);
  useEffect(() => {
    const onPop = () => setPath(window.location.pathname);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  return path;
}

export function App() {
  const path = usePathname();
  const { phase } = useConnection();

  useEffect(() => {
    if (phase === 'connected' && path !== '/session') navigate('/session');
  }, [phase, path]);

  if (path === '/join') return <Join />;
  if (path === '/session') return <Session />;
  return <Home />;
}
