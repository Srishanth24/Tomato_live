import { authService } from '../services/authService.js';
import { registerSchema, loginSchema } from '../validators/schemas.js';
import { env } from '../config/env.js';
import { AppError } from '../errors/AppError.js';
import { sessionService } from '../services/sessionService.js';

const cookieName = 'tomato_refresh';
const cookieOptions = {
  httpOnly: true,
  sameSite: 'strict',
  secure: env.NODE_ENV === 'production',
  path: '/api/auth'
};
const storeCookie = (res, session) =>
  res.cookie(cookieName, session.token, { ...cookieOptions, expires: session.expiresAt });
const clearCookie = (res) => res.clearCookie(cookieName, cookieOptions);
function refreshCookie(req) {
  const values = (req.get('cookie') || '')
    .split(';')
    .map((value) => value.trim())
    .filter((value) => value.startsWith(cookieName + '='));
  return values.length === 1 ? values[0].slice(cookieName.length + 1) : undefined;
}

// Browser requests must pass same-origin policy or an explicitly allowed CORS preflight.
export function requireSessionHeader(req, res, next) {
  if (req.get('x-tomato-session') !== '1')
    return next(new AppError(403, 'SESSION_HEADER_REQUIRED', 'A session request header is required.'));
  next();
}
export const register = async (req, res) => {
  if (!env.ASSESSMENT_MODE) return signup(req, res);
  const user = await authService.register(registerSchema.parse(req.body));
  if (!user) throw new AppError(409, 'REGISTRATION_UNAVAILABLE', 'Could not register with these details.');
  res.status(201).json({ success: true, data: user });
};
export const signup = async (req, res) => {
  await authService.register(registerSchema.parse(req.body));
  res
    .set('Cache-Control', 'no-store')
    .status(202)
    .json({ success: true, data: { accepted: true } });
};
export const login = async (req, res) => {
  const login = await authService.login(loginSchema.parse(req.body));
  // Existing bearer-only clients do not create a refresh session unless they opt in.
  if (req.get('x-tomato-session') === '1') storeCookie(res, await sessionService.start(login.user.id));
  res.set('Cache-Control', 'no-store').json({ success: true, data: login });
};
export const refresh = async (req, res) => {
  try {
    const session = await sessionService.rotate(refreshCookie(req));
    storeCookie(res, session);
    res.set('Cache-Control', 'no-store').json({
      success: true,
      data: {
        user: session.user,
        accessToken: authService.createAccessToken(session.user),
        tokenType: 'Bearer'
      }
    });
  } catch (error) {
    if (error instanceof AppError && error.code === 'INVALID_SESSION') clearCookie(res);
    throw error;
  }
};
export const logout = async (req, res) => {
  await sessionService.logout(refreshCookie(req));
  clearCookie(res).sendStatus(204);
};
export const logoutAll = async (req, res) => {
  await sessionService.logoutAll(req.user.id);
  clearCookie(res).sendStatus(204);
};
