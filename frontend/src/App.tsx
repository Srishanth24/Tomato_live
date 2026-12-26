import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import {
  Bike,
  ChevronRight,
  CookingPot,
  FlaskConical,
  LayoutList,
  LogOut,
  MapPin,
  Menu,
  MessageCircle,
  X
} from 'lucide-react';
import { BrowserRouter, NavLink, Route, Routes, useLocation, useNavigate, useParams } from 'react-router';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { api, expiry, readStorage, saveStorage, type Session } from './api';
import { Auth, Brand } from './features/Auth';
import { Landing } from './features/Landing';
const Customer = lazy(() => import('./features/Customer').then((module) => ({ default: module.Customer })));
const RestaurantPage = lazy(() =>
  import('./features/Operations').then((module) => ({ default: module.RestaurantPage }))
);
const RiderPage = lazy(() =>
  import('./features/Operations').then((module) => ({ default: module.RiderPage }))
);
const Demo = lazy(() => import('./features/Demo').then((module) => ({ default: module.Demo })));
import { Button } from './components/ui/primitives';
import { ErrorNotice } from './components/common';
const AdminPage = lazy(() => import('./features/Admin').then((module) => ({ default: module.AdminPage })));

const sessionKey = 'tomato.session';
function loadSession() {
  const value = readStorage<Session>(sessionKey);
  return value && expiry(value.accessToken) > Date.now() ? value : null;
}
const client = new QueryClient({
  defaultOptions: { queries: { retry: false, staleTime: 1000, refetchOnWindowFocus: true } }
});
export function roleLinks(role: Session['user']['role']) {
  if (role === 'CUSTOMER')
    return [
      { to: '/orders', label: 'Orders', icon: LayoutList },
      { to: '/tracking', label: 'Live tracking', icon: MapPin },
      { to: '/support', label: 'Support', icon: MessageCircle }
    ];
  if (role === 'RESTAURANT') return [{ to: '/', label: 'Kitchen workflow', icon: CookingPot }];
  if (role === 'RIDER') return [{ to: '/', label: 'Rider workspace', icon: Bike }];
  if (role === 'ADMIN') return [{ to: '/', label: 'Operations', icon: LayoutList }];
  return [];
}
function CustomerRoute({ session, section }: { session: Session; section: string }) {
  const { id } = useParams(),
    navigate = useNavigate();
  return (
    <Customer
      token={session.accessToken}
      scope={session.user.id}
      name={session.user.name}
      section={section}
      selected={id}
      select={(order) =>
        navigate((section === 'tracking' ? '/tracking/' : '/orders/') + encodeURIComponent(order))
      }
    />
  );
}
function Workspace() {
  const [session, setSession] = useState(loadSession),
    [drawer, setDrawer] = useState(false),
    [expired, setExpired] = useState(false);
  const [busy, setBusy] = useState(false),
    [sessionError, setSessionError] = useState<unknown>();
  const sessionEpoch = useRef(0);
  const navigate = useNavigate(),
    location = useLocation();
  const demoCapability = useQuery({
    queryKey: ['demo-availability'],
    queryFn: ({ signal }) => api.demoAvailable(signal),
    staleTime: 60000
  });
  const demoEnabled = demoCapability.data?.enabled === true;
  const inDemo = demoEnabled && location.pathname === '/demo';
  const links = session ? roleLinks(session.user.role) : [];
  function clearSession() {
    void client.cancelQueries();
    client.clear();
    saveStorage(sessionKey, null);
    setSession(null);
    navigate('/');
  }
  async function signOut(all = false) {
    if (busy || !session) return;
    sessionEpoch.current++;
    setBusy(true);
    setSessionError(null);
    try {
      await (all ? api.logoutAll(session.accessToken) : api.logout());
      clearSession();
    } catch (error) {
      setSessionError(error);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    if (inDemo || session || !readStorage(sessionKey)) return;
    let active = true;
    const epoch = sessionEpoch.current;
    api
      .refresh()
      .then((value) => {
        if (active && epoch === sessionEpoch.current) {
          saveStorage(sessionKey, value);
          setSession(value);
        }
      })
      .catch(() => {
        if (active && epoch === sessionEpoch.current) {
          saveStorage(sessionKey, null);
          setExpired(true);
        }
      });
    return () => {
      active = false;
    };
  }, [inDemo, session]);
  useEffect(() => {
    if (!session || busy) return;
    let active = true;
    const epoch = sessionEpoch.current;
    const finish = () => {
      void api
        .refresh()
        .then((value) => {
          if (active && epoch === sessionEpoch.current) {
            saveStorage(sessionKey, value);
            setSession(value);
            setExpired(false);
          }
        })
        .catch(() => {
          if (active && epoch === sessionEpoch.current) {
            setExpired(true);
            clearSession();
          }
        });
    };
    const timer = setTimeout(finish, Math.max(0, expiry(session.accessToken) - Date.now() - 5000));
    const rejected = (event: Event) => {
      if ((event as CustomEvent<string>).detail === session.accessToken) finish();
    };
    window.addEventListener('tomato:expired', rejected);
    const visibility = () => {
      if (expiry(session.accessToken) <= Date.now()) finish();
    };
    document.addEventListener('visibilitychange', visibility);
    return () => {
      active = false;
      clearTimeout(timer);
      window.removeEventListener('tomato:expired', rejected);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [session, busy]);
  useEffect(() => {
    setDrawer(false);
  }, [location.pathname]);
  useEffect(() => {
    if (!drawer) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setDrawer(false);
    };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [drawer]);
  if (location.pathname === '/demo' && demoCapability.isPending)
    return (
      <div className="public-message" role="status">
        Checking demo availability…
      </div>
    );
  if (!session && !inDemo && (location.pathname === '/' || location.pathname === '/demo'))
    return <Landing demoEnabled={demoEnabled} />;
  if (!session && !inDemo)
    return (
      <>
        {expired && (
          <div className="session-notice" role="status">
            Your session expired. Sign in to continue.
          </div>
        )}
        <Auth
          onLogin={(value) => {
            sessionEpoch.current++;
            client.clear();
            saveStorage(sessionKey, value);
            setSession(value);
            setExpired(false);
            navigate(value.user.role === 'CUSTOMER' ? '/orders' : '/');
          }}
          demo={demoEnabled ? () => navigate('/demo') : undefined}
        />
      </>
    );
  const role = session?.user.role;
  const crumb = inDemo
    ? 'Demo Lab'
    : links.find((link) => link.to !== '/' && location.pathname.startsWith(link.to))?.label ||
      links[0]?.label ||
      'Overview';
  return (
    <div className="shell">
      {drawer && <button className="scrim" aria-label="Close navigation" onClick={() => setDrawer(false)} />}
      <aside className={'rail ' + (drawer ? 'open' : '')}>
        <Brand />
        <button className="rail-close" aria-label="Close navigation" onClick={() => setDrawer(false)}>
          <X size={20} />
        </button>
        <div className="rail-label">WORKSPACE</div>
        <nav aria-label="Workspace">
          {links.map((link) => (
            <NavLink
              key={link.to}
              to={link.to}
              end={link.to === '/'}
              className={({ isActive }) =>
                'rail-link ' +
                (isActive || (link.to === '/orders' && location.pathname === '/') ? 'active' : '')
              }
            >
              <link.icon size={19} />
              {link.label}
            </NavLink>
          ))}
          {demoEnabled && (
            <NavLink to="/demo" className={({ isActive }) => 'rail-link ' + (isActive ? 'active' : '')}>
              <FlaskConical size={19} /> Demo Lab
            </NavLink>
          )}
        </nav>
        <div className="rail-bottom">
          {session ? (
            <>
              <div className="profile">
                <span>{session.user.name.slice(0, 1).toUpperCase()}</span>
                <div>
                  <strong>{session.user.name}</strong>
                  <small>{session.user.role.toLowerCase()}</small>
                </div>
              </div>
              <button className="rail-link" disabled={busy} onClick={() => void signOut()}>
                <LogOut size={18} /> Sign out
              </button>
              <button className="rail-link" disabled={busy} onClick={() => void signOut(true)}>
                Sign out all sessions
              </button>
            </>
          ) : (
            <NavLink className="rail-link" to="/">
              <LogOut size={18} /> Back to home
            </NavLink>
          )}
        </div>
      </aside>
      <div className="body">
        <div className="topbar">
          <Button
            className="menu-toggle"
            variant="ghost"
            aria-label="Open navigation"
            onClick={() => setDrawer(true)}
          >
            <Menu size={22} />
          </Button>
          <span className="crumb-root">Workspace</span>
          <ChevronRight size={15} />
          <strong>{crumb}</strong>
          {role && <span className="role-label">{role.toLowerCase()}</span>}
        </div>
        <main className="content">
          <ErrorNotice error={sessionError} />
          <Suspense fallback={<p role="status">Loading workspace...</p>}>
            {inDemo ? (
              <Demo />
            ) : (
              session &&
              (role === 'CUSTOMER' ? (
                <Routes>
                  <Route path="/orders/:id?" element={<CustomerRoute session={session} section="orders" />} />
                  <Route
                    path="/tracking/:id?"
                    element={<CustomerRoute session={session} section="tracking" />}
                  />
                  <Route
                    path="/support/:id?"
                    element={<CustomerRoute session={session} section="support" />}
                  />
                  <Route path="*" element={<CustomerRoute session={session} section="orders" />} />
                </Routes>
              ) : role === 'RESTAURANT' ? (
                <RestaurantPage key={session.user.id} token={session.accessToken} />
              ) : role === 'RIDER' ? (
                <RiderPage key={session.user.id} token={session.accessToken} scope={session.user.id} />
              ) : (
                <AdminPage token={session.accessToken} />
              ))
            )}
          </Suspense>
        </main>
      </div>
    </div>
  );
}
export function App() {
  return (
    <QueryClientProvider client={client}>
      <BrowserRouter>
        <Workspace />
      </BrowserRouter>
    </QueryClientProvider>
  );
}
