import mongoose from 'mongoose';

const revolutPlanSchema = new mongoose.Schema({
  planKey: { type: String, required: true, unique: true, index: true },
  name: { type: String, required: true },
  amountMinor: { type: Number, required: true },
  currency: { type: String, default: 'GBP' },
  cycleDuration: { type: String, default: 'P1Y' },
  revolutPlanId: { type: String, required: true },
  revolutPlanVariationId: { type: String, required: true },
  isSandbox: { type: Boolean, default: true },
  createdAt: { type: Date, default: Date.now }
});

export default mongoose.model('RevolutPlan', revolutPlanSchema);
