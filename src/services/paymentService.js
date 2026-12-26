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

async function applyEvent(tx, event, interactive = false) {
  const order = await tx.order.findUnique({
    where: { id: event.data.order_id, ...(interactive ? {} : { customer: { demoSessionId: null } }) }
  });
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
  simulateDemoPayment(orderId, customerId) {
    return retryTransaction(
      () =>
        prisma.$transaction(
          async (tx) => {
            // The owned row lock serializes mock payments with each other and status writes.
            // Read Committed gives the waiter a fresh read of the winner's payment event.
            await tx.$queryRaw`SELECT "id" FROM "Order" WHERE "id" = ${orderId} AND "customerId" = ${customerId} FOR UPDATE`;
            const order = await tx.order.findFirst({
              where: { id: orderId, customerId, items: { some: {} } },
              select: {
                total: true,
                status: true,
                paymentStatus: true,
                customer: { select: { demoSessionId: true } },
                restaurant: { select: { user: { select: { demoSessionId: true } } } }
              }
            });
            if (
              !order?.customer.demoSessionId ||
              order.customer.demoSessionId !== order.restaurant.user.demoSessionId
            ) {
              throw new AppError(404, 'ORDER_NOT_FOUND', 'Demo order not found.');
            }
            const event = {
              id: 'interactive-demo:' + orderId,
              type: 'payment.succeeded',
              data: { order_id: orderId, amount: Number(order.total) }
            };
            if (order.paymentStatus === 'SUCCEEDED') return applyEvent(tx, event, true);
            if (order.status !== 'PLACED' || order.paymentStatus !== 'PENDING')
              throw new AppError(
                409,
                'DEMO_PAYMENT_UNAVAILABLE',
                'This demo order is no longer awaiting payment.'
              );
            return applyEvent(tx, event, true);
          },
          { isolationLevel: 'ReadCommitted' }
        ),
      { operation: 'demo_payment', orderId }
    );
  },
  async handleEvent(event, { onRetry } = {}) {
    if (event.id.startsWith('interactive-demo:'))
      throw new AppError(400, 'PAYMENT_EVENT_RESERVED', 'This provider event ID is reserved.');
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
