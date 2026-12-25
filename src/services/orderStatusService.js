import { prisma } from '../config/prisma.js';
import { AppError } from '../errors/AppError.js';
import { dispatchService } from './dispatchService.js';
import { publishOrderEvent } from './trackingEvents.js';
import { withTimeout } from '../utils/async.js';
import { retryTransaction } from '../utils/transactionRetry.js';
import { env } from '../config/env.js';
import { requestMockRefund } from './paymentService.js';
import { errorFields, logger } from '../config/logger.js';
import { signalCapacityChange } from '../queues/dispatchQueue.js';

const normalNext = { PLACED: 'ACCEPTED', ACCEPTED: 'READY', READY: 'PICKED_UP', PICKED_UP: 'DELIVERED' };
const readyEstimate = (minutes) => new Date(Date.now() + minutes * 60_000);

async function publishStatus(order) {
  const event = {
    type: 'order.status',
    order_id: order.id,
    status: order.status,
    timestamp: order.updatedAt.toISOString()
  };
  try {
    await withTimeout(publishOrderEvent(order.id, event), 1_500, 'Redis status publish timed out.');
  } catch (error) {
    logger.warn({ component: 'tracking', orderId: order.id, ...errorFields(error) }, 'Status publish failed');
  }
}

export const orderStatusService = {
  async updatePreparation(orderId, userId, minutes) {
    const changed = await prisma.order.updateMany({
      where: { id: orderId, status: 'ACCEPTED', restaurant: { userId } },
      data: { estimatedReadyAt: readyEstimate(minutes) }
    });
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: { restaurant: { select: { userId: true } } }
    });
    if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');
    if (order.restaurant.userId !== userId)
      throw new AppError(403, 'FORBIDDEN', 'You can manage only your own orders.');
    if (!changed.count)
      throw new AppError(
        409,
        'INVALID_ORDER_TRANSITION',
        'Preparation can only be changed on accepted orders.'
      );
    await publishStatus(order);
    return { id: order.id, estimatedReadyAt: order.estimatedReadyAt };
  },

  async transition(orderId, actor, requestedStatus, { onRetry, preparationMinutes } = {}) {
    const updatedOrder = await retryTransaction(
      () =>
        prisma.$transaction(
          async (tx) => {
            const order = await tx.order.findUnique({
              where: { id: orderId },
              include: { restaurant: true }
            });
            if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');
            if (actor.role === 'CUSTOMER' && actor.id !== order.customerId)
              throw new AppError(403, 'FORBIDDEN', 'You cannot update another customer’s order.');
            if (actor.role === 'RESTAURANT' && actor.id !== order.restaurant.userId)
              throw new AppError(403, 'FORBIDDEN', 'You cannot update another restaurant’s order.');
            const riderActor =
              actor.role === 'RIDER' &&
              order.riderId &&
              (await tx.rider.findUnique({
                where: { id: order.riderId, userId: actor.id },
                select: { id: true }
              }));
            if (!['CUSTOMER', 'RESTAURANT'].includes(actor.role) && !riderActor)
              throw new AppError(403, 'FORBIDDEN', 'Your role cannot update this order.');
            const customerCancel =
              requestedStatus === 'CANCELLED' &&
              actor.role === 'CUSTOMER' &&
              actor.id === order.customerId &&
              order.status === 'PLACED';
            const restaurantActor = actor.role === 'RESTAURANT' && actor.id === order.restaurant.userId;
            const restaurantCancel =
              requestedStatus === 'CANCELLED' &&
              restaurantActor &&
              ['PLACED', 'ACCEPTED', 'READY'].includes(order.status);
            const mayAdvance =
              restaurantActor || (riderActor && ['PICKED_UP', 'DELIVERED'].includes(requestedStatus));
            const normalTransition = mayAdvance && normalNext[order.status] === requestedStatus;
            if (!customerCancel && !restaurantCancel && !normalTransition)
              throw new AppError(409, 'INVALID_ORDER_TRANSITION', 'This order transition is not allowed.');
            if (
              !riderActor &&
              ['PICKED_UP', 'DELIVERED'].includes(requestedStatus) &&
              (!order.riderId ||
                !(await tx.rider.findUnique({ where: { id: order.riderId }, select: { id: true } })))
            ) {
              throw new AppError(
                409,
                'RIDER_ASSIGNMENT_REQUIRED',
                'An assigned rider is required before pickup or delivery.'
              );
            }
            if (requestedStatus === 'ACCEPTED' && order.paymentStatus !== 'SUCCEEDED')
              throw new AppError(
                409,
                'PAYMENT_REQUIRED',
                'The order cannot be accepted until payment succeeds.'
              );
            const changed = await tx.order.updateMany({
              where: { id: orderId, status: order.status, paymentStatus: order.paymentStatus },
              data: {
                status: requestedStatus,
                ...(requestedStatus === 'ACCEPTED'
                  ? {
                      estimatedReadyAt: readyEstimate(preparationMinutes ?? env.PREPARATION_OVERHEAD_MINUTES)
                    }
                  : {})
              }
            });
            if (changed.count !== 1)
              throw new AppError(
                409,
                'INVALID_ORDER_TRANSITION',
                'The order changed concurrently. Please retry.'
              );
            await tx.orderStatusHistory.create({
              data: { orderId, previousStatus: order.status, newStatus: requestedStatus, changedBy: actor.id }
            });
            // READY can only be entered once. A plain insert avoids a serializable
            // predicate read for a missing outbox key across unrelated orders.
            if (requestedStatus === 'READY')
              await tx.dispatchOutbox.create({ data: { orderId, dispatchKey: `ready:${orderId}` } });
            if (requestedStatus === 'CANCELLED') {
              await tx.dispatchOffer.updateMany({
                where: { orderId, status: 'PENDING' },
                data: { status: 'REJECTED', respondedAt: new Date() }
              });
              if (order.paymentStatus === 'SUCCEEDED') await requestMockRefund(tx, order);
            }
            return tx.order.findUnique({ where: { id: orderId } });
          },
          { isolationLevel: 'Serializable' }
        ),
      { operation: 'order_status', orderId, onRetry }
    );
    await publishStatus(updatedOrder);
    if (updatedOrder.riderId && ['DELIVERED', 'CANCELLED'].includes(updatedOrder.status)) {
      try {
        await signalCapacityChange();
      } catch (error) {
        logger.debug(
          { component: 'dispatch', orderId, ...errorFields(error) },
          'Capacity change will be picked up by periodic reconciliation'
        );
      }
    }
    if (requestedStatus === 'READY') {
      try {
        await withTimeout(
          dispatchService.publishOutbox(`ready:${orderId}`),
          1_500,
          'Dispatch enqueue timed out.'
        );
      } catch (error) {
        logger.warn(
          { component: 'dispatch', orderId, ...errorFields(error) },
          'Outbox publication deferred to worker reconciliation'
        );
      }
    }
    return updatedOrder;
  }
};
