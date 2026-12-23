import { authService } from '../services/authService.js';
import { registerSchema, loginSchema } from '../validators/schemas.js';
export const register = async (req, res) => res.status(201).json({ success: true, data: await authService.register(registerSchema.parse(req.body)) });
export const login = async (req, res) => res.json({ success: true, data: await authService.login(loginSchema.parse(req.body)) });
