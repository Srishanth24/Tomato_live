import { prisma } from '../config/prisma.js';
import { redis, orderChannel } from '../config/redis.js';
import { env } from '../config/env.js';
import { locationService } from './locationService.js';
import { estimateEtaMinutes } from '../utils/geo.js';
import { AppError } from '../errors/AppError.js';
import { withTimeout } from '../utils/async.js';
import { createSseWriter } from '../utils/sseWriter.js';

const clients = new Set();
const channels = new Map();
const trackable = status => ['ACCEPTED', 'READY', 'PICKED_UP'].includes(status);
let subscriber, operations = Promise.resolve();
function serialize(work) {
  const result = operations.then(work);
  operations = result.catch(() => {});
  return result;
}
async function snapshot(orderId, customerId) {
  const order = await prisma.order.findUnique({ where: { id: orderId }, include: { restaurant: true } });
  if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');
  if (order.customerId !== customerId) throw new AppError(403, 'FORBIDDEN', 'You can track only your own orders.');
  let location = null;
  if (order.riderId && trackable(order.status)) {
    try { location = await locationService.get(order.riderId); } catch {}
    // Recheck after asynchronous location lookup so a terminal commit during the read cannot leak a position.
    const latest = await prisma.order.findUnique({ where: { id: orderId }, select: { customerId: true, status: true, riderId: true } });
    if (!latest || latest.customerId !== customerId) throw new AppError(403, 'FORBIDDEN', 'You can track only your own orders.');
    if (!trackable(latest.status) || latest.riderId !== order.riderId) location = null;
    Object.assign(order, latest);
  }
  return { type: 'order.snapshot', order_id: order.id, status: order.status, rider_id: order.riderId,
    latitude: location?.latitude ?? null, longitude: location?.longitude ?? null,
    timestamp: new Date().toISOString(),
    eta_minutes: estimateEtaMinutes({ order, riderLocation: location, restaurant: order.restaurant,
      speedKmh: env.AVERAGE_SPEED_KMH, prepMinutes: env.PREPARATION_OVERHEAD_MINUTES, deliveryMinutes: env.DELIVERY_OVERHEAD_MINUTES }) };
}
async function attach(client) {
  await serialize(async () => {
    if (client.closed) return;
    if (!subscriber) {
      subscriber = redis.duplicate({ lazyConnect: true, maxRetriesPerRequest: 1, enableOfflineQueue: false });
      subscriber.on('error', () => { for (const item of [...clients]) item.writer.disconnect(); });
      subscriber.on('message', (channel, raw) => {
        let event;
        try { event = JSON.parse(raw); } catch { return; }
        for (const item of channels.get(channel) || []) item.update(event);
      });
      await withTimeout(subscriber.connect(), 2000);
    }
    if (!channels.has(client.channel)) {
      await withTimeout(subscriber.subscribe(client.channel), 2000);
      channels.set(client.channel, new Set());
    }
    if (!client.closed) channels.get(client.channel).add(client);
  });
}
function detach(client) {
  return serialize(async () => {
    const set = channels.get(client.channel);
    set?.delete(client);
    if (set?.size === 0) {
      channels.delete(client.channel);
      try { await withTimeout(subscriber?.unsubscribe(client.channel), 1000); } catch {}
    }
    if (!channels.size && subscriber) { subscriber.disconnect(); subscriber = undefined; }
  });
}
export const trackingService = {
  metrics() { return { connections: clients.size, channels: channels.size }; },
  async closeAll() {
    for (const client of [...clients]) client.writer.disconnect();
    await operations;
  },
  async subscribe(orderId, customerId, req, res) {
    const order = await prisma.order.findUnique({ where: { id: orderId }, select: { customerId: true } });
    if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');
    if (order.customerId !== customerId) throw new AppError(403, 'FORBIDDEN', 'You can track only your own orders.');
    if (clients.size >= env.SSE_PROCESS_LIMIT ||
      [...clients].filter(c => c.customerId === customerId).length >= env.SSE_USER_LIMIT ||
      [...clients].filter(c => c.orderId === orderId).length >= env.SSE_ORDER_LIMIT) {
      throw new AppError(429, 'TRACKING_LIMIT_EXCEEDED', 'Tracking connection limit reached.');
    }
    let heartbeat, expiryTimer, pending = 0, chain = Promise.resolve(), releaseInitial;
    const initialReady = new Promise(resolve => { releaseInitial = resolve; });
    const client = { customerId, orderId, channel: orderChannel(orderId), closed: false };
    client.writer = createSseWriter(res, { maxBytes: env.SSE_MAX_BYTES, maxEvents: env.SSE_MAX_EVENTS,
      timeoutMs: env.SSE_DRAIN_TIMEOUT_MS, onClose: () => {
        client.closed = true;
        releaseInitial();
        clearInterval(heartbeat);
        clearTimeout(expiryTimer);
        clients.delete(client);
        void detach(client);
      } });
    client.update = event => {
      if (client.closed) return;
      if (++pending > env.SSE_MAX_EVENTS) return client.writer.disconnect();
      chain = chain.then(async () => {
        await initialReady;
        if (client.closed) return;
        const state = await snapshot(orderId, customerId);
        if (client.closed || Date.now() >= req.user.expiresAt) return;
        if (event.type === 'rider.location') {
          if (!trackable(state.status) || state.rider_id !== event.rider_id || state.latitude === null || state.longitude === null) return;
          const currentPing = Math.abs(state.latitude - event.latitude) < 0.00001 &&
            Math.abs(state.longitude - event.longitude) < 0.00001;
          client.writer.send({ ...state, type: 'rider.location',
            ...(currentPing ? { latitude: event.latitude, longitude: event.longitude, timestamp: event.timestamp } : {}) });
        } else if (event.type === 'order.status' || event.type === 'rider.assigned') {
          client.writer.send({ ...state, type: event.type });
        }
      }).catch(() => client.writer.disconnect()).finally(() => pending--);
    };
    clients.add(client);
    try {
      await attach(client);
      const state = await snapshot(orderId, customerId);
      if (client.closed || res.destroyed) return;
      if (Date.now() >= req.user.expiresAt) throw new AppError(401, 'INVALID_TOKEN', 'The access token is invalid or expired.');
      res.status(200);
      res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      res.flushHeaders();
      client.writer.send(state);
      releaseInitial();
      const scheduleExpiry = () => {
        const remaining = req.user.expiresAt - Date.now();
        if (remaining <= 0) { client.writer.close(); res.end(); return; }
        expiryTimer = setTimeout(scheduleExpiry, Math.min(remaining, 2147483647));
        expiryTimer.unref?.();
      };
      scheduleExpiry();
      heartbeat = setInterval(() => client.writer.send({ type: 'heartbeat', order_id: orderId, timestamp: new Date().toISOString() }, 'heartbeat'), 25000);
      heartbeat.unref?.();
    } catch (error) { client.writer.close(); throw error; }
  }
};
