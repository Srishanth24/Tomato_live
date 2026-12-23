import { Prisma } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { AppError } from '../errors/AppError.js';
import { orderRepository } from '../repositories/orderRepository.js';
import { locationService } from './locationService.js';
import { estimateEtaMinutes } from '../utils/geo.js';
import { env } from '../config/env.js';

const samePayload = (order, input) => order.restaurantId === input.restaurantId && Number(order.total) === input.total && order.deliveryLatitude === (input.deliveryLatitude ?? null) && order.deliveryLongitude === (input.deliveryLongitude ?? null);
export const orderService = {
  async create(customerId, key, input) {
    if (!key || key.length > 200) throw new AppError(400, 'INVALID_IDEMPOTENCY_KEY', 'A valid Idempotency-Key header is required.');
    const existing = await orderRepository.findIdempotent(customerId, key);
    if (existing) {
      if (!samePayload(existing, input)) throw new AppError(409, 'IDEMPOTENCY_KEY_REUSED', 'This idempotency key was used with a different request.');
      return { order: existing, replayed: true };
    }
    if (!(await prisma.restaurant.findUnique({ where: { id: input.restaurantId }, select: { id: true } }))) throw new AppError(404, 'RESTAURANT_NOT_FOUND', 'Restaurant not found.');
    try {
      const order = await orderRepository.create({ customerId, restaurantId: input.restaurantId, total: new Prisma.Decimal(input.total.toFixed(2)), deliveryLatitude: input.deliveryLatitude, deliveryLongitude: input.deliveryLongitude, idempotencyKey: key, status: 'PLACED', paymentStatus: 'PENDING' });
      return { order, replayed: false };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const raced = await orderRepository.findIdempotent(customerId, key);
        if (raced && samePayload(raced, input)) return { order: raced, replayed: true };
        if (raced) throw new AppError(409, 'IDEMPOTENCY_KEY_REUSED', 'This idempotency key was used with a different request.');
      }
      throw error;
    }
  },
  async getForCustomer(customerId, orderId) {
    const order = await prisma.order.findUnique({ where: { id: orderId }, include: { restaurant: true, rider: { include: { user: { select: { name: true } } } }, history: { orderBy: { createdAt: 'asc' } } } });
    if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');
    if (order.customerId !== customerId) throw new AppError(403, 'FORBIDDEN', 'You can view only your own orders.');
    const location = order.riderId && ['ACCEPTED', 'READY', 'PICKED_UP'].includes(order.status) ? await locationService.get(order.riderId) : null;
    return {
      id: order.id,
      status: order.status,
      paymentStatus: order.paymentStatus,
      total: Number(order.total),
      createdAt: order.createdAt,
      updatedAt: order.updatedAt,
      restaurant: { id: order.restaurant.id, name: order.restaurant.name },
      rider: order.rider ? { id: order.rider.id, name: order.rider.user.name, location } : null,
      etaMinutes: estimateEtaMinutes({ order, riderLocation: location, restaurant: order.restaurant, speedKmh: env.AVERAGE_SPEED_KMH, prepMinutes: env.PREPARATION_OVERHEAD_MINUTES, deliveryMinutes: env.DELIVERY_OVERHEAD_MINUTES }),
      statusHistory: order.history.map(entry => ({ previousStatus: entry.previousStatus, newStatus: entry.newStatus, changedBy: entry.changedBy, createdAt: entry.createdAt }))
    };
  },
  async listCustomer(customerId, page) { return orderRepository.listCustomer(customerId, page); }
};
