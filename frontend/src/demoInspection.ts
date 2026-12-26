export type RequestSample = {
  method: string;
  endpoint: string;
  status: number;
  durationMs: number;
  data?: Record<string, string | number | boolean | null>;
};

const endpoints: [RegExp, string][] = [
  [/^\/demo\/session$/, '/demo/session'],
  [/^\/demo\/rate-limit$/, '/demo/rate-limit'],
  [/^\/demo\/orders\/[^/]+\/payment$/, '/demo/orders/:id/payment'],
  [/^\/restaurants\/[^/]+(\/menu)?$/, '/restaurants/:id$1'],
  [/^\/orders$/, '/orders'],
  [/^\/orders\/[^/]+(\/status|\/track)?$/, '/orders/:id$1'],
  [/^\/riders\/me\/(offers|orders)$/, '/riders/me/$1'],
  [/^\/riders\/me\/orders\/[^/]+\/status$/, '/riders/me/orders/:id/status'],
  [/^\/riders\/[^/]+\/(location|availability)$/, '/riders/:id/$1'],
  [/^\/riders\/[^/]+\/offers\/[^/]+\/(accept|reject)$/, '/riders/:id/offers/:offerId/$1'],
  [/^\/support\/ask$/, '/support/ask']
];

let listener: ((sample: RequestSample) => void) | undefined;
export function observeDemoRequests(observer: (sample: RequestSample) => void) {
  listener = observer;
  return () => {
    if (listener === observer) listener = undefined;
  };
}

function safeResponse(result: unknown, route: string): RequestSample['data'] {
  if (typeof result !== 'object' || !result) return;
  const record = result as Record<string, unknown>;
  const code = (record.error as { code?: unknown } | undefined)?.code;
  if (typeof code === 'string' && /^[A-Z][A-Z0-9_]{1,60}$/.test(code)) return { errorCode: code };
  const body = record.data;
  if (Array.isArray(body) && /^\/riders\/me\/(offers|orders)$/.test(route)) return { count: body.length };
  if (typeof body !== 'object' || !body) return;
  const data = body as Record<string, unknown>;
  const safe: NonNullable<RequestSample['data']> = {};
  const source =
    data.order && typeof data.order === 'object' ? (data.order as Record<string, unknown>) : data;
  for (const key of ['status', 'paymentStatus', 'total', 'etaMinutes']) {
    const value = source[key];
    if (
      typeof value === 'number' ||
      value === null ||
      (typeof value === 'string' &&
        /^(PLACED|ACCEPTED|READY|PICKED_UP|DELIVERED|CANCELLED|PENDING|SUCCEEDED|FAILED|\d{1,8}(\.\d{1,2})?)$/.test(
          value
        ))
    )
      safe[key] = value;
  }
  for (const key of ['duplicate', 'processed', 'allowed', 'isAvailable', 'rejected']) {
    if (typeof data[key] === 'boolean') safe[key] = data[key];
  }
  if (['llm_tools_grounded', 'grounded_fallback'].includes(String(data.provider)))
    safe.provider = String(data.provider);
  return Object.keys(safe).length ? safe : undefined;
}

export function recordDemoRequest(
  method: string,
  path: string,
  status: number,
  started: number,
  result?: unknown
) {
  if (!listener) return;
  const route = path.split('?')[0];
  for (const [pattern, label] of endpoints) {
    if (pattern.test(route)) {
      const data = safeResponse(result, route);
      listener({
        method,
        endpoint: '/api' + route.replace(pattern, label),
        status,
        durationMs: Math.round(performance.now() - started),
        ...(data ? { data } : {})
      });
      return;
    }
  }
}
