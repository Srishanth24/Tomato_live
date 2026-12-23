import { z } from 'zod';
const passwordSchema = z.string().min(8).refine(value => Buffer.byteLength(value, 'utf8') <= 72, 'Password must be at most 72 bytes for bcrypt.');
export const registerSchema = z.object({ name: z.string().trim().min(1).max(120), email: z.email().transform(v => v.toLowerCase()), password: passwordSchema }).strict();
export const loginSchema = z.object({ email: z.email().transform(v => v.toLowerCase()), password: z.string().min(1).refine(value => Buffer.byteLength(value, 'utf8') <= 72, 'Password must be at most 72 bytes for bcrypt.') }).strict();
export const orderSchema = z.object({ restaurantId: z.string().min(1).max(100), total: z.number().finite().positive().max(1000000).multipleOf(0.01), deliveryLatitude: z.number().min(-85.05112878).max(85.05112878).optional(), deliveryLongitude: z.number().min(-180).max(180).optional() }).strict().refine(value => (value.deliveryLatitude == null) === (value.deliveryLongitude == null), { message: 'Delivery latitude and longitude must be provided together.' });
export const statusSchema = z.object({ status: z.enum(['ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED']) }).strict();
export const locationSchema = z.object({ latitude: z.number().finite().min(-85.05112878).max(85.05112878), longitude: z.number().finite().min(-180).max(180) }).strict();
export const availabilitySchema = z.object({ isAvailable: z.boolean() }).strict();
export const webhookSchema = z.object({ id: z.string().min(1).max(200), type: z.string().min(1), data: z.object({ order_id: z.string().min(1), amount: z.number().finite().nonnegative() }).passthrough() }).passthrough();
