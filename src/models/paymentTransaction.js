import mongoose from 'mongoose';

const paymentTransactionSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  subscriptionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Subscription', default: null },
  provider: {
    type: String,
    enum: ['revolut', 'flywire', 'stripe', 'mock'],
    default: 'revolut'
  },
  // Revolut / Provider identifiers
  revolutOrderId: { type: String, default: null, index: true },
  revolutSubscriptionId: { type: String, default: null, index: true },
  revolutCustomerId: { type: String, default: null },
  externalReference: { type: String, default: null, index: true },
  stripeSubscriptionId: { type: String, default: null },
  orderId: { type: String, default: null },

  // Plan snapshot at checkout time (used to activate membership ONLY after verification)
  planName: { type: String, enum: ['Elements', 'Pro', 'Customised'], required: true },
  category: { type: String, enum: ['agent', 'educator'], default: 'agent' },
  educatorType: {
    type: String,
    enum: ['single_hei', 'pathway_college', 'branch_campus', 'multi_campus', null],
    default: null
  },
  pricingModel: { type: String, enum: ['overview', 'detailed', null], default: 'overview' },
  officesCount: { type: Number, default: 1 },
  agentsCount: { type: Number, default: null },
  tier: { type: String, default: null },
  businessModel: { type: String, default: null },
  isStartup: { type: Boolean, default: false },
  hasIcefDiscount: { type: Boolean, default: false },

  amountPaidGbp: { type: Number, required: true },
  amountMinor: { type: Number, default: 0 },
  currency: { type: String, default: 'GBP' },
  billingCycle: { type: String, default: 'yearly' },

  status: {
    type: String,
    enum: ['pending', 'completed', 'paid', 'authorised', 'failed', 'declined', 'cancelled', 'canceled'],
    default: 'pending'
  },
  paymentMethodType: { type: String, default: null },
  failureReason: { type: String, default: null },
  paidAt: { type: Date, default: null },
  rawEvent: { type: mongoose.Schema.Types.Mixed, default: null },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now }
});

export default mongoose.model('PaymentTransaction', paymentTransactionSchema);
