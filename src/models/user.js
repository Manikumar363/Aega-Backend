import mongoose from 'mongoose';
import bcrypt from 'bcrypt';


const userSchema = new mongoose.Schema({
  firstName: { type: String, trim: true },
  lastName: { type: String, trim: true },
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true },
  password: { type: String, required: true },
  role: { type: String, enum: ['admin', 'sponsor', 'agent', 'counsellor', 'university'], required: true },
  businessType: { type: String, enum: ['b2b', 'b2c', null], default: null },
  profileImage: { type: String, default: null },
  phone: { type: String, default: null, trim: true },
  dateOfBirth: { type: String, default: null, trim: true },
  companyName: { type: String, default: null, trim: true },
  buildingNumber: { type: String, default: null, trim: true },
  city: { type: String, default: null, trim: true },
  postCode: { type: String, default: null, trim: true },
  state: { type: String, default: null, trim: true },
  streetAddress: { type: String, default: null, trim: true },
  streetName: { type: String, default: null, trim: true },
  companyDocument1: { type: String, default: null, trim: true },
  companyDocument2: { type: String, default: null, trim: true },
  authorization: { type: Object, default: () => ({}) },
  documents: [
    {
      label: { type: String, required: true },
      originalName: { type: String },
      mimeType: { type: String },
      size: { type: Number },
      path: { type: String, required: true },
      uploadedAt: { type: Date, default: Date.now }
    }
  ],
  resetOtp: { type: String, default: null },
  resetOtpExpiry: { type: Date, default: null },
  hasActiveSubscription: { type: Boolean, default: false },
  subscription: { type: mongoose.Schema.Types.ObjectId, ref: 'Subscription', default: null },
  createdAt: { type: Date, default: Date.now }
});

userSchema.pre('save', async function (next) {
  if (!this.isModified('password')) return next();
  this.password = await bcrypt.hash(this.password, 10);
  next();
});

export default mongoose.model('User', userSchema);
