import { Router } from 'express';
import {
  register,
  login,
  googleAuth,
  logout,
  getProfile,
  updateProfile,
  forgotPassword,
  resetPassword,
} from '../controllers/authController';
import protect from '../middleware/auth';

const router = Router();

router.post('/register', register);
router.post('/login', login);
router.post('/google', googleAuth);
router.post('/logout', logout);
router.post('/forgot-password', forgotPassword);
router.post('/reset-password', resetPassword);
router.get('/profile', protect, getProfile);
router.put('/profile', protect, updateProfile);

export default router;
