import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowRight,
  Clock3,
  LocateFixed,
  MapPin,
  MessageCircle,
  Package,
  Plus,
  Radio,
  Send,
  X
} from 'lucide-react';
import { api, isTerminal, readStorage, saveStorage, type Answer, type Point, type Status } from '../api';
import { orderInput, pointOf, submissionIntent } from '../orderIntent';
import { connectTracking, eventPoint, type StreamState } from '../tracking';
import {
  Badge,
  Empty,
  ErrorNotice,
  Field,
  PageHead,
  SectionHead,
  amount,
  date,
  statusText
} from '../components/common';
import { Button, Card, Input } from '../components/ui/primitives';
import { DeliveryMap } from '../components/DeliveryMap';
import { Checkout } from './Checkout';

export function OrderForm({
  token,
  scope,
  restaurantId = '',
  initialPoint,
  onCreated
}: {
  token: string;
  scope: string;
  restaurantId?: string;
  initialPoint?: Point;
  onCreated: (id: string) => void;
}) {
  const [restaurant, setRestaurant] = useState(restaurantId),
    [total, setTotal] = useState('');
  const [lat, setLat] = useState(initialPoint ? String(initialPoint.latitude) : '');
  const [lng, setLng] = useState(initialPoint ? String(initialPoint.longitude) : '');
  const [busy, setBusy] = useState(false),
    [error, setError] = useState<unknown>();
  const [showMap, setShowMap] = useState(false);
  const storageKey = 'tomato.intent.' + scope;
  function pick(point: Point) {
    setLat(String(point.latitude));
    setLng(String(point.longitude));
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      const body = orderInput(restaurant, total, lat, lng);
      const intent = submissionIntent(body, readStorage(storageKey));
      saveStorage(storageKey, intent);
      const created = await api.create(token, body, intent.key);
      saveStorage(storageKey, null);
      setTotal('');
      onCreated(created.id);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="form-stack" onSubmit={submit}>
      <div className="form-grid">
        <Field label="Restaurant ID">
          <Input
            required
            maxLength={100}
            value={restaurant}
            onChange={(e) => setRestaurant(e.target.value)}
            placeholder="Enter a known restaurant ID"
          />
        </Field>
        <Field label="Order total">
          <Input
            required
            value={total}
            onChange={(e) => setTotal(e.target.value)}
            inputMode="decimal"
            placeholder="0.00"
          />
        </Field>
      </div>
      <div className="subhead">
        <strong>Delivery location</strong>
        <Button type="button" variant="outline" onClick={() => setShowMap(!showMap)}>
          <MapPin size={16} />
          {showMap ? 'Hide map' : 'Choose on map'}
        </Button>
      </div>
      {showMap && <DeliveryMap point={pointOf(lat, lng)} onPick={pick} />}
      <div className="form-grid">
        <Field label="Latitude">
          <Input
            required
            inputMode="decimal"
            value={lat}
            onChange={(e) => setLat(e.target.value)}
            placeholder="Latitude"
          />
        </Field>
        <Field label="Longitude">
          <Input
            required
            inputMode="decimal"
            value={lng}
            onChange={(e) => setLng(e.target.value)}
            placeholder="Longitude"
          />
        </Field>
      </div>
      <ErrorNotice error={error} />
      <Button disabled={busy} type="submit">
        {busy ? 'Placing order…' : 'Place order'}
        <ArrowRight size={17} />
      </Button>
    </form>
  );
}
export function Support({ token, order }: { token: string; order?: string }) {
  const [text, setText] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<unknown>();
  const [thread, setThread] = useState<{ question: string; response?: Answer }[]>([]);
  const [controller] = useState(() => ({ current: undefined as AbortController | undefined }));
  useEffect(() => () => controller.current?.abort(), [controller]);
  const suggestions = [
    'Where is my order?',
    'Why is my order late?',
    'Has my payment succeeded?',
    'Has a rider been assigned?',
    'When will my order arrive?',
    'Was my cancelled order refunded?'
  ];
  async function ask(question: string) {
    const normalized = question.trim();
    if (busy || normalized.length < 3) return;
    setBusy(true);
    setError(null);
    setText('');
    const message = order ? normalized + ' Order ID: ' + order : normalized;
    const active = new AbortController();
    controller.current = active;
    setThread((prev) => [...prev, { question: normalized }]);
    try {
      const response = await api.support(token, message, active.signal);
      if (!active.signal.aborted)
        setThread((prev) => [...prev.slice(0, -1), { question: normalized, response }]);
    } catch (err) {
      if (!active.signal.aborted) setError(err);
    } finally {
      if (!active.signal.aborted) setBusy(false);
    }
  }
  return (
    <Card className="support-card">
      <SectionHead
        title="Order support"
        detail={
          order
            ? 'Questions are scoped to the selected order.'
            : 'Ask about orders, payments or delivery timing.'
        }
        action={
          <span className="section-icon">
            <MessageCircle size={20} />
          </span>
        }
      />
      <div className="suggestions">
        {suggestions.map((question) => (
          <button disabled={busy} key={question} onClick={() => void ask(question)}>
            {question}
          </button>
        ))}
      </div>
      <div className="thread" aria-live="polite">
        {thread.map((item, i) => (
          <div key={i}>
            <div className="question">{item.question}</div>
            {item.response && (
              <div className="answer">
                <span>
                  {item.response.provider === 'llm_tools_grounded'
                    ? 'Tomato Live support'
                    : 'Tomato Live · Order data'}
                </span>
                {item.response.answer}
              </div>
            )}
          </div>
        ))}
        {busy && <p>Checking your order information…</p>}
      </div>
      <ErrorNotice error={error} />
      <form
        className="inline-form"
        onSubmit={(e) => {
          e.preventDefault();
          void ask(text);
        }}
      >
        <Input
          aria-label="Support question"
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={order ? 1850 : 2000}
          placeholder="Type your question…"
        />
        <Button aria-label="Send question" type="submit" disabled={busy || text.trim().length < 3}>
          <Send size={17} />
        </Button>
      </form>
    </Card>
  );
}
export function Tracking({
  token,
  order,
  supportLink = true
}: {
  token: string;
  order: string;
  supportLink?: boolean;
}) {
  const cache = useQueryClient();
  const detail = useQuery({
    queryKey: ['detail', token, order],
    queryFn: ({ signal }) => api.detail(token, order, signal)
  });
  const [state, setState] = useState<StreamState>('Connecting'),
    [error, setError] = useState<unknown>();
  const [live, setLive] = useState<{
    status?: Status;
    point?: Point | null;
    eta?: number | null;
    seen?: string;
    received?: number;
  }>({});
  const [cancelError, setCancelError] = useState<unknown>(),
    [cancelling, setCancelling] = useState(false),
    [confirm, setConfirm] = useState(false);
  const status = live.status ?? detail.data?.status;
  const ended = isTerminal(status) || isTerminal(detail.data?.status);
  useEffect(() => {
    if (ended) return;
    let lastStatus: Status | undefined;
    return connectTracking(order, token, {
      state: setState,
      error: setError,
      event: (event) => {
        if (event.order_id && event.order_id !== order) return;
        setError(null);
        if (event.type === 'heartbeat') {
          // The server heartbeats every 25 seconds. Expire location evidence after one minute.
          setLive((prev) =>
            prev.received && Date.now() - prev.received > 60000 ? { ...prev, point: null, eta: null } : prev
          );
          return;
        }
        setLive((prev) => ({
          status: event.status ?? prev.status,
          point:
            event.type === 'order.snapshot' || event.type === 'rider.location'
              ? eventPoint(event)
              : prev.point,
          eta: event.eta_minutes === undefined ? prev.eta : event.eta_minutes,
          seen: event.timestamp ?? prev.seen,
          received:
            event.type === 'order.snapshot' || event.type === 'rider.location' ? Date.now() : prev.received
        }));
        if ((event.status && event.status !== lastStatus) || event.type === 'rider.assigned') {
          lastStatus = event.status ?? lastStatus;
          void cache.invalidateQueries({ queryKey: ['detail', token, order] });
          void cache.invalidateQueries({ queryKey: ['orders', token] });
        }
      }
    });
  }, [token, order, cache, ended]);
  const rider = detail.data?.rider;
  const fallbackLocation =
    rider?.location && Date.now() - Date.parse(rider.location.timestamp) < 60000 ? rider.location : null;
  const point =
    ended || state === 'Reconnecting' || state === 'Disconnected'
      ? null
      : live.point === undefined
        ? fallbackLocation
        : live.point;
  const eta =
    ended || (!point && status !== 'ACCEPTED')
      ? null
      : live.eta === undefined
        ? detail.data?.etaMinutes
        : live.eta;
  async function cancel() {
    setCancelling(true);
    setCancelError(null);
    try {
      await api.status(token, order, 'CANCELLED');
      setLive({ status: 'CANCELLED', point: null, eta: null });
      setConfirm(false);
      await Promise.all([
        cache.invalidateQueries({ queryKey: ['detail', token, order] }),
        cache.invalidateQueries({ queryKey: ['orders', token] })
      ]);
    } catch (err) {
      setCancelError(err);
    } finally {
      setCancelling(false);
    }
  }
  return (
    <div className="tracking-stack">
      <Card className="tracking-card">
        <SectionHead
          title="Live tracking"
          detail={detail.data?.restaurant.name || 'Order status and rider location'}
          action={<Badge value={ended ? status || detail.data?.status || 'Closed' : state} />}
        />
        {detail.isPending && <p role="status">Loading order details…</p>}
        <ErrorNotice error={detail.error} />
        {!ended && <ErrorNotice error={error} />}
        <div className="eta-strip">
          <div>
            <Clock3 size={18} />
            <span>Estimated arrival</span>
            <strong>{eta == null ? 'Unavailable' : eta + ' min'}</strong>
          </div>
          <div>
            <LocateFixed size={18} />
            <span>Rider</span>
            <strong>{rider?.name || 'Not assigned'}</strong>
          </div>
        </div>
        <DeliveryMap point={point} />
        <p className="muted map-note">
          <MapPin size={16} />
          {ended
            ? 'Live coordinates are hidden after the order closes.'
            : point
              ? 'Rider position' + (live.seen ? ' · ' + date(live.seen) : '')
              : 'Waiting for a current rider location.'}
        </p>
        {detail.data && (
          <div className="detail-grid">
            <div>
              <small>Order ID</small>
              <code>{order}</code>
            </div>
            <div>
              <small>Payment</small>
              <Badge value={detail.data.paymentStatus} />
            </div>
            <div>
              <small>Total</small>
              <strong>{amount(detail.data.total)}</strong>
            </div>
          </div>
        )}
        {status === 'ACCEPTED' && detail.data?.estimatedReadyAt && (
          <p>Estimated kitchen readiness {date(detail.data.estimatedReadyAt)}.</p>
        )}
        {detail.data?.mockRefund && (
          <p role="status">
            Mock refund {detail.data.mockRefund.status.toLowerCase()} ·{' '}
            {amount(detail.data.mockRefund.amount)}
          </p>
        )}
        {!!detail.data?.items?.length && (
          <ul aria-label="Purchased items">
            {detail.data.items.map((item) => (
              <li key={item.menuItemId}>
                {item.quantity} × {item.name} · {amount(item.lineTotal)}
              </li>
            ))}
          </ul>
        )}
        {supportLink && (
          <div className="actions">
            <Button asChild variant="outline">
              <Link to={'/support/' + encodeURIComponent(order)}>
                <MessageCircle size={16} /> Ask about this order
              </Link>
            </Button>
          </div>
        )}
        <div className="timeline">
          <h3>Status timeline</h3>
          {detail.data && (
            <ol>
              <li>
                <strong>Placed</strong>
                <time>{date(detail.data.createdAt)}</time>
              </li>
              {detail.data.statusHistory.map((entry) => (
                <li key={entry.newStatus}>
                  <strong>{statusText[entry.newStatus]}</strong>
                  <time>{date(entry.createdAt)}</time>
                </li>
              ))}
            </ol>
          )}
        </div>
        {detail.data?.status === 'PLACED' && !ended && (
          <div className="cancel-row">
            {confirm ? (
              <>
                <Button variant="danger" disabled={cancelling} onClick={() => void cancel()}>
                  Confirm cancellation
                </Button>
                <Button variant="ghost" onClick={() => setConfirm(false)}>
                  Keep order
                </Button>
              </>
            ) : (
              <Button variant="outline" onClick={() => setConfirm(true)}>
                Cancel order
              </Button>
            )}
          </div>
        )}
        <ErrorNotice error={cancelError} />
      </Card>
    </div>
  );
}
export function Customer({
  token,
  scope,
  name,
  section,
  select,
  selected
}: {
  token: string;
  scope: string;
  name: string;
  section: string;
  select: (id: string) => void;
  selected?: string;
}) {
  const cache = useQueryClient(),
    [form, setForm] = useState(false);
  const [confirmedTotal, setConfirmedTotal] = useState<number>();
  const orders = useInfiniteQuery({
    queryKey: ['orders', token],
    queryFn: ({ pageParam, signal }) => api.orders(token, pageParam, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.length === 8 ? last.at(-1)?.id : undefined)
  });
  const list = orders.data?.pages.flat() || [];
  const active = selected || list[0]?.id;
  if (section === 'support')
    return (
      <>
        <PageHead title="Support" description="Get answers based on your order information." />
        <Support key={active} token={token} order={selected} />
      </>
    );
  return (
    <>
      <PageHead
        title={section === 'tracking' ? 'Live tracking' : 'Orders'}
        description={
          section === 'tracking'
            ? 'Follow your order as it moves through delivery.'
            : 'Place orders and follow their progress from checkout to delivery.'
        }
      >
        <Button onClick={() => setForm(!form)}>
          <Plus size={19} /> New order
        </Button>
      </PageHead>
      {confirmedTotal !== undefined && <p role="status">Order placed. Total {amount(confirmedTotal)}.</p>}
      {form && (
        <Card className="new-order">
          <SectionHead
            title="New order"
            detail="Choose a restaurant and add menu items to your cart."
            action={
              <Button variant="ghost" aria-label="Close order form" onClick={() => setForm(false)}>
                <X size={20} />
              </Button>
            }
          />
          <Checkout
            token={token}
            scope={scope}
            onCreated={(id, total) => {
              setForm(false);
              setConfirmedTotal(total);
              select(id);
              void cache.invalidateQueries({ queryKey: ['orders', token] });
            }}
          />
        </Card>
      )}
      <div className="workspace-grid">
        <Card className="orders-card">
          <SectionHead
            title="Order history"
            detail={name ? 'Orders for ' + name : 'Your customer orders'}
            action={
              <span className="section-icon">
                <Package size={20} />
              </span>
            }
          />
          <ErrorNotice error={orders.error} />
          {orders.isPending && <p role="status">Loading orders…</p>}
          {!orders.isPending && !orders.error && !list.length && (
            <Empty title="No orders yet">Orders you place will appear here.</Empty>
          )}
          <div className="order-list">
            {list.map((order) => (
              <button
                key={order.id}
                className={'order-item ' + (active === order.id ? 'selected' : '')}
                onClick={() => select(order.id)}
                aria-pressed={active === order.id}
              >
                <span className="order-icon">
                  <Package size={18} />
                </span>
                <span className="order-main">
                  <strong>#{order.id.slice(-8)}</strong>
                  <small>{date(order.createdAt)}</small>
                </span>
                <span className="order-side">
                  <Badge value={order.status} />
                  <strong>{amount(order.total)}</strong>
                </span>
              </button>
            ))}
          </div>
          {orders.hasNextPage && (
            <Button
              variant="outline"
              onClick={() => void orders.fetchNextPage()}
              disabled={orders.isFetchingNextPage}
            >
              {orders.isFetchingNextPage ? 'Loading…' : 'Load more'}
              <ArrowDown size={16} />
            </Button>
          )}
        </Card>
        {active ? (
          <Tracking key={active} token={token} order={active} />
        ) : (
          <Card className="tracking-card">
            <SectionHead
              title="Live tracking"
              detail="Select an order to view its progress."
              action={
                <span className="section-icon">
                  <Radio size={20} />
                </span>
              }
            />
            <div className="tracking-empty">
              <span className="track-empty-icon">
                <MapPin size={34} />
              </span>
              <h3>Waiting for an order</h3>
              <p>Rider position and estimated arrival will appear once an order is dispatched.</p>
            </div>
          </Card>
        )}
      </div>
    </>
  );
}
