import { z } from 'zod';
import { orderService } from '../services/orderService.js';
import { orderStatusService } from '../services/orderStatusService.js';
import { checkoutSchema, statusSchema } from '../validators/schemas.js';
import { toCustomerOrderRow } from '../repositories/orderRepository.js';
export const createOrder = async (req, res) => {
  const result = await orderService.create(
    req.user.id,
    req.get('idempotency-key'),
    checkoutSchema.parse(req.body)
  );
  res.status(result.replayed ? 200 : 201).json({
    success: true,
    data: { id: result.order.id, status: result.order.status, total: Number(result.order.total) }
  });
};
export const listOrders = async (req, res) => {
  const page = z
    .object({
      limit: z.coerce.number().int().min(1).max(100).default(20),
      cursor: z.string().min(1).max(100).optional()
    })
    .strict()
    .parse(req.query);
  res.json({ success: true, data: await orderService.listCustomer(req.user.id, page) });
};
export const getOrder = async (req, res) =>
  res.json({ success: true, data: await orderService.getForCustomer(req.user.id, req.params.id) });
export const updateStatus = async (req, res) => {
  const { status, preparationMinutes } = statusSchema.parse(req.body);
  let retries = 0;
  res.set('X-Transaction-Retries', '0');
  const order = await orderStatusService.transition(req.params.id, req.user, status, {
    preparationMinutes,
    onRetry: () => res.set('X-Transaction-Retries', String(++retries))
  });
  res.json({ success: true, data: req.user.role === 'CUSTOMER' ? toCustomerOrderRow(order) : order });
};
