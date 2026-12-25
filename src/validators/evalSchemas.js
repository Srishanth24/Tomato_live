import { z } from 'zod';
export const evalActorsSchema = z
  .object({
    riders: z.number().int().min(1).max(100),
    restaurants: z.number().int().min(1).max(10),
    customers: z.number().int().min(1).max(10),
    near: z
      .object({
        lat: z.number().finite().min(-85.05112878).max(85.05112878),
        lng: z.number().finite().min(-180).max(180)
      })
      .strict(),
    rider_capacity: z.number().int().min(1).max(10)
  })
  .strict();
