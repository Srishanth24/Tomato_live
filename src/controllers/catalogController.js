import { catalogService } from '../services/catalogService.js';
import { menuItemSchema, menuUpdateSchema, pageSchema } from '../validators/catalogSchemas.js';
import { resourceId } from '../validators/schemas.js';

export const listRestaurants = async (req, res) =>
  res.json({ success: true, data: await catalogService.restaurants(pageSchema.parse(req.query)) });
export const getRestaurant = async (req, res) =>
  res.json({ success: true, data: await catalogService.restaurant(resourceId.parse(req.params.id)) });
export const listMenu = async (req, res) =>
  res.json({
    success: true,
    data: await catalogService.menu(resourceId.parse(req.params.id), pageSchema.parse(req.query))
  });
export const listOwnedMenu = async (req, res) =>
  res.json({
    success: true,
    data: await catalogService.menu(resourceId.parse(req.params.id), pageSchema.parse(req.query), req.user.id)
  });
export const createMenuItem = async (req, res) =>
  res
    .status(201)
    .json({
      success: true,
      data: await catalogService.create(
        resourceId.parse(req.params.id),
        req.user.id,
        menuItemSchema.parse(req.body)
      )
    });
export const updateMenuItem = async (req, res) =>
  res.json({
    success: true,
    data: await catalogService.update(
      resourceId.parse(req.params.id),
      resourceId.parse(req.params.itemId),
      req.user.id,
      menuUpdateSchema.parse(req.body)
    )
  });
export const archiveMenuItem = async (req, res) =>
  res.json({
    success: true,
    data: await catalogService.archive(
      resourceId.parse(req.params.id),
      resourceId.parse(req.params.itemId),
      req.user.id
    )
  });
