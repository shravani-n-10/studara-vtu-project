import { Response } from 'express';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { OAuth2Client } from 'google-auth-library';
import User from '../models/User';
import PasswordResetToken from '../models/PasswordResetToken';
import { AuthRequest } from '../middleware/auth';
import { sendPasswordResetEmail } from '../utils/mailer';
import { normalizeIndianPhone, validateStrongPassword } from '../utils/validation';

const googleClient = new OAuth2Client();

// In-memory fallback store when MongoDB is offline
interface InMemoryUser {
  id: string;
  name: string;
  email: string;
  phone?: string;
  school?: string;
  passwordHash?: string;
  googleId?: string;
  authProvider: 'local' | 'google';
  avatar?: string;
}

interface InMemoryResetToken {
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  used: boolean;
}

const memoryUsers: Map<string, InMemoryUser> = new Map();
const memoryResetTokens: Map<string, InMemoryResetToken> = new Map();
const RESET_TOKEN_TTL_MS = 15 * 60 * 1000; // 15 minutes

const hashToken = (rawToken: string): string =>
  crypto.createHash('sha256').update(rawToken).digest('hex');

const getFrontendBaseUrl = (): string => {
  const configured = process.env.FRONTEND_URL || process.env.RENDER_EXTERNAL_URL || 'http://localhost:5173';
  return configured.replace(/\/+$/, '');
};

const formatUser = (u: {
  id?: unknown;
  _id?: unknown;
  name: string;
  email: string;
  phone?: string;
  school?: string;
  avatar?: string;
  authProvider?: 'local' | 'google';
}) => ({
  id: u.id ?? u._id,
  name: u.name,
  email: u.email,
  phone: u.phone,
  school: u.school,
  avatar: u.avatar,
  authProvider: u.authProvider || 'local',
});

// Helper — set the HTTP-only cookie
const setAuthCookie = (res: Response, userId: string) => {
  const token = jwt.sign({ userId }, process.env.JWT_SECRET || 'fallback_secret', { expiresIn: '7d' });

  res.cookie('studara_token', token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
};

// Check if MongoDB is connected
const isMongoConnected = (): boolean => mongoose.connection.readyState === 1;

// ─── POST /api/auth/register ──────────────────────────────────
export const register = async (req: AuthRequest, res: Response): Promise<void> => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const email = typeof req.body?.email === 'string' ? req.body.email.toLowerCase().trim() : '';
  const school = typeof req.body?.school === 'string' ? req.body.school.trim() : undefined;
  const rawPhone = req.body?.phone;
  const password = req.body?.password;

  if (!name || !email || !password) {
    res.status(400).json({ error: 'Name, email and password are required.' });
    return;
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    res.status(400).json({ error: 'Please enter a valid email address.' });
    return;
  }

  let normalizedPhone: string | undefined;
  if (rawPhone !== undefined && rawPhone !== null && String(rawPhone).trim() !== '') {
    const parsed = normalizeIndianPhone(String(rawPhone));
    if (!parsed) {
      res.status(400).json({ error: 'Please enter a valid 10-digit Indian mobile number (starting with 6, 7, 8, or 9).' });
      return;
    }
    normalizedPhone = parsed;
  }

  const passwordCheck = validateStrongPassword(password, { name, email });
  if (!passwordCheck.valid) {
    res.status(400).json({ error: passwordCheck.error });
    return;
  }

  try {
    if (isMongoConnected()) {
      const existing = await User.findOne({ email });
      if (existing) {
        res.status(409).json({ error: 'An account with this email already exists.' });
        return;
      }

      const passwordHash = await bcrypt.hash(password, 10);
      const user = await User.create({
        name,
        email,
        phone: normalizedPhone,
        school,
        passwordHash,
        authProvider: 'local',
      });

      setAuthCookie(res, user._id.toString());
      res.status(201).json({ user: formatUser(user) });
    } else {
      // In-memory fallback
      if (Array.from(memoryUsers.values()).some((u) => u.email === email)) {
        res.status(409).json({ error: 'An account with this email already exists.' });
        return;
      }

      const passwordHash = await bcrypt.hash(password, 10);
      const id = 'mem_' + Date.now() + '_' + Math.random().toString(36).slice(2, 11);
      const newUser: InMemoryUser = {
        id,
        name,
        email,
        phone: normalizedPhone,
        school,
        passwordHash,
        authProvider: 'local',
      };
      memoryUsers.set(id, newUser);

      setAuthCookie(res, id);
      res.status(201).json({ user: formatUser(newUser) });
    }
  } catch (err) {
    console.error('Register error:', err);
    res.status(500).json({ error: 'Server error during registration.' });
  }
};

// ─── POST /api/auth/login ─────────────────────────────────────
export const login = async (req: AuthRequest, res: Response): Promise<void> => {
  const email = typeof req.body?.email === 'string' ? req.body.email.toLowerCase().trim() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';

  if (!email || !password) {
    res.status(400).json({ error: 'Email and password are required.' });
    return;
  }

  try {
    if (isMongoConnected()) {
      const user = await User.findOne({ email });
      if (!user) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }

      if (!user.passwordHash) {
        res.status(400).json({ error: 'This account uses Google Sign-In. Please click "Continue with Google".' });
        return;
      }

      const isMatch = await bcrypt.compare(password, user.passwordHash);
      if (!isMatch) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }

      setAuthCookie(res, user._id.toString());
      res.json({ user: formatUser(user) });
    } else {
      // In-memory fallback
      const user = Array.from(memoryUsers.values()).find((u) => u.email === email);
      if (!user) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }

      if (!user.passwordHash) {
        res.status(400).json({ error: 'This account uses Google Sign-In. Please click "Continue with Google".' });
        return;
      }

      const isMatch = await bcrypt.compare(password, user.passwordHash);
      if (!isMatch) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }

      setAuthCookie(res, user.id);
      res.json({ user: formatUser(user) });
    }
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Server error during login.' });
  }
};

// ─── POST /api/auth/google ────────────────────────────────────
export const googleAuth = async (req: AuthRequest, res: Response): Promise<void> => {
  const credential = typeof req.body?.credential === 'string' ? req.body.credential.trim() : '';
  const clientId = process.env.GOOGLE_CLIENT_ID;

  if (!clientId) {
    res.status(503).json({
      error: 'Google Sign-In is not configured on the server yet. Add GOOGLE_CLIENT_ID to backend/.env.',
    });
    return;
  }

  if (!credential) {
    res.status(400).json({ error: 'Missing Google credential token.' });
    return;
  }

  try {
    const ticket = await googleClient.verifyIdToken({
      idToken: credential,
      audience: clientId,
    });
    const payload = ticket.getPayload();

    if (!payload || !payload.email || !payload.sub) {
      res.status(401).json({ error: 'Invalid Google account token.' });
      return;
    }

    if (!payload.email_verified) {
      res.status(403).json({ error: 'Your Google email address is not verified.' });
      return;
    }

    const email = payload.email.toLowerCase().trim();
    const googleId = payload.sub;
    const name = (payload.name || email.split('@')[0]).trim();
    const avatar = payload.picture;

    if (isMongoConnected()) {
      let user = await User.findOne({ $or: [{ googleId }, { email }] });
      if (!user) {
        user = await User.create({
          name,
          email,
          googleId,
          authProvider: 'google',
          avatar,
        });
      } else {
        let changed = false;
        if (!user.googleId) {
          user.googleId = googleId;
          changed = true;
        }
        if (avatar && !user.avatar) {
          user.avatar = avatar;
          changed = true;
        }
        if (changed) await user.save();
      }

      setAuthCookie(res, user._id.toString());
      res.json({ user: formatUser(user) });
    } else {
      let user = Array.from(memoryUsers.values()).find((u) => u.googleId === googleId || u.email === email);
      if (!user) {
        const id = 'mem_' + Date.now() + '_' + Math.random().toString(36).slice(2, 11);
        user = {
          id,
          name,
          email,
          googleId,
          authProvider: 'google',
          avatar,
        };
        memoryUsers.set(id, user);
      } else {
        if (!user.googleId) user.googleId = googleId;
        if (avatar && !user.avatar) user.avatar = avatar;
      }

      setAuthCookie(res, user.id);
      res.json({ user: formatUser(user) });
    }
  } catch (err) {
    console.error('Google auth error:', err);
    res.status(401).json({ error: 'Google Sign-In verification failed. Please try again.' });
  }
};

// ─── POST /api/auth/logout ────────────────────────────────────
export const logout = (_req: AuthRequest, res: Response): void => {
  res.clearCookie('studara_token', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
  });
  res.json({ message: 'Logged out successfully.' });
};

// ─── GET /api/auth/profile ────────────────────────────────────
export const getProfile = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    if (isMongoConnected()) {
      const user = await User.findById(req.userId).select('-passwordHash');
      if (!user) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }
      res.json({ user });
    } else {
      const user = memoryUsers.get(req.userId || '');
      if (!user) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }
      const { passwordHash, ...userClean } = user;
      res.json({ user: userClean });
    }
  } catch (err) {
    res.status(500).json({ error: 'Server error fetching profile.' });
  }
};

// ─── PUT /api/auth/profile ────────────────────────────────────
export const updateProfile = async (req: AuthRequest, res: Response): Promise<void> => {
  const { name } = req.body;
  if (!name) {
    res.status(400).json({ error: 'Name is required.' });
    return;
  }

  try {
    if (isMongoConnected()) {
      const user = await User.findByIdAndUpdate(
        req.userId,
        { name },
        { new: true, select: '-passwordHash' }
      );
      if (!user) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }
      res.json({ user });
    } else {
      const user = memoryUsers.get(req.userId || '');
      if (!user) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }
      user.name = name;
      const { passwordHash, ...userClean } = user;
      res.json({ user: userClean });
    }
  } catch (err) {
    res.status(500).json({ error: 'Server error updating profile.' });
  }
};

// ─── POST /api/auth/forgot-password ───────────────────────────
export const forgotPassword = async (req: AuthRequest, res: Response): Promise<void> => {
  const email = typeof req.body?.email === 'string' ? req.body.email.toLowerCase().trim() : '';

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    res.status(400).json({ error: 'Please enter a valid email address.' });
    return;
  }

  const genericMessage = 'If an account with that email exists, a password reset link has been sent.';

  try {
    let userId: string | null = null;
    let userName = 'Student';

    if (isMongoConnected()) {
      const user = await User.findOne({ email }).select('_id name');
      if (user) {
        userId = user._id.toString();
        userName = user.name;
      }
    } else {
      const user = Array.from(memoryUsers.values()).find((u) => u.email === email);
      if (user) {
        userId = user.id;
        userName = user.name;
      }
    }

    if (!userId) {
      // Anti-enumeration: return the same success response for unknown emails
      res.json({ message: genericMessage });
      return;
    }

    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + RESET_TOKEN_TTL_MS);

    if (isMongoConnected()) {
      // Invalidate any previous unused tokens for this user
      await PasswordResetToken.deleteMany({ userId });
      await PasswordResetToken.create({ userId, tokenHash, expiresAt, used: false });
    } else {
      for (const [key, entry] of memoryResetTokens.entries()) {
        if (entry.userId === userId) memoryResetTokens.delete(key);
      }
      memoryResetTokens.set(tokenHash, { userId, tokenHash, expiresAt, used: false });
    }

    const resetUrl = `${getFrontendBaseUrl()}/?resetToken=${rawToken}`;
    const mailResult = await sendPasswordResetEmail(email, userName, resetUrl);

    if (mailResult.devResetUrl && process.env.NODE_ENV !== 'production') {
      res.json({
        message: genericMessage,
        devResetUrl: mailResult.devResetUrl,
      });
      return;
    }

    res.json({ message: genericMessage });
  } catch (err) {
    console.error('Forgot password error:', err);
    res.status(500).json({ error: 'Unable to process password reset request right now.' });
  }
};

// ─── POST /api/auth/reset-password ────────────────────────────
export const resetPassword = async (req: AuthRequest, res: Response): Promise<void> => {
  const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';

  if (!token) {
    res.status(400).json({ error: 'Reset token is missing or invalid.' });
    return;
  }

  const tokenHash = hashToken(token);
  const now = new Date();

  try {
    if (isMongoConnected()) {
      const record = await PasswordResetToken.findOne({
        tokenHash,
        used: false,
        expiresAt: { $gt: now },
      });

      if (!record) {
        res.status(400).json({ error: 'This reset link is invalid or has expired. Please request a new one.' });
        return;
      }

      const existingUser = await User.findById(record.userId).select('name email');
      if (!existingUser) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }

      const passwordCheck = validateStrongPassword(password, {
        name: existingUser.name,
        email: existingUser.email,
      });
      if (!passwordCheck.valid) {
        res.status(400).json({ error: passwordCheck.error });
        return;
      }

      const passwordHash = await bcrypt.hash(password, 10);
      await User.findByIdAndUpdate(record.userId, { passwordHash });

      record.used = true;
      await record.save();
    } else {
      const record = memoryResetTokens.get(tokenHash);
      if (!record || record.used || record.expiresAt <= now) {
        res.status(400).json({ error: 'This reset link is invalid or has expired. Please request a new one.' });
        return;
      }

      const user = memoryUsers.get(record.userId);
      if (!user) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }

      const passwordCheck = validateStrongPassword(password, {
        name: user.name,
        email: user.email,
      });
      if (!passwordCheck.valid) {
        res.status(400).json({ error: passwordCheck.error });
        return;
      }

      user.passwordHash = await bcrypt.hash(password, 10);
      record.used = true;
    }

    // Clear any existing session cookie so user signs in with the new password
    res.clearCookie('studara_token', {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
    });

    res.json({ message: 'Password reset successfully. Please log in with your new password.' });
  } catch (err) {
    console.error('Reset password error:', err);
    res.status(500).json({ error: 'Unable to reset password right now.' });
  }
};

