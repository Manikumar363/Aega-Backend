import express from 'express';
import {
  createSubscriber,
  getSubscribers,
  deleteSubscriber,
  broadcastNewsletter
} from '../controllers/subscriberController.js';
import { requireAuth, requireAdminRole } from '../middleware/auth.js';

const router = express.Router();

// Public subscription route
router.post('/', createSubscriber);

// Admin-only subscriber management routes
router.get('/admin', requireAuth, requireAdminRole, getSubscribers);
router.delete('/admin/:id', requireAuth, requireAdminRole, deleteSubscriber);
router.post('/admin/send', requireAuth, requireAdminRole, broadcastNewsletter);

export default router;
