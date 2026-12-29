import { z } from 'zod';

// hwmnbn.me gets the same password and stops at 128.
const newPassword = z.string().min(8, 'Password must be at least 8 characters').max(128, 'Password must be no more than 128 characters');

export const passwordResetRequestSchema = z.object({
  email: z.string().email(),
});

export const passwordResetSchema = z.object({
  token: z.string().min(10),
  password: newPassword,
});

// Used from account settings. The handler insists on currentPassword; it is optional here
// so that leaving it out gets a sentence back rather than a validation error.
export const passwordChangeSchema = z.object({
  currentPassword: z.string().optional(),
  newPassword,
});
