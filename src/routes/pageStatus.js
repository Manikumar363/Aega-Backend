import express from 'express';
import {
  getPageStatuses,
  updatePageStatus,
  getSinglePageStatus
} from '../controllers/pageStatusController.js';
import { requireAuth, requireAdminRole } from '../middleware/auth.js';

const router = express.Router();

// GET is public for website and admin
router.get('/', getPageStatuses);
router.get('/:pageId', getSinglePageStatus);

// PUT is admin only to toggle status
router.put('/:pageId', requireAuth, requireAdminRole, updatePageStatus);

export default router;
