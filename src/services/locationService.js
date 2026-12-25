import { prisma } from '../config/prisma.js';
import { httpRedis as redis, redisKey } from '../config/redis.js';
import { publishOrderEvent } from './trackingEvents.js';
import { AppError } from '../errors/AppError.js';
import { withTimeout } from '../utils/async.js';
import { distanceKm } from '../utils/geo.js';

const GEO_KEY = redisKey('rider:locations');
const lastSeenKey = (riderId) => redisKey(`rider:last-seen:${riderId}`);
const ONLINE_MS = 60_000;
const LAST_SEEN_TTL_MS = 5 * 60_000;

export const locationService = {
  async update(riderId, userId, latitude, longitude) {
    const rider = await prisma.rider.findUnique({
      where: { id: riderId },
      select: { id: true, userId: true }
    });
    if (!rider) throw new AppError(404, 'RIDER_NOT_FOUND', 'Rider not found.');
    if (rider.userId !== userId)
      throw new AppError(403, 'FORBIDDEN', 'You can update only your own location.');
    const timestamp = Date.now();
    // Check a server-side deadline before writing so paused Redis cannot apply
    // an obsolete ping after the HTTP command has timed out.
    const stored = await redis.eval(
      `
      local clock = redis.call('TIME')
      local now = tonumber(clock[1]) * 1000 + math.floor(tonumber(clock[2]) / 1000)
      local timestamp = tonumber(ARGV[4])
      if now - timestamp > 1500 or timestamp - now > 1000 then return -1 end
      local previous = redis.call('GET', KEYS[2])
      if previous and tonumber(previous) > timestamp then return 0 end
      redis.call('GEOADD', KEYS[1], ARGV[1], ARGV[2], ARGV[3])
      redis.call('SET', KEYS[2], ARGV[4], 'PX', ARGV[5])
      return 1
    `,
      2,
      GEO_KEY,
      lastSeenKey(riderId),
      longitude,
      latitude,
      riderId,
      timestamp,
      LAST_SEEN_TTL_MS
    );
    if (stored === -1)
      throw new AppError(
        503,
        'LOCATION_UPDATE_EXPIRED',
        'Location update expired before it could be stored.'
      );
    if (stored === 0)
      return { riderId, latitude, longitude, timestamp: new Date(timestamp).toISOString(), superseded: true };

    // Availability is read from PostgreSQL and is never changed by a location ping.
    const orders = await prisma.order.findMany({
      where: { riderId: rider.id, status: { in: ['READY', 'PICKED_UP'] } },
      select: { id: true }
    });
    const message = {
      type: 'rider.location',
      rider_id: riderId,
      latitude,
      longitude,
      timestamp: new Date(timestamp).toISOString()
    };
    await withTimeout(
      Promise.all(orders.map(({ id }) => publishOrderEvent(id, message))),
      2_000,
      'Redis tracking publish timed out.'
    );
    return { riderId, latitude, longitude, timestamp: new Date(timestamp).toISOString() };
  },

  async setAvailability(riderId, userId, isAvailable) {
    const rider = await prisma.rider.findUnique({ where: { id: riderId }, select: { userId: true } });
    if (!rider) throw new AppError(404, 'RIDER_NOT_FOUND', 'Rider not found.');
    if (rider.userId !== userId)
      throw new AppError(403, 'FORBIDDEN', 'You can update only your own availability.');
    await prisma.rider.update({ where: { id: riderId }, data: { isAvailable } });
    if (!isAvailable)
      await withTimeout(this.markUnavailable(riderId), 2_000, 'Redis availability update timed out.');
    return { riderId, isAvailable };
  },

  async get(riderId, now = Date.now()) {
    const [seen, positions] = await withTimeout(
      Promise.all([redis.get(lastSeenKey(riderId)), redis.geopos(GEO_KEY, riderId)]),
      1_500,
      'Redis location read timed out.'
    );
    if (
      !seen ||
      !Number.isFinite(Number(seen)) ||
      Number(seen) > now ||
      now - Number(seen) > ONLINE_MS ||
      !positions?.[0]
    )
      return null;
    return {
      longitude: Number(positions[0][0]),
      latitude: Number(positions[0][1]),
      timestamp: new Date(Number(seen)).toISOString()
    };
  },

  async nearby(latitude, longitude, radiusKm, now = Date.now()) {
    const members = await withTimeout(
      redis.geosearch(GEO_KEY, 'FROMLONLAT', longitude, latitude, 'BYRADIUS', radiusKm, 'km', 'ASC'),
      2_000,
      'Redis GEO search timed out.'
    );
    if (!members?.length) return [];
    const ids = members.map(String);
    const seenValues = await withTimeout(
      redis.mget(...ids.map(lastSeenKey)),
      2_000,
      'Redis last-seen lookup timed out.'
    );
    const live = ids.flatMap((riderId, index) => {
      const seen = Number(seenValues[index]);
      if (!seenValues[index] || !Number.isFinite(seen) || seen > now || now - seen > ONLINE_MS) return [];
      return [{ riderId, lastSeen: new Date(seen) }];
    });
    const positions = live.length
      ? await withTimeout(redis.geopos(GEO_KEY, ...live.map((row) => row.riderId)), 2000)
      : [];
    const ranked = live.map((rider, index) => {
      const position = positions[index];
      if (!position) return null;
      return {
        ...rider,
        distanceKm: distanceKm(
          { latitude, longitude },
          { longitude: Number(position[0]), latitude: Number(position[1]) }
        )
      };
    });
    return ranked.filter(Boolean).sort((a, b) => a.distanceKm - b.distanceKm);
  },

  async cleanupOffline(cursor = '0') {
    const [next, members] = await redis.zscan(GEO_KEY, cursor, 'COUNT', 100);
    for (let index = 0; index < members.length; index += 2) {
      const riderId = members[index];
      await redis.eval(
        "if redis.call('EXISTS', KEYS[2]) == 0 then return redis.call('ZREM', KEYS[1], ARGV[1]) end return 0",
        2,
        GEO_KEY,
        lastSeenKey(riderId),
        riderId
      );
    }
    return next;
  },

  async markUnavailable(riderId) {
    const pipeline = redis.multi();
    pipeline.zrem(GEO_KEY, riderId);
    pipeline.del(lastSeenKey(riderId));
    await withTimeout(pipeline.exec(), 2_000, 'Redis availability cleanup timed out.');
  }
};
