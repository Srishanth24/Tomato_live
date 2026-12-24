import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Bike, Check, ChevronRight, LocateFixed, MapPin, Power, Radio, X } from 'lucide-react';
import { api, ApiError, saveStorage, readStorage, type Order, type Point, type Status } from '../api';
import { pointOf } from '../orderIntent';
import { Badge, Empty, ErrorNotice, Field, PageHead, SectionHead, amount } from '../components/common';
import { Button, Card, Input } from '../components/ui/primitives';
import { DeliveryMap } from '../components/DeliveryMap';

const transitions: { status: Status; label: string; from: Status[] }[] = [
  {status:'ACCEPTED',label:'Accept order',from:['PLACED']},
  {status:'READY',label:'Mark ready',from:['ACCEPTED']},
  {status:'PICKED_UP',label:'Confirm pickup',from:['READY']},
  {status:'DELIVERED',label:'Confirm delivery',from:['PICKED_UP']},
  {status:'CANCELLED',label:'Cancel order',from:['PLACED','ACCEPTED','READY']}
];
export function Restaurant({ token, orderId, status, onUpdate }: { token: string; orderId?: string; status?: Status; onUpdate?: (order: Order) => void }) {
  const [input,setInput] = useState(orderId || ''), [last,setLast] = useState<Order>(), [busy,setBusy] = useState(false);
  const [error,setError] = useState<unknown>(), [confirm,setConfirm] = useState(false);
  const current = status ?? (last?.id === input.trim() ? last?.status : undefined);
  async function update(next: Status) {
    if (busy || !input.trim()) return;
    if (next === 'CANCELLED' && !confirm) { setConfirm(true); return; }
    setBusy(true); setError(null); setConfirm(false);
    try { const order = await api.status(token,input.trim(),next); setLast(order); onUpdate?.(order); }
    catch (err) {
      if (err instanceof ApiError && err.code === 'INVALID_ORDER_TRANSITION') setLast(undefined);
      setError(err);
    } finally { setBusy(false); }
  }
  return <Card><SectionHead title="Kitchen workflow" detail="Enter an order ID shared with your restaurant."/>
    <Field label="Order ID"><Input value={input} readOnly={!!orderId} maxLength={100} onChange={e => { setInput(e.target.value); setError(null); setConfirm(false); }} placeholder="Paste the order ID"/></Field>
    {current && <p className="confirmed">Latest known status <Badge value={current}/></p>}
    <div className="workflow">{transitions.map(step => <Button key={step.status} variant={step.status === 'CANCELLED' ? 'danger' : 'outline'} disabled={busy || !input.trim() || (!!current && !step.from.includes(current))} onClick={() => void update(step.status)}>{step.status === 'CANCELLED' && confirm ? 'Confirm cancellation' : step.label}<ChevronRight size={16}/></Button>)}</div>
    {confirm && <Button variant="ghost" onClick={() => setConfirm(false)}>Keep order</Button>}
    <ErrorNotice error={error}/><p className="muted">The API checks restaurant ownership, payment and eligible transitions. A restaurant order list is unavailable.</p>
  </Card>;
}
export function Rider({ token, scope, actorId, demo = false, workPoint, onAssigned }: { token: string; scope: string; actorId?: string; demo?: boolean; workPoint?: Point; onAssigned?: (order: Order) => void }) {
  const [rider,setRider] = useState(actorId || readStorage<string>('tomato.rider.' + scope) || '');
  const [input,setInput] = useState(rider), [availability,setAvailability] = useState<boolean>();
  const [lat,setLat] = useState(workPoint ? String(workPoint.latitude) : ''), [lng,setLng] = useState(workPoint ? String(workPoint.longitude) : '');
  const [point,setPoint] = useState<Point | null>(null), [mode,setMode] = useState<'manual'|'browser'|null>(null);
  const [last,setLast] = useState<string>(), [error,setError] = useState<unknown>();
  const [assignment,setAssignment] = useState<Order>(), [availabilityBusy,setAvailabilityBusy] = useState(false);
  const [working,setWorking] = useState<string>(), [message,setMessage] = useState('');
  const query = useQuery({ queryKey:['offers',token,rider], enabled:!!rider,
    queryFn: ({signal}) => api.offers(token,rider,signal),
    refetchInterval: q => q.state.error instanceof ApiError ? ([401,403,404].includes(q.state.error.status) ? false : Math.max(q.state.error.retryAfterMs || 0,5000)) : 3000 });
  const pointRef = useRef(point); pointRef.current = point;
  useEffect(() => {
    if (!mode || !rider) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined, watch: number | undefined, busy = false;
    const stop = () => { controller.abort(); clearTimeout(timer); if (watch !== undefined) navigator.geolocation.clearWatch(watch); };
    async function send() {
      if (busy || controller.signal.aborted) return;
      const location = pointRef.current;
      if (!location) return;
      busy = true;
      let wait = 5000;
      const start = Date.now();
      try {
        const saved = await api.location(token,rider,location,controller.signal);
        if (!controller.signal.aborted) { setLast(saved.timestamp); setError(null); }
      } catch (reason) {
        if (!controller.signal.aborted) {
          setError(reason);
          if (reason instanceof ApiError) {
            if ([401,403,404].includes(reason.status)) { stop(); setMode(null); return; }
            wait = Math.max(wait,reason.retryAfterMs || 0);
          }
        }
      } finally {
        busy = false;
        if (!controller.signal.aborted) timer = setTimeout(() => void send(),Math.max(0,wait-(Date.now()-start)));
      }
    }
    if (mode === 'browser') {
      if (!navigator.geolocation) { setError(new Error('Geolocation is unavailable in this browser.')); setMode(null); return stop; }
      watch = navigator.geolocation.watchPosition(
        result => {
          if (controller.signal.aborted) return;
          const next = pointOf(String(result.coords.latitude),String(result.coords.longitude));
          if (!next) { setError(new Error('This location is outside the supported map bounds.')); return; }
          pointRef.current = next; setPoint(next);
          if (!busy && !timer) void send();
        },
        reason => { setError(new Error(reason.message || 'Location permission was denied.')); stop(); setMode(null); },
        { enableHighAccuracy: false, maximumAge: 5000, timeout: 12000 }
      );
    } else void send();
    return stop;
  },[token,rider,mode]);
  function bind(e: FormEvent) {
    e.preventDefault();
    const next = input.trim(); if (next === rider) return;
    setMode(null); setRider(next); setPoint(null); setLast(undefined); setAvailability(undefined); setAssignment(undefined); setError(null); saveStorage('tomato.rider.' + scope,next);
  }
  async function available(next: boolean) {
    setAvailabilityBusy(true); setError(null);
    if (!next) setMode(null);
    try { setAvailability((await api.available(token,rider,next)).isAvailable); }
    catch (err) { setError(err); } finally { setAvailabilityBusy(false); }
  }
  function manual() {
    const next = pointOf(lat,lng);
    if (!next) { setError(new Error('Enter valid latitude and longitude.')); return; }
    pointRef.current = next; setPoint(next); setError(null); setMode('manual');
  }
  async function action(offer: string, accept: boolean) {
    if (working) return;
    setWorking(offer); setError(null); setMessage('');
    try {
      if (accept) { const result = await api.accept(token,rider,offer); setAssignment(result.order); onAssigned?.(result.order); setMessage('Assignment confirmed by the API.'); }
      else { await api.reject(token,rider,offer); setMessage('Offer rejected.'); }
    } catch (err) { setError(err); }
    finally { setWorking(undefined); void query.refetch(); }
  }
  return <div className="workspace-grid rider-grid">
    <Card><SectionHead title="Rider location" action={<span className="section-icon"><MapPin size={20}/></span>}/>
      {!actorId && <form className="inline-form" onSubmit={bind}><Input aria-label="Rider profile ID" placeholder="Rider profile ID" required maxLength={100} value={input} onChange={e => setInput(e.target.value)}/><Button disabled={availabilityBusy || !!working} variant="outline" type="submit">Use ID</Button></form>}
      {!rider && <p className="muted">Enter your rider profile ID. The sign-in response contains your user ID only.</p>}
      <div className="subhead"><strong>Availability</strong>{availability === undefined ? <span className="muted">Unconfirmed</span> : <Badge value={availability ? 'ONLINE' : 'OFFLINE'}/>}</div>
      <div className="actions"><Button disabled={!rider || availabilityBusy} variant="outline" onClick={() => void available(true)}><Power size={16}/> Go online</Button><Button disabled={!rider || availabilityBusy} variant="outline" onClick={() => void available(false)}>Go offline</Button></div>
      <DeliveryMap point={point}/>
      <p className="muted">{last ? 'Last location sent at ' + new Date(last).toLocaleTimeString() : 'No location sent in this view.'}</p>
      <div className="actions"><Button disabled={!rider || !!mode} onClick={() => { setPoint(null); setError(null); setMode('browser'); }}><LocateFixed size={16}/> Use my location</Button>{mode && <Button variant="outline" onClick={() => setMode(null)}>Stop location pings</Button>}</div>
      {demo && <><div className="form-grid"><Field label="Latitude"><Input value={lat} onChange={e => setLat(e.target.value)}/></Field><Field label="Longitude"><Input value={lng} onChange={e => setLng(e.target.value)}/></Field></div><Button disabled={!rider || mode === 'browser'} variant="outline" onClick={manual}><Radio size={16}/>{mode === 'manual' ? 'Update ping coordinates' : 'Start manual pings'}</Button></>}
      <ErrorNotice error={error}/>
    </Card>
    <Card><SectionHead title="Incoming offers" detail="Offers refresh automatically. The API confirms whether an offer is still available." action={<span className="section-icon"><Bike size={20}/></span>}/>
      <ErrorNotice error={query.error}/>{rider && query.isPending && <p role="status">Checking for offers…</p>}
      {!query.isError && (!rider || (query.data && !query.data.length)) && <Empty title="No offers to show">{rider ? 'Keep your availability and location current to receive offers.' : 'Connect your rider profile to see incoming offers.'}</Empty>}
      {query.data?.map(offer => <div className="offer" key={offer.offer_id}><div><small>ORDER</small><strong>#{offer.order_id.slice(-8)}</strong></div><div className="actions"><Button disabled={!!working} onClick={() => void action(offer.offer_id,true)}><Check size={16}/> Accept</Button><Button disabled={!!working} variant="outline" onClick={() => void action(offer.offer_id,false)}><X size={16}/> Reject</Button></div></div>)}
      {message && <p className="success" role="status">{message}</p>}
      {assignment && <div className="assignment"><h3>Confirmed assignment</h3><code>{assignment.id}</code><div className="subhead"><Badge value={assignment.status}/><strong>Total {amount(assignment.total)}</strong></div><p className="muted">Status and total reflect the acceptance response.</p></div>}
    </Card>
  </div>;
}
export function RestaurantPage({ token }: { token:string }) { return <><PageHead title="Restaurant" description="Move your orders from acceptance through delivery."/><Restaurant token={token}/></>; }
export function RiderPage({ token, scope }: { token:string; scope:string }) { return <><PageHead title="Rider" description="Manage your availability, location and delivery offers."/><Rider token={token} scope={scope}/></>; }
