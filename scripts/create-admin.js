import bcrypt from 'bcrypt';
import { registerSchema } from '../src/validators/schemas.js';
import { prisma } from '../src/config/prisma.js';

try {
  const email = process.argv[2];
  if (!email || process.stdin.isTTY) throw new Error('Pass an email and supply the new password through protected stdin.');
  const bytes = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 74) throw new Error('Password exceeds bcrypt input limit.');
    bytes.push(chunk);
  }
  const password = Buffer.concat(bytes).toString('utf8').replace(/\r?\n$/, '');
  const parsed = registerSchema.safeParse({ name: 'Administrator', email, password });
  if (!parsed.success || Buffer.byteLength(password) < 16) throw new Error('Use a valid email and a private password of 16 to 72 bytes.');
  const admin = await prisma.user.create({
    data: { email: parsed.data.email, name: parsed.data.name, passwordHash: await bcrypt.hash(password, 12), role: 'ADMIN' },
    select: { id: true, role: true }
  });
  console.log(JSON.stringify(admin));
} catch (error) {
  console.error(error.code === 'P2002' ? 'An account with this email already exists. No account was promoted.' :
    error.name === 'Error' ? error.message : 'Could not create the admin account.');
  process.exitCode = 1;
} finally { await prisma.$disconnect(); }
