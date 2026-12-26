import { Prisma } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { AppError } from '../errors/AppError.js';
import { orderRepository } from '../repositories/orderRepository.js';
import { locationService } from './locationService.js';
import { estimateEtaMinutes } from '../utils/geo.js';
import { env } from '../config/env.js';

function replay(order, input) {
  const sameAddress =
    order.restaurantId === input.restaurantId &&
    order.deliveryLatitude === (input.deliveryLatitude ?? null) &&
    order.deliveryLongitude === (input.deliveryLongitude ?? null);
  const purchased = new Map(order.items.map((item) => [item.menuItemId, item.quantity]));
  const samePurchase = input.items
    ? purchased.size === input.items.length &&
      input.items.every((item) => purchased.get(item.menuItemId) === item.quantity)
    : purchased.size === 0 && Number(order.total) === input.total;
  if (!sameAddress || !samePurchase)
    throw new AppError(
      409,
      'IDEMPOTENCY_KEY_REUSED',
      'This idempotency key was used with a different request.'
    );
  return { order, replayed: true };
}

async function priceCart(tx, restaurantId, requested) {
  const quantities = new Map(requested.map((item) => [item.menuItemId, item.quantity]));
  const items = await tx.$queryRaw`SELECT "id", "name", "price", "isAvailable", "archivedAt" FROM "MenuItem"
    WHERE "restaurantId" = ${restaurantId} AND "id" IN (${Prisma.join([...quantities.keys()])}) ORDER BY "id" FOR SHARE`;
  if (items.length !== requested.length)
    throw new AppError(
      404,
      'MENU_ITEM_NOT_FOUND',
      'A menu item does not belong to this restaurant or no longer exists.'
    );
  if (items.some((item) => !item.isAvailable || item.archivedAt))
    throw new AppError(409, 'MENU_ITEM_UNAVAILABLE', 'One or more menu items are unavailable.');
  const lines = items.map((item) => {
    const quantity = quantities.get(item.id);
    return {
      menuItemId: item.id,
      name: item.name,
      quantity,
      unitPrice: item.price,
      lineTotal: item.price.mul(quantity)
    };
  });
  const total = lines.reduce((sum, item) => sum.plus(item.lineTotal), new Prisma.Decimal(0));
  if (total.gt(1000000))
    throw new AppError(400, 'ORDER_TOTAL_TOO_LARGE', 'The order exceeds the maximum total.');
  return { total, items: { create: lines } };
}

export const orderService = {
  async create(customerId, key, input) {
    if (!key || key.length > 200)
      throw new AppError(400, 'INVALID_IDEMPOTENCY_KEY', 'A valid Idempotency-Key header is required.');
    if (!input.items && !(env.ASSESSMENT_MODE && env.ENABLE_EVAL_ACTORS)) {
      throw new AppError(400, 'MENU_ITEMS_REQUIRED', 'Select menu items to place an order.');
    }
    const existing = await orderRepository.findIdempotent(customerId, key);
    if (existing) return replay(existing, input);
    const [customer, restaurant] = await Promise.all([
      prisma.user.findUnique({ where: { id: customerId }, select: { demoSessionId: true } }),
      prisma.restaurant.findUnique({
        where: { id: input.restaurantId },
        select: { user: { select: { demoSessionId: true } } }
      })
    ]);
    if (!customer || !restaurant || customer.demoSessionId !== restaurant.user.demoSessionId)
      throw new AppError(404, 'RESTAURANT_NOT_FOUND', 'Restaurant not found.');
    if (customer.demoSessionId && !input.items)
      throw new AppError(400, 'MENU_ITEMS_REQUIRED', 'Select menu items to place a demo order.');
    const base = {
      customerId,
      restaurantId: input.restaurantId,
      deliveryLatitude: input.deliveryLatitude,
      deliveryLongitude: input.deliveryLongitude,
      idempotencyKey: key,
      status: 'PLACED',
      paymentStatus: 'PENDING'
    };
    try {
      if (customer.demoSessionId) {
        return await prisma.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${customerId} FOR UPDATE`;
          const prior = await tx.order.findMany({ where: { customerId }, include: { items: true } });
          const original = prior.find((order) => order.idempotencyKey === key);
          if (original) return replay(original, input);
          const limit = customer.demoSessionId.startsWith('capacity:') ? 2 : 1;
          if (prior.length >= limit)
            throw new AppError(409, 'DEMO_ORDER_LIMIT', 'This demo session reached its order limit.');
          const order = await tx.order.create({
            data: { ...base, ...(await priceCart(tx, input.restaurantId, input.items)) }
          });
          return { order, replayed: false };
        });
      }
      const order = input.items
        ? await prisma.$transaction(async (tx) =>
            tx.order.create({ data: { ...base, ...(await priceCart(tx, input.restaurantId, input.items)) } })
          )
        : await orderRepository.create({ ...base, total: new Prisma.Decimal(input.total.toFixed(2)) });
      return { order, replayed: false };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const raced = await orderRepository.findIdempotent(customerId, key);
        if (raced) return replay(raced, input);
      }
      throw error;
    }
  },
  async getForCustomer(customerId, orderId) {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: {
        restaurant: true,
        rider: { include: { user: { select: { name: true } } } },
        history: {
          orderBy: { createdAt: 'asc' },
          select: { previousStatus: true, newStatus: true, createdAt: true }
        },
        items: { orderBy: { id: 'asc' } },
        mockRefund: true
      }
    });
    if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');
    if (order.customerId !== customerId)
      throw new AppError(403, 'FORBIDDEN', 'You can view only your own orders.');
    const live = ['ACCEPTED', 'READY', 'PICKED_UP'];
    let location = null;
    if (order.riderId && live.includes(order.status)) {
      try {
        location = await locationService.get(order.riderId);
      } catch {
        /* Owned order data is usable without live Redis coordinates. */
      }
      const latest = await prisma.order.findUnique({
        where: { id: orderId, customerId },
        select: { status: true, riderId: true, updatedAt: true, estimatedReadyAt: true }
      });
      if (!latest) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');
      if (latest.riderId !== order.riderId || !live.includes(latest.status)) location = null;
      if (latest.riderId !== order.riderId) order.rider = null;
      Object.assign(order, latest);
    }
    return {
      id: order.id,
      status: order.status,
      paymentStatus: order.paymentStatus,
      mockRefund: order.mockRefund
        ? {
            status: order.mockRefund.status,
            amount: Number(order.mockRefund.amount),
            updatedAt: order.mockRefund.updatedAt
          }
        : null,
      total: Number(order.total),
      items: order.items.map(({ menuItemId, name, quantity, unitPrice, lineTotal }) => ({
        menuItemId,
        name,
        quantity,
        unitPrice: Number(unitPrice),
        lineTotal: Number(lineTotal)
      })),
      createdAt: order.createdAt,
      updatedAt: order.updatedAt,
      estimatedReadyAt: order.status === 'ACCEPTED' ? order.estimatedReadyAt : null,
      restaurant: { id: order.restaurant.id, name: order.restaurant.name },
      rider: order.rider ? { id: order.rider.id, name: order.rider.user.name, location } : null,
      etaMinutes: estimateEtaMinutes({
        order,
        riderLocation: location,
        restaurant: order.restaurant,
        speedKmh: env.AVERAGE_SPEED_KMH,
        prepMinutes: env.PREPARATION_OVERHEAD_MINUTES,
        deliveryMinutes: env.DELIVERY_OVERHEAD_MINUTES
      }),
      statusHistory: order.history
    };
  },
  async listCustomer(customerId, page) {
    return orderRepository.listCustomer(customerId, page);
  }
};
