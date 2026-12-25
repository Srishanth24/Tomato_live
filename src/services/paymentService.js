import { Prisma } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { AppError } from '../errors/AppError.js';
import { retryTransaction } from '../utils/transactionRetry.js';

const supported = new Set(['payment.succeeded', 'payment.failed', 'refund.succeeded', 'refund.failed']);

function duplicateResult(prior, event) {
  if (
    prior.orderId !== event.data.order_id ||
    Number(prior.amount) !== event.data.amount ||
    prior.eventType !== event.type
  ) {
    throw new AppError(
      409,
      'PAYMENT_EVENT_REUSED',
      'This provider event ID was used with a different payload.'
    );
  }
  return { duplicate: true };
}

export function requestMockRefund(tx, order) {
  return tx.mockRefund.upsert({
    where: { orderId: order.id },
    update: {},
    create: { orderId: order.id, amount: order.total }
  });
}

function recordEvent(tx, order, event, status) {
  return tx.payment.create({
    data: { orderId: order.id, providerEventId: event.id, eventType: event.type, amount: order.total, status }
  });
}

async function applyRefundEvent(tx, order, event, status) {
  const refund = await tx.mockRefund.findUnique({ where: { orderId: order.id } });
  if (!refund)
    throw new AppError(409, 'REFUND_NOT_REQUESTED', 'No mock refund was requested for this order.');
  await recordEvent(tx, order, event, status);
  if (refund.status === 'PROCESSED') return { ignored: true };
  const mockRefundStatus = status === 'SUCCEEDED' ? 'PROCESSED' : 'FAILED';
  await tx.mockRefund.update({ where: { orderId: order.id }, data: { status: mockRefundStatus } });
  return { processed: true, mockRefundStatus };
}

async function applyEvent(tx, event) {
  const order = await tx.order.findUnique({ where: { id: event.data.order_id } });
  if (!order || order.paymentStatus === 'SUCCEEDED' || event.type !== 'payment.succeeded') {
    const prior = await tx.payment.findUnique({ where: { providerEventId: event.id } });
    if (prior) return duplicateResult(prior, event);
  }
  if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');
  if (!order.total.eq(event.data.amount))
    throw new AppError(409, 'PAYMENT_AMOUNT_MISMATCH', 'Payment amount does not match the order total.');
  const succeeded = event.type.endsWith('.succeeded');
  const status = succeeded ? 'SUCCEEDED' : 'FAILED';
  if (event.type === 'payment.succeeded' && order.paymentStatus === 'SUCCEEDED') {
    throw new AppError(409, 'PAYMENT_ALREADY_SUCCEEDED', 'Payment for this order has already succeeded.');
  }
  if (event.type.startsWith('refund.')) return applyRefundEvent(tx, order, event, status);
  await recordEvent(tx, order, event, status);
  if (!succeeded && order.paymentStatus === 'SUCCEEDED') return { ignored: true };
  await tx.order.update({ where: { id: order.id }, data: { paymentStatus: status } });
  if (succeeded && order.status === 'CANCELLED') {
    await requestMockRefund(tx, order);
    return { processed: true, reviewRequired: true, refundIssued: false, mockRefundStatus: 'REQUESTED' };
  }
  return { processed: true };
}

export const paymentService = {
  async handleEvent(event, { onRetry } = {}) {
    const prior = await prisma.payment.findUnique({ where: { providerEventId: event.id } });
    if (prior) return duplicateResult(prior, event);
    if (!supported.has(event.type)) return { ignored: true };
    try {
      return await retryTransaction(
        () => prisma.$transaction((tx) => applyEvent(tx, event), { isolationLevel: 'Serializable' }),
        { operation: 'payment', orderId: event.data.order_id, onRetry }
      );
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const raced = await prisma.payment.findUnique({ where: { providerEventId: event.id } });
        if (raced) return duplicateResult(raced, event);
      }
      throw error;
    }
  }
};
