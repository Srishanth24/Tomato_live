import { prisma } from '../config/prisma.js';
import { redis, orderChannel } from '../config/redis.js';
import { env } from '../config/env.js';
import { locationService } from './locationService.js';
import { estimateEtaMinutes } from '../utils/geo.js';
import { AppError } from '../errors/AppError.js';
import { withTimeout } from '../utils/async.js';
import { createSseWriter } from '../utils/sseWriter.js';
import { trackingPublishCount } from './trackingEvents.js';

const clients = new Set();
const channels = new Map();
const trackable = (status) => ['ACCEPTED', 'READY', 'PICKED_UP'].includes(status);
const eventTypes = new Set(['rider.location', 'rider.assigned', 'order.status']);
const counters = {
  snapshotReads: 0,
  receivedEvents: 0,
  deliveredEvents: 0,
  coalescedEvents: 0,
  sharedDeliveries: 0,
  disconnects: 0,
  droppedEvents: 0
};
let subscriber,
  operations = Promise.resolve();
function serialize(work) {
  const result = operations.then(work);
  operations = result.catch(() => {});
  return result;
}
async function readLocation(riderId) {
  try {
    return await locationService.get(riderId);
  } catch {
    return null;
  } // Tracking can still deliver status during a location outage.
}
async function snapshot(orderId, customerId, locationHint) {
  // For ping updates, look up Redis first and validate the resulting rider against the current SQL row.
  const hintedLocation = locationHint ? await readLocation(locationHint) : null;
  counters.snapshotReads++;
  const order = await prisma.order.findUnique({ where: { id: orderId }, include: { restaurant: true } });
  if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');
  if (order.customerId !== customerId)
    throw new AppError(403, 'FORBIDDEN', 'You can track only your own orders.');
  let location = null;
  if (locationHint && order.riderId === locationHint && trackable(order.status)) location = hintedLocation;
  if (!locationHint && order.riderId && trackable(order.status)) {
    location = await readLocation(order.riderId);
    // Recheck after asynchronous location lookup so a terminal commit during the read cannot leak a position.
    counters.snapshotReads++;
    const latest = await prisma.order.findUnique({
      where: { id: orderId },
      select: { customerId: true, status: true, riderId: true, estimatedReadyAt: true }
    });
    if (!latest || latest.customerId !== customerId)
      throw new AppError(403, 'FORBIDDEN', 'You can track only your own orders.');
    if (!trackable(latest.status) || latest.riderId !== order.riderId) location = null;
    Object.assign(order, latest);
  }
  return {
    type: 'order.snapshot',
    order_id: order.id,
    status: order.status,
    rider_id: order.riderId,
    latitude: location?.latitude ?? null,
    longitude: location?.longitude ?? null,
    timestamp: new Date().toISOString(),
    estimated_ready_at: order.status === 'ACCEPTED' ? (order.estimatedReadyAt?.toISOString() ?? null) : null,
    eta_minutes: estimateEtaMinutes({
      order,
      riderLocation: location,
      restaurant: order.restaurant,
      speedKmh: env.AVERAGE_SPEED_KMH,
      prepMinutes: env.PREPARATION_OVERHEAD_MINUTES,
      deliveryMinutes: env.DELIVERY_OVERHEAD_MINUTES
    })
  };
}

function frameFor(state, event) {
  if (event.type !== 'rider.location') return { ...state, type: event.type };
  if (
    !trackable(state.status) ||
    state.rider_id !== event.rider_id ||
    state.latitude === null ||
    state.longitude === null
  )
    return null;
  const matchingPing =
    Math.abs(state.latitude - event.latitude) < 0.00001 &&
    Math.abs(state.longitude - event.longitude) < 0.00001;
  return {
    ...state,
    type: event.type,
    ...(matchingPing
      ? { latitude: event.latitude, longitude: event.longitude, timestamp: event.timestamp }
      : {})
  };
}

function queueUpdate(channel, slot, event) {
  counters.receivedEvents++;
  if (
    !eventTypes.has(event?.type) ||
    (event.order_id && event.order_id !== slot.orderId) ||
    (event.type === 'rider.location' && (typeof event.rider_id !== 'string' || event.rider_id.length > 100))
  ) {
    counters.droppedEvents++;
    return;
  }
  if (slot.pending.has(event.type)) counters.coalescedEvents++;
  slot.pending.set(event.type, event);
  if (slot.flushing) return;
  slot.flushing = true;
  queueMicrotask(async () => {
    try {
      while (channels.get(channel) === slot && slot.pending.size) {
        const events = [...slot.pending.values()];
        slot.pending.clear();
        const hint =
          events.length === 1 && events[0].type === 'rider.location' ? events[0].rider_id : undefined;
        const state = await snapshot(slot.orderId, slot.customerId, hint);
        if (channels.get(channel) !== slot) return;
        for (const item of events) {
          const frame = frameFor(state, item);
          if (!frame) {
            counters.droppedEvents++;
            continue;
          }
          let delivered = 0;
          for (const client of slot.clients) {
            if (client.closed || Date.now() >= client.expiresAt) continue;
            if (!client.ready) {
              client.refreshAfterInitial = true;
              continue;
            }
            client.writer.send(frame);
            delivered++;
          }
          counters.deliveredEvents += delivered;
          counters.sharedDeliveries += Math.max(0, delivered - 1);
        }
      }
    } catch {
      for (const client of slot.clients) client.writer.disconnect();
    } finally {
      slot.flushing = false;
    }
  });
}

async function attach(client) {
  await serialize(async () => {
    if (client.closed) return;
    if (!subscriber) {
      subscriber = redis.duplicate({ lazyConnect: true, maxRetriesPerRequest: 1, enableOfflineQueue: false });
      subscriber.on('error', () => {
        for (const item of [...clients]) item.writer.disconnect();
      });
      subscriber.on('message', (channel, raw) => {
        let event;
        try {
          event = JSON.parse(raw);
        } catch {
          counters.droppedEvents++;
          return;
        }
        const slot = channels.get(channel);
        if (slot) queueUpdate(channel, slot, event);
      });
      await withTimeout(subscriber.connect(), 2000);
    }
    if (!channels.has(client.channel)) {
      await withTimeout(subscriber.subscribe(client.channel), 2000);
      channels.set(client.channel, {
        orderId: client.orderId,
        customerId: client.customerId,
        clients: new Set(),
        pending: new Map(),
        flushing: false
      });
    }
    if (!client.closed) channels.get(client.channel).clients.add(client);
  });
}
function detach(client) {
  return serialize(async () => {
    const set = channels.get(client.channel)?.clients;
    set?.delete(client);
    if (set?.size === 0) {
      channels.delete(client.channel);
      try {
        await withTimeout(subscriber?.unsubscribe(client.channel), 1000);
      } catch {
        /* Subscriber cleanup can race Redis disconnect. */
      }
    }
    if (!channels.size && subscriber) {
      subscriber.disconnect();
      subscriber = undefined;
    }
  });
}
export const trackingService = {
  metrics() {
    return {
      connections: clients.size,
      channels: channels.size,
      publishedEvents: trackingPublishCount(),
      ...counters
    };
  },
  async closeAll() {
    for (const client of [...clients]) client.writer.disconnect();
    await operations;
  },
  async subscribe(orderId, customerId, req, res) {
    const order = await prisma.order.findUnique({ where: { id: orderId }, select: { customerId: true } });
    if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');
    if (order.customerId !== customerId)
      throw new AppError(403, 'FORBIDDEN', 'You can track only your own orders.');
    if (
      clients.size >= env.SSE_PROCESS_LIMIT ||
      [...clients].filter((c) => c.customerId === customerId).length >= env.SSE_USER_LIMIT ||
      [...clients].filter((c) => c.orderId === orderId).length >= env.SSE_ORDER_LIMIT
    ) {
      throw new AppError(429, 'TRACKING_LIMIT_EXCEEDED', 'Tracking connection limit reached.');
    }
    let heartbeat, expiryTimer;
    const client = {
      customerId,
      orderId,
      channel: orderChannel(orderId),
      expiresAt: req.user.expiresAt,
      closed: false,
      ready: false
    };
    client.writer = createSseWriter(res, {
      maxBytes: env.SSE_MAX_BYTES,
      maxEvents: env.SSE_MAX_EVENTS,
      timeoutMs: env.SSE_DRAIN_TIMEOUT_MS,
      onClose: () => {
        client.closed = true;
        counters.disconnects++;
        clearInterval(heartbeat);
        clearTimeout(expiryTimer);
        clients.delete(client);
        void detach(client);
      }
    });
    clients.add(client);
    try {
      await attach(client);
      const state = await snapshot(orderId, customerId);
      if (client.closed || res.destroyed) return;
      if (Date.now() >= req.user.expiresAt)
        throw new AppError(401, 'INVALID_TOKEN', 'The access token is invalid or expired.');
      res.status(200);
      res.set({
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no'
      });
      res.flushHeaders();
      client.writer.send(state);
      client.ready = true;
      const slot = channels.get(client.channel);
      if (client.refreshAfterInitial && slot) queueUpdate(client.channel, slot, { type: 'order.status' });
      const scheduleExpiry = () => {
        const remaining = req.user.expiresAt - Date.now();
        if (remaining <= 0) {
          client.writer.close();
          res.end();
          return;
        }
        expiryTimer = setTimeout(scheduleExpiry, Math.min(remaining, 2147483647));
        expiryTimer.unref?.();
      };
      scheduleExpiry();
      heartbeat = setInterval(
        () =>
          client.writer.send(
            { type: 'heartbeat', order_id: orderId, timestamp: new Date().toISOString() },
            'heartbeat'
          ),
        25000
      );
      heartbeat.unref?.();
    } catch (error) {
      client.writer.close();
      throw error;
    }
  }
};
