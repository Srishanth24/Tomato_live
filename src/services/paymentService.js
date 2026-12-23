import { Prisma } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { AppError } from '../errors/AppError.js';
import { retryTransaction } from '../utils/transactionRetry.js';

function duplicateResult(prior, event) {
  if (prior.orderId !== event.data.order_id || Number(prior.amount) !== event.data.amount || event.type !== 'payment.succeeded') {
    throw new AppError(409, 'PAYMENT_EVENT_REUSED', 'This provider event ID was used with a different payload.');
  }
  return { duplicate: true };
}
export const paymentService = {
  async handleEvent(event, { onRetry } = {}) {
    const prior = await prisma.payment.findUnique({ where: { providerEventId: event.id } });
    if (prior) return duplicateResult(prior, event);
    if (event.type !== 'payment.succeeded') return { ignored: true };
    try {
      return await retryTransaction(() => prisma.$transaction(async tx => {
        const order = await tx.order.findUnique({ where: { id: event.data.order_id } });
        if (!order || order.paymentStatus === 'SUCCEEDED') {
          const priorEvent = await tx.payment.findUnique({ where: { providerEventId: event.id } });
          if (priorEvent) return duplicateResult(priorEvent, event);
        }
        if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');
        if (Number(order.total) !== event.data.amount) throw new AppError(409, 'PAYMENT_AMOUNT_MISMATCH', 'Payment amount does not match the order total.');
        if (order.paymentStatus === 'SUCCEEDED') throw new AppError(409, 'PAYMENT_ALREADY_SUCCEEDED', 'Payment for this order has already succeeded.');
        await tx.payment.create({ data: { orderId: order.id, providerEventId: event.id, amount: order.total, status: 'SUCCEEDED' } });
        await tx.order.update({ where: { id: order.id }, data: { paymentStatus: 'SUCCEEDED' } });
        return { processed: true, ...(order.status === 'CANCELLED' ? { reviewRequired: true, refundIssued: false } : {}) };
      }, { isolationLevel: 'Serializable' }), { operation: 'payment', orderId: event.data.order_id, onRetry });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const raced = await prisma.payment.findUnique({ where: { providerEventId: event.id } });
        if (raced) return duplicateResult(raced, event);
      }
      throw error;
    }
  }
};
