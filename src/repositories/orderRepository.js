import { prisma } from '../config/prisma.js';
export const orderRepository = {
  create: (data) => prisma.order.create({ data }),
  findIdempotent: (customerId, idempotencyKey) =>
    prisma.order.findUnique({
      where: { customerId_idempotencyKey: { customerId, idempotencyKey } },
      include: { items: { select: { menuItemId: true, quantity: true } } }
    }),
  findById: (id) => prisma.order.findUnique({ where: { id }, include: { restaurant: true } }),
  listCustomer: (customerId, { limit = 20, cursor } = {}) =>
    prisma.order.findMany({
      where: { customerId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {})
    })
};
