import { Prisma } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { AppError } from '../errors/AppError.js';

const publicRestaurant = { id: true, name: true, latitude: true, longitude: true };
const published = { isAvailable: true, archivedAt: null };
const menuFields = {
  id: true,
  name: true,
  description: true,
  price: true,
  isAvailable: true,
  archivedAt: true,
  createdAt: true,
  updatedAt: true
};
const serializeItem = (item) => ({ ...item, price: Number(item.price) });

async function requireOwner(restaurantId, userId) {
  const restaurant = await prisma.restaurant.findUnique({
    where: { id: restaurantId },
    select: { userId: true }
  });
  if (!restaurant) throw new AppError(404, 'RESTAURANT_NOT_FOUND', 'Restaurant not found.');
  if (restaurant.userId !== userId)
    throw new AppError(403, 'FORBIDDEN', 'You can manage only your own menu.');
}

async function updateOwned(restaurantId, itemId, userId, data) {
  await requireOwner(restaurantId, userId);
  try {
    return serializeItem(
      await prisma.menuItem.update({
        where: { id: itemId, restaurantId, archivedAt: null },
        data,
        select: menuFields
      })
    );
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
      throw new AppError(404, 'MENU_ITEM_NOT_FOUND', 'Menu item not found.');
    }
    throw error;
  }
}

export const catalogService = {
  restaurants({ limit, after }) {
    return prisma.restaurant.findMany({
      where: {
        user: { demoSessionId: null },
        menuItems: { some: published },
        ...(after ? { id: { gt: after } } : {})
      },
      orderBy: { id: 'asc' },
      take: limit,
      select: publicRestaurant
    });
  },
  async restaurant(id) {
    const restaurant = await prisma.restaurant.findUnique({ where: { id }, select: publicRestaurant });
    if (!restaurant) throw new AppError(404, 'RESTAURANT_NOT_FOUND', 'Restaurant not found.');
    return restaurant;
  },
  async menu(restaurantId, { limit, after }, userId) {
    if (userId) await requireOwner(restaurantId, userId);
    else await this.restaurant(restaurantId);
    const rows = await prisma.menuItem.findMany({
      where: {
        restaurantId,
        ...(userId ? { archivedAt: null } : published),
        ...(after ? { id: { gt: after } } : {})
      },
      orderBy: { id: 'asc' },
      take: limit,
      select: menuFields
    });
    return rows.map(serializeItem);
  },
  async create(restaurantId, userId, input) {
    await requireOwner(restaurantId, userId);
    return serializeItem(
      await prisma.menuItem.create({ data: { ...input, restaurantId }, select: menuFields })
    );
  },
  update: (restaurantId, itemId, userId, input) => updateOwned(restaurantId, itemId, userId, input),
  archive: (restaurantId, itemId, userId) =>
    updateOwned(restaurantId, itemId, userId, { archivedAt: new Date(), isAvailable: false })
};
