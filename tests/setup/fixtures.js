import './assertIsolation.js';
import { randomUUID } from 'node:crypto';
import { prisma } from '../../src/config/prisma.js';
import { locationService } from '../../src/services/locationService.js';
import { authService } from '../../src/services/authService.js';

export async function createFixture() {
  const suffix = randomUUID();
  const users = [];
  async function user(role) {
    const row = await prisma.user.create({
      data: {
        name: role,
        email: `${role}-${randomUUID()}-${suffix}@example.test`,
        passwordHash: 'unused',
        role
      }
    });
    users.push(row);
    return { ...row, token: authService.createAccessToken(row) };
  }
  const customer = await user('CUSTOMER');
  const other = await user('CUSTOMER');
  const restaurantUser = await user('RESTAURANT');
  const riderUser = await user('RIDER');
  const restaurant = await prisma.restaurant.create({
    data: { userId: restaurantUser.id, name: 'Fixture kitchen', latitude: 17.38, longitude: 78.48 }
  });
  const rider = await prisma.rider.create({ data: { userId: riderUser.id, capacity: 2, isAvailable: true } });
  async function order(data = {}) {
    return prisma.order.create({
      data: {
        customerId: customer.id,
        restaurantId: restaurant.id,
        total: 250,
        idempotencyKey: randomUUID(),
        deliveryLatitude: 17.39,
        deliveryLongitude: 78.49,
        ...data
      }
    });
  }
  async function cleanup() {
    const orders = await prisma.order.findMany({
      where: { customerId: { in: [customer.id, other.id] } },
      select: { id: true }
    });
    const where = { orderId: { in: orders.map((row) => row.id) } };
    await prisma.dispatchOffer.deleteMany({ where });
    await prisma.dispatchOutbox.deleteMany({ where });
    await prisma.orderStatusHistory.deleteMany({ where });
    await prisma.payment.deleteMany({ where });
    await prisma.order.deleteMany({ where: { id: where.orderId } });
    await prisma.menuItem.deleteMany({ where: { restaurantId: restaurant.id } });
    await locationService.markUnavailable(rider.id);
    await prisma.rider.delete({ where: { id: rider.id } });
    await prisma.restaurant.delete({ where: { id: restaurant.id } });
    await prisma.user.deleteMany({ where: { id: { in: users.map((row) => row.id) } } });
  }
  return { customer, other, restaurantUser, riderUser, restaurant, rider, order, cleanup };
}
