import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { AppError } from '../errors/AppError.js';
import { webhookSchema } from '../validators/schemas.js';
import { paymentService } from '../services/paymentService.js';

export const webhook = async (req, res) => {
  const header = req.get('x-signature') || '';
  const match = /^t=(\d+),v1=([a-f\d]{64})$/i.exec(header);
  if (!match || !Buffer.isBuffer(req.rawBody))
    throw new AppError(401, 'INVALID_SIGNATURE', 'Webhook signature is invalid.');
  const timestamp = Number(match[1]);
  if (!Number.isSafeInteger(timestamp) || Math.abs(Math.floor(Date.now() / 1000) - timestamp) > 300)
    throw new AppError(
      401,
      'EXPIRED_SIGNATURE',
      'Webhook signature timestamp is outside the allowed window.'
    );
  const expected = crypto
    .createHmac('sha256', env.PAYMENT_WEBHOOK_SECRET)
    .update(`${match[1]}.`)
    .update(req.rawBody)
    .digest();
  const supplied = Buffer.from(match[2], 'hex');
  if (supplied.length !== expected.length || !crypto.timingSafeEqual(expected, supplied))
    throw new AppError(401, 'INVALID_SIGNATURE', 'Webhook signature is invalid.');
  const event = webhookSchema.parse(req.body);
  let retries = 0;
  res.set('X-Transaction-Retries', '0');
  res.json({
    success: true,
    data: await paymentService.handleEvent(event, {
      onRetry: () => res.set('X-Transaction-Retries', String(++retries))
    })
  });
};
