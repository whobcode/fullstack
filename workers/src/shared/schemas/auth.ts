import { z } from 'zod';

export const registerSchema = z.object({
  // Stored lowercase, so one address can't hold two accounts.
  email: z.string().trim().toLowerCase().email({ message: 'Invalid email address' }),
  username: z
    .string()
    .trim()
    .min(3, { message: 'Username must be at least 3 characters long' })
    // hwmnbn.me's limit. The account is opened there, under this name.
    .max(15, { message: 'Username must be no more than 15 characters long' })
    .regex(/^[a-zA-Z0-9_]+$/, {
      message: 'Username can only contain letters, numbers, and underscores',
    }),
  password: z
    .string()
    .min(8, { message: 'Password must be at least 8 characters long' })
    // hwmnbn.me takes the same password and stops at 128.
    .max(128, { message: 'Password must be no more than 128 characters long' }),
});

// The `email` field carries an email address, a phone number or a username; the
// handler decides which. It keeps its original name so that existing clients
// posting `{ email, password }` keep working.
export const loginSchema = z.object({
  email: z
    .string()
    .trim()
    .min(3, { message: 'Enter your email address or username' }),
  password: z.string().min(1, { message: 'Password is required' }),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
