import express from 'express';
import { requireAuth } from '../middleware/auth.js';
import {
  createCheckoutSession,
  getSubscriptionStatus,
  cancelSubscription,
  reactivateSubscription,
  subscriptionWebhookHandler,
  createRevolutCheckoutSession,
  verifyRevolutPayment,
  cancelRevolutSubscription,
  getPaymentHistory,
  revolutWebhookHandler
} from '../controllers/subscriptionController.js';

const router = express.Router();

// Revolut Merchant & Billing/Subscriptions API routes
router.post('/revolut/create-checkout-session', requireAuth, createRevolutCheckoutSession);
router.post('/revolut/verify-payment', requireAuth, verifyRevolutPayment);
router.post('/revolut/cancel-subscription', requireAuth, cancelRevolutSubscription);
router.post('/revolut/webhook', revolutWebhookHandler);

// Payment & invoice history
router.get('/payment-history', requireAuth, getPaymentHistory);

// Legacy / shared subscription routes (Flywire retained until Revolut is fully tested)
router.post('/create-checkout-session', requireAuth, createCheckoutSession);
router.get('/subscription-status', requireAuth, getSubscriptionStatus);
router.post('/cancel-subscription', requireAuth, cancelSubscription);
router.post('/reactivate-subscription', requireAuth, reactivateSubscription);
router.post('/webhook', express.raw({ type: 'application/json' }), subscriptionWebhookHandler);

export default router;
