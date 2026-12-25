import { Prisma } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { env } from '../config/env.js';
import { publishOrderEvent } from './trackingEvents.js';
import { enqueueDispatch, enqueueOfferExpiry } from '../queues/dispatchQueue.js';
import { locationService } from './locationService.js';
import { AppError } from '../errors/AppError.js';
import { withTimeout } from '../utils/async.js';
import { activeAssignments, candidateCapacity, pendingReservations } from '../repositories/riderCapacity.js';
import { errorFields, logger } from '../config/logger.js';

const OFFER_TTL_MS = 30_000;
const active = (order) => order.status === 'READY' && order.riderId == null;
const due = (order) =>
  active(order) &&
  !order.dispatchExhaustedAt &&
  (!order.dispatchNextAt || order.dispatchNextAt <= new Date());

async function lockOrder(tx, orderId) {
  await tx.$queryRaw`SELECT "id" FROM "Order" WHERE "id" = ${orderId} FOR UPDATE`;
}

async function advanceRound(orderId, round, exhaustionReason) {
  await prisma.$transaction(
    async (tx) => {
      await lockOrder(tx, orderId);
      const order = await tx.order.findUnique({ where: { id: orderId } });
      if (!order || !due(order) || order.dispatchRound !== round) return;
      const pending = await tx.dispatchOffer.count({ where: { orderId, status: 'PENDING' } });
      if (pending) return;
      const exhausted = order.dispatchRoundsUsed + 1 >= env.DISPATCH_MAX_ROUNDS;
      await tx.order.update({
        where: { id: orderId },
        data: {
          dispatchRoundsUsed: { increment: 1 },
          ...(exhausted
            ? {
                dispatchExhaustedAt: new Date(),
                dispatchExhaustionReason: exhaustionReason,
                dispatchNextAt: null
              }
            : {
                dispatchRound: { increment: 1 },
                // A full fleet already waits for the periodic repair scan. The
                // re-offer cooldown protects riders who were actually solicited.
                dispatchNextAt:
                  exhaustionReason === 'NO_AVAILABLE_CAPACITY'
                    ? null
                    : new Date(Date.now() + env.DISPATCH_REOFFER_COOLDOWN_MS)
              })
        }
      });
    },
    { isolationLevel: 'ReadCommitted' }
  );
}

async function riderHasCapacity(tx, riderId, reserveOffer = false) {
  await tx.$queryRaw`SELECT "id" FROM "Rider" WHERE "id" = ${riderId} FOR UPDATE`;
  const rider = await tx.rider.findUnique({
    where: { id: riderId },
    select: { isAvailable: true, capacity: true }
  });
  if (!rider?.isAvailable) return false;
  const assigned = await tx.order.count({ where: activeAssignments(riderId) });
  const pending = reserveOffer
    ? await tx.dispatchOffer.count({ where: pendingReservations(riderId, new Date()) })
    : 0;
  return assigned + pending < rider.capacity;
}

function pendingOffers(riderId) {
  return prisma.dispatchOffer.findMany({
    where: {
      riderId,
      status: 'PENDING',
      expiresAt: { gt: new Date() },
      order: { status: 'READY', riderId: null }
    },
    orderBy: { createdAt: 'asc' },
    select: { id: true, orderId: true, expiresAt: true }
  });
}

const dispatchLog = logger.child({ component: 'dispatch' });

async function commitAcceptance(tx, riderId, userId, offerId, freshLocation) {
  const initial = await tx.dispatchOffer.findUnique({ where: { id: offerId }, select: { orderId: true } });
  if (!initial) throw new AppError(404, 'OFFER_NOT_FOUND', 'Offer not found.');
  await lockOrder(tx, initial.orderId);
  const offer = await tx.dispatchOffer.findUnique({ where: { id: offerId }, include: { rider: true } });
  if (offer.rider.userId !== userId || offer.riderId !== riderId)
    throw new AppError(403, 'FORBIDDEN', 'You can accept only your own offers.');
  const order = await tx.order.findUnique({ where: { id: offer.orderId } });
  if (offer.status === 'ACCEPTED' && order?.riderId === riderId) return { order, duplicate: true };
  if (offer.status !== 'PENDING' || !order || !active(order) || offer.round !== order.dispatchRound)
    throw new AppError(409, 'OFFER_UNAVAILABLE', 'This offer is no longer available.');
  const eligible = await riderHasCapacity(tx, riderId);
  const now = new Date();
  if (offer.expiresAt <= now) {
    await tx.dispatchOffer.update({ where: { id: offerId }, data: { status: 'EXPIRED', respondedAt: now } });
    const dispatchKey = `offer-expired:${offerId}`;
    await tx.dispatchOutbox.upsert({
      where: { dispatchKey },
      create: { orderId: offer.orderId, dispatchKey, eventType: 'OFFER_EXPIRED' },
      update: {}
    });
    return { expired: true, orderId: offer.orderId };
  }
  if (!freshLocation || Date.now() - Date.parse(freshLocation.timestamp) > 60_000) {
    await tx.dispatchOffer.update({ where: { id: offerId }, data: { status: 'REJECTED', respondedAt: now } });
    const dispatchKey = `offer-stale:${offerId}`;
    await tx.dispatchOutbox.upsert({
      where: { dispatchKey },
      create: { orderId: offer.orderId, dispatchKey, eventType: 'RIDER_STALE' },
      update: {}
    });
    return { stale: true, orderId: offer.orderId };
  }
  if (!eligible)
    throw new AppError(409, 'RIDER_CAPACITY_EXCEEDED', 'The rider is unavailable or at capacity.');
  const assigned = await tx.order.updateMany({
    where: { id: order.id, status: 'READY', riderId: null },
    data: { riderId }
  });
  if (assigned.count !== 1)
    throw new AppError(409, 'ORDER_ALREADY_ASSIGNED', 'This order has already been assigned.');
  await tx.dispatchOffer.update({ where: { id: offerId }, data: { status: 'ACCEPTED', respondedAt: now } });
  await tx.dispatchOffer.updateMany({
    where: { orderId: order.id, status: 'PENDING', id: { not: offerId } },
    data: { status: 'REJECTED', respondedAt: now }
  });
  return { order: await tx.order.findUnique({ where: { id: order.id } }), duplicate: false };
}

export const dispatchService = {
  async publishOutbox(dispatchKey) {
    const row = await prisma.dispatchOutbox.findUnique({ where: { dispatchKey } });
    if (!row || row.publishedAt) return;
    await enqueueDispatch(row.orderId, `outbox-${row.id}`);
    await prisma.dispatchOutbox.updateMany({
      where: { id: row.id, publishedAt: null },
      data: { publishedAt: new Date() }
    });
  },

  async publishPendingOutbox(batchSize = 50) {
    const rows = await prisma.dispatchOutbox.findMany({
      where: { publishedAt: null },
      orderBy: { createdAt: 'asc' },
      take: batchSize
    });
    for (const row of rows) await this.publishOutbox(row.dispatchKey);
    return rows.length;
  },

  async offerNext(orderId) {
    const orderSnapshot = await prisma.order.findUnique({
      where: { id: orderId },
      include: { restaurant: true }
    });
    if (!orderSnapshot || !due(orderSnapshot)) return null;
    const existing = await prisma.dispatchOffer.findFirst({
      where: { orderId, status: 'PENDING' },
      orderBy: { createdAt: 'desc' }
    });
    if (existing) {
      if (existing.expiresAt.getTime() > Date.now()) return existing;
      await this.expireOffer(existing.id);
      return null;
    }
    const nearby = await locationService.nearby(
      orderSnapshot.restaurant.latitude,
      orderSnapshot.restaurant.longitude,
      env.DISPATCH_RADIUS_KM
    );
    const { eligibleIds, availableCount } = await candidateCapacity(
      nearby.map((candidate) => candidate.riderId)
    );
    const candidates = nearby.filter((candidate) => eligibleIds.has(candidate.riderId));
    for (const candidate of candidates) {
      let outcome;
      try {
        outcome = await prisma.$transaction(
          async (tx) => {
            await lockOrder(tx, orderId);
            const order = await tx.order.findUnique({
              where: { id: orderId },
              include: { restaurant: true }
            });
            if (!order || !due(order) || order.dispatchRound !== orderSnapshot.dispatchRound)
              return { stop: true };
            const pending = await tx.dispatchOffer.findFirst({
              where: { orderId, status: 'PENDING' },
              orderBy: { createdAt: 'desc' }
            });
            if (pending && pending.expiresAt.getTime() > Date.now()) return { pending };
            if (pending) return { expiredOfferId: pending.id };
            const prior = await tx.dispatchOffer.findUnique({
              where: {
                orderId_riderId_round: { orderId, riderId: candidate.riderId, round: order.dispatchRound }
              },
              select: { id: true }
            });
            if (prior) return { skip: true };
            const eligible = await riderHasCapacity(tx, candidate.riderId, true);
            if (!eligible || Date.now() - candidate.lastSeen.getTime() > 60_000) return { skip: true };
            const expiresAt = new Date(Date.now() + OFFER_TTL_MS);
            const offer = await tx.dispatchOffer.create({
              data: { orderId, riderId: candidate.riderId, round: order.dispatchRound, expiresAt }
            });
            return { offer };
          },
          { isolationLevel: 'ReadCommitted' }
        );
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2002', 'P2034'].includes(error.code))
          continue;
        throw error;
      }
      if (outcome?.stop || outcome?.pending) return outcome?.pending ?? null;
      if (outcome?.expiredOfferId) {
        await this.expireOffer(outcome.expiredOfferId);
        return null;
      }
      if (outcome?.offer) {
        try {
          await enqueueOfferExpiry(outcome.offer.id, OFFER_TTL_MS);
        } catch (error) {
          dispatchLog.warn(
            { orderId, ...errorFields(error) },
            'Offer expiry deferred to worker reconciliation'
          );
        }
        return outcome.offer;
      }
    }
    let reason = 'ROUND_CANDIDATES_EXHAUSTED';
    if (!nearby.length) reason = 'NO_FRESH_RIDERS';
    else if (!availableCount) reason = 'NO_AVAILABLE_RIDERS';
    else if (!candidates.length) reason = 'NO_AVAILABLE_CAPACITY';
    await advanceRound(orderId, orderSnapshot.dispatchRound, reason);
    return null;
  },

  async retryExhausted(orderId) {
    const dispatchKey = await prisma.$transaction(
      async (tx) => {
        await lockOrder(tx, orderId);
        const order = await tx.order.findUnique({ where: { id: orderId } });
        if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');
        if (!active(order) || !order.dispatchExhaustedAt)
          throw new AppError(
            409,
            'DISPATCH_RETRY_UNAVAILABLE',
            'Only an exhausted unassigned READY order can be retried.'
          );
        const round = order.dispatchRound + 1;
        await tx.order.update({
          where: { id: orderId },
          data: {
            dispatchRound: round,
            dispatchRoundsUsed: 0,
            dispatchNextAt: null,
            dispatchExhaustedAt: null,
            dispatchExhaustionReason: null
          }
        });
        const key = `operator-retry:${orderId}:${round}`;
        await tx.dispatchOutbox.create({ data: { orderId, dispatchKey: key, eventType: 'OPERATOR_RETRY' } });
        return key;
      },
      { isolationLevel: 'ReadCommitted' }
    );
    try {
      await withTimeout(this.publishOutbox(dispatchKey), 1500);
    } catch (error) {
      dispatchLog.warn({ orderId, ...errorFields(error) }, 'Operator retry deferred to reconciliation');
    }
    return { queued: true };
  },

  async expireOffer(offerId) {
    const offer = await prisma.$transaction(
      async (tx) => {
        const snapshot = await tx.dispatchOffer.findUnique({ where: { id: offerId } });
        if (!snapshot || snapshot.status !== 'PENDING') return null;
        await lockOrder(tx, snapshot.orderId);
        const now = new Date();
        const changed = await tx.dispatchOffer.updateMany({
          where: { id: offerId, status: 'PENDING', expiresAt: { lte: now } },
          data: { status: 'EXPIRED', respondedAt: now }
        });
        if (changed.count !== 1) return null;
        const dispatchKey = `offer-expired:${offerId}`;
        await tx.dispatchOutbox.upsert({
          where: { dispatchKey },
          create: { orderId: snapshot.orderId, dispatchKey, eventType: 'OFFER_EXPIRED' },
          update: {}
        });
        return { ...snapshot, dispatchKey };
      },
      { isolationLevel: 'ReadCommitted' }
    );
    if (offer) {
      try {
        await withTimeout(this.publishOutbox(offer.dispatchKey), 1_500, 'Dispatch enqueue timed out.');
      } catch (error) {
        dispatchLog.warn(
          { orderId: offer.orderId, ...errorFields(error) },
          'Expiry outbox deferred to reconciliation'
        );
      }
    }
    return null;
  },

  async listOffers(riderId, userId) {
    const rider = await prisma.rider.findUnique({ where: { id: riderId }, select: { userId: true } });
    if (!rider) throw new AppError(404, 'RIDER_NOT_FOUND', 'Rider not found.');
    if (rider.userId !== userId) throw new AppError(403, 'FORBIDDEN', 'You can view only your own offers.');
    const offers = await pendingOffers(riderId);
    return { offers: offers.map((offer) => ({ offer_id: offer.id, order_id: offer.orderId })) };
  },

  async myOffers(userId) {
    const rider = await prisma.rider.findUnique({ where: { userId }, select: { id: true } });
    if (!rider) throw new AppError(404, 'RIDER_NOT_FOUND', 'Rider profile not found.');
    return (await pendingOffers(rider.id)).map((offer) => ({
      offer_id: offer.id,
      order_id: offer.orderId,
      expires_at: offer.expiresAt
    }));
  },

  async acceptOffer(riderId, userId, offerId) {
    const freshLocation = await locationService.get(riderId);
    let result;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        result = await prisma.$transaction(
          (tx) => commitAcceptance(tx, riderId, userId, offerId, freshLocation),
          { isolationLevel: 'ReadCommitted' }
        );
        break;
      } catch (error) {
        const retryable = error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034';
        if (!retryable || attempt === 2) throw error;
        await new Promise((resolve) => setTimeout(resolve, (attempt + 1) * 15));
      }
    }
    if (result.expired) {
      try {
        await withTimeout(
          this.publishOutbox(`offer-expired:${offerId}`),
          1_500,
          'Dispatch enqueue timed out.'
        );
      } catch (error) {
        dispatchLog.warn(
          { orderId: result.orderId, ...errorFields(error) },
          'Expiry outbox deferred to worker reconciliation'
        );
      }
      throw new AppError(409, 'OFFER_EXPIRED', 'This offer has expired.');
    }
    if (result.stale) {
      try {
        await withTimeout(this.publishOutbox(`offer-stale:${offerId}`), 1500);
      } catch (error) {
        dispatchLog.warn(
          { orderId: result.orderId, ...errorFields(error) },
          'Stale offer outbox deferred to reconciliation'
        );
      }
      throw new AppError(409, 'RIDER_OFFLINE', 'A fresh rider location is required to accept an offer.');
    }
    if (result.order && !result.duplicate) {
      try {
        await withTimeout(
          publishOrderEvent(result.order.id, {
            type: 'rider.assigned',
            order_id: result.order.id,
            rider_id: riderId,
            timestamp: new Date().toISOString()
          }),
          1_500,
          'Assignment publish timed out.'
        );
      } catch (error) {
        logger.warn(
          { component: 'tracking', orderId: result.order.id, ...errorFields(error) },
          'Assignment publish failed'
        );
      }
    }
    return result;
  },

  async rejectOffer(riderId, userId, offerId) {
    const dispatchKey = `offer-rejected:${offerId}`;
    const orderId = await prisma.$transaction(
      async (tx) => {
        const snapshot = await tx.dispatchOffer.findUnique({
          where: { id: offerId },
          include: { rider: { select: { userId: true } } }
        });
        if (!snapshot) throw new AppError(404, 'OFFER_NOT_FOUND', 'Offer not found.');
        if (snapshot.rider.userId !== userId || snapshot.riderId !== riderId)
          throw new AppError(403, 'FORBIDDEN', 'You can reject only your own offers.');
        await lockOrder(tx, snapshot.orderId);
        const changed = await tx.dispatchOffer.updateMany({
          where: { id: offerId, riderId, status: 'PENDING', expiresAt: { gt: new Date() } },
          data: { status: 'REJECTED', respondedAt: new Date() }
        });
        if (!changed.count)
          throw new AppError(409, 'OFFER_UNAVAILABLE', 'This offer is no longer available.');
        await tx.dispatchOutbox.create({
          data: { orderId: snapshot.orderId, dispatchKey, eventType: 'OFFER_REJECTED' }
        });
        return snapshot.orderId;
      },
      { isolationLevel: 'ReadCommitted' }
    );
    try {
      await withTimeout(this.publishOutbox(dispatchKey), 1_500, 'Dispatch enqueue timed out.');
    } catch (error) {
      dispatchLog.warn(
        { orderId, ...errorFields(error) },
        'Rejection outbox deferred to worker reconciliation'
      );
    }
    return { rejected: true };
  }
};
