import { recordDemoRequest } from './demoInspection';

export type Role = 'CUSTOMER' | 'RESTAURANT' | 'RIDER' | 'ADMIN';
export type Status = 'PLACED' | 'ACCEPTED' | 'READY' | 'PICKED_UP' | 'DELIVERED' | 'CANCELLED';
export type Payment = 'PENDING' | 'SUCCEEDED' | 'FAILED';
export type Point = { latitude: number; longitude: number };
export type User = { id: string; name: string; email: string; role: Role };
export type Session = { user: User; accessToken: string; tokenType: 'Bearer' };
export type Order = {
  id: string;
  status: Status;
  total: number | string;
  paymentStatus: Payment;
  restaurantId: string;
  createdAt: string;
  updatedAt: string;
};
type OrderHistoryEntry = { previousStatus: Status; newStatus: Status; createdAt: string };
export type OrderDetail = Omit<Order, 'restaurantId'> & {
  items?: { menuItemId: string; name: string; quantity: number; unitPrice: number; lineTotal: number }[];
  restaurant: { id: string; name: string };
  rider: null | { id: string; name: string; location: (Point & { timestamp: string }) | null };
  etaMinutes: number | null;
  estimatedReadyAt?: string | null;
  mockRefund?: { status: 'REQUESTED' | 'PROCESSED' | 'FAILED'; amount: number; updatedAt: string } | null;
  statusHistory: OrderHistoryEntry[];
};
export type OrderInput = { restaurantId: string; deliveryLatitude: number; deliveryLongitude: number } & (
  { total: number } | { items: { menuItemId: string; quantity: number }[] }
);
export type RestaurantProfile = Point & { id: string; name: string };
export type MenuItem = { id: string; name: string; description: string; price: number; isAvailable: boolean };
export type Profile = User & {
  restaurant: RestaurantProfile | null;
  rider: null | { id: string; capacity: number; isAvailable: boolean };
};
export type WorkspaceOrder = Pick<
  Order,
  'id' | 'status' | 'total' | 'createdAt' | 'updatedAt' | 'paymentStatus'
> & {
  riderId: string | null;
  items?: { name: string; quantity: number }[];
  restaurant?: RestaurantProfile;
  deliveryLatitude?: number | null;
  deliveryLongitude?: number | null;
  estimatedReadyAt: string | null;
};
export type Actor = { id: string; token: string; capacity?: number };
export type Actors = { customers: Actor[]; restaurants: Actor[]; riders: Actor[] };
export type Offer = { offer_id: string; order_id: string; expires_at?: string };
export type Answer = {
  answer: string;
  orderId: string | null;
  provider: string;
  delayClassification: { category: string; evidence: { type: string; value: string | number }[] } | null;
};
export const base = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/+$/, '');
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public retryAfterMs = 0,
    public requestId?: string
  ) {
    super(message);
  }
}
export async function check(response: Response) {
  if (response.ok) return response;
  const body = await response.json().catch(() => null);
  const retryAfter = response.headers.get('Retry-After');
  const delay = retryAfter
    ? /^\d+$/.test(retryAfter)
      ? Number(retryAfter) * 1000
      : Math.max(0, Date.parse(retryAfter) - Date.now())
    : 0;
  throw new ApiError(
    response.status,
    body?.error?.code || 'HTTP_ERROR',
    body?.error?.message ||
      {
        400: 'Check the information and try again.',
        401: 'Sign in again to continue.',
        403: 'This account does not have access.',
        404: 'The resource was not found.',
        409: 'This action conflicts with the latest state.',
        429: 'Too many requests. Try again shortly.',
        503: 'A service is temporarily unavailable.'
      }[response.status] ||
      'The server could not complete the request.',
    delay,
    response.headers.get('X-Request-Id') ?? undefined
  );
}
type Options = {
  token?: string;
  method?: string;
  body?: object;
  key?: string;
  signal?: AbortSignal;
  session?: boolean;
};
async function request<T>(path: string, options: Options = {}): Promise<T> {
  const deadline = AbortSignal.timeout(18000);
  const method = options.method || (options.body ? 'POST' : 'GET');
  const started = performance.now();
  let status = 0;
  let result: unknown;
  try {
    const response = await fetch(base + path, {
      method,
      headers: {
        ...(options.token ? { Authorization: 'Bearer ' + options.token } : {}),
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options.key ? { 'Idempotency-Key': options.key } : {}),
        ...(options.session ? { 'X-Tomato-Session': '1' } : {})
      },
      credentials: options.session ? 'include' : 'same-origin',
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: options.signal ? AbortSignal.any([deadline, options.signal]) : deadline
    });
    status = response.status;
    await check(response);
    result = response.status === 204 ? undefined : await response.json();
    return result as T;
  } catch (error) {
    if (error instanceof ApiError) result = { error: { code: error.code } };
    if (error instanceof ApiError && error.status === 401 && options.token)
      window.dispatchEvent(new CustomEvent('tomato:expired', { detail: options.token }));
    if (error instanceof ApiError || options.signal?.aborted) throw error;
    throw new ApiError(
      0,
      deadline.aborted ? 'TIMEOUT' : 'NETWORK_ERROR',
      deadline.aborted
        ? 'The request timed out. Try again.'
        : 'Could not reach the API. Check the connection and try again.'
    );
  } finally {
    if (!options.signal?.aborted) recordDemoRequest(method, path, status, started, result);
  }
}
const data = async <T>(path: string, options?: Options) =>
  (await request<{ success: true; data: T }>(path, options)).data;
const id = encodeURIComponent;
async function withSessionLock<T>(work: () => Promise<T>): Promise<T> {
  return await (navigator.locks?.request('tomato-refresh-session', work) ?? work());
}
let refreshInFlight: Promise<Session> | undefined;
export const api = {
  demoAvailable: (signal?: AbortSignal) => data<{ enabled: boolean }>('/demo', { signal }),
  startDemo: (scenario: 'guided' | 'capacity' = 'guided') =>
    data<Actors>('/demo/session', { body: { scenario } }),
  demoRateProbe: (token: string) => data<{ allowed: boolean }>('/demo/rate-limit', { token }),
  payDemo: (token: string, order: string) =>
    data<{ processed?: boolean; duplicate?: boolean }>('/demo/orders/' + id(order) + '/payment', {
      token,
      method: 'POST'
    }),
  restaurants: (after: string | undefined, signal?: AbortSignal) =>
    data<RestaurantProfile[]>('/restaurants?limit=20' + (after ? '&after=' + id(after) : ''), { signal }),
  restaurant: (restaurant: string, signal?: AbortSignal) =>
    data<RestaurantProfile>('/restaurants/' + id(restaurant), { signal }),
  menu: (restaurant: string, after: string | undefined, signal?: AbortSignal) =>
    data<MenuItem[]>(
      '/restaurants/' + id(restaurant) + '/menu?limit=20' + (after ? '&after=' + id(after) : ''),
      { signal }
    ),
  me: (token: string, signal?: AbortSignal) => data<Profile>('/auth/me', { token, signal }),
  kitchenOrders: (token: string, queue: string, after?: string, signal?: AbortSignal) =>
    data<WorkspaceOrder[]>(
      '/restaurants/me/orders?limit=20&queue=' + id(queue) + (after ? '&after=' + id(after) : ''),
      { token, signal }
    ),
  riderOrders: (token: string, queue: string, after?: string, signal?: AbortSignal) =>
    data<WorkspaceOrder[]>(
      '/riders/me/orders?limit=20&queue=' + id(queue) + (after ? '&after=' + id(after) : ''),
      { token, signal }
    ),
  riderStatus: (token: string, order: string, status: 'PICKED_UP' | 'DELIVERED') =>
    data<Pick<WorkspaceOrder, 'id' | 'status' | 'total' | 'updatedAt'>>(
      '/riders/me/orders/' + id(order) + '/status',
      { token, body: { status } }
    ),
  manageMenu: (token: string, restaurant: string, after?: string, signal?: AbortSignal) =>
    data<MenuItem[]>(
      '/restaurants/' + id(restaurant) + '/menu/manage?limit=20' + (after ? '&after=' + id(after) : ''),
      { token, signal }
    ),
  saveMenuItem: (
    token: string,
    restaurant: string,
    item: string | undefined,
    body: Partial<Omit<MenuItem, 'id'>>
  ) =>
    data<MenuItem>('/restaurants/' + id(restaurant) + '/menu' + (item ? '/' + id(item) : ''), {
      token,
      body,
      method: item ? 'PATCH' : 'POST'
    }),
  archiveMenuItem: (token: string, restaurant: string, item: string) =>
    data<MenuItem>('/restaurants/' + id(restaurant) + '/menu/' + id(item), { token, method: 'DELETE' }),
  overview: (token: string, signal?: AbortSignal) =>
    data<{
      orderCounts: Record<string, number>;
      unassignedReady: number;
      availableRiders: number;
      activeDeliveries: number;
      availableRiderSlots: number;
      occupiedRiderSlots: number;
      exhaustedReady: number;
      dispatchEscalations: { id: string; dispatchExhaustedAt: string; dispatchExhaustionReason: string }[];
    }>('/admin/overview', { token, signal }),
  retryDispatch: (token: string, order: string) =>
    data<{ queued: boolean }>('/admin/orders/' + id(order) + '/retry-dispatch', { token, method: 'POST' }),
  provision: (token: string, body: object) => data<Profile>('/admin/profiles', { token, body }),
  login: (body: { email: string; password: string }) =>
    withSessionLock(() => data<Session>('/auth/login', { body, session: true })),
  signup: (body: { name: string; email: string; password: string }) =>
    data<{ accepted: boolean }>('/auth/signup', { body }),
  refresh: () =>
    (refreshInFlight ??= withSessionLock(() =>
      data<Session>('/auth/refresh', { method: 'POST', session: true })
    ).finally(() => {
      refreshInFlight = undefined;
    })),
  logout: () => withSessionLock(() => request<void>('/auth/logout', { method: 'POST', session: true })),
  logoutAll: (token: string) =>
    withSessionLock(() => request<void>('/auth/logout-all', { method: 'POST', session: true, token })),
  orders: (token: string, cursor?: string, signal?: AbortSignal) =>
    data<Order[]>('/orders?limit=8' + (cursor ? '&cursor=' + id(cursor) : ''), { token, signal }),
  detail: (token: string, order: string, signal?: AbortSignal) =>
    data<OrderDetail>('/orders/' + id(order), { token, signal }),
  create: (token: string, body: OrderInput, key: string) =>
    data<Pick<Order, 'id' | 'status' | 'total'>>('/orders', { token, body, key }),
  status: (token: string, order: string, status: Status, preparationMinutes?: number) =>
    data<Order>('/orders/' + id(order) + '/status', { token, body: { status, preparationMinutes } }),
  updatePreparation: (token: string, order: string, preparationMinutes: number) =>
    data<{ estimatedReadyAt: string }>('/orders/' + id(order) + '/preparation', {
      token,
      method: 'PUT',
      body: { preparationMinutes }
    }),
  support: (token: string, question: string, signal?: AbortSignal) =>
    data<Answer>('/support/ask', { token, body: { question }, signal }),
  actors: () =>
    request<Actors>('/eval/actors', {
      body: {
        customers: 1,
        restaurants: 1,
        riders: 1,
        near: { lat: 17.385, lng: 78.4867 },
        rider_capacity: 2
      }
    }),
  location: (token: string, rider: string, body: Point, signal?: AbortSignal) =>
    data<Point & { timestamp: string }>('/riders/' + id(rider) + '/location', { token, body, signal }),
  available: (token: string, rider: string, isAvailable: boolean) =>
    data<{ isAvailable: boolean }>('/riders/' + id(rider) + '/availability', {
      token,
      method: 'PUT',
      body: { isAvailable }
    }),
  offers: async (token: string, rider: string, signal?: AbortSignal) =>
    (await request<{ offers: Offer[] }>('/riders/' + id(rider) + '/offers', { token, signal })).offers,
  myOffers: (token: string, signal?: AbortSignal) => data<Offer[]>('/riders/me/offers', { token, signal }),
  accept: (token: string, rider: string, offer: string) =>
    data<{ order: Order; duplicate: boolean }>('/riders/' + id(rider) + '/offers/' + id(offer) + '/accept', {
      token,
      method: 'POST'
    }),
  reject: (token: string, rider: string, offer: string) =>
    data<{ rejected: boolean }>('/riders/' + id(rider) + '/offers/' + id(offer) + '/reject', {
      token,
      method: 'POST'
    })
};
export const isTerminal = (status?: Status) => status === 'DELIVERED' || status === 'CANCELLED';
export const expiry = (token: string) => {
  try {
    const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const exp = JSON.parse(atob(part)).exp;
    return Number.isFinite(exp) ? exp * 1000 : 0;
  } catch {
    return 0;
  }
};
export function readStorage<T>(key: string): T | null {
  try {
    return JSON.parse(sessionStorage.getItem(key) || 'null') as T | null;
  } catch {
    return null;
  }
}
export function saveStorage(key: string, value: unknown) {
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage unavailable */
  }
}
