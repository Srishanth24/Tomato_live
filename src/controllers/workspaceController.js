import { orderStatusService } from '../services/orderStatusService.js';
import { workspaceService } from '../services/workspaceService.js';
import { dispatchService } from '../services/dispatchService.js';
import {
  orderIdSchema,
  preparationSchema,
  profileProvisionSchema,
  restaurantOrdersSchema,
  riderOrdersSchema,
  riderStatusSchema
} from '../validators/workspaceSchemas.js';

export const getMe = async (req, res) =>
  res.json({ success: true, data: await workspaceService.me(req.user.id) });
export const restaurantOrders = async (req, res) =>
  res.json({
    success: true,
    data: await workspaceService.restaurantOrders(req.user.id, restaurantOrdersSchema.parse(req.query))
  });
export const riderOrders = async (req, res) =>
  res.json({
    success: true,
    data: await workspaceService.riderOrders(req.user.id, riderOrdersSchema.parse(req.query))
  });
export const riderTransition = async (req, res) => {
  const { status } = riderStatusSchema.parse(req.body);
  const { id, total, updatedAt } = await orderStatusService.transition(
    orderIdSchema.parse(req.params.id),
    req.user,
    status
  );
  res.json({ success: true, data: { id, status, total: Number(total), updatedAt } });
};
export const provisionProfile = async (req, res) =>
  res
    .status(201)
    .json({ success: true, data: await workspaceService.provision(profileProvisionSchema.parse(req.body)) });
export const adminOverview = async (req, res) =>
  res.json({ success: true, data: await workspaceService.overview() });
export const retryDispatch = async (req, res) =>
  res.json({ success: true, data: await dispatchService.retryExhausted(orderIdSchema.parse(req.params.id)) });
export const updatePreparation = async (req, res) =>
  res.json({
    success: true,
    data: await orderStatusService.updatePreparation(
      orderIdSchema.parse(req.params.id),
      req.user.id,
      preparationSchema.parse(req.body).preparationMinutes
    )
  });
