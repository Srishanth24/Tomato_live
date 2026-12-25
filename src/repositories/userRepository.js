import { prisma } from '../config/prisma.js';
export const userRepository = {
  findByEmail: (email) => prisma.user.findUnique({ where: { email } }),
  create: (data) =>
    prisma.user.create({ data, select: { id: true, name: true, email: true, role: true, createdAt: true } })
};
