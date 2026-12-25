import { z } from 'zod';
import { priceSchema, resourceId } from './schemas.js';

export const pageSchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(50),
    after: resourceId.optional()
  })
  .strict();
export const menuItemSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(1000).optional(),
    price: priceSchema,
    isAvailable: z.boolean().optional()
  })
  .strict();
export const menuUpdateSchema = menuItemSchema
  .partial()
  .refine((data) => Object.keys(data).length > 0, 'Provide a menu item field to update.');
