import { z } from 'zod';
import { env } from '../config/env.js';
import { AppError } from '../errors/AppError.js';
import { provisionEvaluationActors } from '../services/evalService.js';
import { paymentService } from '../services/paymentService.js';
import { prisma } from '../config/prisma.js';

const noInput = z.strictObject({}).optional();
const demoOptions = z.strictObject({ scenario: z.enum(['guided', 'capacity']).optional() }).optional();
const orderId = z.string().min(1).max(100);
const demoEnabled = () => env.ENABLE_INTERACTIVE_DEMO && env.ASSESSMENT_MODE && env.ENABLE_EVAL_ACTORS;

export function demoGate(req, res, next) {
  res.set('Cache-Control', 'no-store');
  if (!demoEnabled()) return next(new AppError(404, 'NOT_FOUND', 'Route not found.'));
  next();
}

export function demoAvailability(req, res) {
  res.set('Cache-Control', 'no-store').json({ success: true, data: { enabled: demoEnabled() } });
}

export async function startDemo(req, res) {
  const scenario = demoOptions.parse(req.body)?.scenario ?? 'guided';
  const actors = await provisionEvaluationActors(
    {
      customers: 1,
      restaurants: 1,
      riders: 2,
      near: { lat: 17.385, lng: 78.4867 },
      rider_capacity: scenario === 'capacity' ? 1 : 2
    },
    { interactive: true, scenario }
  );
  res.status(201).json({ success: true, data: actors });
}

export function demoRateProbe(req, res) {
  res.json({ success: true, data: { allowed: true } });
}

export async function requireDemoCustomer(req, res, next) {
  const actor = await prisma.user.findUnique({ where: { id: req.user.id }, select: { demoSessionId: true } });
  if (!actor?.demoSessionId) return next(new AppError(404, 'NOT_FOUND', 'Route not found.'));
  next();
}

export async function payDemoOrder(req, res) {
  noInput.parse(req.body);
  const result = await paymentService.simulateDemoPayment(orderId.parse(req.params.id), req.user.id);
  res.json({ success: true, data: result });
}
