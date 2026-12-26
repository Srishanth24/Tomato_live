import { Prisma } from '@prisma/client';
import bcrypt from 'bcrypt';
import { prisma } from '../config/prisma.js';
import { AppError } from '../errors/AppError.js';
import { activeAssignments, pendingReservations } from '../repositories/riderCapacity.js';

const restaurant = { id: true, name: true, latitude: true, longitude: true };
const rider = { id: true, capacity: true, isAvailable: true };
const orderFields = {
  id: true,
  status: true,
  total: true,
  createdAt: true,
  updatedAt: true,
  paymentStatus: true,
  riderId: true,
  estimatedReadyAt: true
};
const closed = ['DELIVERED', 'CANCELLED'];
const paging = ({ after, limit }) => ({
  take: limit,
  orderBy: { id: 'desc' },
  where: after ? { id: { lt: after } } : {}
});

export const workspaceService = {
  async me(userId) {
    const profile = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        createdAt: true,
        restaurant: { select: restaurant },
        rider: { select: rider }
      }
    });
    if (!profile) throw new AppError(401, 'INVALID_TOKEN', 'Authentication is required.');
    return profile;
  },
  async restaurantOrders(userId, options) {
    const profile = await prisma.restaurant.findUnique({ where: { userId }, select: { id: true } });
    if (!profile) throw new AppError(404, 'RESTAURANT_NOT_FOUND', 'Restaurant profile not found.');
    const page = paging(options);
    return prisma.order.findMany({
      ...page,
      where: {
        ...page.where,
        restaurantId: profile.id,
        status: options.queue === 'history' ? { in: closed } : { notIn: closed },
        ...(options.queue === 'paid' ? { paymentStatus: 'SUCCEEDED' } : {})
      },
      select: { ...orderFields, items: { select: { name: true, quantity: true } } }
    });
  },
  async riderOrders(userId, options) {
    const profile = await prisma.rider.findUnique({ where: { userId }, select: { id: true } });
    if (!profile) throw new AppError(404, 'RIDER_NOT_FOUND', 'Rider profile not found.');
    const page = paging(options);
    const active = options.queue === 'active';
    return prisma.order.findMany({
      ...page,
      where: {
        ...page.where,
        riderId: profile.id,
        status: { in: active ? ['READY', 'PICKED_UP'] : ['DELIVERED'] }
      },
      select: {
        ...orderFields,
        restaurant: { select: restaurant },
        ...(active ? { deliveryLatitude: true, deliveryLongitude: true } : {})
      }
    });
  },
  async provision(input) {
    const passwordHash = await bcrypt.hash(input.password, 12);
    try {
      return await prisma.user.create({
        data: {
          name: input.name,
          email: input.email,
          role: input.role,
          passwordHash,
          ...(input.role === 'RESTAURANT'
            ? {
                restaurant: {
                  create: { name: input.restaurantName, latitude: input.latitude, longitude: input.longitude }
                }
              }
            : { rider: { create: { capacity: input.capacity, isAvailable: false } } })
        },
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          restaurant: { select: restaurant },
          rider: { select: rider }
        }
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new AppError(409, 'ACCOUNT_EXISTS', 'This email is already in use.');
      }
      throw error;
    }
  },
  async overview() {
    const unassigned = { status: 'READY', riderId: null };
    const exhausted = { ...unassigned, dispatchExhaustedAt: { not: null } };
    const available = { rider: { isAvailable: true } };
    const [
      orders,
      unassignedReady,
      fleet,
      activeDeliveries,
      assignedAvailable,
      reserved,
      exhaustedReady,
      dispatchEscalations
    ] = await Promise.all([
      prisma.order.groupBy({ by: ['status'], _count: { _all: true } }),
      prisma.order.count({ where: unassigned }),
      prisma.rider.aggregate({
        where: { isAvailable: true },
        _count: { _all: true },
        _sum: { capacity: true }
      }),
      prisma.order.count({ where: activeAssignments({ not: null }) }),
      prisma.order.count({ where: { ...activeAssignments({ not: null }), ...available } }),
      prisma.dispatchOffer.count({ where: { ...pendingReservations(undefined, new Date()), ...available } }),
      prisma.order.count({ where: exhausted }),
      prisma.order.findMany({
        where: exhausted,
        orderBy: { dispatchExhaustedAt: 'asc' },
        take: 50,
        select: { id: true, dispatchExhaustedAt: true, dispatchExhaustionReason: true }
      })
    ]);
    return {
      orderCounts: Object.fromEntries(orders.map((row) => [row.status, row._count._all])),
      unassignedReady,
      availableRiders: fleet._count._all,
      activeDeliveries,
      availableRiderSlots: fleet._sum.capacity ?? 0,
      occupiedRiderSlots: assignedAvailable + reserved,
      exhaustedReady,
      dispatchEscalations
    };
  }
};
