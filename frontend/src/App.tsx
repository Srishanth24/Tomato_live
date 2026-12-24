import { lazy, Suspense, useEffect, useState } from 'react';
import { Bike, ChevronRight, CookingPot, FlaskConical, LayoutList, LogOut, MapPin, Menu, MessageCircle, X } from 'lucide-react';
import { BrowserRouter, NavLink, Route, Routes, useLocation, useNavigate, useParams } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expiry, readStorage, saveStorage, type Session } from './api';
import { Auth, Brand } from './features/Auth';
const Customer = lazy(() => import('./features/Customer').then(module => ({ default: module.Customer })));
const RestaurantPage = lazy(() => import('./features/Operations').then(module => ({ default: module.RestaurantPage })));
const RiderPage = lazy(() => import('./features/Operations').then(module => ({ default: module.RiderPage })));
const Demo = import.meta.env.DEV ? lazy(() => import('./features/Demo').then(module => ({ default: module.Demo }))) : () => null;
import { Button } from './components/ui/primitives';
import { PageHead } from './components/common';

const demoEnabled = import.meta.env.DEV && import.meta.env.VITE_ENABLE_DEMO === 'true';
const sessionKey = 'tomato.session';
function loadSession() {
  const value = readStorage<Session>(sessionKey);
  return value && expiry(value.accessToken) > Date.now() ? value : null;
}
const client = new QueryClient({
  defaultOptions: { queries: { retry: false, staleTime: 1000, refetchOnWindowFocus: true } }
});
export function roleLinks(role: Session['user']['role']) {
  if (role === 'CUSTOMER') return [{to:'/orders',label:'Orders',icon:LayoutList},{to:'/tracking',label:'Live tracking',icon:MapPin},{to:'/support',label:'Support',icon:MessageCircle}];
  if (role === 'RESTAURANT') return [{to:'/',label:'Kitchen workflow',icon:CookingPot}];
  if (role === 'RIDER') return [{to:'/',label:'Rider workspace',icon:Bike}];
  return [];
}
function CustomerRoute({ session, section }: { session:Session; section:string }) {
  const { id } = useParams(), navigate = useNavigate();
  return <Customer token={session.accessToken} scope={session.user.id} name={session.user.name} section={section} selected={id} select={order => navigate((section === 'tracking' ? '/tracking/' : '/orders/') + encodeURIComponent(order))}/>;
}
function Workspace() {
  const [session,setSession] = useState(loadSession), [drawer,setDrawer] = useState(false), [expired,setExpired] = useState(false);
  const navigate = useNavigate(), location = useLocation();
  const inDemo = demoEnabled && location.pathname === '/demo';
  const links = session ? roleLinks(session.user.role) : [];
  function signOut() {
    void client.cancelQueries(); client.clear(); saveStorage(sessionKey,null); setSession(null); navigate('/');
  }
  useEffect(() => {
    if (!session) return;
    const finish = () => { setExpired(true); signOut(); };
    const timer = setTimeout(finish, Math.max(0,expiry(session.accessToken)-Date.now()));
    const rejected = (event: Event) => { if ((event as CustomEvent<string>).detail === session.accessToken) finish(); };
    window.addEventListener('tomato:expired',rejected);
    const visibility = () => { if (expiry(session.accessToken) <= Date.now()) finish(); };
    document.addEventListener('visibilitychange',visibility);
    return () => { clearTimeout(timer); window.removeEventListener('tomato:expired',rejected); document.removeEventListener('visibilitychange',visibility); };
  },[session]);
  useEffect(() => { setDrawer(false); },[location.pathname]);
  useEffect(() => {
    if (!drawer) return;
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setDrawer(false); };
    document.addEventListener('keydown',escape);
    return () => document.removeEventListener('keydown',escape);
  },[drawer]);
  if (!session && !inDemo) return <>{expired && <div className="session-notice" role="status">Your session expired. Sign in to continue.</div>}<Auth onLogin={value => { client.clear(); saveStorage(sessionKey,value); setSession(value); setExpired(false); navigate(value.user.role === 'CUSTOMER' ? '/orders' : '/'); }} demo={demoEnabled ? () => navigate('/demo') : undefined}/></>;
  const role = session?.user.role;
  const crumb = inDemo ? 'Demo Lab' : links.find(link => link.to !== '/' && location.pathname.startsWith(link.to))?.label || links[0]?.label || 'Overview';
  return <div className="shell">
    {drawer && <button className="scrim" aria-label="Close navigation" onClick={() => setDrawer(false)}/>}
    <aside className={'rail ' + (drawer ? 'open' : '')}>
      <Brand/>
      <button className="rail-close" aria-label="Close navigation" onClick={() => setDrawer(false)}><X size={20}/></button>
      <div className="rail-label">WORKSPACE</div>
      <nav aria-label="Workspace">{links.map(link => <NavLink key={link.to} to={link.to} end={link.to==='/'} className={({isActive}) => 'rail-link ' + (isActive || (link.to === '/orders' && location.pathname === '/') ? 'active' : '')}><link.icon size={19}/>{link.label}</NavLink>)}
      {demoEnabled && <NavLink to="/demo" className={({isActive}) => 'rail-link ' + (isActive ? 'active' : '')}><FlaskConical size={19}/> Demo Lab</NavLink>}</nav>
      <div className="rail-bottom">{session ? <><div className="profile"><span>{session.user.name.slice(0,1).toUpperCase()}</span><div><strong>{session.user.name}</strong><small>{session.user.role.toLowerCase()}</small></div></div><button className="rail-link" onClick={signOut}><LogOut size={18}/> Sign out</button></> : <NavLink className="rail-link" to="/"><LogOut size={18}/> Back to sign in</NavLink>}</div>
    </aside>
    <div className="body">
      <div className="topbar"><Button className="menu-toggle" variant="ghost" aria-label="Open navigation" onClick={() => setDrawer(true)}><Menu size={22}/></Button><span className="crumb-root">Workspace</span><ChevronRight size={15}/><strong>{crumb}</strong>{role && <span className="role-label">{role.toLowerCase()}</span>}</div>
      <main className="content"><Suspense fallback={<p role="status">Loading workspace...</p>}>
        {inDemo ? <Demo/> : session && (
          role === 'CUSTOMER' ? <Routes><Route path="/orders/:id?" element={<CustomerRoute session={session} section="orders"/>}/><Route path="/tracking/:id?" element={<CustomerRoute session={session} section="tracking"/>}/><Route path="/support/:id?" element={<CustomerRoute session={session} section="support"/>}/><Route path="*" element={<CustomerRoute session={session} section="orders"/>}/></Routes> :
          role === 'RESTAURANT' ? <RestaurantPage key={session.user.id} token={session.accessToken}/> : role === 'RIDER' ? <RiderPage key={session.user.id} token={session.accessToken} scope={session.user.id}/> : <PageHead title="Workspace" description="No administrative dashboard is available for this account."/>
        )}
      </Suspense></main>
    </div>
  </div>;
}
export function App() { return <QueryClientProvider client={client}><BrowserRouter><Workspace/></BrowserRouter></QueryClientProvider>; }
