const COMMON_FAKE_PASSWORDS = new Set([
  'password',
  'password1',
  'password123',
  'password@123',
  'pass@123',
  'p@ssword',
  'p@ssw0rd',
  'p@ssword123',
  '12345678',
  '123456789',
  '1234567890',
  '12345678@a',
  'qwerty',
  'qwerty123',
  'qwerty@123',
  'admin123',
  'admin@123',
  'welcome123',
  'welcome@123',
  'test@123',
  'test1234',
  'abc@1234',
  'abcd@1234',
  'letmein',
  'iloveyou',
  'studara',
  'studara@123',
  'india@123',
]);

const FAKE_PHONE_PATTERNS = new Set([
  '6666666666',
  '7777777777',
  '8888888888',
  '9999999999',
  '6789012345',
  '7890123456',
  '8901234567',
  '9876543210',
]);

/**
 * Validates and normalizes Indian mobile numbers only.
 * Accepts: 9876543210, +919876543210, 919876543210, 09876543210 (spaces/dashes allowed).
 * Returns normalized "+91XXXXXXXXXX" or null if invalid/fake.
 */
export const normalizeIndianPhone = (input: unknown): string | null => {
  if (typeof input !== 'string') return null;
  const cleaned = input.replace(/[\s\-()]/g, '');

  // Extract 10-digit Indian mobile number starting with 6, 7, 8, or 9
  const match = cleaned.match(/^(?:\+91|91|0)?([6-9]\d{9})$/);
  if (!match) return null;

  const digits = match[1];

  // Reject obviously fake repeated/sequential numbers
  if (/^(\d)\1{9}$/.test(digits) || FAKE_PHONE_PATTERNS.has(digits)) {
    return null;
  }

  return `+91${digits}`;
};

export interface PasswordValidationResult {
  valid: boolean;
  error?: string;
}

/**
 * Rejects weak, trivial, repeated, common/fake, or identity-derived passwords.
 */
export const validateStrongPassword = (
  password: unknown,
  context?: { name?: string; email?: string }
): PasswordValidationResult => {
  if (typeof password !== 'string') {
    return { valid: false, error: 'Password must be a valid string.' };
  }

  if (password.length < 6) {
    return { valid: false, error: 'Password must be at least 6 characters long.' };
  }

  if (password.length > 128) {
    return { valid: false, error: 'Password must be 128 characters or fewer.' };
  }

  if (!/[a-z]/.test(password)) {
    return { valid: false, error: 'Password must include at least one lowercase letter (a-z).' };
  }

  if (!/[0-9]/.test(password)) {
    return { valid: false, error: 'Password must include at least one number (0-9).' };
  }

  if (!/[^A-Za-z0-9]/.test(password)) {
    return { valid: false, error: 'Password must include at least one special character (e.g. @, #, !, $).' };
  }

  if (/(.)\1{3,}/.test(password)) {
    return { valid: false, error: 'Password cannot contain 4 or more identical characters in a row.' };
  }

  const lower = password.toLowerCase();
  if (COMMON_FAKE_PASSWORDS.has(lower)) {
    return { valid: false, error: 'This password is too common or easy to guess. Please choose a stronger one.' };
  }

  // Reject trivial keyboard/numeric sequences
  const sequences = ['0123', '1234', '2345', '3456', '4567', '5678', '6789', '9876', '8765', '7654', 'abcd', 'qwer', 'asdf'];
  if (sequences.some((seq) => lower.includes(seq))) {
    return { valid: false, error: 'Password cannot contain obvious sequential patterns (e.g. 1234, abcd, qwer).' };
  }

  if (context?.email) {
    const emailPrefix = context.email.toLowerCase().trim().split('@')[0];
    if (emailPrefix && emailPrefix.length >= 3 && lower.includes(emailPrefix)) {
      return { valid: false, error: 'Password cannot contain your email name.' };
    }
  }

  if (context?.name) {
    const nameParts = context.name.toLowerCase().trim().split(/\s+/).filter((p) => p.length >= 3);
    if (nameParts.some((part) => lower.includes(part))) {
      return { valid: false, error: 'Password cannot contain your name.' };
    }
  }

  return { valid: true };
};
