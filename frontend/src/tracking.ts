import { ApiError, base, check, type Point, type Status } from './api';
import { recordDemoRequest } from './demoInspection';
export type TrackingEvent = {
  type: 'order.snapshot' | 'rider.location' | 'order.status' | 'rider.assigned' | 'heartbeat';
  order_id?: string;
  status?: Status;
  rider_id?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  timestamp?: string;
  eta_minutes?: number | null;
};
export type StreamState = 'Connecting' | 'Live' | 'Reconnecting' | 'Disconnected';
export function streamParser(onEvent: (event: TrackingEvent) => void) {
  let buffer = '';
  return (chunk: string) => {
    buffer += chunk;
    if (buffer.length > 128000) throw new Error('Tracking message too large.');
    let separator: RegExpExecArray | null;
    while ((separator = /\r?\n\r?\n/.exec(buffer))) {
      const frame = buffer.slice(0, separator.index);
      buffer = buffer.slice(separator.index + separator[0].length);
      const data = frame
        .split(/\r?\n/)
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).replace(/^ /, ''))
        .join('\n');
      if (!data) continue;
      let event: TrackingEvent;
      try {
        event = JSON.parse(data);
      } catch {
        continue;
      }
      if (
        event &&
        ['order.snapshot', 'rider.location', 'order.status', 'rider.assigned', 'heartbeat'].includes(
          event.type
        )
      )
        onEvent(event);
    }
  };
}
type Callbacks = {
  event: (event: TrackingEvent) => void;
  state: (state: StreamState) => void;
  error: (error: unknown) => void;
};
export function connectTracking(order: string, token: string, callbacks: Callbacks, retryBase = 750) {
  const lifetime = new AbortController();
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let attempt = 0;
  async function connect() {
    const connection = new AbortController();
    const signal = AbortSignal.any([lifetime.signal, connection.signal]);
    const refreshDeadline = (ms: number) => {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => connection.abort(), ms);
    };
    refreshDeadline(12000);
    callbacks.state(attempt ? 'Reconnecting' : 'Connecting');
    try {
      const path = '/orders/' + encodeURIComponent(order) + '/track';
      const started = performance.now();
      const response = await fetch(base + path, {
        headers: { Authorization: 'Bearer ' + token, Accept: 'text/event-stream' },
        signal
      });
      recordDemoRequest('GET', path, response.status, started);
      const res = await check(response);
      if (!res.body || !res.headers.get('content-type')?.includes('text/event-stream'))
        throw new Error('The API did not return a tracking stream.');
      refreshDeadline(40000);
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      const feed = streamParser((event) => {
        if (lifetime.signal.aborted) return;
        attempt = 0;
        callbacks.state('Live');
        callbacks.event(event);
      });
      try {
        while (!signal.aborted) {
          const { value, done } = await reader.read();
          if (done) break;
          refreshDeadline(40000);
          feed(decoder.decode(value, { stream: true }));
        }
      } finally {
        await reader.cancel().catch(() => {});
        reader.releaseLock();
      }
      throw new Error('Tracking connection interrupted.');
    } catch (error) {
      if (lifetime.signal.aborted) return;
      if (error instanceof ApiError && error.status === 401)
        window.dispatchEvent(new CustomEvent('tomato:expired', { detail: token }));
      callbacks.error(error);
      if (error instanceof ApiError && [400, 401, 403, 404].includes(error.status)) {
        callbacks.state('Disconnected');
        return;
      }
      callbacks.state('Reconnecting');
      const delay = Math.max(
        Math.min(15000, retryBase * 2 ** Math.min(attempt++, 5)),
        error instanceof ApiError ? error.retryAfterMs || 0 : 0
      );
      retryTimer = setTimeout(() => void connect(), delay);
    } finally {
      clearTimeout(idleTimer);
    }
  }
  void connect();
  return () => {
    lifetime.abort();
    clearTimeout(retryTimer);
    clearTimeout(idleTimer);
  };
}
export function eventPoint(event: TrackingEvent): Point | null {
  return typeof event.latitude === 'number' &&
    typeof event.longitude === 'number' &&
    Number.isFinite(event.latitude) &&
    Number.isFinite(event.longitude) &&
    Math.abs(event.latitude) <= 85.05112878 &&
    Math.abs(event.longitude) <= 180
    ? { latitude: event.latitude, longitude: event.longitude }
    : null;
}
