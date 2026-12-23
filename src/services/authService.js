import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { userRepository } from '../repositories/userRepository.js';
import { AppError } from '../errors/AppError.js';

export const authService = {
  createAccessToken(user) {
    return jwt.sign({ role: user.role }, env.JWT_SECRET, { algorithm: 'HS256', subject: user.id, expiresIn: env.JWT_EXPIRES_IN, issuer: 'tomato-live' });
  },
  async register({ name, email, password }) {
    if (await userRepository.findByEmail(email)) throw new AppError(409, 'EMAIL_EXISTS', 'An account with this email already exists.');
    const passwordHash = await bcrypt.hash(password, 12);
    return userRepository.create({ name, email, passwordHash, role: 'CUSTOMER' });
  },
  async login({ email, password }) {
    const user = await userRepository.findByEmail(email);
    if (!user || !(await bcrypt.compare(password, user.passwordHash))) throw new AppError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.');
    const accessToken = this.createAccessToken(user);
    return { accessToken, tokenType: 'Bearer', user: { id: user.id, name: user.name, email: user.email, role: user.role } };
  }
};
