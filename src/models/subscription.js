import mongoose from 'mongoose';

const subscriptionSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  planName: { type: String, enum: ['Elements', 'Pro', 'Customised'], required: true },
  category: { type: String, enum: ['agent', 'educator'], default: 'agent' },
  educatorType: { type: String, enum: ['single_hei', 'pathway_college', 'branch_campus', 'multi_campus', null], default: null },
  officesCount: { type: Number, default: 1 },
  agentsCount: { type: Number, default: null },
  tier: { type: String, default: null },
  businessModel: { type: String, default: null },
  pricingModel: { type: String, enum: ['overview', 'detailed', null], default: 'overview' },
  isStartup: { type: Boolean, default: false },
  hasIcefDiscount: { type: Boolean, default: false },
  amountPaidGbp: { type: Number, required: true },
  amountMinor: { type: Number, default: 0 },
  currency: { type: String, default: 'GBP' },
  billingCycle: { type: String, default: 'yearly' },

  // Provider-independent fields
  paymentProvider: { type: String, enum: ['revolut', 'flywire', 'stripe', 'mock'], default: 'revolut' },
  provider: { type: String, enum: ['revolut', 'flywire', 'stripe', 'mock'], default: 'revolut' },
  providerCustomerId: { type: String, default: null },
  providerSubscriptionId: { type: String, default: null },
  providerPaymentId: { type: String, default: null },
  gracePeriodEndsAt: { type: Date, default: null },

  // Revolut Merchant & Billing/Subscriptions API fields
  revolutCustomerId: { type: String, default: null },
  revolutPlanId: { type: String, default: null },
  revolutPlanVariationId: { type: String, default: null },
  revolutSubscriptionId: { type: String, default: null, index: true },
  revolutSetupOrderId: { type: String, default: null },
  revolutOrderId: { type: String, default: null },
  revolutExternalReference: { type: String, default: null, index: true },
  nextBillingDate: { type: Date, default: null },
  canceledAt: { type: Date, default: null },

  // Legacy fields retained for backwards compatibility
  stripeCustomerId: { type: String, default: null },
  stripeSubscriptionId: { type: String, default: null },
  stripePriceId: { type: String, default: null },

  status: {
    type: String,
    enum: ['active', 'pending', 'overdue', 'canceled', 'cancelled', 'finished', 'past_due', 'unpaid', 'none'],
    default: 'none'
  },
  currentPeriodStart: { type: Date, default: null },
  currentPeriodEnd: { type: Date, default: null },
  cancelAtPeriodEnd: { type: Boolean, default: false },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now }
});

export default mongoose.model('Subscription', subscriptionSchema);
