import { z } from 'zod';
import { locationSchema, preparationMinutesSchema, registerSchema, resourceId } from './schemas.js';
import { pageSchema } from './catalogSchemas.js';

export const profileProvisionSchema = z.discriminatedUnion('role', [
  registerSchema.extend({
    role: z.literal('RESTAURANT'),
    restaurantName: z.string().trim().min(1).max(120),
    ...locationSchema.shape
  }),
  registerSchema.extend({ role: z.literal('RIDER'), capacity: z.number().int().min(1).max(10) })
]);
export const restaurantOrdersSchema = pageSchema.extend({
  queue: z.enum(['active', 'paid', 'history']).default('active')
});
export const riderOrdersSchema = pageSchema.extend({
  queue: z.enum(['active', 'history']).default('active')
});
export const riderStatusSchema = z.object({ status: z.enum(['PICKED_UP', 'DELIVERED']) }).strict();
export const orderIdSchema = resourceId;
export const preparationSchema = z.object({ preparationMinutes: preparationMinutesSchema }).strict();
