import { env } from '../config/env.js';
import { evalActorsSchema } from '../validators/evalSchemas.js';
import { AppError } from '../errors/AppError.js';
import { provisionEvaluationActors } from '../services/evalService.js';

export function evalActorsGate(req, res, next) {
  if (!env.ENABLE_EVAL_ACTORS) return next(new AppError(404, 'NOT_FOUND', 'Route not found.'));
  next();
}

export async function createActors(req, res) {
  res.status(201).json(await provisionEvaluationActors(evalActorsSchema.parse(req.body)));
}
