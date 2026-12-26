import { useState, type FormEvent } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, readStorage, saveStorage, type MenuItem, type OrderInput, type Point } from '../api';
import { pointOf, submissionIntent } from '../orderIntent';
import { amount, Empty, ErrorNotice, Field } from '../components/common';
import { Button, Input } from '../components/ui/primitives';
import { DeliveryMap } from '../components/DeliveryMap';

const nextPage = (rows: { id: string }[]) => (rows.length === 20 ? rows.at(-1)?.id : undefined);

export function Checkout({
  token,
  scope,
  demo,
  onCreated
}: {
  token: string;
  scope: string;
  demo?: { restaurantId: string; destination: Point };
  onCreated: (id: string, total: number, request: { body: OrderInput; key: string }) => void;
}) {
  const cache = useQueryClient();
  const [restaurant, setRestaurant] = useState(demo?.restaurantId ?? '');
  const [cart, setCart] = useState<Record<string, { item: MenuItem; quantity: number }>>({});
  const [lat, setLat] = useState(demo ? String(demo.destination.latitude) : '');
  const [lng, setLng] = useState(demo ? String(demo.destination.longitude) : '');
  const [mapOpen, setMapOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const restaurants = useInfiniteQuery({
    queryKey: ['restaurants'],
    queryFn: ({ pageParam, signal }) => api.restaurants(pageParam, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: nextPage,
    enabled: !demo
  });
  const demoRestaurant = useQuery({
    queryKey: ['restaurants', demo?.restaurantId],
    enabled: !!demo,
    queryFn: ({ signal }) => api.restaurant(demo!.restaurantId, signal)
  });
  const detail = useQuery({
    queryKey: ['restaurants', restaurant],
    enabled: !!restaurant && !demo,
    queryFn: ({ signal }) => api.restaurant(restaurant, signal)
  });
  const menu = useInfiniteQuery({
    queryKey: ['menu', restaurant],
    enabled: !!restaurant,
    queryFn: ({ pageParam, signal }) => api.menu(restaurant, pageParam, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: nextPage
  });
  const choices = demo
    ? demoRestaurant.data
      ? [demoRestaurant.data]
      : []
    : (restaurants.data?.pages.flat() ?? []);
  const discovering = demo ? demoRestaurant.isPending : restaurants.isPending;
  const items = menu.data?.pages.flat() ?? [];
  const lines = Object.values(cart);
  const estimate =
    lines.reduce((sum, line) => sum + Math.round(line.item.price * 100) * line.quantity, 0) / 100;

  function quantity(item: MenuItem, value: number) {
    if (!Number.isInteger(value) || value < 0 || value > 50) return;
    setCart((previous) => {
      if (value === 0) return Object.fromEntries(Object.entries(previous).filter(([id]) => id !== item.id));
      if (!previous[item.id] && Object.keys(previous).length >= 30) return previous;
      return { ...previous, [item.id]: { item, quantity: value } };
    });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !lines.length || !restaurant) return;
    const location = pointOf(lat, lng);
    if (!location) {
      setError(new Error('Select a valid delivery location.'));
      return;
    }
    const body = {
      restaurantId: restaurant,
      deliveryLatitude: location.latitude,
      deliveryLongitude: location.longitude,
      items: lines
        .map(({ item, quantity }) => ({ menuItemId: item.id, quantity }))
        .sort((a, b) => a.menuItemId.localeCompare(b.menuItemId))
    };
    const storageKey = 'tomato.cart-intent.' + scope;
    const intent = submissionIntent(body, readStorage(storageKey));
    saveStorage(storageKey, intent);
    setBusy(true);
    setError(null);
    try {
      const order = await api.create(token, body, intent.key);
      saveStorage(storageKey, null);
      onCreated(order.id, Number(order.total), { body, key: intent.key });
    } catch (reason) {
      setError(reason);
      void cache.invalidateQueries({ queryKey: ['menu', restaurant] });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="form-stack" onSubmit={submit}>
      <ErrorNotice error={restaurants.error || demoRestaurant.error || detail.error || menu.error || error} />
      {discovering && (
        <p className="skeleton-line" role="status">
          Loading restaurants…
        </p>
      )}
      {!discovering && !(demoRestaurant.error || restaurants.error) && !choices.length && (
        <Empty title="No restaurants available">
          Restaurants appear when their menu has available items.
        </Empty>
      )}
      {!!choices.length && (
        <Field label="Restaurant">
          <select
            aria-label="Restaurant"
            value={restaurant}
            disabled={busy}
            onChange={(event) => {
              setRestaurant(event.target.value);
              setCart({});
              setError(null);
            }}
          >
            <option value="">Select a restaurant</option>
            {choices.map((choice) => (
              <option key={choice.id} value={choice.id}>
                {choice.name}
              </option>
            ))}
          </select>
        </Field>
      )}
      {restaurants.hasNextPage && (
        <Button
          type="button"
          variant="outline"
          onClick={() => void restaurants.fetchNextPage()}
          disabled={restaurants.isFetchingNextPage}
        >
          More restaurants
        </Button>
      )}
      {restaurant && (
        <>
          <h3>{detail.data?.name ?? demoRestaurant.data?.name ?? 'Restaurant menu'}</h3>
          {menu.isPending && <p role="status">Loading menu…</p>}
          {!menu.isPending && !menu.error && !items.length && (
            <Empty title="No menu items available">Choose another restaurant or check back later.</Empty>
          )}
          {items.map((item) => (
            <div className="order-item menu-item" key={item.id}>
              {demo && item.name === 'Tomato masala bowl' && (
                <img className="menu-photo" src="/images/tomato-masala.jpg" alt="" width="104" height="80" />
              )}
              <span className="order-main">
                <strong>{item.name}</strong>
                <small>{item.description}</small>
                <span>{amount(item.price)}</span>
              </span>
              <div className="quantity-control">
                <Button
                  type="button"
                  variant="outline"
                  aria-label={'Remove one ' + item.name}
                  disabled={busy || !cart[item.id]?.quantity}
                  onClick={() => quantity(item, (cart[item.id]?.quantity ?? 0) - 1)}
                >
                  −
                </Button>
                <Input
                  aria-label={item.name + ' quantity'}
                  type="number"
                  min={0}
                  max={50}
                  step={1}
                  disabled={busy}
                  value={cart[item.id]?.quantity ?? 0}
                  onChange={(event) => quantity(item, Number(event.target.value))}
                />
                <Button
                  type="button"
                  variant="outline"
                  aria-label={'Add one ' + item.name}
                  disabled={busy || (cart[item.id]?.quantity ?? 0) >= 50}
                  onClick={() => quantity(item, (cart[item.id]?.quantity ?? 0) + 1)}
                >
                  +
                </Button>
              </div>
            </div>
          ))}
          {menu.hasNextPage && (
            <Button
              type="button"
              variant="outline"
              onClick={() => void menu.fetchNextPage()}
              disabled={menu.isFetchingNextPage}
            >
              More menu items
            </Button>
          )}
        </>
      )}
      {!!lines.length && (
        <>
          <h3>Cart</h3>
          <ul>
            {lines.map(({ item, quantity }) => (
              <li key={item.id}>
                {quantity} × {item.name}
              </li>
            ))}
          </ul>
          <p>
            Estimated total <strong>{amount(estimate)}</strong>. Final prices are calculated at checkout.
          </p>
          {demo ? (
            <p className="muted">Delivery uses a synthetic destination near the test kitchen.</p>
          ) : (
            <>
              <Button type="button" variant="outline" onClick={() => setMapOpen(!mapOpen)}>
                {mapOpen ? 'Hide map' : 'Choose delivery point on map'}
              </Button>
              {mapOpen && (
                <DeliveryMap
                  point={pointOf(lat, lng)}
                  onPick={(point) => {
                    setLat(String(point.latitude));
                    setLng(String(point.longitude));
                  }}
                />
              )}
              <div className="form-grid">
                <Field label="Latitude">
                  <Input
                    value={lat}
                    inputMode="decimal"
                    required
                    onChange={(event) => setLat(event.target.value)}
                  />
                </Field>
                <Field label="Longitude">
                  <Input
                    value={lng}
                    inputMode="decimal"
                    required
                    onChange={(event) => setLng(event.target.value)}
                  />
                </Field>
              </div>
            </>
          )}
          <Button type="submit" disabled={busy}>
            {busy ? 'Placing order…' : 'Place order'}
          </Button>
        </>
      )}
    </form>
  );
}
