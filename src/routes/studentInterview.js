import express from 'express';
import multer from 'multer';
import { requireAuth, requireAgentRole } from '../middleware/auth.js';
import {
  acceptPortalInterview,
  agentRescheduleInterview,
  appendPortalTranscriptTurn,
  cancelInterviewInvitation,
  completePortalInterview,
  createAndSendInvitation,
  createPortalRealtimeSession,
  deleteInterview,
  getInterviewById,
  getPortalInterview,
  getStudentInterviews,
  listAgentInterviews,
  markPortalSessionInterrupted,
  openaiWebhookHandler,
  regenerateInterviewReport,
  resendInterviewInvitation,
  savePortalDeviceCheck,
  studentReschedulePortalInterview,
  submitPortalDetailsAndConsent,
  testPortalMicrophone,
  uploadPortalRecording
} from '../controllers/studentInterviewController.js';

const router = express.Router();

const mediaUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const mime = String(file.mimetype || '').toLowerCase();
    if (mime.startsWith('audio/') || mime.startsWith('video/') || mime === 'application/octet-stream') {
      return cb(null, true);
    }
    return cb(new Error('Only audio or video media files are allowed.'));
  }
});

const handleMediaMulter = (req, res, next) => {
  mediaUpload.single('file')(req, res, (err) => {
    if (err) {
      return res.status(400).json({ error: err.message || 'Media upload failed.' });
    }
    return next();
  });
};

// OpenAI Webhook (Standard Webhooks signature verification)
router.post('/webhooks/openai', openaiWebhookHandler);

// Public Token-Authenticated Student Interview Portal routes
router.get('/portal/:token', getPortalInterview);
router.post('/portal/:token/accept', acceptPortalInterview);
router.post('/portal/:token/reschedule', studentReschedulePortalInterview);
router.post('/portal/:token/details-consent', submitPortalDetailsAndConsent);
router.post('/portal/:token/device-check', savePortalDeviceCheck);
router.post('/portal/:token/test-mic', handleMediaMulter, testPortalMicrophone);
router.post('/portal/:token/session', createPortalRealtimeSession);
router.post('/portal/:token/transcript', appendPortalTranscriptTurn);
router.post('/portal/:token/recording', handleMediaMulter, uploadPortalRecording);
router.post('/portal/:token/interrupt', markPortalSessionInterrupted);
router.post('/portal/:token/complete', completePortalInterview);

// Agent-Protected Student Interview Management routes
router.get('/', requireAuth, requireAgentRole, listAgentInterviews);
router.post('/', requireAuth, requireAgentRole, createAndSendInvitation);
router.get('/student/:studentId', requireAuth, requireAgentRole, getStudentInterviews);
router.get('/:interviewId', requireAuth, requireAgentRole, getInterviewById);
router.put('/:interviewId/reschedule', requireAuth, requireAgentRole, agentRescheduleInterview);
router.post('/:interviewId/resend', requireAuth, requireAgentRole, resendInterviewInvitation);
router.post('/:interviewId/cancel', requireAuth, requireAgentRole, cancelInterviewInvitation);
router.post('/:interviewId/regenerate-report', requireAuth, requireAgentRole, regenerateInterviewReport);
router.delete('/:interviewId', requireAuth, requireAgentRole, deleteInterview);

export default router;
