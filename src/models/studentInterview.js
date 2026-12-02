import mongoose from 'mongoose';

export const INTERVIEW_STATUSES = [
  'Sent',
  'Scheduled',
  'Rescheduled',
  'In Progress',
  'Completed',
  'Cancelled',
  'Expired'
];

export const ACTIVE_INTERVIEW_STATUSES = [
  'Sent',
  'Scheduled',
  'Rescheduled',
  'In Progress'
];

export const DEFAULT_INTERVIEW_QUESTIONS = [
  'Please introduce yourself, your academic background, and what motivated you to choose your preferred study destination.',
  'Which university and specific course have you applied for, and why does this programme align with your career goals?',
  'How do you plan to fund your tuition fees and living expenses throughout your studies?',
  'What do you know about the visa compliance responsibilities and academic expectations in your destination country?',
  'What are your long-term career plans after completing this degree?'
];

export const DEFAULT_INTERVIEW_INSTRUCTIONS = [
  {
    title: 'Instruction 1',
    description:
      'Ensure you are in a quiet, well-lit room with a stable internet connection, working camera, and clear microphone.'
  },
  {
    title: 'Instruction 2',
    description:
      'Listen carefully to each question from the AEGA AI Interviewer and answer clearly, honestly, and in your own words.'
  },
  {
    title: 'Instruction 3',
    description:
      'Do not refresh or close the browser tab during the live interview. Your responses are transcribed and evaluated for your Pre-CAS / admissions readiness report.'
  }
];

const historyEntrySchema = new mongoose.Schema(
  {
    action: {
      type: String,
      enum: [
        'sent',
        'scheduled',
        'rescheduled',
        'resent',
        'cancelled',
        'accepted',
        'started',
        'completed',
        'expired',
        'interrupted',
        'report_generated',
        'report_failed'
      ],
      required: true
    },
    previousStatus: { type: String, default: null },
    newStatus: { type: String, default: null },
    previousScheduledAt: { type: Date, default: null },
    newScheduledAt: { type: Date, default: null },
    timezone: { type: String, default: null },
    reason: { type: String, default: null },
    actorType: { type: String, enum: ['agent', 'student', 'system'], default: 'system' },
    actorId: { type: String, default: null },
    timestamp: { type: Date, default: Date.now }
  },
  { _id: false }
);

const transcriptEntrySchema = new mongoose.Schema(
  {
    speaker: { type: String, enum: ['student', 'agent'], required: true },
    text: { type: String, required: true, trim: true },
    itemId: { type: String, default: null },
    timestamp: { type: Date, default: Date.now }
  },
  { _id: false }
);

const questionEvaluationSchema = new mongoose.Schema(
  {
    question: { type: String, required: true },
    answerSummary: { type: String, required: true },
    score: { type: Number, min: 0, max: 100, required: true },
    feedback: { type: String, required: true }
  },
  { _id: false }
);

const studentInterviewSchema = new mongoose.Schema({
  studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', required: true, index: true },
  agentId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },

  // Secure token validation (raw token is only emailed; SHA-256 hash stored in DB)
  tokenHash: { type: String, required: true, unique: true, index: true },
  interviewCode: { type: String, default: null, index: true },
  invitationTitle: { type: String, default: 'Pre-CAS AI Readiness Interview' },
  platform: { type: String, default: 'AEGA AI Voice Interview', trim: true },
  studentEmailSnapshot: { type: String, required: true, trim: true },

  status: {
    type: String,
    enum: INTERVIEW_STATUSES,
    default: 'Sent',
    index: true
  },

  scheduledAt: { type: Date, default: null },
  timezone: { type: String, default: 'Europe/London' },
  durationMinutes: { type: Number, default: 15, min: 3, max: 60 },
  expiryHours: { type: Number, default: 72 },
  expiresAt: { type: Date, required: true, index: true },

  questions: {
    type: [String],
    default: () => [...DEFAULT_INTERVIEW_QUESTIONS]
  },
  instructions: {
    type: [
      {
        title: { type: String, required: true },
        description: { type: String, required: true }
      }
    ],
    default: () => DEFAULT_INTERVIEW_INSTRUCTIONS.map((item) => ({ ...item }))
  },

  studentDetails: {
    fullName: { type: String, default: null, trim: true },
    email: { type: String, default: null, trim: true },
    phone: { type: String, default: null, trim: true },
    submittedAt: { type: Date, default: null }
  },

  consent: {
    accepted: { type: Boolean, default: false },
    recordingConsent: { type: Boolean, default: false },
    aiProcessingConsent: { type: Boolean, default: false },
    acceptedAt: { type: Date, default: null },
    ipAddress: { type: String, default: null },
    userAgent: { type: String, default: null }
  },

  deviceChecks: {
    webcamGranted: { type: Boolean, default: false },
    microphoneGranted: { type: Boolean, default: false },
    micTested: { type: Boolean, default: false },
    demoTranscript: { type: String, default: null },
    checkedAt: { type: Date, default: null }
  },

  realtimeSession: {
    sessionId: { type: String, default: null },
    model: { type: String, default: null },
    voice: { type: String, default: null },
    startedAt: { type: Date, default: null },
    lastHeartbeatAt: { type: Date, default: null },
    endedAt: { type: Date, default: null },
    reconnectCount: { type: Number, default: 0 },
    interruptionReason: { type: String, default: null }
  },

  recordingUrl: { type: String, default: null },
  recordingKey: { type: String, default: null },
  recordingMimeType: { type: String, default: null },
  recordingSizeBytes: { type: Number, default: null },
  audioTranscriptBackup: { type: String, default: null },
  transcript: { type: [transcriptEntrySchema], default: [] },

  report: {
    overallScore: { type: Number, min: 0, max: 100, default: null },
    recommendation: {
      type: String,
      enum: ['Recommended', 'Conditional', 'Needs Review', 'Not Recommended', null],
      default: null
    },
    englishProficiency: {
      score: { type: Number, min: 0, max: 100, default: null },
      level: { type: String, default: null },
      summary: { type: String, default: null }
    },
    academicIntent: {
      score: { type: Number, min: 0, max: 100, default: null },
      summary: { type: String, default: null }
    },
    financialPreparedness: {
      score: { type: Number, min: 0, max: 100, default: null },
      summary: { type: String, default: null }
    },
    ukviCredibility: {
      score: { type: Number, min: 0, max: 100, default: null },
      riskLevel: { type: String, enum: ['Low', 'Medium', 'High', null], default: null },
      summary: { type: String, default: null }
    },
    strengths: { type: [String], default: [] },
    concerns: { type: [String], default: [] },
    questionEvaluations: { type: [questionEvaluationSchema], default: [] },
    executiveSummary: { type: String, default: null },
    model: { type: String, default: null },
    generatedAt: { type: Date, default: null },
    error: { type: String, default: null }
  },

  rescheduleHistory: { type: [historyEntrySchema], default: [] },
  processedWebhookEventIds: { type: [String], default: [] },

  invitationSentAt: { type: Date, default: Date.now },
  completedAt: { type: Date, default: null },
  cancelledAt: { type: Date, default: null },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now }
});

studentInterviewSchema.pre('save', function (next) {
  this.updatedAt = new Date();
  next();
});

export default mongoose.model('StudentInterview', studentInterviewSchema);
