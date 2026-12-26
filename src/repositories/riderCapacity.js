import { prisma } from '../config/prisma.js';

export const activeAssignments = (riderId) => ({ riderId, status: { in: ['READY', 'PICKED_UP'] } });
export const pendingReservations = (riderId, now) => ({
  riderId,
  status: 'PENDING',
  expiresAt: { gt: now },
  order: { status: 'READY', riderId: null }
});

// Read-only eligibility for ranking and diagnostics. Assignment always rechecks under a rider lock.
export async function candidateCapacity(ids, demoSessionId = null) {
  if (!ids.length) return { eligibleIds: new Set(), availableIds: [] };
  const filter = { in: ids };
  const [riders, assignments, offers] = await Promise.all([
    prisma.rider.findMany({
      where: { id: filter, isAvailable: true, user: { demoSessionId } },
      select: { id: true, capacity: true }
    }),
    prisma.order.groupBy({ by: ['riderId'], where: activeAssignments(filter), _count: { _all: true } }),
    prisma.dispatchOffer.groupBy({
      by: ['riderId'],
      where: pendingReservations(filter, new Date()),
      _count: { _all: true }
    })
  ]);
  const load = new Map();
  for (const row of [...assignments, ...offers])
    load.set(row.riderId, (load.get(row.riderId) ?? 0) + row._count._all);
  const eligibleIds = new Set(
    riders.filter((rider) => (load.get(rider.id) ?? 0) < rider.capacity).map((rider) => rider.id)
  );
  return { eligibleIds, availableIds: riders.map((rider) => rider.id) };
}

export async function lockAndCheckCapacity(tx, riderId, reserveOffer = false) {
  await tx.$queryRaw`SELECT "id" FROM "Rider" WHERE "id" = ${riderId} FOR UPDATE`;
  const rider = await tx.rider.findUnique({
    where: { id: riderId },
    select: { isAvailable: true, capacity: true }
  });
  if (!rider?.isAvailable) return false;
  const assigned = await tx.order.count({ where: activeAssignments(riderId) });
  const pending = reserveOffer
    ? await tx.dispatchOffer.count({ where: pendingReservations(riderId, new Date()) })
    : 0;
  return assigned + pending < rider.capacity;
}
