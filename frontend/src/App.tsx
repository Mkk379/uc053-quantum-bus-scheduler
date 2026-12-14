import { useEffect, useState } from 'react';
import { AdminDashboard } from './components/AdminDashboard';
import { CommuterDashboard } from './components/CommuterDashboard';

type Portal = 'commuter' | 'admin';

function detectInitialPortal(): Portal {
  if (typeof window === 'undefined') return 'commuter';
  if (window.location.hash.startsWith('#/admin') || window.location.pathname.startsWith('/admin')) {
    return 'admin';
  }
  return 'commuter';
}

export default function App() {
  const [portal, setPortal] = useState<Portal>(detectInitialPortal);

  useEffect(() => {
    const onHashOrPop = () => {
      setPortal(detectInitialPortal());
    };
    window.addEventListener('hashchange', onHashOrPop);
    window.addEventListener('popstate', onHashOrPop);
    return () => {
      window.removeEventListener('hashchange', onHashOrPop);
      window.removeEventListener('popstate', onHashOrPop);
    };
  }, []);

  const navigatePortal = (target: Portal) => {
    setPortal(target);
    if (typeof window !== 'undefined') {
      window.location.hash = target === 'admin' ? '#/admin' : '#/';
    }
  };

  if (portal === 'admin') {
    return <AdminDashboard onOpenCommuter={() => navigatePortal('commuter')} />;
  }

  return <CommuterDashboard onOpenAdmin={() => navigatePortal('admin')} />;
}
