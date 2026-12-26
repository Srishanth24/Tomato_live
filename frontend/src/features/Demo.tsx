import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Bike, Check, FlaskConical } from 'lucide-react';
import {
  api,
  ApiError,
  expiry,
  isTerminal,
  readStorage,
  saveStorage,
  type Actors,
  type Actor,
  type Offer,
  type OrderInput,
  type OrderDetail
} from '../api';
import { amount, Badge, date, ErrorNotice, PageHead, SectionHead } from '../components/common';
import { Button, Card } from '../components/ui/primitives';
import { observeDemoRequests, type RequestSample } from '../demoInspection';
import { Checkout } from './Checkout';
import { Support, Tracking } from './Customer';
import { demoFeatures, demoTabs, FeatureCards, type DemoTab, type Feature } from './DemoFeatures';
import { CapacityProbe } from './CapacityProbe';

const prefix = 'tomato.interactive.';
const destination = { latitude: 17.391, longitude: 78.496 };
const path = [
  { latitude: 17.385, longitude: 78.4901 },
  { latitude: 17.387, longitude: 78.492 },
  { latitude: 17.389, longitude: 78.494 },
  destination
];
const farPoint = { latitude: 17.385, longitude: 78.5057 };
type Attempt = { order: string; body: OrderInput; key: string };
type RiderOffer = { actor: Actor; offer: Offer };
async function outcome(run: () => Promise<unknown>) {
  try {
    await run();
    return 'Succeeded';
  } catch (error) {
    if (error instanceof ApiError) return 'HTTP ' + error.status + ' ' + error.code;
    throw error;
  }
}
type Signal = { type: string; timestamp?: string };
const milestones = ['Order', 'Payment', 'Kitchen', 'Dispatch', 'Pickup', 'Delivery'];

export function demoProgress(order?: OrderDetail) {
  if (!order) return 0;
  if (order.status === 'DELIVERED') return 6;
  if (order.status === 'PICKED_UP') return 5;
  if (order.rider) return 4;
  if (order.status === 'READY') return 3;
  if (order.paymentStatus === 'SUCCEEDED') return 2;
  return 1;
}

function activeActors() {
  const actors = readStorage<Actors>(prefix + 'actors');
  return actors &&
    actors.riders.length === 2 &&
    [...actors.customers, ...actors.restaurants, ...actors.riders].every(
      (actor) => actor && expiry(actor.token) > Date.now()
    )
    ? actors
    : null;
}

export function Demo() {
  const [actors, setActors] = useState(activeActors);
  const [orderId, setOrderId] = useState(() =>
    activeActors() ? readStorage<string>(prefix + 'order') : null
  );
  const [role, setRole] = useState<DemoTab>(() =>
    activeActors() ? (readStorage<DemoTab>(prefix + 'tab') ?? 'Customer') : 'Overview'
  );
  const [feature, setFeature] = useState<Feature | null>(() => readStorage(prefix + 'feature'));
  const [feedback, setFeedback] = useState('');
  const [attempt, setAttempt] = useState<Attempt | null>(() =>
    activeActors() ? readStorage(prefix + 'attempt') : null
  );
  const [replayId, setReplayId] = useState<string>();
  const [secondOrder, setSecondOrder] = useState(() =>
    activeActors() ? readStorage<string>(prefix + 'second') : null
  );
  const [probeDone, setProbeDone] = useState(false);
  const [until, setUntil] = useState(() => readStorage<number>(prefix + 'cooldown') || 0);
  const [now, setNow] = useState(Date.now);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [pingError, setPingError] = useState<unknown>();
  const [pings, setPings] = useState(false);
  const [alternatePings, setAlternatePings] = useState(false);
  const [available, setAvailable] = useState(true);
  const [pingTime, setPingTime] = useState<string>();
  const [pingCoordinates, setPingCoordinates] = useState<{ latitude: number; longitude: number }>();
  const [position, setPosition] = useState(0);
  const positionRef = useRef(0);
  const moving = useRef(false);
  const [samples, setSamples] = useState<RequestSample[]>([]);
  const [signal, setSignal] = useState<Signal>();
  const [eventTrail, setEventTrail] = useState<Signal[]>([]);
  const [trackingReviewed, setTrackingReviewed] = useState(false);
  const [supportAnswered, setSupportAnswered] = useState(false);
  useEffect(() => {
    saveStorage(prefix + 'tab', role);
  }, [role]);
  const lastOffer = useRef<RiderOffer | null>(null);
  const customer = actors?.customers[0];
  const restaurant = actors?.restaurants[0];
  const rider = actors?.riders[0];
  const alternate = actors?.riders[1];
  const riderProfile = useQuery({
    queryKey: ['demo-rider-profile', rider?.id],
    enabled: !!rider && role === 'Rider' && feature === 'location',
    queryFn: ({ signal }) => api.me(rider!.token, signal)
  });
  useEffect(() => {
    if (riderProfile.data?.rider) setAvailable(riderProfile.data.rider.isAvailable);
  }, [riderProfile.data]);
  const detail = useQuery({
    queryKey: ['detail', customer?.token, orderId],
    enabled: !!customer && !!orderId,
    queryFn: ({ signal }) => api.detail(customer!.token, orderId!, signal),
    refetchInterval: (query) => (isTerminal(query.state.data?.status) ? false : 5000)
  });
  const order = detail.data;
  const assignedRiderId = useRef<string | undefined>(undefined);
  assignedRiderId.current = order?.rider?.id;
  const usingAlternate = !!alternate && order?.rider?.id === alternate.id;
  const assignedPingsRunning = usingAlternate ? alternatePings : pings;
  const ended = isTerminal(order?.status);
  const waiting = order?.status === 'READY' && !order.rider;
  const offers = useQuery({
    queryKey: ['demo-offers', rider?.id],
    enabled: !!rider && waiting,
    queryFn: async ({ signal }) =>
      (
        await Promise.all(
          actors!.riders.map(async (actor) =>
            (await api.myOffers(actor.token, signal)).map((offer) => ({ actor, offer }))
          )
        )
      ).flat(),
    refetchInterval: (query) =>
      query.state.error instanceof ApiError ? Math.max(query.state.error.retryAfterMs, 5000) : 1000
  });
  const currentOffer = waiting ? offers.data?.find(({ offer }) => offer.order_id === orderId) : undefined;
  const offer = currentOffer?.offer;
  const offeredRider = currentOffer?.actor;
  useEffect(() => {
    if (currentOffer && !lastOffer.current) lastOffer.current = currentOffer;
  }, [currentOffer]);
  const expiryOriginal = lastOffer.current;
  const seconds = offer?.expires_at ? Math.max(0, Math.ceil((Date.parse(offer.expires_at) - now) / 1000)) : 0;
  const classifyProgress = demoProgress(order);

  useEffect(
    () => observeDemoRequests((sample) => setSamples((previous) => [sample, ...previous].slice(0, 8))),
    []
  );
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);
  const clear = useCallback(() => {
    setActors(null);
    setOrderId(null);
    setPings(false);
    setAlternatePings(false);
    setAvailable(true);
    setAttempt(null);
    setReplayId(undefined);
    setSecondOrder(null);
    setProbeDone(false);
    lastOffer.current = null;
    setPingTime(undefined);
    setPingCoordinates(undefined);
    setSignal(undefined);
    setEventTrail([]);
    setTrackingReviewed(false);
    setSupportAnswered(false);
    setPosition(0);
    positionRef.current = 0;
    moving.current = false;
    setSamples([]);
    setRole('Overview');
    saveStorage(prefix + 'actors', null);
    saveStorage(prefix + 'order', null);
    saveStorage(prefix + 'attempt', null);
    saveStorage(prefix + 'second', null);
  }, []);
  useEffect(() => {
    if (!actors) return;
    const tokens = [...actors.customers, ...actors.restaurants, ...actors.riders].map((actor) => actor.token);
    const expire = () => {
      clear();
      setError(new Error('This demo session expired. Start another when provisioning is available.'));
    };
    const timer = setTimeout(expire, Math.max(0, Math.min(...tokens.map(expiry)) - Date.now()));
    const rejected = (event: Event) => {
      if (tokens.includes((event as CustomEvent<string>).detail)) expire();
    };
    window.addEventListener('tomato:expired', rejected);
    return () => {
      window.removeEventListener('tomato:expired', rejected);
      clearTimeout(timer);
    };
  }, [actors, clear]);

  useEffect(() => {
    if (!rider || !alternate || (ended && !secondOrder) || (!pings && !alternatePings)) return;
    const lifetime = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      let delay = 5000;
      const started = performance.now();
      const sentPosition = positionRef.current;
      const activeId = assignedRiderId.current;
      const sendingRiders = [...(pings ? [rider] : []), ...(alternatePings ? [alternate] : [])];
      try {
        const results = await Promise.allSettled(
          sendingRiders.map((actor) =>
            api.location(
              actor.token,
              actor.id,
              actor.id === activeId || actor.id === rider.id ? path[sentPosition] : farPoint,
              lifetime.signal
            )
          )
        );
        if (lifetime.signal.aborted) return;
        const preferredIndex = activeId ? sendingRiders.findIndex((actor) => actor.id === activeId) : 0;
        const preferred = results[preferredIndex];
        if (preferred?.status === 'fulfilled') {
          setPingTime(preferred.value.timestamp);
          setPingCoordinates(preferred.value);
          if (activeId && moving.current && sentPosition > 0 && positionRef.current === sentPosition) {
            if (sentPosition < path.length - 1) {
              positionRef.current++;
              setPosition(positionRef.current);
            } else {
              moving.current = false;
            }
          }
        }
        let pingFailure: unknown;
        results.forEach((result, index) => {
          if (result.status === 'fulfilled') return;
          const failure = result.reason;
          if (!pingFailure || index === preferredIndex) pingFailure = failure;
          if (failure instanceof ApiError) {
            delay = Math.max(delay, failure.retryAfterMs);
            if ([401, 403, 404].includes(failure.status)) {
              if (sendingRiders[index].id === rider.id) setPings(false);
              else setAlternatePings(false);
            }
          }
        });
        setPingError(pingFailure);
      } finally {
        if (!lifetime.signal.aborted)
          timer = setTimeout(() => void tick(), Math.max(0, delay - (performance.now() - started)));
      }
    };
    void tick();
    return () => {
      clearTimeout(timer);
      lifetime.abort();
    };
  }, [pings, alternatePings, rider, alternate, ended, secondOrder]);
  const received = useCallback((event: Signal) => {
    setSignal(event);
    setEventTrail((previous) => [event, ...previous].slice(0, 5));
  }, []);
  useEffect(() => {
    if (role === 'Live Tracking' && order?.status === 'PICKED_UP' && signal) setTrackingReviewed(true);
  }, [role, order?.status, signal]);

  async function provision() {
    if (busy || Date.now() < until) return;
    setBusy(true);
    setError(null);
    try {
      const result = await api.startDemo(feature === 'capacity' ? 'capacity' : 'guided');
      saveStorage(prefix + 'actors', result);
      setActors(result);
      setRole('Customer');
      setFeedback('Synthetic session provisioned.');
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 429) {
        const cooldown = Date.now() + (failure.retryAfterMs || 300000);
        saveStorage(prefix + 'cooldown', cooldown);
        setUntil(cooldown);
      }
      setError(failure);
    } finally {
      setBusy(false);
    }
  }

  async function perform(
    run: () => Promise<unknown>,
    refreshOffers = false,
    message = 'The API accepted this action.'
  ) {
    if (busy) return;
    setBusy(true);
    setError(null);
    setFeedback('');
    try {
      const result = await run();
      setFeedback(typeof result === 'string' ? result : message);
    } catch (failure) {
      setError(failure);
    } finally {
      if (orderId) await detail.refetch();
      if (refreshOffers && waiting) await offers.refetch();
      setBusy(false);
    }
  }

  function selectFeature(next: Feature) {
    saveStorage(prefix + 'feature', next);
    setFeature(next);
    if (actors) setRole(demoFeatures.find((item) => item.id === next)!.tab);
  }

  const activeRider = order?.rider?.id === alternate?.id ? alternate : rider;
  const moved = position > 0 && path.slice(1).some((point) => point.latitude === pingCoordinates?.latitude);
  const routeComplete =
    moved &&
    pingCoordinates?.latitude === destination.latitude &&
    pingCoordinates?.longitude === destination.longitude;
  const nextTab: DemoTab =
    !order || (order.status === 'PLACED' && order.paymentStatus === 'PENDING')
      ? 'Customer'
      : ['PLACED', 'ACCEPTED'].includes(order.status)
        ? 'Restaurant'
        : ended || (order.status === 'PICKED_UP' && moved && !trackingReviewed)
          ? 'Live Tracking'
          : order.status === 'PICKED_UP' && moved && !supportAnswered
            ? 'AI Support'
            : 'Rider';
  const selected = demoFeatures.find((item) => item.id === feature);
  const expireAt = expiryOriginal?.offer.expires_at;
  const priorExpired = !!expireAt && Date.parse(expireAt) <= now;
  const riderLabel = (actor?: Actor) => (actor?.id === alternate?.id ? 'Rider 2' : 'Rider 1');

  return (
    <div className="guided-demo">
      <PageHead
        title="Demo Lab"
        description="Take one synthetic order from menu to doorstep on a real assessment backend."
      />
      <ErrorNotice error={error || detail.error || (role === 'Live Tracking' && pingError)} />
      {feedback && (
        <p className="demo-feedback" role="status">
          {feedback}
        </p>
      )}
      {!customer || !restaurant || !rider ? (
        <Card className="demo-welcome">
          <span className="section-icon">
            <FlaskConical size={23} />
          </span>
          <SectionHead
            title="Start an interactive delivery"
            detail="Switch between three test accounts in this tab. Payment and rider coordinates are simulated."
          />
          <ol className="demo-preview">
            {milestones.map((name) => (
              <li key={name}>{name}</li>
            ))}
          </ol>
          <Button disabled={busy || now < until} onClick={() => void provision()}>
            {busy
              ? 'Starting session…'
              : now < until
                ? 'Start again in ' + Math.ceil((until - now) / 1000) + 's'
                : feature === 'capacity'
                  ? 'Start capacity session'
                  : 'Start demo session'}
            <ArrowRight size={17} />
          </Button>
          {selected && (
            <p className="muted">
              {selected.name} · {selected.detail}
            </p>
          )}
          <FeatureCards selected={feature} select={selectFeature} />
        </Card>
      ) : (
        <>
          <nav className="demo-center-tabs" aria-label="Demo workspaces">
            {demoTabs.map((tab) => (
              <button key={tab} aria-pressed={role === tab} onClick={() => setRole(tab)}>
                {tab}
              </button>
            ))}
          </nav>
          <ol className="demo-progress" aria-label="Delivery progress">
            {milestones.map((name, index) => (
              <li
                key={name}
                className={index < classifyProgress ? 'complete' : ''}
                aria-current={!ended && index === classifyProgress ? 'step' : undefined}
              >
                <span>{index < classifyProgress ? <Check size={15} /> : index + 1}</span>
                {name}
              </li>
            ))}
          </ol>
          <div className="guided-grid">
            <Card className="demo-work">
              <div className="actions demo-guide-controls">
                <Button
                  variant="outline"
                  disabled={role === 'Overview'}
                  onClick={() => setRole(demoTabs[demoTabs.indexOf(role) - 1])}
                >
                  Previous step
                </Button>
                <Button variant="outline" disabled={nextTab === role} onClick={() => setRole(nextTab)}>
                  Next step <ArrowRight size={16} />
                </Button>
                {!ended && <span className="muted">Continue in {nextTab}</span>}
                {role === 'Overview' && (
                  <Button
                    variant="ghost"
                    disabled={busy}
                    onClick={() => {
                      clear();
                      setError(null);
                      setFeedback('Previous session cleared from this tab.');
                    }}
                  >
                    Start new demo
                  </Button>
                )}
              </div>
              {selected && (
                <p className="muted">
                  {selected.name} · {selected.detail}
                </p>
              )}
              {role === 'Overview' && (
                <div className="form-stack">
                  <SectionHead
                    title="Explore backend behavior"
                    detail="Choose a feature or continue the guided delivery. All observations use the same session and order."
                  />
                  {feature === 'auth' && (
                    <Button
                      disabled={busy}
                      onClick={() =>
                        void perform(async () => {
                          const profiles = await Promise.all(
                            [customer, restaurant, rider].map((actor) => api.me(actor.token))
                          );
                          const denied = order
                            ? await outcome(() => api.detail(rider.token, order.id))
                            : await outcome(() => api.kitchenOrders(customer.token, 'active'));
                          return (
                            'Authenticated roles: ' +
                            profiles.map(({ role }) => role).join(', ') +
                            '. Unauthorized request: ' +
                            denied
                          );
                        })
                      }
                    >
                      Check roles and unauthorized access
                    </Button>
                  )}
                  <FeatureCards selected={feature} select={selectFeature} />
                </div>
              )}
              {role === 'Customer' && !orderId && (
                <>
                  <SectionHead
                    title="Choose your meal"
                    detail="Select quantities from the test kitchen’s real menu. The API calculates the final price."
                  />
                  <Checkout
                    token={customer.token}
                    scope={customer.id}
                    demo={{ restaurantId: restaurant.id, destination }}
                    onCreated={(id, total, request) => {
                      const original = { order: id, ...request };
                      saveStorage(prefix + 'attempt', original);
                      setAttempt(original);
                      saveStorage(prefix + 'order', id);
                      setOrderId(id);
                      setFeedback('Order created at the server-calculated total of ' + amount(total) + '.');
                    }}
                  />
                </>
              )}
              {orderId && !order && detail.isPending && (
                <p className="skeleton-line" role="status">
                  Loading your order…
                </p>
              )}
              {order && (
                <div className="demo-order-summary">
                  <span>
                    Order #{order.id.slice(-8)} · {amount(order.total)}
                  </span>
                  <Badge value={order.status} />
                  <Badge value={order.paymentStatus} />
                </div>
              )}
              {role === 'Customer' && order && (
                <div className="form-stack">
                  {attempt && (
                    <div className="form-stack demo-feature-panel">
                      <Button
                        variant="outline"
                        disabled={busy}
                        onClick={() =>
                          void perform(async () => {
                            const repeated = await api.create(customer.token, attempt.body, attempt.key);
                            setReplayId(repeated.id);
                            return repeated.id === attempt.order
                              ? 'Checkout replay returned the original order.'
                              : 'Checkout returned a different order.';
                          })
                        }
                      >
                        Retry with the same idempotency key
                      </Button>
                      {replayId && (
                        <p className="demo-identifiers">
                          First order <code>{attempt.order}</code>
                          <br />
                          Replay order <code>{replayId}</code>
                        </p>
                      )}
                    </div>
                  )}
                  {order.status === 'PLACED' && order.paymentStatus === 'PENDING' ? (
                    <>
                      <SectionHead
                        title="Simulate payment"
                        detail="No card or money is used. The backend records payment for this order only."
                      />
                      <Button
                        disabled={busy}
                        onClick={() =>
                          void perform(async () => {
                            const payment = await api.payDemo(customer.token, order.id);
                            return payment.processed
                              ? 'Mock payment recorded.'
                              : 'Mock event already recorded.';
                          })
                        }
                      >
                        Pay {amount(order.total)} (mock)
                      </Button>
                    </>
                  ) : (
                    !ended && (
                      <Button
                        variant="outline"
                        onClick={() =>
                          setRole(
                            order.status === 'PLACED' || order.status === 'ACCEPTED' ? 'Restaurant' : 'Rider'
                          )
                        }
                      >
                        Continue as{' '}
                        {order.status === 'PLACED' || order.status === 'ACCEPTED' ? 'restaurant' : 'rider'}{' '}
                        <ArrowRight size={17} />
                      </Button>
                    )
                  )}
                  {order.paymentStatus === 'SUCCEEDED' && (
                    <Button
                      variant="outline"
                      disabled={busy}
                      onClick={() =>
                        void perform(async () =>
                          (await api.payDemo(customer.token, order.id)).duplicate
                            ? 'Duplicate mock provider event recognised. Payment was not recorded again.'
                            : 'The API did not classify the event as a duplicate.'
                        )
                      }
                    >
                      Replay mock payment event
                    </Button>
                  )}
                  <Button variant="ghost" onClick={() => setRole('AI Support')}>
                    Ask order support
                  </Button>
                </div>
              )}
              {role === 'Restaurant' && (
                <div className="form-stack">
                  <SectionHead
                    title="Kitchen queue"
                    detail="Payment must succeed before the kitchen accepts the order."
                  />
                  {!order && <p className="muted">Place an order in the customer workspace first.</p>}
                  {order?.items && (
                    <ul className="demo-lines">
                      {order.items.map((item) => (
                        <li key={item.menuItemId}>
                          {item.quantity} × {item.name}
                        </li>
                      ))}
                    </ul>
                  )}
                  {order?.status === 'PLACED' && (
                    <Button
                      disabled={busy || order.paymentStatus !== 'SUCCEEDED'}
                      onClick={() =>
                        void perform(() => api.status(restaurant.token, order.id, 'ACCEPTED', 4))
                      }
                    >
                      Accept order · 4 min prep
                    </Button>
                  )}
                  {order?.status === 'PLACED' && (
                    <div className="actions">
                      <Button
                        variant="outline"
                        disabled={busy}
                        onClick={() =>
                          void perform(
                            async () =>
                              'Illegal transition response: ' +
                              (await outcome(() => api.status(restaurant.token, order.id, 'READY')))
                          )
                        }
                      >
                        Try skipping to READY
                      </Button>
                      {order.paymentStatus === 'PENDING' && (
                        <Button
                          variant="outline"
                          disabled={busy}
                          onClick={() =>
                            void perform(
                              async () =>
                                'Unpaid acceptance response: ' +
                                (await outcome(() => api.status(restaurant.token, order.id, 'ACCEPTED')))
                            )
                          }
                        >
                          Try unpaid acceptance
                        </Button>
                      )}
                    </div>
                  )}
                  {order?.status === 'ACCEPTED' && (
                    <>
                      {order.estimatedReadyAt && (
                        <p className="muted">Estimated ready {date(order.estimatedReadyAt)}.</p>
                      )}
                      <Button
                        disabled={busy}
                        onClick={() => void perform(() => api.status(restaurant.token, order.id, 'READY'))}
                      >
                        Mark food ready
                      </Button>
                    </>
                  )}
                  {order && !ended && ['READY', 'PICKED_UP'].includes(order.status) && (
                    <Button variant="outline" onClick={() => setRole('Rider')}>
                      Continue as rider <ArrowRight size={17} />
                    </Button>
                  )}
                </div>
              )}
              {role === 'Rider' && (
                <div className="form-stack">
                  <SectionHead
                    title="Rider dispatch"
                    detail="Send synthetic coordinates every five seconds. Offers arrive asynchronously from the dispatch worker."
                  />
                  <ErrorNotice error={pingError || riderProfile.error || (waiting && offers.error)} />
                  {(!ended || secondOrder) && (
                    <div>
                      <div className="actions">
                        <Button
                          disabled={!order || (!usingAlternate && !available)}
                          variant={assignedPingsRunning ? 'outline' : 'default'}
                          onClick={() =>
                            usingAlternate ? setAlternatePings(!alternatePings) : setPings(!pings)
                          }
                        >
                          {assignedPingsRunning ? 'Stop simulated pings' : 'Start simulated pings'}
                        </Button>
                        <Button
                          variant="outline"
                          disabled={!assignedPingsRunning || !order?.rider || position > 0}
                          onClick={() => {
                            moving.current = true;
                            positionRef.current++;
                            setPosition(positionRef.current);
                          }}
                        >
                          Simulate movement
                        </Button>
                        {alternate && !order?.rider && (feature === 'dispatch' || feature === 'expiry') && (
                          <Button
                            variant="outline"
                            disabled={!order || rider.capacity === 1}
                            onClick={() => setAlternatePings(!alternatePings)}
                          >
                            {alternatePings ? 'Stop Rider 2 pings' : 'Start Rider 2 pings'}
                          </Button>
                        )}
                        {feature === 'location' && (
                          <Button
                            variant="outline"
                            disabled={busy}
                            onClick={() =>
                              void perform(async () => {
                                const result = await api.available(rider.token, rider.id, !available);
                                setAvailable(result.isAvailable);
                                void riderProfile.refetch();
                                if (!result.isAvailable) setPings(false);
                                return result.isAvailable ? 'Rider 1 is available.' : 'Rider 1 is offline.';
                              })
                            }
                          >
                            {available ? 'Take Rider 1 offline' : 'Bring Rider 1 online'}
                          </Button>
                        )}
                      </div>
                      <p className="muted">
                        {pingTime
                          ? 'Last accepted ping ' + date(pingTime)
                          : 'No synthetic coordinates sent yet.'}
                      </p>
                      {pingTime && pingCoordinates && (
                        <p className="muted">
                          Last acknowledged coordinates {pingCoordinates.latitude.toFixed(5)},{' '}
                          {pingCoordinates.longitude.toFixed(5)}
                          {' · '}
                          {Math.max(0, Math.floor((now - Date.parse(pingTime)) / 1000))}s since the API
                          accepted the ping.{' '}
                          {available
                            ? 'Dispatch freshness limit is 60 seconds.'
                            : 'The rider is marked offline.'}
                        </p>
                      )}
                      {position > 0 && (
                        <p className="muted" role="status">
                          {routeComplete
                            ? 'Synthetic rider reached the destination.'
                            : assignedPingsRunning
                              ? 'Sending the next route point on the five-second ping.'
                              : 'Movement paused. Start simulated pings to continue.'}
                        </p>
                      )}
                      {feature === 'location' && order?.rider && !ended && (
                        <p className="muted">
                          {order.rider.location
                            ? 'The customer snapshot currently includes a fresh rider location.'
                            : 'The customer snapshot currently has no live coordinates.'}
                        </p>
                      )}
                      {(feature === 'expiry' || feature === 'dispatch') && (
                        <p className="muted">
                          Rider 1 starts nearer the kitchen. Rider 2 reports a farther synthetic point.
                        </p>
                      )}
                    </div>
                  )}
                  {waiting &&
                    (offer ? (
                      <div className="demo-offer">
                        <div>
                          <strong>Incoming offer · {riderLabel(offeredRider)}</strong>
                          <p>{seconds ? seconds + ' seconds remaining' : 'Offer expired'}</p>
                        </div>
                        <div className="actions">
                          <Button
                            disabled={busy || !seconds}
                            onClick={() =>
                              void perform(
                                () => api.accept(offeredRider!.token, offeredRider!.id, offer.offer_id),
                                true,
                                'Offer accepted. Assignment confirmed by the API.'
                              )
                            }
                          >
                            Accept offer
                          </Button>
                          <Button
                            variant="outline"
                            disabled={busy || !seconds}
                            onClick={() =>
                              void perform(
                                () => api.reject(offeredRider!.token, offeredRider!.id, offer.offer_id),
                                true,
                                'Offer rejected by the rider.'
                              )
                            }
                          >
                            Reject offer
                          </Button>
                          {feature === 'concurrency' && (
                            <Button
                              variant="outline"
                              disabled={busy || !seconds}
                              onClick={() =>
                                void perform(async () => {
                                  const accept = () =>
                                    api.accept(offeredRider!.token, offeredRider!.id, offer.offer_id);
                                  const results = await Promise.allSettled([accept(), accept()]);
                                  const observations = results.map((entry) =>
                                    entry.status === 'fulfilled'
                                      ? entry.value.duplicate
                                        ? 'idempotent replay'
                                        : 'assignment committed'
                                      : entry.reason instanceof ApiError
                                        ? 'HTTP ' + entry.reason.status + ' ' + entry.reason.code
                                        : 'request failed'
                                  );
                                  return 'Concurrent responses: ' + observations.join(' · ') + '.';
                                }, true)
                              }
                            >
                              Race two acceptance requests
                            </Button>
                          )}
                        </div>
                      </div>
                    ) : (
                      <p role="status">
                        Waiting for a rider offer
                        {pings ? '…' : '. Start simulated pings to become discoverable.'}
                      </p>
                    ))}
                  {feature === 'expiry' && expiryOriginal && (
                    <div className="form-stack demo-feature-panel">
                      <p>
                        First offer went to {riderLabel(expiryOriginal.actor)}. Server expiry{' '}
                        {date(expireAt!)}.
                      </p>
                      {offeredRider && offeredRider.id !== expiryOriginal.actor.id && (
                        <p>Replacement offer observed for {riderLabel(offeredRider)}.</p>
                      )}
                      <Button
                        disabled={!priorExpired || busy}
                        variant="outline"
                        onClick={() =>
                          void perform(
                            async () =>
                              'Late acceptance response: ' +
                              (await outcome(() =>
                                api.accept(
                                  expiryOriginal.actor.token,
                                  expiryOriginal.actor.id,
                                  expiryOriginal.offer.offer_id
                                )
                              )),
                            true
                          )
                        }
                      >
                        Try accepting the expired offer
                      </Button>
                    </div>
                  )}
                  {order?.rider && <p className="muted">Assignment confirmed for {order.rider.name}.</p>}
                  {activeRider && order?.rider && order.status === 'READY' && (
                    <Button
                      disabled={busy}
                      onClick={() =>
                        void perform(
                          () => api.riderStatus(activeRider.token, order.id, 'PICKED_UP'),
                          false,
                          'Pickup confirmed by the API.'
                        )
                      }
                    >
                      Confirm pickup
                    </Button>
                  )}
                  {activeRider && order?.rider && order.status === 'PICKED_UP' && (
                    <Button
                      disabled={busy}
                      onClick={() =>
                        void perform(
                          () => api.riderStatus(activeRider.token, order.id, 'DELIVERED'),
                          false,
                          'Delivery confirmed by the API.'
                        )
                      }
                    >
                      Confirm delivery
                    </Button>
                  )}
                  {feature === 'capacity' &&
                    (rider.capacity !== 1 ? (
                      <p>Start a new capacity session from Overview for a one-slot rider.</p>
                    ) : (
                      attempt && (
                        <CapacityProbe
                          customer={customer}
                          kitchen={restaurant}
                          rider={rider}
                          body={attempt.body}
                          firstAssigned={order?.rider?.id === rider.id && !ended}
                          order={secondOrder}
                          onOrder={(id) => {
                            saveStorage(prefix + 'second', id);
                            setSecondOrder(id);
                          }}
                        />
                      )
                    ))}
                </div>
              )}
              {role === 'Live Tracking' && (
                <SectionHead
                  title="Follow the current order"
                  detail="The panel shows the real customer-owned stream. Use Rider to send the next synthetic position."
                />
              )}
              {orderId ? (
                <div hidden={role !== 'AI Support'}>
                  <Support
                    key={orderId}
                    token={customer.token}
                    order={orderId}
                    onAnswer={() => setSupportAnswered(true)}
                  />
                </div>
              ) : (
                role === 'AI Support' && (
                  <SectionHead
                    title="AI Support"
                    detail="Place an order first to ask about its status, payment or ETA."
                  />
                )
              )}
              {role === 'Engineering' && (
                <div className="form-stack">
                  <SectionHead
                    title="Engineering evidence"
                    detail="The inspector shows requests and event metadata observed in this tab."
                  />
                  <p className="muted">
                    Database locks and queue internals are described in the project architecture. The recorded
                    benchmark is separate from this live session.
                  </p>
                  <p className="muted">
                    Recorded test evidence covers signature checks, webhook replays, and concurrent
                    assignment. The mock button exercises the shared event replay check on a synthetic
                    payment.
                  </p>
                  <a className="landing-text-link" href="/">
                    View recorded benchmark
                  </a>
                  <Button
                    variant="outline"
                    disabled={busy || probeDone}
                    onClick={() =>
                      void perform(async () => {
                        const results = [];
                        for (let index = 0; index < 3; index++)
                          results.push(await outcome(() => api.demoRateProbe(customer.token)));
                        setProbeDone(true);
                        return 'Isolated probe responses: ' + results.join(' · ') + '.';
                      })
                    }
                  >
                    Run isolated rate-limit probe
                  </Button>
                </div>
              )}
              {ended && (
                <div className="demo-end">
                  <strong>{order?.status === 'DELIVERED' ? 'Delivery complete' : 'Order cancelled'}</strong>
                  <p>Review the final customer timeline, or end this session to clear its local context.</p>
                  <Button
                    variant="outline"
                    onClick={() => {
                      clear();
                      setError(null);
                      setFeedback('');
                    }}
                  >
                    End demo session
                  </Button>
                </div>
              )}
            </Card>
            <div className="guided-tracking" id="demo-tracking">
              {orderId ? (
                <Tracking
                  key={orderId}
                  token={customer.token}
                  order={orderId}
                  supportLink={false}
                  onStream={received}
                />
              ) : (
                <Card className="demo-placeholder">
                  <SectionHead
                    title="Live tracking"
                    detail="A customer-owned stream will appear after you place the order."
                  />
                  <div className="tracking-empty">
                    <Bike size={28} />
                    <strong>Waiting for your first order</strong>
                  </div>
                </Card>
              )}
            </div>
          </div>
          <details className="inspection" open={role === 'Engineering' || undefined}>
            <summary>Engineering inspection</summary>
            <dl className="inspect-state">
              <div>
                <dt>Order</dt>
                <dd>{order?.status ?? '—'}</dd>
              </div>
              <div>
                <dt>Payment</dt>
                <dd>{order?.paymentStatus ?? '—'}</dd>
              </div>
              <div>
                <dt>Assignment</dt>
                <dd>{order?.rider ? 'Assigned' : 'Unassigned'}</dd>
              </div>
              <div>
                <dt>Offer expires</dt>
                <dd>{offer?.expires_at ? date(offer.expires_at) : '—'}</dd>
              </div>
              <div>
                <dt>Latest SSE event</dt>
                <dd>{signal?.type ?? '—'}</dd>
              </div>
              <div>
                <dt>Latest stream timestamp</dt>
                <dd>{signal?.timestamp ? date(signal.timestamp) : '—'}</dd>
              </div>
            </dl>
            <ul className="inspect-requests" aria-label="Recent SSE events">
              {eventTrail.map((event, index) => (
                <li key={index}>
                  <code>{event.type}</code>
                  <span>{event.timestamp ? date(event.timestamp) : 'No server timestamp'}</span>
                </li>
              ))}
            </ul>
            <ul className="inspect-requests" aria-label="Recent API requests">
              {samples.map(({ method, endpoint, status, durationMs, data }, index) => (
                <li key={index}>
                  <div>
                    <code>
                      {method} {endpoint}
                    </code>
                    {data && <small>{JSON.stringify(data)}</small>}
                  </div>
                  <span>
                    {status || 'Network error'} · {durationMs} ms
                  </span>
                </li>
              ))}
            </ul>
          </details>
        </>
      )}
    </div>
  );
}
