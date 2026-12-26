import crypto from 'node:crypto';
import bcrypt from 'bcrypt';
import { prisma } from '../config/prisma.js';
import { authService } from './authService.js';

const demoMenu = [
  { name: 'Tomato masala bowl', description: 'Spiced tomato rice, grilled paneer and lime.', price: 240 },
  {
    name: 'Roasted tomato toast',
    description: 'Slow-roasted tomatoes and herbed cream on toast.',
    price: 160
  },
  { name: 'Mint lime cooler', description: 'Fresh mint, lime and sparkling water.', price: 85 }
];

export async function provisionEvaluationActors(input, { interactive = false, scenario = 'guided' } = {}) {
  const suffix = crypto.randomUUID();
  const demoSessionId = interactive ? scenario + ':' + suffix : null;
  const passwordHash = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 12);
  return prisma.$transaction(
    async (tx) => {
      const riders = [];
      const restaurants = [];
      const customers = [];
      for (let index = 0; index < input.riders; index += 1) {
        const user = await tx.user.create({
          data: {
            name: `Evaluation Rider ${index + 1}`,
            email: `eval-rider-${suffix}-${index}@example.test`,
            passwordHash,
            demoSessionId,
            role: 'RIDER'
          },
          select: { id: true, role: true }
        });
        const rider = await tx.rider.create({
          data: { userId: user.id, capacity: input.rider_capacity, isAvailable: true }
        });
        riders.push({ id: rider.id, token: authService.createAccessToken(user), capacity: rider.capacity });
      }
      for (let index = 0; index < input.restaurants; index += 1) {
        const user = await tx.user.create({
          data: {
            name: `Evaluation Restaurant ${index + 1}`,
            email: `eval-restaurant-${suffix}-${index}@example.test`,
            passwordHash,
            demoSessionId,
            role: 'RESTAURANT'
          },
          select: { id: true, role: true }
        });
        const angle = (index * 2 * Math.PI) / input.restaurants;
        const restaurant = await tx.restaurant.create({
          data: {
            userId: user.id,
            name: interactive ? 'Tomato Test Kitchen' : `Evaluation Restaurant ${index + 1}`,
            latitude: Math.max(-85.05112878, Math.min(85.05112878, input.near.lat + Math.sin(angle) * 0.006)),
            longitude: ((input.near.lng + Math.cos(angle) * 0.006 + 540) % 360) - 180,
            ...(interactive ? { menuItems: { create: demoMenu } } : {})
          }
        });
        restaurants.push({ id: restaurant.id, token: authService.createAccessToken(user) });
      }
      for (let index = 0; index < input.customers; index += 1) {
        const user = await tx.user.create({
          data: {
            name: `Evaluation Customer ${index + 1}`,
            email: `eval-customer-${suffix}-${index}@example.test`,
            passwordHash,
            demoSessionId,
            role: 'CUSTOMER'
          },
          select: { id: true, role: true }
        });
        customers.push({ id: user.id, token: authService.createAccessToken(user) });
      }
      return { riders, restaurants, customers };
    },
    { timeout: 30_000, maxWait: 10_000 }
  );
}
