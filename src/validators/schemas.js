import { z } from 'zod';
const passwordSchema = z
  .string()
  .min(8)
  .refine((value) => Buffer.byteLength(value, 'utf8') <= 72, 'Password must be at most 72 bytes for bcrypt.');
export const registerSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    email: z.email().transform((v) => v.toLowerCase()),
    password: passwordSchema
  })
  .strict();
export const loginSchema = z
  .object({
    email: z.email().transform((v) => v.toLowerCase()),
    password: z
      .string()
      .min(1)
      .refine(
        (value) => Buffer.byteLength(value, 'utf8') <= 72,
        'Password must be at most 72 bytes for bcrypt.'
      )
  })
  .strict();
export const resourceId = z.string().min(1).max(100);
export const priceSchema = z.number().finite().positive().max(1000000).multipleOf(0.01);
const orderAddress = {
  restaurantId: resourceId,
  deliveryLatitude: z.number().min(-85.05112878).max(85.05112878).optional(),
  deliveryLongitude: z.number().min(-180).max(180).optional()
};
const hasCoordinatePair = (value) => (value.deliveryLatitude == null) === (value.deliveryLongitude == null);
const coordinateMessage = { message: 'Delivery latitude and longitude must be provided together.' };
export const orderSchema = z
  .object({ ...orderAddress, total: priceSchema })
  .strict()
  .refine(hasCoordinatePair, coordinateMessage);
export const menuOrderSchema = z
  .object({
    ...orderAddress,
    items: z
      .array(z.object({ menuItemId: resourceId, quantity: z.number().int().min(1).max(50) }).strict())
      .min(1)
      .max(30)
  })
  .strict()
  .refine(hasCoordinatePair, coordinateMessage)
  .refine((value) => new Set(value.items.map((item) => item.menuItemId)).size === value.items.length, {
    message: 'Each menu item must appear once.'
  });
export const checkoutSchema = z.union([menuOrderSchema, orderSchema]);
export const preparationMinutesSchema = z.number().int().min(1).max(240);
export const statusSchema = z
  .object({
    status: z.enum(['ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED']),
    preparationMinutes: preparationMinutesSchema.optional()
  })
  .strict()
  .refine(
    (value) => value.preparationMinutes === undefined || value.status === 'ACCEPTED',
    'Preparation time can be set with acceptance.'
  );
export const locationSchema = z
  .object({
    latitude: z.number().finite().min(-85.05112878).max(85.05112878),
    longitude: z.number().finite().min(-180).max(180)
  })
  .strict();
export const availabilitySchema = z.object({ isAvailable: z.boolean() }).strict();
export const webhookSchema = z
  .object({
    id: z.string().min(1).max(200),
    type: z.string().min(1),
    data: z.object({ order_id: z.string().min(1), amount: z.number().finite().nonnegative() }).passthrough()
  })
  .passthrough();
