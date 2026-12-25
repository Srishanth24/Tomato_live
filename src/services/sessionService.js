import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { prisma } from '../config/prisma.js';
import { env } from '../config/env.js';
import { AppError } from '../errors/AppError.js';
import { retryTransaction } from '../utils/transactionRetry.js';

const hash = (token) => createHash('sha256').update(token).digest('hex');
const tokenValid = (token) => typeof token === 'string' && /^[a-zA-Z0-9_-]{43}$/.test(token);
const makeToken = () => randomBytes(32).toString('base64url');
const invalid = () => new AppError(401, 'INVALID_SESSION', 'Sign in again to continue.');
const userFields = { id: true, name: true, email: true, role: true };

export const sessionService = {
  async start(userId) {
    const token = makeToken();
    const expiresAt = new Date(Date.now() + env.REFRESH_TTL_SECONDS * 1000);
    await prisma.refreshSession.create({
      data: { userId, tokenHash: hash(token), familyId: randomUUID(), expiresAt }
    });
    return { token, expiresAt };
  },

  async rotate(oldToken) {
    if (!tokenValid(oldToken)) throw invalid();
    const token = makeToken();
    const outcome = await retryTransaction(
      () =>
        prisma.$transaction(
          async (tx) => {
            const session = await tx.refreshSession.findUnique({
              where: { tokenHash: hash(oldToken) },
              include: { user: { select: userFields } }
            });
            const now = new Date();
            if (!session || session.revokedAt || session.expiresAt <= now) return null;
            if (session.rotatedAt) {
              // Return a sentinel so family revocation commits before the HTTP error.
              await tx.refreshSession.updateMany({
                where: { familyId: session.familyId, revokedAt: null },
                data: { revokedAt: now }
              });
              return null;
            }
            await tx.refreshSession.update({ where: { id: session.id }, data: { rotatedAt: now } });
            await tx.refreshSession.create({
              data: {
                userId: session.userId,
                familyId: session.familyId,
                expiresAt: session.expiresAt,
                tokenHash: hash(token)
              }
            });
            return { user: session.user, expiresAt: session.expiresAt, token };
          },
          { isolationLevel: 'Serializable' }
        ),
      { operation: 'refresh_session' }
    );
    if (!outcome) throw invalid();
    return outcome;
  },

  async logout(token) {
    if (!tokenValid(token)) return;
    await retryTransaction(
      () =>
        prisma.$transaction(
          async (tx) => {
            const session = await tx.refreshSession.findUnique({
              where: { tokenHash: hash(token) },
              select: { familyId: true }
            });
            if (session)
              await tx.refreshSession.updateMany({
                where: { familyId: session.familyId, revokedAt: null },
                data: { revokedAt: new Date() }
              });
          },
          { isolationLevel: 'Serializable' }
        ),
      { operation: 'logout_session' }
    );
  },

  async logoutAll(userId) {
    await retryTransaction(
      () =>
        prisma.$transaction(
          (tx) =>
            tx.refreshSession.updateMany({
              where: { userId, revokedAt: null },
              data: { revokedAt: new Date() }
            }),
          { isolationLevel: 'Serializable' }
        ),
      { operation: 'logout_all_sessions' }
    );
  },

  async cleanupExpired(now = new Date()) {
    const rows = await prisma.refreshSession.findMany({
      where: { expiresAt: { lte: now } },
      select: { id: true },
      orderBy: { expiresAt: 'asc' },
      take: 500
    });
    if (rows.length)
      await prisma.refreshSession.deleteMany({
        where: { id: { in: rows.map((row) => row.id) }, expiresAt: { lte: now } }
      });
  }
};
