import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bike, Check, ChevronRight, LocateFixed, MapPin, Power, Radio, X } from 'lucide-react';
import {
  api,
  ApiError,
  saveStorage,
  readStorage,
  type MenuItem,
  type Order,
  type Point,
  type Status,
  type WorkspaceOrder
} from '../api';
import { pointOf } from '../orderIntent';
import { Badge, Empty, ErrorNotice, Field, PageHead, SectionHead, amount, date } from '../components/common';
import { Button, Card, Input } from '../components/ui/primitives';
import { DeliveryMap } from '../components/DeliveryMap';

const transitions: { status: Status; label: string; from: Status[] }[] = [
  { status: 'ACCEPTED', label: 'Accept order', from: ['PLACED'] },
  { status: 'READY', label: 'Mark ready', from: ['ACCEPTED'] },
  { status: 'PICKED_UP', label: 'Confirm pickup', from: ['READY'] },
  { status: 'DELIVERED', label: 'Confirm delivery', from: ['PICKED_UP'] },
  { status: 'CANCELLED', label: 'Cancel order', from: ['PLACED', 'ACCEPTED', 'READY'] }
];
export function Restaurant({
  token,
  orderId,
  status,
  order,
  onUpdate,
  onPreparationUpdate
}: {
  token: string;
  orderId?: string;
  status?: Status;
  order?: WorkspaceOrder;
  onUpdate?: (order: Order) => void;
  onPreparationUpdate?: () => void;
}) {
  const [input, setInput] = useState(orderId || ''),
    [last, setLast] = useState<Order>(),
    [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(),
    [confirm, setConfirm] = useState(false);
  const [minutes, setMinutes] = useState('');
  const current = status ?? (last?.id === input.trim() ? last?.status : undefined);
  async function update(next: Status) {
    if (busy || !input.trim()) return;
    if (next === 'CANCELLED' && !confirm) {
      setConfirm(true);
      return;
    }
    setBusy(true);
    setError(null);
    setConfirm(false);
    try {
      const order = await api.status(
        token,
        input.trim(),
        next,
        next === 'ACCEPTED' && minutes ? Number(minutes) : undefined
      );
      setLast(order);
      onUpdate?.(order);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'INVALID_ORDER_TRANSITION') setLast(undefined);
      setError(err);
    } finally {
      setBusy(false);
    }
  }
  async function revisePreparation() {
    if (!order || busy || !minutes) return;
    setBusy(true);
    setError(null);
    try {
      await api.updatePreparation(token, order.id, Number(minutes));
      onPreparationUpdate?.();
    } catch (reason) {
      setError(reason);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card>
      <SectionHead
        title="Kitchen workflow"
        detail={order ? 'Manage the selected order.' : 'Use the synthetic order from Demo Lab.'}
      />
      {order ? (
        <>
          <p>
            Order #{order.id.slice(-8)} · <Badge value={order.paymentStatus} />
          </p>
          {!!order.items?.length && (
            <ul>
              {order.items.map((item, index) => (
                <li key={index}>
                  {item.quantity} × {item.name}
                </li>
              ))}
            </ul>
          )}
        </>
      ) : (
        <Field label="Order ID">
          <Input
            value={input}
            readOnly={!!orderId}
            maxLength={100}
            onChange={(e) => {
              setInput(e.target.value);
              setError(null);
              setConfirm(false);
            }}
            placeholder="Paste the order ID"
          />
        </Field>
      )}
      {current && (
        <p className="confirmed">
          Latest known status <Badge value={current} />
        </p>
      )}
      {order && (current === 'PLACED' || current === 'ACCEPTED') && (
        <div className="form-stack">
          {order.estimatedReadyAt && <p>Estimated ready at {date(order.estimatedReadyAt)}</p>}
          <Field label="Preparation minutes">
            <Input
              type="number"
              min={1}
              max={240}
              step={1}
              value={minutes}
              onChange={(event) => setMinutes(event.target.value)}
            />
          </Field>
          {current === 'ACCEPTED' && (
            <Button variant="outline" disabled={busy || !minutes} onClick={() => void revisePreparation()}>
              Update preparation estimate
            </Button>
          )}
        </div>
      )}
      <div className="workflow">
        {transitions.map((step) => (
          <Button
            key={step.status}
            variant={step.status === 'CANCELLED' ? 'danger' : 'outline'}
            disabled={
              busy ||
              !input.trim() ||
              (!!current && !step.from.includes(current)) ||
              (!!order &&
                ((step.status === 'ACCEPTED' && order.paymentStatus !== 'SUCCEEDED') ||
                  (['PICKED_UP', 'DELIVERED'].includes(step.status) && !order.riderId)))
            }
            onClick={() => void update(step.status)}
          >
            {step.status === 'CANCELLED' && confirm ? 'Confirm cancellation' : step.label}
            <ChevronRight size={16} />
          </Button>
        ))}
      </div>
      {confirm && (
        <Button variant="ghost" onClick={() => setConfirm(false)}>
          Keep order
        </Button>
      )}
      <ErrorNotice error={error} />
    </Card>
  );
}
export function Rider({
  token,
  scope,
  actorId,
  initialAvailability,
  demo = false,
  workPoint,
  onAssigned
}: {
  token: string;
  scope: string;
  actorId?: string;
  initialAvailability?: boolean;
  demo?: boolean;
  workPoint?: Point;
  onAssigned?: (order: Order) => void;
}) {
  const [rider, setRider] = useState(actorId || readStorage<string>('tomato.rider.' + scope) || '');
  const [input, setInput] = useState(rider),
    [availability, setAvailability] = useState<boolean | undefined>(initialAvailability);
  const [lat, setLat] = useState(workPoint ? String(workPoint.latitude) : ''),
    [lng, setLng] = useState(workPoint ? String(workPoint.longitude) : '');
  const [point, setPoint] = useState<Point | null>(null),
    [mode, setMode] = useState<'manual' | 'browser' | null>(null);
  const [last, setLast] = useState<string>(),
    [error, setError] = useState<unknown>();
  const [assignment, setAssignment] = useState<Order>(),
    [availabilityBusy, setAvailabilityBusy] = useState(false);
  const [working, setWorking] = useState<string>(),
    [message, setMessage] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const query = useQuery({
    queryKey: ['offers', token, rider],
    enabled: !!rider,
    queryFn: ({ signal }) => (demo ? api.offers(token, rider, signal) : api.myOffers(token, signal)),
    refetchInterval: (q) =>
      q.state.error instanceof ApiError
        ? [401, 403, 404].includes(q.state.error.status)
          ? false
          : Math.max(q.state.error.retryAfterMs || 0, 5000)
        : 3000
  });
  useEffect(() => {
    if (!query.data?.some((offer) => offer.expires_at)) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [query.data]);
  const pointRef = useRef(point);
  pointRef.current = point;
  useEffect(() => {
    if (!mode || !rider) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined,
      watch: number | undefined,
      busy = false;
    const stop = () => {
      controller.abort();
      clearTimeout(timer);
      if (watch !== undefined) navigator.geolocation.clearWatch(watch);
    };
    async function send() {
      if (busy || controller.signal.aborted) return;
      const location = pointRef.current;
      if (!location) return;
      busy = true;
      let wait = 5000;
      const start = Date.now();
      try {
        const saved = await api.location(token, rider, location, controller.signal);
        if (!controller.signal.aborted) {
          setLast(saved.timestamp);
          setError(null);
        }
      } catch (reason) {
        if (!controller.signal.aborted) {
          setError(reason);
          if (reason instanceof ApiError) {
            if ([401, 403, 404].includes(reason.status)) {
              stop();
              setMode(null);
              return;
            }
            wait = Math.max(wait, reason.retryAfterMs || 0);
          }
        }
      } finally {
        busy = false;
        if (!controller.signal.aborted)
          timer = setTimeout(() => void send(), Math.max(0, wait - (Date.now() - start)));
      }
    }
    if (mode === 'browser') {
      if (!navigator.geolocation) {
        setError(new Error('Geolocation is unavailable in this browser.'));
        setMode(null);
        return stop;
      }
      watch = navigator.geolocation.watchPosition(
        (result) => {
          if (controller.signal.aborted) return;
          const next = pointOf(String(result.coords.latitude), String(result.coords.longitude));
          if (!next) {
            setError(new Error('This location is outside the supported map bounds.'));
            return;
          }
          pointRef.current = next;
          setPoint(next);
          if (!busy && !timer) void send();
        },
        (reason) => {
          setError(new Error(reason.message || 'Location permission was denied.'));
          stop();
          setMode(null);
        },
        { enableHighAccuracy: false, maximumAge: 5000, timeout: 12000 }
      );
    } else void send();
    return stop;
  }, [token, rider, mode]);
  function bind(e: FormEvent) {
    e.preventDefault();
    const next = input.trim();
    if (next === rider) return;
    setMode(null);
    setRider(next);
    setPoint(null);
    setLast(undefined);
    setAvailability(undefined);
    setAssignment(undefined);
    setError(null);
    saveStorage('tomato.rider.' + scope, next);
  }
  async function available(next: boolean) {
    setAvailabilityBusy(true);
    setError(null);
    if (!next) setMode(null);
    try {
      setAvailability((await api.available(token, rider, next)).isAvailable);
    } catch (err) {
      setError(err);
    } finally {
      setAvailabilityBusy(false);
    }
  }
  function manual() {
    const next = pointOf(lat, lng);
    if (!next) {
      setError(new Error('Enter valid latitude and longitude.'));
      return;
    }
    pointRef.current = next;
    setPoint(next);
    setError(null);
    setMode('manual');
  }
  async function action(offer: string, accept: boolean) {
    if (working) return;
    setWorking(offer);
    setError(null);
    setMessage('');
    try {
      if (accept) {
        const result = await api.accept(token, rider, offer);
        setAssignment(result.order);
        onAssigned?.(result.order);
        setMessage('Assignment confirmed by the API.');
      } else {
        await api.reject(token, rider, offer);
        setMessage('Offer rejected.');
      }
    } catch (err) {
      setError(err);
    } finally {
      setWorking(undefined);
      void query.refetch();
    }
  }
  return (
    <div className="workspace-grid rider-grid">
      <Card>
        <SectionHead
          title="Rider location"
          action={
            <span className="section-icon">
              <MapPin size={20} />
            </span>
          }
        />
        {!actorId && (
          <form className="inline-form" onSubmit={bind}>
            <Input
              aria-label="Rider profile ID"
              placeholder="Rider profile ID"
              required
              maxLength={100}
              value={input}
              onChange={(e) => setInput(e.target.value)}
            />
            <Button disabled={availabilityBusy || !!working} variant="outline" type="submit">
              Use ID
            </Button>
          </form>
        )}
        {!rider && (
          <p className="muted">
            Enter your rider profile ID. The sign-in response contains your user ID only.
          </p>
        )}
        <div className="subhead">
          <strong>Availability</strong>
          {availability === undefined ? (
            <span className="muted">Unconfirmed</span>
          ) : (
            <Badge value={availability ? 'ONLINE' : 'OFFLINE'} />
          )}
        </div>
        <div className="actions">
          <Button
            disabled={!rider || availabilityBusy}
            variant="outline"
            onClick={() => void available(true)}
          >
            <Power size={16} /> Go online
          </Button>
          <Button
            disabled={!rider || availabilityBusy}
            variant="outline"
            onClick={() => void available(false)}
          >
            Go offline
          </Button>
        </div>
        <DeliveryMap point={point} />
        <p className="muted">
          {last
            ? 'Last location sent at ' + new Date(last).toLocaleTimeString()
            : 'No location sent in this view.'}
        </p>
        <div className="actions">
          <Button
            disabled={!rider || !!mode || (!demo && availability !== true)}
            onClick={() => {
              setPoint(null);
              setError(null);
              setMode('browser');
            }}
          >
            <LocateFixed size={16} /> Use my location
          </Button>
          {mode && (
            <Button variant="outline" onClick={() => setMode(null)}>
              Stop location pings
            </Button>
          )}
        </div>
        {demo && (
          <>
            <div className="form-grid">
              <Field label="Latitude">
                <Input value={lat} onChange={(e) => setLat(e.target.value)} />
              </Field>
              <Field label="Longitude">
                <Input value={lng} onChange={(e) => setLng(e.target.value)} />
              </Field>
            </div>
            <Button disabled={!rider || mode === 'browser'} variant="outline" onClick={manual}>
              <Radio size={16} />
              {mode === 'manual' ? 'Update ping coordinates' : 'Start manual pings'}
            </Button>
          </>
        )}
        <ErrorNotice error={error} />
      </Card>
      <Card>
        <SectionHead
          title="Incoming offers"
          detail="Offers refresh automatically. The API confirms whether an offer is still available."
          action={
            <span className="section-icon">
              <Bike size={20} />
            </span>
          }
        />
        <ErrorNotice error={query.error} />
        {rider && query.isPending && <p role="status">Checking for offers…</p>}
        {!query.isError && (!rider || (query.data && !query.data.length)) && (
          <Empty title="No offers to show">
            {rider
              ? 'Keep your availability and location current to receive offers.'
              : 'Connect your rider profile to see incoming offers.'}
          </Empty>
        )}
        {query.data?.map((offer) => {
          const seconds = offer.expires_at
            ? Math.max(0, Math.ceil((Date.parse(offer.expires_at) - now) / 1000))
            : undefined;
          return (
            <div className="offer" key={offer.offer_id}>
              <div>
                <small>ORDER</small>
                <strong>#{offer.order_id.slice(-8)}</strong>
                {seconds !== undefined && (
                  <small>{seconds ? `${seconds} seconds remaining` : 'Expired'}</small>
                )}
              </div>
              <div className="actions">
                <Button
                  disabled={!!working || seconds === 0}
                  onClick={() => void action(offer.offer_id, true)}
                >
                  <Check size={16} /> Accept
                </Button>
                <Button
                  disabled={!!working || seconds === 0}
                  variant="outline"
                  onClick={() => void action(offer.offer_id, false)}
                >
                  <X size={16} /> Reject
                </Button>
              </div>
            </div>
          );
        })}
        {message && (
          <p className="success" role="status">
            {message}
          </p>
        )}
        {assignment && (
          <div className="assignment">
            <h3>Confirmed assignment</h3>
            <code>{assignment.id}</code>
            <div className="subhead">
              <Badge value={assignment.status} />
              <strong>Total {amount(assignment.total)}</strong>
            </div>
            <p className="muted">Status and total reflect the acceptance response.</p>
          </div>
        )}
      </Card>
    </div>
  );
}
const nextPage = (rows: { id: string }[]) => (rows.length === 20 ? rows.at(-1)?.id : undefined);

function ManagedMenu({ token, restaurant }: { token: string; restaurant: string }) {
  const cache = useQueryClient();
  const [selected, setSelected] = useState<string>();
  const [name, setName] = useState(''),
    [description, setDescription] = useState(''),
    [price, setPrice] = useState('');
  const [busy, setBusy] = useState(false),
    [error, setError] = useState<unknown>();
  const list = useInfiniteQuery({
    queryKey: ['manage-menu', token, restaurant],
    queryFn: ({ pageParam, signal }) => api.manageMenu(token, restaurant, pageParam, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: nextPage
  });
  const items = list.data?.pages.flat() ?? [];
  function select(item?: MenuItem) {
    setSelected(item?.id);
    setName(item?.name ?? '');
    setDescription(item?.description ?? '');
    setPrice(item ? String(item.price) : '');
  }
  async function mutate(work: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await work();
      await Promise.all([
        cache.invalidateQueries({ queryKey: ['manage-menu', token, restaurant] }),
        cache.invalidateQueries({ queryKey: ['menu', restaurant] }),
        cache.invalidateQueries({ queryKey: ['restaurants'] })
      ]);
    } catch (reason) {
      setError(reason);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card>
      <SectionHead title="Manage menu" />
      <ErrorNotice error={list.error || error} />
      {list.isPending && <p role="status">Loading menu…</p>}
      {!list.isPending && !list.error && !items.length && (
        <Empty title="No menu items">Publish an item to make your restaurant visible in discovery.</Empty>
      )}
      {items.map((item) => (
        <div className="order-item" key={item.id}>
          <strong>
            {item.name} · {amount(item.price)}
          </strong>
          <div className="actions">
            <Button variant="outline" onClick={() => select(item)}>
              Edit
            </Button>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() =>
                void mutate(() =>
                  api.saveMenuItem(token, restaurant, item.id, { isAvailable: !item.isAvailable })
                )
              }
            >
              {item.isAvailable ? 'Mark unavailable' : 'Make available'}
            </Button>
            <Button
              variant="danger"
              disabled={busy}
              onClick={() =>
                void mutate(async () => {
                  await api.archiveMenuItem(token, restaurant, item.id);
                  if (selected === item.id) select();
                })
              }
            >
              Archive
            </Button>
          </div>
        </div>
      ))}
      {list.hasNextPage && (
        <Button variant="outline" onClick={() => void list.fetchNextPage()}>
          More items
        </Button>
      )}
      <form
        className="form-stack"
        onSubmit={(event) => {
          event.preventDefault();
          void mutate(async () => {
            await api.saveMenuItem(token, restaurant, selected, { name, description, price: Number(price) });
            select();
          });
        }}
      >
        <Field label="Item name">
          <Input required maxLength={120} value={name} onChange={(event) => setName(event.target.value)} />
        </Field>
        <Field label="Description">
          <Input
            maxLength={1000}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </Field>
        <Field label="Price">
          <Input
            required
            type="number"
            min="0.01"
            max="1000000"
            step="0.01"
            value={price}
            onChange={(event) => setPrice(event.target.value)}
          />
        </Field>
        <Button type="submit" disabled={busy}>
          {selected ? 'Save item' : 'Add menu item'}
        </Button>
        {selected && (
          <Button type="button" variant="ghost" onClick={() => select()}>
            Cancel edit
          </Button>
        )}
      </form>
    </Card>
  );
}

const kitchenStages: { label: string; statuses: Status[] }[] = [
  { label: 'Incoming', statuses: ['PLACED'] },
  { label: 'Preparing', statuses: ['ACCEPTED'] },
  { label: 'Ready for pickup', statuses: ['READY'] },
  { label: 'With rider', statuses: ['PICKED_UP'] },
  { label: 'Closed', statuses: ['DELIVERED', 'CANCELLED'] }
];

export function RestaurantPage({ token }: { token: string }) {
  const [queue, setQueue] = useState('active'),
    [selected, setSelected] = useState<string>();
  const profile = useQuery({ queryKey: ['profile', token], queryFn: ({ signal }) => api.me(token, signal) });
  const orders = useInfiniteQuery({
    queryKey: ['kitchen-orders', token, queue],
    queryFn: ({ pageParam, signal }) => api.kitchenOrders(token, queue, pageParam, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: nextPage,
    refetchInterval: 5000
  });
  const rows = orders.data?.pages.flat() ?? [];
  const active = rows.find((order) => order.id === selected);
  return (
    <>
      <PageHead
        title={profile.data?.restaurant?.name ?? 'Restaurant'}
        description="Manage your incoming orders and menu."
      />
      <ErrorNotice error={profile.error} />
      <div className="workspace-grid">
        <Card>
          <SectionHead title="Kitchen orders" />
          <div className="queue-tabs" role="group" aria-label="Order queue">
            {[
              ['active', 'Active'],
              ['paid', 'Paid'],
              ['history', 'History']
            ].map(([value, label]) => (
              <Button
                key={value}
                type="button"
                variant={queue === value ? 'default' : 'outline'}
                aria-pressed={queue === value}
                onClick={() => {
                  setQueue(value);
                  setSelected(undefined);
                }}
              >
                {label}
              </Button>
            ))}
          </div>
          <ErrorNotice error={orders.error} />
          {orders.isPending && <p role="status">Loading orders…</p>}
          {!orders.isPending && !orders.error && !rows.length && (
            <Empty title="Queue is empty">Orders from your restaurant will appear here.</Empty>
          )}
          {kitchenStages.map(({ label, statuses }) => {
            const stage = rows.filter((order) => statuses.includes(order.status));
            return stage.length ? (
              <section className="order-list kitchen-stage" key={label} aria-label={label}>
                <h3>{label}</h3>
                {stage.map((order) => (
                  <button
                    key={order.id}
                    className="order-item"
                    onClick={() => setSelected(order.id)}
                    aria-pressed={order.id === selected}
                  >
                    <span className="order-main">
                      <strong>#{order.id.slice(-8)}</strong>
                      <small>
                        {order.items?.map((item) => item.quantity + ' × ' + item.name).join(', ') || 'Order'}
                      </small>
                    </span>
                    <span className="order-side">
                      <Badge value={order.status} />
                      <Badge value={order.paymentStatus} />
                    </span>
                  </button>
                ))}
              </section>
            ) : null;
          })}
          {orders.hasNextPage && (
            <Button variant="outline" onClick={() => void orders.fetchNextPage()}>
              More orders
            </Button>
          )}
        </Card>
        {active && (
          <Restaurant
            key={active.id}
            token={token}
            orderId={active.id}
            status={active.status}
            order={active}
            onUpdate={() => void orders.refetch()}
            onPreparationUpdate={() => void orders.refetch()}
          />
        )}
      </div>
      {profile.data?.restaurant && <ManagedMenu token={token} restaurant={profile.data.restaurant.id} />}
    </>
  );
}

export function RiderPage({ token, scope }: { token: string; scope: string }) {
  const profile = useQuery({ queryKey: ['profile', token], queryFn: ({ signal }) => api.me(token, signal) });
  const [queue, setQueue] = useState('active'),
    [working, setWorking] = useState(false),
    [error, setError] = useState<unknown>();
  const orders = useInfiniteQuery({
    queryKey: ['rider-orders', token, queue],
    queryFn: ({ pageParam, signal }) => api.riderOrders(token, queue, pageParam, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: nextPage,
    refetchInterval: 5000
  });
  const rows = orders.data?.pages.flat() ?? [];
  const rider = profile.data?.rider;
  async function advance(order: WorkspaceOrder) {
    setWorking(true);
    setError(null);
    try {
      await api.riderStatus(token, order.id, order.status === 'READY' ? 'PICKED_UP' : 'DELIVERED');
      await orders.refetch();
    } catch (reason) {
      setError(reason);
    } finally {
      setWorking(false);
    }
  }
  return (
    <>
      <PageHead
        title="Rider"
        description={
          rider
            ? `Capacity ${rider.capacity}. Manage your availability and deliveries.`
            : 'Manage your availability, location and delivery offers.'
        }
      />
      <ErrorNotice error={profile.error} />
      {profile.isPending && <p role="status">Loading rider profile…</p>}
      {rider && (
        <Rider
          token={token}
          scope={scope}
          actorId={rider.id}
          initialAvailability={rider.isAvailable}
          onAssigned={() => void orders.refetch()}
        />
      )}
      <Card>
        <SectionHead title="Your deliveries" />
        {rider && queue === 'active' && orders.data && (
          <p className="capacity-indicator">
            <strong>
              {rows.length} / {rider.capacity}
            </strong>{' '}
            assignment slots in use
          </p>
        )}
        <Field label="Delivery queue">
          <select value={queue} onChange={(event) => setQueue(event.target.value)}>
            <option value="active">Active assignments</option>
            <option value="history">Delivery history</option>
          </select>
        </Field>
        <ErrorNotice error={orders.error || error} />
        {orders.isPending && <p role="status">Loading assignments…</p>}
        {!orders.isPending && !orders.error && !rows.length && (
          <Empty title="No deliveries here">Orders you accept will appear under active assignments.</Empty>
        )}
        {rows.map((order) => (
          <div key={order.id} className="order-item">
            <div>
              <strong>
                {order.restaurant?.name} · #{order.id.slice(-8)}
              </strong>
              <p>
                <Badge value={order.status} />
              </p>
              {order.deliveryLatitude != null && (
                <small>
                  Delivery coordinates {order.deliveryLatitude}, {order.deliveryLongitude}
                </small>
              )}
            </div>
            {queue === 'active' && (
              <Button disabled={working} onClick={() => void advance(order)}>
                {order.status === 'READY' ? 'Confirm pickup' : 'Confirm delivery'}
              </Button>
            )}
          </div>
        ))}
        {orders.hasNextPage && (
          <Button variant="outline" onClick={() => void orders.fetchNextPage()}>
            More deliveries
          </Button>
        )}
      </Card>
    </>
  );
}
