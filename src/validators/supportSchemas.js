import { z } from 'zod';
export const supportQuestionSchema = z.object({ question: z.string().trim().min(3).max(2000) }).strict();
