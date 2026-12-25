import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { AppError } from '../errors/AppError.js';

export function authenticate(req, res, next) {
  const header = req.get('authorization');
  if (!header?.startsWith('Bearer '))
    return next(new AppError(401, 'UNAUTHENTICATED', 'A bearer access token is required.'));
  try {
    const payload = jwt.verify(header.slice(7), env.JWT_SECRET, {
      algorithms: ['HS256'],
      issuer: 'tomato-live'
    });
    if (
      typeof payload.sub !== 'string' ||
      !payload.sub ||
      !Number.isSafeInteger(payload.exp) ||
      !['CUSTOMER', 'RESTAURANT', 'RIDER', 'ADMIN'].includes(payload.role)
    )
      throw new Error('Invalid claims');
    req.user = { id: payload.sub, role: payload.role, expiresAt: payload.exp * 1000 };
    next();
  } catch {
    next(new AppError(401, 'INVALID_TOKEN', 'The access token is invalid or expired.'));
  }
}
export const allowRoles =
  (...roles) =>
  (req, res, next) =>
    roles.includes(req.user?.role)
      ? next()
      : next(new AppError(403, 'FORBIDDEN', 'You do not have permission to perform this action.'));
