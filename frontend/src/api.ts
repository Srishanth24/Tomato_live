export type Role = 'CUSTOMER' | 'RESTAURANT' | 'RIDER' | 'ADMIN';
export type Status = 'PLACED' | 'ACCEPTED' | 'READY' | 'PICKED_UP' | 'DELIVERED' | 'CANCELLED';
export type Payment = 'PENDING' | 'SUCCEEDED' | 'FAILED';
export type Point = { latitude: number; longitude: number };
export type User = { id: string; name: string; email: string; role: Role };
export type Session = { user: User; accessToken: string; tokenType: 'Bearer' };
export type Order = { id: string; status: Status; total: number | string; paymentStatus: Payment; restaurantId: string; createdAt: string; updatedAt: string };
export type OrderDetail = Omit<Order, 'restaurantId'> & { restaurant: { id: string; name: string }; rider: null | { id: string; name: string; location: (Point & { timestamp: string }) | null }; etaMinutes: number | null; statusHistory: { previousStatus: Status; newStatus: Status; createdAt: string }[] };
export type OrderInput = { restaurantId: string; total: number; deliveryLatitude: number; deliveryLongitude: number };
export type Actor = { id: string; token: string; capacity?: number };
export type Actors = { customers: Actor[]; restaurants: Actor[]; riders: Actor[] };
export type Offer = { offer_id: string; order_id: string };
export type Answer = { answer: string; orderId: string | null; provider: string; delayClassification: { category: string; evidence: { type: string; value: string | number }[] } | null };
export const base = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/+$/, '');
export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public retryAfterMs = 0) { super(message); }
}
export async function check(response: Response) {
  if (response.ok) return response;
  const body = await response.json().catch(() => null);
  const retryAfter = response.headers.get('Retry-After');
  const delay = retryAfter ? (/^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : Math.max(0, Date.parse(retryAfter) - Date.now())) : 0;
  throw new ApiError(response.status, body?.error?.code || 'HTTP_ERROR', body?.error?.message || ({ 400: 'Check the information and try again.', 401: 'Sign in again to continue.', 403: 'This account does not have access.', 404: 'The resource was not found.', 409: 'This action conflicts with the latest state.', 429: 'Too many requests. Try again shortly.', 503: 'A service is temporarily unavailable.' }[response.status]) || 'The server could not complete the request.', delay);
}
type Options = { token?: string; method?: string; body?: object; key?: string; signal?: AbortSignal };
async function request<T>(path: string, options: Options = {}): Promise<T> {
  const deadline = AbortSignal.timeout(18000);
  try {
    const response = await check(await fetch(base + path, {
      method: options.method || (options.body ? 'POST' : 'GET'),
      headers: { ...(options.token ? { Authorization: 'Bearer ' + options.token } : {}), ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(options.key ? { 'Idempotency-Key': options.key } : {}) },
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: options.signal ? AbortSignal.any([deadline, options.signal]) : deadline
    }));
    return await response.json() as T;
  } catch (error) {
    if (error instanceof ApiError && error.status === 401 && options.token) window.dispatchEvent(new CustomEvent('tomato:expired', { detail: options.token }));
    if (error instanceof ApiError || options.signal?.aborted) throw error;
    throw new ApiError(0, deadline.aborted ? 'TIMEOUT' : 'NETWORK_ERROR', deadline.aborted ? 'The request timed out. Try again.' : 'Could not reach the API. Check the connection and try again.');
  }
}
const data = async <T>(path: string, options?: Options) => (await request<{ success: true; data: T }>(path, options)).data;
const id = encodeURIComponent;
export const api = {
  login: (body: { email: string; password: string }) => data<Session>('/auth/login', { body }),
  register: (body: { name: string; email: string; password: string }) => data<User>('/auth/register', { body }),
  orders: (token: string, cursor?: string, signal?: AbortSignal) => data<Order[]>('/orders?limit=8' + (cursor ? '&cursor=' + id(cursor) : ''), { token, signal }),
  detail: (token: string, order: string, signal?: AbortSignal) => data<OrderDetail>('/orders/' + id(order), { token, signal }),
  create: (token: string, body: OrderInput, key: string) => data<Pick<Order, 'id' | 'status' | 'total'>>('/orders', { token, body, key }),
  status: (token: string, order: string, status: Status) => data<Order>('/orders/' + id(order) + '/status', { token, body: { status } }),
  support: (token: string, question: string, signal?: AbortSignal) => data<Answer>('/support/ask', { token, body: { question }, signal }),
  actors: () => request<Actors>('/eval/actors', { body: { customers: 1, restaurants: 1, riders: 1, near: { lat: 17.385, lng: 78.4867 }, rider_capacity: 2 } }),
  location: (token: string, rider: string, body: Point, signal?: AbortSignal) => data<Point & { timestamp: string }>('/riders/' + id(rider) + '/location', { token, body, signal }),
  available: (token: string, rider: string, isAvailable: boolean) => data<{ isAvailable: boolean }>('/riders/' + id(rider) + '/availability', { token, method: 'PUT', body: { isAvailable } }),
  offers: async (token: string, rider: string, signal?: AbortSignal) => (await request<{ offers: Offer[] }>('/riders/' + id(rider) + '/offers', { token, signal })).offers,
  accept: (token: string, rider: string, offer: string) => data<{ order: Order; duplicate: boolean }>('/riders/' + id(rider) + '/offers/' + id(offer) + '/accept', { token, method: 'POST' }),
  reject: (token: string, rider: string, offer: string) => data<{ rejected: boolean }>('/riders/' + id(rider) + '/offers/' + id(offer) + '/reject', { token, method: 'POST' })
};
export const isTerminal = (status?: Status) => status === 'DELIVERED' || status === 'CANCELLED';
export const expiry = (token: string) => {
  try {
    const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const exp = JSON.parse(atob(part)).exp;
    return Number.isFinite(exp) ? exp * 1000 : 0;
  } catch { return 0; }
};
export function readStorage<T>(key: string): T | null {
  try { return JSON.parse(sessionStorage.getItem(key) || 'null') as T | null; } catch { return null; }
}
export function saveStorage(key: string, value: unknown) {
  try { if (value === null) sessionStorage.removeItem(key); else sessionStorage.setItem(key, JSON.stringify(value)); } catch { /* storage unavailable */ }
}
