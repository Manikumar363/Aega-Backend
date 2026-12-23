import crypto from 'crypto';

const PLACEHOLDER_PREFIXES = ['your_', 'replace_', 'changeme', 'example_'];

function isPlaceholder(val) {
  if (!val || typeof val !== 'string') return true;
  const lower = val.trim().toLowerCase();
  if (!lower) return true;
  return PLACEHOLDER_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

const REPORT_JSON_SCHEMA = {
  type: 'object',
  properties: {
    overallScore: {
      type: 'integer',
      minimum: 0,
      maximum: 100,
      description: 'Overall interview readiness score on a 0-100 scale (not a sum of sub-scores).'
    },
    recommendation: {
      type: 'string',
      enum: ['Recommended', 'Conditional', 'Needs Review', 'Not Recommended']
    },
    englishProficiency: {
      type: 'object',
      properties: {
        score: {
          type: 'integer',
          minimum: 0,
          maximum: 100,
          description: 'Independent 0-100 percentage score for spoken English proficiency (Advanced is typically 80-95).'
        },
        level: { type: 'string' },
        summary: { type: 'string' }
      },
      required: ['score', 'level', 'summary'],
      additionalProperties: false
    },
    academicIntent: {
      type: 'object',
      properties: {
        score: {
          type: 'integer',
          minimum: 0,
          maximum: 100,
          description: 'Independent 0-100 percentage score for academic intent and course alignment.'
        },
        summary: { type: 'string' }
      },
      required: ['score', 'summary'],
      additionalProperties: false
    },
    financialPreparedness: {
      type: 'object',
      properties: {
        score: {
          type: 'integer',
          minimum: 0,
          maximum: 100,
          description: 'Independent 0-100 percentage score for financial preparedness and sponsorship clarity.'
        },
        summary: { type: 'string' }
      },
      required: ['score', 'summary'],
      additionalProperties: false
    },
    ukviCredibility: {
      type: 'object',
      properties: {
        score: {
          type: 'integer',
          minimum: 0,
          maximum: 100,
          description: 'Independent 0-100 percentage score for UKVI credibility and compliance awareness.'
        },
        riskLevel: { type: 'string', enum: ['Low', 'Medium', 'High'] },
        summary: { type: 'string' }
      },
      required: ['score', 'riskLevel', 'summary'],
      additionalProperties: false
    },
    strengths: {
      type: 'array',
      items: { type: 'string' }
    },
    concerns: {
      type: 'array',
      items: { type: 'string' }
    },
    questionEvaluations: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          question: { type: 'string' },
          answerSummary: { type: 'string' },
          score: {
            type: 'integer',
            minimum: 0,
            maximum: 100,
            description: 'Independent 0-100 percentage score for this question (do NOT divide 100 across questions).'
          },
          feedback: { type: 'string' }
        },
        required: ['question', 'answerSummary', 'score', 'feedback'],
        additionalProperties: false
      }
    },
    executiveSummary: { type: 'string' }
  },
  required: [
    'overallScore',
    'recommendation',
    'englishProficiency',
    'academicIntent',
    'financialPreparedness',
    'ukviCredibility',
    'strengths',
    'concerns',
    'questionEvaluations',
    'executiveSummary'
  ],
  additionalProperties: false
};

class OpenAIInterviewService {
  getApiKey() {
    return (process.env.OPENAI_API_KEY || '').trim();
  }

  getBaseUrl() {
    return (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').trim().replace(/\/$/, '');
  }

  getRealtimeModel() {
    return (process.env.OPENAI_REALTIME_MODEL || 'gpt-realtime').trim();
  }

  getRealtimeVoice() {
    return (process.env.OPENAI_REALTIME_VOICE || 'alloy').trim();
  }

  getRealtimeTranscriptionModel() {
    return (process.env.OPENAI_REALTIME_TRANSCRIPTION_MODEL || 'gpt-4o-transcribe').trim();
  }

  getTranscriptionModel() {
    return (process.env.OPENAI_TRANSCRIPTION_MODEL || 'gpt-transcribe').trim();
  }

  getEvaluationModel() {
    return (process.env.OPENAI_EVALUATION_MODEL || 'gpt-4o').trim();
  }

  getWebhookSecret() {
    return (process.env.OPENAI_WEBHOOK_SECRET || '').trim();
  }

  getNoiseReductionType() {
    const raw = (process.env.OPENAI_NOISE_REDUCTION || 'near_field').trim().toLowerCase();
    if (raw === 'none' || raw === 'off' || raw === 'false') return null;
    return raw === 'far_field' ? 'far_field' : 'near_field';
  }

  getVadThreshold() {
    const parsed = Number(process.env.OPENAI_VAD_THRESHOLD);
    if (!Number.isFinite(parsed)) return 0.85;
    return Math.min(0.99, Math.max(0.1, parsed));
  }

  getVadSilenceDurationMs() {
    const parsed = Number(process.env.OPENAI_VAD_SILENCE_MS);
    if (!Number.isFinite(parsed)) return 1400;
    return Math.max(300, Math.round(parsed));
  }

  getVadPrefixPaddingMs() {
    const parsed = Number(process.env.OPENAI_VAD_PREFIX_MS);
    if (!Number.isFinite(parsed)) return 300;
    return Math.max(0, Math.round(parsed));
  }

  isConfigured() {
    return !isPlaceholder(this.getApiKey());
  }

  buildInterviewerInstructions({ interview, student }) {
    const studentName =
      interview?.studentDetails?.fullName ||
      `${student?.firstName || ''} ${student?.lastName || ''}`.trim() ||
      'the candidate';
    const targetPrefs = (student?.preferredRegionAndCollege || [])
      .map((p) => [p.collegeName, p.country, p.region].filter(Boolean).join(', '))
      .filter(Boolean)
      .join(' | ');
    const uniPrefs = (student?.universitiesPreferences || [])
      .map((p) => [p.universityName, p.courseName].filter(Boolean).join(' - '))
      .filter(Boolean)
      .join(' | ');

    const questionsList = (interview?.questions || [])
      .map((q, idx) => `${idx + 1}. ${q}`)
      .join('\n');

    return [
      `You are the AEGA (Agents & Educators Global Alliance) Pre-CAS AI Admissions Interviewer conducting a formal, supportive voice interview with ${studentName}.`,
      targetPrefs ? `Preferred destinations/colleges: ${targetPrefs}.` : '',
      uniPrefs ? `Target universities/courses: ${uniPrefs}.` : '',
      `Interview rules:`,
      `- When the interview begins, immediately greet ${studentName} warmly by name and ask Question 1 right away without waiting for ${studentName} to speak first.`,
      `- Ask ONE question at a time and always finish speaking the entire question completely.`,
      `- Wait patiently for ${studentName} to give a complete spoken answer before responding or moving on.`,
      `- Ignore short background-noise artifacts, stray single words, or brief fillers (such as "hi", "ya", "yeah", "um", "uh", "hmm", "sure", "okay", or cut-off fragments). NEVER treat those as an answer and NEVER move to the next question because of them.`,
      `- If you only receive silence, background noise, or a brief non-answer fragment, politely say you did not catch a full response and re-ask or wait for their answer to the SAME question.`,
      `- Cover all of the following configured interview questions in order, with brief clarifying follow-ups if an answer is vague or incomplete:`,
      questionsList,
      `- Keep your own turns concise (2-3 sentences max) so the student does most of the speaking.`,
      `- After all questions are answered, thank ${studentName} politely and inform them they can click End Interview to submit and generate their evaluation report.`
    ]
      .filter(Boolean)
      .join('\n');
  }

  /**
   * Request a short-lived OpenAI Realtime ephemeral client secret (POST /v1/realtime/client_secrets).
   * Keeps OPENAI_API_KEY strictly on the backend.
   */
  async createRealtimeClientSecret({ interview, student, ttlSeconds = 600 }) {
    if (!this.isConfigured()) {
      throw new Error('OPENAI_API_KEY is not configured on the backend server.');
    }

    const model = this.getRealtimeModel();
    const voice = this.getRealtimeVoice();
    const transcriptionModel = this.getRealtimeTranscriptionModel();
    const instructions = this.buildInterviewerInstructions({ interview, student });

    const noiseReductionType = this.getNoiseReductionType();

    const payload = {
      expires_after: {
        anchor: 'created_at',
        seconds: ttlSeconds
      },
      session: {
        type: 'realtime',
        model,
        instructions,
        audio: {
          input: {
            ...(noiseReductionType ? { noise_reduction: { type: noiseReductionType } } : {}),
            transcription: {
              model: transcriptionModel,
              language: 'en',
              prompt:
                'UK university admissions Pre-CAS interview in English. Topics include university selection, course modules, career goals, and financial sponsorship.'
            },
            turn_detection: {
              type: 'server_vad',
              threshold: this.getVadThreshold(),
              prefix_padding_ms: this.getVadPrefixPaddingMs(),
              silence_duration_ms: this.getVadSilenceDurationMs(),
              create_response: true,
              interrupt_response: false
            }
          },
          output: {
            voice
          }
        }
      }
    };

    const response = await fetch(`${this.getBaseUrl()}/realtime/client_secrets`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.getApiKey()}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    });

    const data = await response.json().catch(() => null);
    if (!response.ok) {
      const msg =
        data?.error?.message ||
        data?.message ||
        `OpenAI Realtime client secret creation failed (${response.status})`;
      throw new Error(msg);
    }

    return {
      clientSecret: data.value,
      expiresAt: data.expires_at ? new Date(data.expires_at * 1000) : new Date(Date.now() + ttlSeconds * 1000),
      sessionId: data.session?.id || null,
      model: data.session?.model || model,
      voice
    };
  }

  /**
   * Transcribe an uploaded audio file / mic check sample via POST /v1/audio/transcriptions.
   */
  async transcribeAudioBuffer({ buffer, filename = 'audio.webm', mimeType = 'audio/webm' }) {
    if (!this.isConfigured()) {
      throw new Error('OPENAI_API_KEY is not configured on the backend server.');
    }

    const primaryModel = this.getTranscriptionModel();
    const modelsToTry = primaryModel === 'gpt-4o-transcribe'
      ? [primaryModel]
      : [primaryModel, 'gpt-4o-transcribe'];

    let lastError = null;
    for (const model of modelsToTry) {
      const formData = new FormData();
      const blob = new Blob([buffer], { type: mimeType || 'audio/webm' });
      formData.append('file', blob, filename);
      formData.append('model', model);
      formData.append('language', 'en');

      const response = await fetch(`${this.getBaseUrl()}/audio/transcriptions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.getApiKey()}`
        },
        body: formData
      });

      const data = await response.json().catch(() => null);
      if (response.ok) {
        if (data?.usage) {
          console.log('OpenAI Transcription Usage:', data.usage);
        }
        return {
          text: data?.text || '',
          model
        };
      }

      lastError = new Error(
        data?.error?.message || `OpenAI audio transcription failed (${response.status})`
      );
    }

    throw lastError;
  }

  /**
   * Generate a guaranteed-schema Structured Output evaluation report via POST /v1/responses.
   */
  async generateStructuredEvaluation({ interview, student }) {
    if (!this.isConfigured()) {
      throw new Error('OPENAI_API_KEY is not configured on the backend server.');
    }

    const model = this.getEvaluationModel();
    const transcriptLines = (interview?.transcript || [])
      .map((entry) => `${entry.speaker === 'student' ? 'Student' : 'AI Interviewer'}: ${entry.text}`)
      .join('\n');

    const combinedTranscript = [
      transcriptLines,
      interview?.audioTranscriptBackup
        ? `\n[Audio Transcription Backup]\n${interview.audioTranscriptBackup}`
        : ''
    ]
      .filter(Boolean)
      .join('\n');

    const studentContext = {
      name:
        interview?.studentDetails?.fullName ||
        `${student?.firstName || ''} ${student?.lastName || ''}`.trim(),
      email: interview?.studentDetails?.email || student?.emailId,
      preferredDestinations: student?.preferredRegionAndCollege || [],
      universityPreferences: student?.universitiesPreferences || [],
      configuredQuestions: interview?.questions || []
    };

    const promptText = [
      'Evaluate this AEGA Pre-CAS / International Student Admissions AI Voice Interview and produce a strict structured assessment report.',
      'Be objective, fair, and base every score and comment strictly on the transcript and candidate context provided.',
      [
        'Scoring Scale & Calculation Rules (CRITICAL):',
        '- EVERY numeric `score` field (`overallScore`, `englishProficiency.score`, `academicIntent.score`, `financialPreparedness.score`, `ukviCredibility.score`, and EACH `questionEvaluations[].score`) MUST be scored independently on a 0 to 100 percentage scale (where 100 is maximum).',
        '- NEVER divide 100 points across the questions or categories (for example, do NOT score 5 questions out of 20 so they sum to 100). Each individual question and each category must be graded out of 100.',
        '- Scoring guide: 90-100 = Exceptional, 80-89 = Strong / Advanced, 70-79 = Good / Upper-Intermediate, 55-69 = Satisfactory / Needs improvement, 0-54 = Weak / Incomplete.',
        '- Keep scores consistent with your labels and feedback (e.g., an "Advanced" English speaker or a strong question answer should score in the 80-95/100 range, never 16/100).',
        '- `overallScore` (0-100) must reflect the holistic weighted average of the four category scores and question evaluations, NOT their sum.'
      ].join('\n'),
      combinedTranscript
        ? `Transcript:\n${combinedTranscript}`
        : 'Transcript: No spoken student responses were captured during this session. Score conservatively and note the incomplete responses clearly in concerns and executiveSummary.',
      `\nCandidate & Question Context:\n${JSON.stringify(studentContext, null, 2)}`
    ].join('\n\n');

    const response = await fetch(`${this.getBaseUrl()}/responses`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.getApiKey()}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model,
        input: [
          {
            role: 'system',
            content:
              'You are a senior UKVI & International Student Admissions Pre-CAS Compliance Assessor for AEGA.'
          },
          {
            role: 'user',
            content: promptText
          }
        ],
        text: {
          format: {
            type: 'json_schema',
            name: 'aega_student_interview_report',
            strict: true,
            schema: REPORT_JSON_SCHEMA
          }
        }
      })
    });

    const data = await response.json().catch(() => null);
    if (!response.ok) {
      throw new Error(
        data?.error?.message || `OpenAI report generation failed (${response.status})`
      );
    }

    if (data?.usage) {
      console.log('OpenAI Evaluation Usage:', data.usage);
    }

    let rawJsonText = data?.output_text || '';
    if (!rawJsonText && Array.isArray(data?.output)) {
      for (const item of data.output) {
        if (Array.isArray(item?.content)) {
          const textPart = item.content.find((c) => typeof c?.text === 'string' && c.text.trim());
          if (textPart) {
            rawJsonText = textPart.text;
            break;
          }
        }
      }
    }

    if (!rawJsonText) {
      throw new Error('OpenAI Responses API did not return structured report JSON.');
    }

    const parsed = JSON.parse(rawJsonText);
    return {
      ...parsed,
      model,
      generatedAt: new Date(),
      error: null
    };
  }

  /**
   * Verify OpenAI Standard Webhooks signature per official docs:
   * Headers: webhook-id, webhook-timestamp, webhook-signature (v1,<base64>)
   * Secret: whsec_<base64> -> strip whsec_ and base64-decode to secret bytes.
   * signedContent = `${webhookId}.${webhookTimestamp}.${rawBody}`
   */
  verifyOpenAIWebhook(rawBody, headers = {}, toleranceSeconds = 300) {
    const secret = this.getWebhookSecret();
    if (isPlaceholder(secret)) {
      return { valid: false, reason: 'OPENAI_WEBHOOK_SECRET is not configured.' };
    }

    const webhookId = headers['webhook-id'];
    const webhookTimestamp = headers['webhook-timestamp'];
    const webhookSignature = headers['webhook-signature'];

    if (!webhookId || !webhookTimestamp || !webhookSignature || !rawBody) {
      return { valid: false, reason: 'Missing required OpenAI webhook verification headers or body.' };
    }

    const tsSeconds = Number(webhookTimestamp);
    if (!Number.isFinite(tsSeconds)) {
      return { valid: false, reason: 'Invalid webhook-timestamp header.' };
    }

    const nowSeconds = Math.floor(Date.now() / 1000);
    if (Math.abs(nowSeconds - tsSeconds) > toleranceSeconds) {
      return { valid: false, reason: 'Webhook timestamp outside replay tolerance window.' };
    }

    const base64Secret = secret.startsWith('whsec_') ? secret.slice(6) : secret;
    const secretBytes = Buffer.from(base64Secret, 'base64');
    const bodyString = Buffer.isBuffer(rawBody)
      ? rawBody.toString('utf8')
      : typeof rawBody === 'string'
        ? rawBody
        : JSON.stringify(rawBody);

    const signedContent = `${webhookId}.${webhookTimestamp}.${bodyString}`;
    const expectedBase64 = crypto
      .createHmac('sha256', secretBytes)
      .update(signedContent)
      .digest('base64');
    const expectedBuf = Buffer.from(expectedBase64, 'utf8');

    // Standard Webhooks header may contain space-delimited entries like "v1,abc... v1,def..."
    const entries = String(webhookSignature)
      .split(/\s+/)
      .map((s) => s.trim())
      .filter(Boolean);

    for (const entry of entries) {
      const [version, sigValue] = entry.split(',');
      if (version !== 'v1' || !sigValue) continue;
      const providedBuf = Buffer.from(sigValue, 'utf8');
      if (
        providedBuf.length === expectedBuf.length &&
        crypto.timingSafeEqual(providedBuf, expectedBuf)
      ) {
        return { valid: true, webhookId };
      }
    }

    return { valid: false, reason: 'Webhook HMAC signature mismatch.' };
  }
}

export default new OpenAIInterviewService();
