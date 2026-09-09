import mongoose from 'mongoose';

const PageStatusSchema = new mongoose.Schema({
  pageId: { type: String, required: true, unique: true },
  name: { type: String, required: true },
  description: { type: String, default: '' },
  isActive: { type: Boolean, default: true },
  updatedAt: { type: Date, default: Date.now }
}, { timestamps: true });

export default mongoose.model('PageStatus', PageStatusSchema);
