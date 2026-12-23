import { supportService } from '../services/supportService.js';
import { supportQuestionSchema } from '../validators/supportSchemas.js';

export const askSupport = async (req, res) => {
  const { question } = supportQuestionSchema.parse(req.body);
  res.json({ success: true, data: await supportService.ask(req.user.id, question) });
};
