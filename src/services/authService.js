import bcrypt from 'bcrypt';
import { randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { Prisma } from '@prisma/client';
import { env } from '../config/env.js';
import { userRepository } from '../repositories/userRepository.js';
import { AppError } from '../errors/AppError.js';

const paddingHash = bcrypt.hash(randomBytes(32).toString('hex'), 12);

export const authService = {
  createAccessToken(user) {
    return jwt.sign({ role: user.role }, env.JWT_SECRET, {
      algorithm: 'HS256',
      subject: user.id,
      expiresIn: env.JWT_EXPIRES_IN,
      issuer: 'tomato-live'
    });
  },
  async register({ name, email, password }) {
    const passwordHash = await bcrypt.hash(password, 12);
    try {
      return await userRepository.create({ name, email, passwordHash, role: 'CUSTOMER' });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return null;
      throw error;
    }
  },
  async login({ email, password }) {
    const user = await userRepository.findByEmail(email);
    const valid = await bcrypt.compare(password, user?.passwordHash ?? (await paddingHash));
    if (!user || !valid) throw new AppError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.');
    const accessToken = this.createAccessToken(user);
    return {
      accessToken,
      tokenType: 'Bearer',
      user: { id: user.id, name: user.name, email: user.email, role: user.role }
    };
  }
};
