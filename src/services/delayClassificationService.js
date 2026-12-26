import { prisma } from '../config/prisma.js';
import { locationService } from './locationService.js';
import { estimateEtaMinutes } from '../utils/geo.js';
import { env } from '../config/env.js';
import { AppError } from '../errors/AppError.js';
import { getDispatchQueue } from '../queues/dispatchQueue.js';
import { withTimeout } from '../utils/async.js';
import { candidateCapacity } from '../repositories/riderCapacity.js';

const minutesSince = (date) => (Date.now() - date.getTime()) / 60_000;
const unknown = (reason) => ({
  category: 'UNKNOWN',
  evidence: [{ type: 'reason', value: reason }],
  confidence: 'low'
});

async function eligibleRiderCount(order) {
  const nearby = await locationService.nearby(
    order.restaurant.latitude,
    order.restaurant.longitude,
    env.DISPATCH_RADIUS_KM
  );
  return (
    await candidateCapacity(
      nearby.map((row) => row.riderId),
      order.customer.demoSessionId
    )
  ).eligibleIds.size;
}

export const delayClassificationService = {
  async classify(orderId, customerId) {
    if (!customerId) throw new AppError(403, 'FORBIDDEN', 'Customer identity is required.');
    const order = await prisma.order.findFirst({
      where: { id: orderId, customerId },
      include: {
        restaurant: true,
        customer: { select: { demoSessionId: true } },
        history: { orderBy: { createdAt: 'asc' } },
        dispatchOutbox: { orderBy: { createdAt: 'desc' }, take: 1 },
        offers: { where: { status: 'PENDING' }, orderBy: { createdAt: 'desc' }, take: 1 }
      }
    });
    if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');
    const accepted = order.history.find((entry) => entry.newStatus === 'ACCEPTED');
    const ready = order.history.find((entry) => entry.newStatus === 'READY');
    const pickedUp = order.history.find((entry) => entry.newStatus === 'PICKED_UP');
    if (accepted && order.status === 'ACCEPTED') {
      const age = Math.floor(minutesSince(accepted.createdAt));
      const late = order.estimatedReadyAt ? Math.floor(minutesSince(order.estimatedReadyAt)) : null;
      if (late !== null ? late >= 1 : age >= 15)
        return {
          category: 'RESTAURANT_PREPARATION',
          evidence: [
            { type: 'accepted_duration_minutes', value: age },
            ...(late === null ? [] : [{ type: 'past_preparation_estimate_minutes', value: late }])
          ],
          confidence: 'moderate'
        };
    }
    if (
      order.status === 'READY' &&
      !order.riderId &&
      order.dispatchExhaustedAt &&
      order.dispatchExhaustionReason
    ) {
      return {
        category: 'DISPATCH_DELAY',
        evidence: [
          { type: 'dispatch_exhaustion_reason', value: order.dispatchExhaustionReason },
          { type: 'dispatch_rounds_used', value: order.dispatchRoundsUsed }
        ],
        confidence: 'high'
      };
    }
    if (ready && order.status === 'READY' && !order.riderId && minutesSince(ready.createdAt) >= 1) {
      const age = Math.floor(minutesSince(ready.createdAt));
      const pending = order.offers.find((offer) => offer.status === 'PENDING');
      if (pending && pending.expiresAt.getTime() > Date.now())
        return unknown('A rider offer is still awaiting a response.');
      const outbox = order.dispatchOutbox[0];
      if (outbox && !outbox.publishedAt && minutesSince(outbox.createdAt) >= 1) {
        return {
          category: 'DISPATCH_DELAY',
          evidence: [
            { type: 'unpublished_outbox_age_minutes', value: Math.floor(minutesSince(outbox.createdAt)) }
          ],
          confidence: 'high'
        };
      }
      if (pending && pending.expiresAt.getTime() < Date.now() - 60_000) {
        return {
          category: 'DISPATCH_DELAY',
          evidence: [
            {
              type: 'expired_offer_unprocessed_seconds',
              value: Math.floor((Date.now() - pending.expiresAt.getTime()) / 1000)
            }
          ],
          confidence: 'high'
        };
      }
      try {
        if (outbox?.publishedAt) {
          const job = await withTimeout(
            getDispatchQueue().getJob(`dispatch-${order.id}-outbox-${outbox.id}`),
            1500
          );
          if (job) {
            const state = await withTimeout(job.getState(), 1500);
            const waitingMs =
              Date.now() -
              (state === 'active' ? (job.processedOn ?? job.timestamp) : job.timestamp + (job.delay || 0));
            if (
              state === 'failed' ||
              (['waiting', 'prioritized', 'active', 'delayed'].includes(state) && waitingMs >= 60_000)
            ) {
              return {
                category: 'DISPATCH_DELAY',
                evidence: [
                  { type: 'dispatch_job_state', value: state },
                  { type: 'job_age_seconds', value: Math.max(0, Math.floor(waitingMs / 1000)) }
                ],
                confidence: 'high'
              };
            }
          }
        }
        const eligible = await eligibleRiderCount(order);
        if (!eligible)
          return {
            category: 'RIDER_UNAVAILABLE',
            evidence: [
              { type: 'eligible_rider_count', value: 0 },
              { type: 'ready_duration_minutes', value: age }
            ],
            confidence: 'moderate'
          };
      } catch {
        return unknown('Dispatch or rider availability evidence is temporarily unavailable.');
      }
    }
    if (pickedUp && order.status === 'PICKED_UP' && order.riderId) {
      try {
        const riderLocation = await locationService.get(order.riderId);
        const eta = estimateEtaMinutes({
          order,
          riderLocation,
          restaurant: order.restaurant,
          speedKmh: env.AVERAGE_SPEED_KMH,
          prepMinutes: env.PREPARATION_OVERHEAD_MINUTES,
          deliveryMinutes: env.DELIVERY_OVERHEAD_MINUTES
        });
        const elapsed = Math.floor(minutesSince(pickedUp.createdAt));
        if (eta != null && elapsed > eta + 15)
          return {
            category: 'RIDER_TRAVEL',
            evidence: [
              { type: 'elapsed_since_pickup_minutes', value: elapsed },
              { type: 'estimated_remaining_minutes', value: eta }
            ],
            confidence: 'moderate'
          };
      } catch {
        return unknown('Current rider location is unavailable.');
      }
    }
    return unknown('Available timestamps and location data do not establish a specific delay cause.');
  }
};
