import { prisma } from '../config/prisma.js';
import { AppError } from '../errors/AppError.js';
import { dispatchService } from './dispatchService.js';
import { httpRedis as redis, orderChannel } from '../config/redis.js';
import { withTimeout } from '../utils/async.js';
import { retryTransaction } from '../utils/transactionRetry.js';

const normalNext = { PLACED: 'ACCEPTED', ACCEPTED: 'READY', READY: 'PICKED_UP', PICKED_UP: 'DELIVERED' };
export const orderStatusService = {
  async transition(orderId, actor, requestedStatus, { onRetry } = {}) {
    const updatedOrder = await retryTransaction(() => prisma.$transaction(async tx => {
      const order = await tx.order.findUnique({ where: { id: orderId }, include: { restaurant: true } });
      if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');
      if (actor.role === 'CUSTOMER' && actor.id !== order.customerId) throw new AppError(403, 'FORBIDDEN', 'You cannot update another customer’s order.');
      if (actor.role === 'RESTAURANT' && actor.id !== order.restaurant.userId) throw new AppError(403, 'FORBIDDEN', 'You cannot update another restaurant’s order.');
      if (!['CUSTOMER', 'RESTAURANT'].includes(actor.role)) throw new AppError(403, 'FORBIDDEN', 'Your role cannot update order status.');
      const customerCancel = requestedStatus === 'CANCELLED' && actor.role === 'CUSTOMER' && actor.id === order.customerId && order.status === 'PLACED';
      const restaurantActor = actor.role === 'RESTAURANT' && actor.id === order.restaurant.userId;
      const restaurantCancel = requestedStatus === 'CANCELLED' && restaurantActor && ['PLACED', 'ACCEPTED', 'READY'].includes(order.status);
      const normalTransition = restaurantActor && normalNext[order.status] === requestedStatus;
      if (!customerCancel && !restaurantCancel && !normalTransition) throw new AppError(409, 'INVALID_ORDER_TRANSITION', 'This order transition is not allowed.');
      if (['PICKED_UP', 'DELIVERED'].includes(requestedStatus) &&
        (!order.riderId || !(await tx.rider.findUnique({ where: { id: order.riderId }, select: { id: true } })))) {
        throw new AppError(409, 'RIDER_ASSIGNMENT_REQUIRED', 'An assigned rider is required before pickup or delivery.');
      }
      if (requestedStatus === 'ACCEPTED' && order.paymentStatus !== 'SUCCEEDED') throw new AppError(409, 'PAYMENT_REQUIRED', 'The order cannot be accepted until payment succeeds.');
      const changed = await tx.order.updateMany({ where: { id: orderId, status: order.status, paymentStatus: order.paymentStatus }, data: { status: requestedStatus } });
      if (changed.count !== 1) throw new AppError(409, 'INVALID_ORDER_TRANSITION', 'The order changed concurrently. Please retry.');
      await tx.orderStatusHistory.create({ data: { orderId, previousStatus: order.status, newStatus: requestedStatus, changedBy: actor.id } });
      // READY can only be entered once. A plain insert avoids a serializable
      // predicate read for a missing outbox key across unrelated orders.
      if (requestedStatus === 'READY') await tx.dispatchOutbox.create({ data: { orderId, dispatchKey: `ready:${orderId}` } });
      if (requestedStatus === 'CANCELLED') await tx.dispatchOffer.updateMany({
        where: { orderId, status: 'PENDING' }, data: { status: 'REJECTED', respondedAt: new Date() }
      });
      return tx.order.findUnique({ where: { id: orderId } });
    }, { isolationLevel: 'Serializable' }), { operation: 'order_status', orderId, onRetry });
    const event = JSON.stringify({ type: 'order.status', order_id: updatedOrder.id, status: updatedOrder.status, timestamp: updatedOrder.updatedAt.toISOString() });
    try { await withTimeout(redis.publish(orderChannel(updatedOrder.id), event), 1_500, 'Redis status publish timed out.'); }
    catch (error) { console.error(JSON.stringify({ level: 'error', component: 'tracking', orderId, message: 'status publish failed', error: error.message })); }
    if (requestedStatus === 'READY') {
      try { await withTimeout(dispatchService.publishOutbox(`ready:${orderId}`), 1_500, 'Dispatch enqueue timed out.'); }
      catch (error) { console.error(JSON.stringify({ level: 'error', component: 'dispatch', orderId, message: 'dispatch outbox publish deferred to worker reconciliation', error: error.message })); }
    }
    return updatedOrder;
  }
};
