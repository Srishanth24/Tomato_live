import { ZodError } from 'zod';
import { Prisma } from '@prisma/client';
import { AppError } from '../errors/AppError.js';
import { errorFields } from '../config/logger.js';

export function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);
  if (err?.type === 'entity.too.large')
    return res
      .status(413)
      .json({
        success: false,
        error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body exceeds the allowed size.' }
      });
  if (err instanceof ZodError)
    return res
      .status(400)
      .json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Request validation failed.',
          details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message }))
        }
      });
  if (err instanceof AppError)
    return res.status(err.status).json({ success: false, error: { code: err.code, message: err.message } });
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2034')
    return res
      .status(409)
      .json({
        success: false,
        error: { code: 'CONCURRENT_UPDATE', message: 'The resource changed concurrently. Please retry.' }
      });
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')
    return res
      .status(409)
      .json({
        success: false,
        error: { code: 'CONFLICT', message: 'A conflicting resource already exists.' }
      });
  if (err?.type === 'entity.parse.failed')
    return res
      .status(400)
      .json({ success: false, error: { code: 'INVALID_JSON', message: 'Request body must be valid JSON.' } });
  res.locals.internalError = errorFields(err, { stack: true });
  return res
    .status(500)
    .json({ success: false, error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred.' } });
}
