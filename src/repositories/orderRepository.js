import { prisma } from '../config/prisma.js';
const customerOrderFields = {
  id: true,
  status: true,
  total: true,
  customerId: true,
  restaurantId: true,
  paymentStatus: true,
  deliveryLatitude: true,
  deliveryLongitude: true,
  createdAt: true,
  updatedAt: true,
  estimatedReadyAt: true
};

export const toCustomerOrderRow = (order) =>
  Object.fromEntries(Object.keys(customerOrderFields).map((field) => [field, order[field]]));

export const orderRepository = {
  create: (data) => prisma.order.create({ data }),
  findIdempotent: (customerId, idempotencyKey) =>
    prisma.order.findUnique({
      where: { customerId_idempotencyKey: { customerId, idempotencyKey } },
      include: { items: { select: { menuItemId: true, quantity: true } } }
    }),
  listCustomer: (customerId, { limit = 20, cursor } = {}) =>
    prisma.order.findMany({
      where: { customerId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
      select: customerOrderFields,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {})
    })
};
