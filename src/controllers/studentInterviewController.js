import crypto from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import Student from '../models/student.js';
import User from '../models/user.js';
import StudentInterview, {
  ACTIVE_INTERVIEW_STATUSES,
  DEFAULT_INTERVIEW_INSTRUCTIONS,
  DEFAULT_INTERVIEW_QUESTIONS
} from '../models/studentInterview.js';
import openaiInterviewService from '../services/openaiInterviewService.js';
import { getMissingAntrykEnv, sanitizeFileName, uploadToAntryk } from '../utils/antrykUpload.js';
import {
  sendAgentInterviewCompletedEmail,
  sendStudentInterviewCancelledEmail,
  sendStudentInterviewInvitationEmail,
  sendStudentInterviewRescheduledEmail
} from '../utils/mailer.js';

function hashToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

function generateSecureInterviewToken() {
  const rawToken = crypto.randomBytes(32).toString('base64url');
  return {
    rawToken,
    tokenHash: hashToken(rawToken)
  };
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '0.0.0.0', '::1', '[::1]']);

function extractOriginFromHeader(headerValue) {
  if (!headerValue || typeof headerValue !== 'string') return null;
  try {
    const parsed = new URL(headerValue);
    if (['http:', 'https:'].includes(parsed.protocol)) {
      return parsed.origin.replace(/\/$/, '');
    }
  } catch {
    // ignore invalid header URL
  }
  return null;
}

function getFrontendBaseUrl(req = null) {
  const configured = (process.env.FRONTEND_URL || '').trim().replace(/\/$/, '');
  if (configured) {
    try {
      const parsed = new URL(configured);
      if (!LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
        return parsed.origin;
      }
    } catch {
      // ignore malformed FRONTEND_URL
    }
  }

  // Fallback to the calling frontend's Origin / Referer when FRONTEND_URL is unset or localhost
  const requestOrigin =
    extractOriginFromHeader(req?.headers?.origin) ||
    extractOriginFromHeader(req?.headers?.referer);
  if (requestOrigin) {
    return requestOrigin;
  }

  return configured || 'http://localhost:4000';
}

function buildInterviewPortalUrl(rawToken, req = null) {
  return `${getFrontendBaseUrl(req)}/interview/${rawToken}`;
}

async function generateNextInterviewCode() {
  const count = await StudentInterview.countDocuments();
  return `IID ${String(count + 1).padStart(4, '0')}`;
}

async function expireOverdueInterviewsByFilter(filter) {
  const now = new Date();
  await StudentInterview.updateMany(
    {
      ...filter,
      status: { $in: ACTIVE_INTERVIEW_STATUSES },
      expiresAt: { $lt: now }
    },
    {
      $set: { status: 'Expired', updatedAt: now },
      $push: {
        rescheduleHistory: {
          action: 'expired',
          newStatus: 'Expired',
          reason: 'Invitation link expired automatically.',
          actorType: 'system',
          timestamp: now
        }
      }
    }
  );
}

async function expireOverdueInterviewsForStudent(studentId) {
  return expireOverdueInterviewsByFilter({ studentId });
}

async function getAuthorizedStudent(studentId, user) {
  const student = await Student.findById(studentId);
  if (!student) {
    return { error: { code: 404, message: 'Student not found.' } };
  }
  const isAdmin = user?.role === 'admin';
  const isOwner = String(student.agentId) === String(user.id);
  if (!isAdmin && !isOwner) {
    return { error: { code: 403, message: 'You do not have access to this student.' } };
  }
  return { student };
}

async function getAuthorizedInterview(interviewId, user) {
  const interview = await StudentInterview.findById(interviewId);
  if (!interview) {
    return { error: { code: 404, message: 'Interview not found.' } };
  }
  const isAdmin = user?.role === 'admin';
  const isOwner = String(interview.agentId) === String(user.id);
  if (!isAdmin && !isOwner) {
    return { error: { code: 403, message: 'You do not have access to this interview.' } };
  }
  return { interview };
}

async function resolvePortalInterview(rawToken) {
  if (!rawToken || typeof rawToken !== 'string') {
    return { error: { code: 400, message: 'Interview token is required.' } };
  }

  const interview = await StudentInterview.findOne({ tokenHash: hashToken(rawToken) })
    .populate('studentId', 'firstName lastName emailId mobileNumber preferredRegionAndCollege universitiesPreferences')
    .populate('agentId', 'name firstName lastName email');

  if (!interview) {
    return { error: { code: 404, message: 'Invalid or unknown interview invitation link.' } };
  }

  const now = new Date();
  if (
    interview.expiresAt &&
    now > new Date(interview.expiresAt) &&
    !['Completed', 'Cancelled', 'Expired'].includes(interview.status)
  ) {
    const prev = interview.status;
    interview.status = 'Expired';
    interview.rescheduleHistory.push({
      action: 'expired',
      previousStatus: prev,
      newStatus: 'Expired',
      reason: 'Invitation link expired before completion.',
      actorType: 'system',
      timestamp: now
    });
    await interview.save();
  }

  if (interview.status === 'Expired') {
    return {
      error: {
        code: 410,
        status: 'Expired',
        message: 'This interview invitation link has expired. Please contact your counsellor to resend an invitation.'
      }
    };
  }

  if (interview.status === 'Cancelled') {
    return {
      error: {
        code: 410,
        status: 'Cancelled',
        message: 'This interview invitation has been cancelled by your counsellor.'
      }
    };
  }

  return { interview };
}

function sanitizePortalInterviewPayload(interview) {
  const student = interview.studentId;
  const agent = interview.agentId;
  const fullName =
    interview.studentDetails?.fullName ||
    `${student?.firstName || ''} ${student?.lastName || ''}`.trim();
  const agentName =
    agent?.name ||
    `${agent?.firstName || ''} ${agent?.lastName || ''}`.trim() ||
    'AEGA Counsellor';

  const durationSeconds = (interview.durationMinutes || 15) * 60;
  let remainingSeconds = durationSeconds;
  if (interview.status === 'In Progress' && interview.realtimeSession?.startedAt) {
    const elapsed = Math.floor(
      (Date.now() - new Date(interview.realtimeSession.startedAt).getTime()) / 1000
    );
    remainingSeconds = Math.max(60, durationSeconds - elapsed);
  }

  return {
    id: interview._id,
    invitationTitle: interview.invitationTitle,
    status: interview.status,
    scheduledAt: interview.scheduledAt,
    timezone: interview.timezone,
    durationMinutes: interview.durationMinutes,
    durationSeconds,
    remainingSeconds,
    expiresAt: interview.expiresAt,
    instructions: interview.instructions?.length
      ? interview.instructions
      : DEFAULT_INTERVIEW_INSTRUCTIONS,
    demoQuestion:
      interview.questions?.[0] || DEFAULT_INTERVIEW_QUESTIONS[0],
    questionsCount: interview.questions?.length || DEFAULT_INTERVIEW_QUESTIONS.length,
    studentDetails: {
      fullName,
      email: interview.studentDetails?.email || student?.emailId || interview.studentEmailSnapshot,
      phone: interview.studentDetails?.phone || student?.mobileNumber || ''
    },
    agentName,
    consent: interview.consent,
    deviceChecks: interview.deviceChecks,
    transcript: interview.transcript || [],
    completedAt: interview.completedAt
  };
}

// ============================================================================
// AGENT ENDPOINTS (Protected)
// ============================================================================

/**
 * POST /api/student-interviews
 * Agent sends an AI Interview invitation to a student's registered email.
 * Supports passing studentId OR (name, email, phone) to find/create the linked Student record.
 */
export const createAndSendInvitation = async (req, res) => {
  try {
    const {
      studentId: bodyStudentId,
      name,
      email,
      phone,
      invitationTitle = 'Pre-CAS AI Readiness Interview',
      platform = 'AEGA AI Voice Interview',
      scheduledAt = null,
      timezone = 'Europe/London',
      durationMinutes = 30,
      expiryHours = 72,
      questions,
      instructions
    } = req.body || {};

    let student = null;
    if (bodyStudentId) {
      const authRes = await getAuthorizedStudent(bodyStudentId, req.user);
      if (authRes.error) {
        return res.status(authRes.error.code).json({ error: authRes.error.message });
      }
      student = authRes.student;
    } else if (email && name) {
      const cleanEmail = String(email).trim();
      student = await Student.findOne({
        agentId: req.user.id,
        emailId: new RegExp(`^${cleanEmail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i')
      });

      if (!student) {
        const nameParts = String(name).trim().split(/\s+/);
        const firstName = nameParts[0] || 'Student';
        const lastName = nameParts.slice(1).join(' ') || '-';
        student = await Student.create({
          firstName,
          lastName,
          emailId: cleanEmail,
          mobileNumber: String(phone || 'N/A').trim() || 'N/A',
          agentId: req.user.id
        });
      }
    } else {
      return res.status(400).json({
        error: 'Either studentId or candidate name and email are required.'
      });
    }

    if (!student.emailId) {
      return res.status(400).json({ error: 'Student does not have a registered email address.' });
    }

    await expireOverdueInterviewsForStudent(student._id);

    // Prevent duplicate active interviews for the same student
    const existingActive = await StudentInterview.findOne({
      studentId: student._id,
      status: { $in: ACTIVE_INTERVIEW_STATUSES }
    });

    if (existingActive) {
      return res.status(409).json({
        error: `An active interview (${existingActive.status}) already exists for this student. Reschedule, resend, or cancel it instead.`,
        existingInterviewId: existingActive._id
      });
    }

    const parsedExpiryHours = Math.min(720, Math.max(1, Number(expiryHours) || 72));
    const parsedScheduledAt = scheduledAt ? new Date(scheduledAt) : null;
    const baseExpiryStart = parsedScheduledAt && parsedScheduledAt > new Date()
      ? parsedScheduledAt.getTime()
      : Date.now();
    const expiresAt = new Date(baseExpiryStart + parsedExpiryHours * 60 * 60 * 1000);

    const { rawToken, tokenHash } = generateSecureInterviewToken();
    const interviewLink = buildInterviewPortalUrl(rawToken, req);
    const initialStatus = parsedScheduledAt ? 'Scheduled' : 'Sent';
    const interviewCode = await generateNextInterviewCode();

    const cleanQuestions = Array.isArray(questions) && questions.filter((q) => String(q).trim()).length > 0
      ? questions.map((q) => String(q).trim()).filter(Boolean)
      : [...DEFAULT_INTERVIEW_QUESTIONS];

    const cleanInstructions =
      Array.isArray(instructions) && instructions.length > 0
        ? instructions
            .filter((i) => i?.title && i?.description)
            .map((i) => ({ title: String(i.title), description: String(i.description) }))
        : DEFAULT_INTERVIEW_INSTRUCTIONS.map((i) => ({ ...i }));

    const agent = await User.findById(req.user.id).select('name firstName lastName email');
    const agentName =
      agent?.name || `${agent?.firstName || ''} ${agent?.lastName || ''}`.trim() || 'AEGA Counsellor';
    const studentName = String(name || `${student.firstName} ${student.lastName}`).trim();

    const interview = await StudentInterview.create({
      studentId: student._id,
      agentId: req.user.id,
      tokenHash,
      interviewCode,
      invitationTitle,
      platform,
      studentEmailSnapshot: student.emailId,
      status: initialStatus,
      scheduledAt: parsedScheduledAt,
      timezone,
      durationMinutes: Math.min(60, Math.max(5, Number(durationMinutes) || 30)),
      expiryHours: parsedExpiryHours,
      expiresAt,
      questions: cleanQuestions,
      instructions: cleanInstructions,
      studentDetails: {
        fullName: studentName,
        email: student.emailId,
        phone: String(phone || student.mobileNumber || '').trim()
      },
      rescheduleHistory: [
        {
          action: parsedScheduledAt ? 'scheduled' : 'sent',
          newStatus: initialStatus,
          newScheduledAt: parsedScheduledAt,
          timezone,
          reason: 'Initial AI interview invitation sent by agent.',
          actorType: 'agent',
          actorId: String(req.user.id)
        }
      ]
    });

    const emailResult = await sendStudentInterviewInvitationEmail({
      email: student.emailId,
      studentName,
      agentName,
      interviewLink,
      expiresAt,
      scheduledAt: parsedScheduledAt,
      timezone,
      instructions: cleanInstructions
    });

    return res.status(201).json({
      message: 'AI interview invitation sent successfully.',
      interview,
      interviewLink,
      emailResult
    });
  } catch (err) {
    console.error('Error creating student interview invitation:', err);
    return res.status(500).json({ error: err.message || 'Failed to send interview invitation.' });
  }
};

/**
 * GET /api/student-interviews
 * List all interviews for the authenticated agent (or all for admin).
 */
export const listAgentInterviews = async (req, res) => {
  try {
    const isAdmin = req.user?.role === 'admin';
    const filter = isAdmin ? {} : { agentId: req.user.id };

    await expireOverdueInterviewsByFilter(filter);

    const interviews = await StudentInterview.find(filter)
      .sort({ createdAt: -1 })
      .populate('studentId', 'firstName lastName emailId mobileNumber')
      .select('-tokenHash -processedWebhookEventIds');

    return res.json({ interviews });
  } catch (err) {
    console.error('Error listing agent interviews:', err);
    return res.status(500).json({ error: err.message || 'Failed to load interviews.' });
  }
};

/**
 * GET /api/student-interviews/student/:studentId
 */
export const getStudentInterviews = async (req, res) => {
  try {
    const { studentId } = req.params;
    const { student, error } = await getAuthorizedStudent(studentId, req.user);
    if (error) {
      return res.status(error.code).json({ error: error.message });
    }

    await expireOverdueInterviewsForStudent(student._id);

    const interviews = await StudentInterview.find({ studentId: student._id })
      .sort({ createdAt: -1 })
      .select('-tokenHash -processedWebhookEventIds');

    return res.json({ interviews });
  } catch (err) {
    console.error('Error fetching student interviews:', err);
    return res.status(500).json({ error: err.message || 'Failed to fetch interviews.' });
  }
};

/**
 * GET /api/student-interviews/:interviewId
 */
export const getInterviewById = async (req, res) => {
  try {
    const { interview, error } = await getAuthorizedInterview(req.params.interviewId, req.user);
    if (error) {
      return res.status(error.code).json({ error: error.message });
    }

    return res.json({ interview });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Failed to load interview.' });
  }
};

/**
 * PUT /api/student-interviews/:interviewId/reschedule
 */
export const agentRescheduleInterview = async (req, res) => {
  try {
    const {
      scheduledAt,
      timezone,
      reason,
      expiryHours,
      invitationTitle,
      durationMinutes,
      platform,
      name,
      email,
      phone
    } = req.body || {};
    if (!scheduledAt) {
      return res.status(400).json({ error: 'New scheduledAt date/time is required.' });
    }

    const newDate = new Date(scheduledAt);
    if (Number.isNaN(newDate.getTime())) {
      return res.status(400).json({ error: 'Invalid scheduledAt timestamp.' });
    }

    const { interview, error } = await getAuthorizedInterview(req.params.interviewId, req.user);
    if (error) {
      return res.status(error.code).json({ error: error.message });
    }

    if (['Completed', 'Cancelled'].includes(interview.status)) {
      return res.status(400).json({
        error: `Cannot reschedule an interview that is already ${interview.status}.`
      });
    }

    const student = await Student.findById(interview.studentId);
    const agent = await User.findById(req.user.id).select('name firstName lastName');

    const prevStatus = interview.status;
    const prevScheduledAt = interview.scheduledAt;
    const effectiveTz = timezone || interview.timezone || 'Europe/London';
    const effectiveExpiryHours = Number(expiryHours) || interview.expiryHours || 72;

    // Issue fresh secure link on reschedule so expired links can also be revived cleanly
    const { rawToken, tokenHash } = generateSecureInterviewToken();
    const interviewLink = buildInterviewPortalUrl(rawToken, req);
    const newExpiresAt = new Date(
      Math.max(newDate.getTime(), Date.now()) + effectiveExpiryHours * 60 * 60 * 1000
    );

    interview.tokenHash = tokenHash;
    interview.status = 'Rescheduled';
    interview.scheduledAt = newDate;
    interview.timezone = effectiveTz;
    interview.expiresAt = newExpiresAt;
    if (invitationTitle) interview.invitationTitle = String(invitationTitle).trim();
    if (durationMinutes) {
      interview.durationMinutes = Math.min(60, Math.max(5, Number(durationMinutes) || 30));
    }
    if (platform) interview.platform = String(platform).trim();
    if (name || email || phone) {
      interview.studentDetails = {
        ...(interview.studentDetails || {}),
        fullName: name ? String(name).trim() : interview.studentDetails?.fullName,
        email: email ? String(email).trim() : interview.studentDetails?.email,
        phone: phone ? String(phone).trim() : interview.studentDetails?.phone
      };
    }
    interview.rescheduleHistory.push({
      action: 'rescheduled',
      previousStatus: prevStatus,
      newStatus: 'Rescheduled',
      previousScheduledAt: prevScheduledAt,
      newScheduledAt: newDate,
      timezone: effectiveTz,
      reason: reason || 'Rescheduled by agent.',
      actorType: 'agent',
      actorId: String(req.user.id)
    });

    await interview.save();

    const studentName =
      interview.studentDetails?.fullName ||
      `${student?.firstName || ''} ${student?.lastName || ''}`.trim() ||
      'Student';
    const agentName =
      agent?.name || `${agent?.firstName || ''} ${agent?.lastName || ''}`.trim() || 'AEGA Counsellor';

    await sendStudentInterviewRescheduledEmail({
      email: interview.studentDetails?.email || student?.emailId || interview.studentEmailSnapshot,
      studentName,
      agentName,
      interviewLink,
      previousScheduledAt: prevScheduledAt,
      newScheduledAt: newDate,
      timezone: effectiveTz,
      expiresAt: newExpiresAt,
      reason
    });

    return res.json({
      message: 'Interview rescheduled and student notified via email.',
      interview,
      interviewLink
    });
  } catch (err) {
    console.error('Error rescheduling interview:', err);
    return res.status(500).json({ error: err.message || 'Failed to reschedule interview.' });
  }
};

/**
 * DELETE /api/student-interviews/:interviewId
 * Deletes an interview record (notifying student if it was still active).
 */
export const deleteInterview = async (req, res) => {
  try {
    const { interview, error } = await getAuthorizedInterview(req.params.interviewId, req.user);
    if (error) {
      return res.status(error.code).json({ error: error.message });
    }

    const wasActive = ACTIVE_INTERVIEW_STATUSES.includes(interview.status);
    const student = await Student.findById(interview.studentId);
    const agent = await User.findById(req.user.id).select('name firstName lastName');

    await StudentInterview.deleteOne({ _id: interview._id });

    if (wasActive) {
      const studentName =
        interview.studentDetails?.fullName ||
        `${student?.firstName || ''} ${student?.lastName || ''}`.trim() ||
        'Student';
      const agentName =
        agent?.name || `${agent?.firstName || ''} ${agent?.lastName || ''}`.trim() || 'AEGA Counsellor';
      await sendStudentInterviewCancelledEmail({
        email: interview.studentDetails?.email || student?.emailId || interview.studentEmailSnapshot,
        studentName,
        agentName,
        reason: 'Interview removed by counsellor.'
      });
    }

    return res.json({ message: 'Interview deleted successfully.' });
  } catch (err) {
    console.error('Error deleting interview:', err);
    return res.status(500).json({ error: err.message || 'Failed to delete interview.' });
  }
};

/**
 * POST /api/student-interviews/:interviewId/resend
 */
export const resendInterviewInvitation = async (req, res) => {
  try {
    const { expiryHours } = req.body || {};
    const { interview, error } = await getAuthorizedInterview(req.params.interviewId, req.user);
    if (error) {
      return res.status(error.code).json({ error: error.message });
    }

    if (['Completed', 'Cancelled'].includes(interview.status)) {
      return res.status(400).json({
        error: `Cannot resend an invitation for a ${interview.status} interview.`
      });
    }

    const student = await Student.findById(interview.studentId);
    const agent = await User.findById(req.user.id).select('name firstName lastName');

    const { rawToken, tokenHash } = generateSecureInterviewToken();
    const interviewLink = buildInterviewPortalUrl(rawToken, req);
    const effectiveExpiryHours = Math.min(
      720,
      Math.max(1, Number(expiryHours) || interview.expiryHours || 72)
    );
    const expiresAt = new Date(Date.now() + effectiveExpiryHours * 60 * 60 * 1000);
    const prevStatus = interview.status;

    interview.tokenHash = tokenHash;
    interview.expiresAt = expiresAt;
    interview.invitationSentAt = new Date();
    if (prevStatus === 'Expired') {
      interview.status = 'Sent';
    }
    interview.rescheduleHistory.push({
      action: 'resent',
      previousStatus: prevStatus,
      newStatus: interview.status,
      reason: 'Invitation link re-issued and resent by agent.',
      actorType: 'agent',
      actorId: String(req.user.id)
    });

    await interview.save();

    const studentName = `${student?.firstName || ''} ${student?.lastName || ''}`.trim() || 'Student';
    const agentName =
      agent?.name || `${agent?.firstName || ''} ${agent?.lastName || ''}`.trim() || 'AEGA Counsellor';

    const emailResult = await sendStudentInterviewInvitationEmail({
      email: student?.emailId || interview.studentEmailSnapshot,
      studentName,
      agentName,
      interviewLink,
      expiresAt,
      scheduledAt: interview.scheduledAt,
      timezone: interview.timezone,
      instructions: interview.instructions
    });

    return res.json({
      message: 'Interview invitation resent successfully.',
      interview,
      interviewLink,
      emailResult
    });
  } catch (err) {
    console.error('Error resending interview invitation:', err);
    return res.status(500).json({ error: err.message || 'Failed to resend invitation.' });
  }
};

/**
 * POST /api/student-interviews/:interviewId/cancel
 */
export const cancelInterviewInvitation = async (req, res) => {
  try {
    const { reason } = req.body || {};
    const { interview, error } = await getAuthorizedInterview(req.params.interviewId, req.user);
    if (error) {
      return res.status(error.code).json({ error: error.message });
    }

    if (interview.status === 'Completed') {
      return res.status(400).json({ error: 'Completed interviews cannot be cancelled.' });
    }

    if (interview.status === 'Cancelled') {
      return res.json({ message: 'Interview is already cancelled.', interview });
    }

    const prevStatus = interview.status;
    interview.status = 'Cancelled';
    interview.cancelledAt = new Date();
    interview.rescheduleHistory.push({
      action: 'cancelled',
      previousStatus: prevStatus,
      newStatus: 'Cancelled',
      reason: reason || 'Cancelled by agent.',
      actorType: 'agent',
      actorId: String(req.user.id)
    });

    await interview.save();

    const student = await Student.findById(interview.studentId);
    const agent = await User.findById(req.user.id).select('name firstName lastName');
    const studentName = `${student?.firstName || ''} ${student?.lastName || ''}`.trim() || 'Student';
    const agentName =
      agent?.name || `${agent?.firstName || ''} ${agent?.lastName || ''}`.trim() || 'AEGA Counsellor';

    await sendStudentInterviewCancelledEmail({
      email: student?.emailId || interview.studentEmailSnapshot,
      studentName,
      agentName,
      reason
    });

    return res.json({
      message: 'Interview cancelled and student notified.',
      interview
    });
  } catch (err) {
    console.error('Error cancelling interview:', err);
    return res.status(500).json({ error: err.message || 'Failed to cancel interview.' });
  }
};

/**
 * POST /api/student-interviews/:interviewId/regenerate-report
 */
export const regenerateInterviewReport = async (req, res) => {
  try {
    const { interview, error } = await getAuthorizedInterview(req.params.interviewId, req.user);
    if (error) {
      return res.status(error.code).json({ error: error.message });
    }

    const student = await Student.findById(interview.studentId);
    const report = await openaiInterviewService.generateStructuredEvaluation({
      interview,
      student
    });

    interview.report = report;
    interview.rescheduleHistory.push({
      action: 'report_generated',
      previousStatus: interview.status,
      newStatus: interview.status,
      reason: 'AI evaluation report regenerated by agent.',
      actorType: 'agent',
      actorId: String(req.user.id)
    });
    await interview.save();

    return res.json({
      message: 'AI interview evaluation report generated.',
      interview
    });
  } catch (err) {
    console.error('Error regenerating interview report:', err);
    return res.status(500).json({ error: err.message || 'Failed to regenerate AI report.' });
  }
};

// ============================================================================
// STUDENT PORTAL ENDPOINTS (Token-Authenticated)
// ============================================================================

/**
 * GET /api/student-interviews/portal/:token
 */
export const getPortalInterview = async (req, res) => {
  try {
    const { interview, error } = await resolvePortalInterview(req.params.token);
    if (error) {
      return res.status(error.code).json(error);
    }

    return res.json({
      interview: sanitizePortalInterviewPayload(interview)
    });
  } catch (err) {
    console.error('Portal lookup error:', err);
    return res.status(500).json({ error: err.message || 'Failed to load interview portal.' });
  }
};

/**
 * POST /api/student-interviews/portal/:token/accept
 */
export const acceptPortalInterview = async (req, res) => {
  try {
    const { interview, error } = await resolvePortalInterview(req.params.token);
    if (error) {
      return res.status(error.code).json(error);
    }

    if (interview.status === 'Completed') {
      return res.json({ interview: sanitizePortalInterviewPayload(interview) });
    }

    const prevStatus = interview.status;
    if (['Sent', 'Rescheduled'].includes(interview.status)) {
      interview.status = 'Scheduled';
    }
    if (!interview.scheduledAt) {
      interview.scheduledAt = new Date();
    }

    interview.rescheduleHistory.push({
      action: 'accepted',
      previousStatus: prevStatus,
      newStatus: interview.status,
      newScheduledAt: interview.scheduledAt,
      timezone: interview.timezone,
      reason: 'Student accepted interview invitation.',
      actorType: 'student'
    });

    await interview.save();

    return res.json({
      message: 'Interview accepted.',
      interview: sanitizePortalInterviewPayload(interview)
    });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Failed to accept interview.' });
  }
};

/**
 * POST /api/student-interviews/portal/:token/reschedule
 */
export const studentReschedulePortalInterview = async (req, res) => {
  try {
    const { scheduledAt, timezone, reason } = req.body || {};
    if (!scheduledAt) {
      return res.status(400).json({ error: 'Please select a valid date and time.' });
    }

    const newDate = new Date(scheduledAt);
    if (Number.isNaN(newDate.getTime())) {
      return res.status(400).json({ error: 'Invalid date/time selected.' });
    }

    const { interview, error } = await resolvePortalInterview(req.params.token);
    if (error) {
      return res.status(error.code).json(error);
    }

    if (['Completed', 'In Progress'].includes(interview.status)) {
      return res.status(400).json({
        error: `Cannot reschedule while interview status is ${interview.status}.`
      });
    }

    const prevStatus = interview.status;
    const prevScheduledAt = interview.scheduledAt;
    const effectiveTz = timezone || interview.timezone || 'Europe/London';
    const expiryHours = interview.expiryHours || 72;

    interview.status = 'Rescheduled';
    interview.scheduledAt = newDate;
    interview.timezone = effectiveTz;
    interview.expiresAt = new Date(
      Math.max(newDate.getTime(), Date.now()) + expiryHours * 60 * 60 * 1000
    );

    interview.rescheduleHistory.push({
      action: 'rescheduled',
      previousStatus: prevStatus,
      newStatus: 'Rescheduled',
      previousScheduledAt: prevScheduledAt,
      newScheduledAt: newDate,
      timezone: effectiveTz,
      reason: reason || 'Rescheduled by student via portal.',
      actorType: 'student'
    });

    await interview.save();

    const student = interview.studentId;
    const agent = interview.agentId;
    const studentName =
      interview.studentDetails?.fullName ||
      `${student?.firstName || ''} ${student?.lastName || ''}`.trim() ||
      'Student';
    const agentName =
      agent?.name || `${agent?.firstName || ''} ${agent?.lastName || ''}`.trim() || 'AEGA Counsellor';

    await sendStudentInterviewRescheduledEmail({
      email: interview.studentDetails?.email || student?.emailId || interview.studentEmailSnapshot,
      studentName,
      agentName,
      interviewLink: buildInterviewPortalUrl(req.params.token, req),
      previousScheduledAt: prevScheduledAt,
      newScheduledAt: newDate,
      timezone: effectiveTz,
      expiresAt: interview.expiresAt,
      reason: 'Scheduled by candidate'
    });

    return res.json({
      message: 'Interview rescheduled successfully.',
      interview: sanitizePortalInterviewPayload(interview)
    });
  } catch (err) {
    console.error('Student reschedule error:', err);
    return res.status(500).json({ error: err.message || 'Failed to reschedule interview.' });
  }
};

/**
 * POST /api/student-interviews/portal/:token/details-consent
 */
export const submitPortalDetailsAndConsent = async (req, res) => {
  try {
    const {
      fullName,
      email,
      phone,
      consentAccepted,
      recordingConsent = true,
      aiProcessingConsent = true
    } = req.body || {};

    if (!fullName || !email || !phone) {
      return res.status(400).json({ error: 'Full Name, Email, and Phone Number are required.' });
    }

    if (!consentAccepted) {
      return res.status(400).json({
        error: 'Consent for AI voice interview and recording is required to proceed.'
      });
    }

    const { interview, error } = await resolvePortalInterview(req.params.token);
    if (error) {
      return res.status(error.code).json(error);
    }

    interview.studentDetails = {
      fullName: String(fullName).trim(),
      email: String(email).trim(),
      phone: String(phone).trim(),
      submittedAt: new Date()
    };

    interview.consent = {
      accepted: true,
      recordingConsent: Boolean(recordingConsent),
      aiProcessingConsent: Boolean(aiProcessingConsent),
      acceptedAt: new Date(),
      ipAddress: req.ip || req.headers['x-forwarded-for'] || null,
      userAgent: req.headers['user-agent'] || null
    };

    await interview.save();

    return res.json({
      message: 'Details and consent saved.',
      interview: sanitizePortalInterviewPayload(interview)
    });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Failed to save details and consent.' });
  }
};

/**
 * POST /api/student-interviews/portal/:token/device-check
 */
export const savePortalDeviceCheck = async (req, res) => {
  try {
    const { webcamGranted, microphoneGranted, micTested, demoTranscript } = req.body || {};
    if (!webcamGranted || !microphoneGranted) {
      return res.status(400).json({
        error: 'Both webcam and microphone permissions must be granted to continue.'
      });
    }

    const { interview, error } = await resolvePortalInterview(req.params.token);
    if (error) {
      return res.status(error.code).json(error);
    }

    interview.deviceChecks = {
      webcamGranted: Boolean(webcamGranted),
      microphoneGranted: Boolean(microphoneGranted),
      micTested: Boolean(micTested),
      demoTranscript: demoTranscript ? String(demoTranscript).trim() : interview.deviceChecks?.demoTranscript || null,
      checkedAt: new Date()
    };

    await interview.save();

    return res.json({
      message: 'Device check recorded.',
      interview: sanitizePortalInterviewPayload(interview)
    });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Failed to save device check.' });
  }
};

/**
 * POST /api/student-interviews/portal/:token/test-mic
 * Uses OpenAI Audio Transcriptions API (gpt-transcribe) to verify student's microphone audio.
 */
export const testPortalMicrophone = async (req, res) => {
  try {
    const { interview, error } = await resolvePortalInterview(req.params.token);
    if (error) {
      return res.status(error.code).json(error);
    }

    if (!req.file?.buffer) {
      return res.status(400).json({ error: 'Audio sample file is required.' });
    }

    if (!openaiInterviewService.isConfigured()) {
      return res.status(503).json({
        error: 'OpenAI API key is not configured on the backend server.'
      });
    }

    const result = await openaiInterviewService.transcribeAudioBuffer({
      buffer: req.file.buffer,
      filename: req.file.originalname || 'mic-test.webm',
      mimeType: req.file.mimetype || 'audio/webm'
    });

    interview.deviceChecks = {
      ...(interview.deviceChecks || {}),
      webcamGranted: interview.deviceChecks?.webcamGranted ?? true,
      microphoneGranted: true,
      micTested: true,
      demoTranscript: result.text || '',
      checkedAt: new Date()
    };
    await interview.save();

    return res.json({
      success: true,
      transcript: result.text || '',
      model: result.model
    });
  } catch (err) {
    console.error('Microphone transcription check error:', err);
    return res.status(500).json({ error: err.message || 'Failed to transcribe microphone sample.' });
  }
};

/**
 * POST /api/student-interviews/portal/:token/session
 * Issues short-lived OpenAI Realtime ephemeral client secret and transitions status to "In Progress".
 */
export const createPortalRealtimeSession = async (req, res) => {
  try {
    const { interview, error } = await resolvePortalInterview(req.params.token);
    if (error) {
      return res.status(error.code).json(error);
    }

    if (interview.status === 'Completed') {
      return res.status(409).json({
        error: 'This interview has already been completed.'
      });
    }

    if (!interview.consent?.accepted) {
      return res.status(400).json({
        error: 'Please submit your details and consent before starting the interview.'
      });
    }

    if (!interview.deviceChecks?.webcamGranted || !interview.deviceChecks?.microphoneGranted) {
      return res.status(400).json({
        error: 'Please complete webcam and microphone checks before starting the interview.'
      });
    }

    const isResume = interview.status === 'In Progress';
    const sessionCreds = await openaiInterviewService.createRealtimeClientSecret({
      interview,
      student: interview.studentId
    });

    const prevStatus = interview.status;
    interview.status = 'In Progress';
    interview.realtimeSession = {
      sessionId: sessionCreds.sessionId,
      model: sessionCreds.model,
      voice: sessionCreds.voice,
      startedAt: interview.realtimeSession?.startedAt || new Date(),
      lastHeartbeatAt: new Date(),
      endedAt: null,
      reconnectCount: isResume
        ? (interview.realtimeSession?.reconnectCount || 0) + 1
        : 0,
      interruptionReason: null
    };

    interview.rescheduleHistory.push({
      action: 'started',
      previousStatus: prevStatus,
      newStatus: 'In Progress',
      reason: isResume
        ? 'Student resumed interrupted AI interview session.'
        : 'Student started AI Realtime voice interview.',
      actorType: 'student'
    });

    await interview.save();

    return res.json({
      clientSecret: sessionCreds.clientSecret,
      expiresAt: sessionCreds.expiresAt,
      sessionId: sessionCreds.sessionId,
      model: sessionCreds.model,
      voice: sessionCreds.voice,
      isResume,
      interview: sanitizePortalInterviewPayload(interview)
    });
  } catch (err) {
    console.error('Realtime session error:', err);
    return res.status(500).json({
      error: err.message || 'Failed to start AI Realtime interview session.'
    });
  }
};

/**
 * POST /api/student-interviews/portal/:token/transcript
 * Incrementally persists conversation turns so interrupted sessions keep full progress.
 */
export const appendPortalTranscriptTurn = async (req, res) => {
  try {
    const { speaker, text, itemId } = req.body || {};
    if (!['student', 'agent'].includes(speaker) || !String(text || '').trim()) {
      return res.status(400).json({ error: 'Valid speaker and transcript text are required.' });
    }

    const { interview, error } = await resolvePortalInterview(req.params.token);
    if (error) {
      return res.status(error.code).json(error);
    }

    if (interview.status === 'Completed') {
      return res.json({ saved: false, message: 'Interview already completed.' });
    }

    const cleanText = String(text).trim();
    const alreadyExists =
      itemId &&
      interview.transcript.some((t) => t.itemId && t.itemId === itemId && t.speaker === speaker);

    if (!alreadyExists) {
      interview.transcript.push({
        speaker,
        text: cleanText,
        itemId: itemId || null,
        timestamp: new Date()
      });
    }

    interview.realtimeSession = {
      ...(interview.realtimeSession || {}),
      lastHeartbeatAt: new Date()
    };

    await interview.save();

    return res.json({
      saved: true,
      transcriptCount: interview.transcript.length
    });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Failed to persist transcript turn.' });
  }
};

/**
 * POST /api/student-interviews/portal/:token/recording
 * Consent-based audio/video recording upload + backup transcription via OpenAI /v1/audio/transcriptions.
 */
export const uploadPortalRecording = async (req, res) => {
  try {
    const { interview, error } = await resolvePortalInterview(req.params.token);
    if (error) {
      return res.status(error.code).json(error);
    }

    if (!interview.consent?.recordingConsent) {
      return res.status(403).json({ error: 'Recording consent was not granted.' });
    }

    if (!req.file?.buffer) {
      return res.status(400).json({ error: 'Recording file is required.' });
    }

    const safeName = sanitizeFileName(req.file.originalname || `interview_${interview._id}.webm`);
    let uploadedKey = null;
    let recordingUrl = null;

    if (getMissingAntrykEnv().length === 0) {
      try {
        const key = `interviews/${interview._id}/${Date.now()}_${safeName}`;
        const antrykRes = await uploadToAntryk(
          {
            buffer: req.file.buffer,
            originalname: safeName,
            mimetype: req.file.mimetype || 'audio/webm'
          },
          key
        );
        uploadedKey = antrykRes.key;
        const baseUrl = (process.env.ANTRYK_BASE_URL || '').replace(/\/$/, '');
        recordingUrl = baseUrl ? `${baseUrl}/${uploadedKey.replace(/^\/+/, '')}` : `/${uploadedKey}`;
      } catch (uploadErr) {
        console.warn('Antryk recording upload failed, falling back to local uploads:', uploadErr.message);
      }
    }

    if (!recordingUrl) {
      const uploadsDir = path.resolve('uploads', 'interviews');
      await fs.mkdir(uploadsDir, { recursive: true });
      const localFile = `${interview._id}_${Date.now()}_${safeName}`;
      await fs.writeFile(path.join(uploadsDir, localFile), req.file.buffer);
      uploadedKey = `uploads/interviews/${localFile}`;
      recordingUrl = `/${uploadedKey}`;
    }

    interview.recordingKey = uploadedKey;
    interview.recordingUrl = recordingUrl;
    interview.recordingMimeType = req.file.mimetype || 'video/webm';
    interview.recordingSizeBytes = req.file.size || null;

    // Optional backup transcription via OpenAI Audio Transcriptions API
    if (openaiInterviewService.isConfigured() && req.file.size <= 24 * 1024 * 1024) {
      try {
        const tr = await openaiInterviewService.transcribeAudioBuffer({
          buffer: req.file.buffer,
          filename: safeName,
          mimeType: req.file.mimetype || 'audio/webm'
        });
        if (tr.text) {
          interview.audioTranscriptBackup = tr.text;
        }
      } catch (trErr) {
        console.warn('Backup recording transcription failed:', trErr.message);
      }
    }

    await interview.save();

    return res.json({
      success: true,
      recordingUrl: interview.recordingUrl,
      hasBackupTranscript: Boolean(interview.audioTranscriptBackup)
    });
  } catch (err) {
    console.error('Recording upload error:', err);
    return res.status(500).json({ error: err.message || 'Failed to upload interview recording.' });
  }
};

/**
 * POST /api/student-interviews/portal/:token/interrupt
 */
export const markPortalSessionInterrupted = async (req, res) => {
  try {
    const { reason } = req.body || {};
    const { interview, error } = await resolvePortalInterview(req.params.token);
    if (error) {
      return res.status(error.code).json(error);
    }

    if (interview.status === 'Completed') {
      return res.json({ message: 'Interview already completed.' });
    }

    interview.realtimeSession = {
      ...(interview.realtimeSession || {}),
      lastHeartbeatAt: new Date(),
      interruptionReason: reason ? String(reason) : 'Connection interrupted'
    };
    interview.rescheduleHistory.push({
      action: 'interrupted',
      previousStatus: interview.status,
      newStatus: interview.status,
      reason: reason || 'Realtime session interrupted.',
      actorType: 'system'
    });
    await interview.save();

    return res.json({ recorded: true });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Failed to record interruption.' });
  }
};

/**
 * POST /api/student-interviews/portal/:token/complete
 * Finalizes transcript, sets status to Completed, generates Structured Output AI report, and notifies Agent.
 */
export const completePortalInterview = async (req, res) => {
  try {
    const { transcript: finalTranscript } = req.body || {};
    const { interview, error } = await resolvePortalInterview(req.params.token);
    if (error) {
      return res.status(error.code).json(error);
    }

    if (interview.status === 'Completed' && interview.report?.generatedAt) {
      return res.json({
        message: 'Interview already completed.',
        interview: sanitizePortalInterviewPayload(interview),
        reportGenerated: true
      });
    }

    if (Array.isArray(finalTranscript) && finalTranscript.length > 0) {
      const merged = [...(interview.transcript || [])];
      for (const entry of finalTranscript) {
        if (!entry || !['student', 'agent'].includes(entry.speaker) || !String(entry.text || '').trim()) {
          continue;
        }
        const exists =
          entry.itemId &&
          merged.some((m) => m.itemId && m.itemId === entry.itemId && m.speaker === entry.speaker);
        if (!exists) {
          merged.push({
            speaker: entry.speaker,
            text: String(entry.text).trim(),
            itemId: entry.itemId || null,
            timestamp: entry.timestamp ? new Date(entry.timestamp) : new Date()
          });
        }
      }
      interview.transcript = merged;
    }

    const prevStatus = interview.status;
    interview.status = 'Completed';
    interview.completedAt = interview.completedAt || new Date();
    interview.realtimeSession = {
      ...(interview.realtimeSession || {}),
      endedAt: new Date(),
      lastHeartbeatAt: new Date()
    };

    if (prevStatus !== 'Completed') {
      interview.rescheduleHistory.push({
        action: 'completed',
        previousStatus: prevStatus,
        newStatus: 'Completed',
        reason: 'Student completed AI interview.',
        actorType: 'student'
      });
    }

    // Generate Structured Output evaluation report
    let reportGenerated = false;
    try {
      const report = await openaiInterviewService.generateStructuredEvaluation({
        interview,
        student: interview.studentId
      });
      interview.report = report;
      interview.rescheduleHistory.push({
        action: 'report_generated',
        previousStatus: 'Completed',
        newStatus: 'Completed',
        reason: 'Structured AI evaluation report generated.',
        actorType: 'system'
      });
      reportGenerated = true;
    } catch (reportErr) {
      console.error('AI report generation failed:', reportErr);
      interview.report = {
        ...(interview.report || {}),
        error: reportErr.message || 'Report generation failed.'
      };
      interview.rescheduleHistory.push({
        action: 'report_failed',
        previousStatus: 'Completed',
        newStatus: 'Completed',
        reason: reportErr.message || 'Report generation failed.',
        actorType: 'system'
      });
    }

    await interview.save();

    const agent = interview.agentId;
    const student = interview.studentId;
    const studentName =
      interview.studentDetails?.fullName ||
      `${student?.firstName || ''} ${student?.lastName || ''}`.trim() ||
      'Student';
    const agentName =
      agent?.name || `${agent?.firstName || ''} ${agent?.lastName || ''}`.trim() || 'AEGA Counsellor';

    if (agent?.email) {
      await sendAgentInterviewCompletedEmail({
        email: agent.email,
        agentName,
        studentName,
        overallScore: interview.report?.overallScore,
        recommendation: interview.report?.recommendation
      });
    }

    return res.json({
      message: 'Interview completed successfully.',
      interview: sanitizePortalInterviewPayload(interview),
      reportGenerated
    });
  } catch (err) {
    console.error('Complete interview error:', err);
    return res.status(500).json({ error: err.message || 'Failed to complete interview.' });
  }
};

// ============================================================================
// OPENAI WEBHOOK HANDLER (Standard Webhooks HMAC verification + Deduplication)
// ============================================================================

/**
 * POST /api/student-interviews/webhooks/openai
 */
export const openaiWebhookHandler = async (req, res) => {
  const rawBody =
    req.rawBody ||
    (Buffer.isBuffer(req.body) ? req.body.toString('utf8') : JSON.stringify(req.body || {}));

  const verification = openaiInterviewService.verifyOpenAIWebhook(rawBody, req.headers);
  if (!verification.valid) {
    return res.status(401).json({ error: verification.reason || 'Invalid OpenAI webhook signature.' });
  }

  try {
    const event = Buffer.isBuffer(req.body)
      ? JSON.parse(req.body.toString('utf8'))
      : req.body || {};

    const eventId = verification.webhookId || event.id;
    const eventType = event.type || '';
    if (event.type === 'response.done') {
      console.log('OpenAI Usage:', event.response?.usage || event.data?.usage);
    }
    const sessionId = event.data?.session_id || event.data?.id || null;

    if (sessionId) {
      const interview = await StudentInterview.findOne({
        'realtimeSession.sessionId': sessionId
      });

      if (interview) {
        if (eventId && interview.processedWebhookEventIds.includes(eventId)) {
          return res.json({ received: true, deduplicated: true });
        }

        if (eventId) {
          interview.processedWebhookEventIds.push(eventId);
        }

        if (eventType.includes('failed') || eventType.includes('error')) {
          interview.realtimeSession.interruptionReason = event.data?.error?.message || eventType;
        }

        await interview.save();
      }
    }

    return res.json({ received: true, eventType });
  } catch (err) {
    console.error('OpenAI webhook handler error:', err);
    return res.status(500).json({ error: 'Failed to process OpenAI webhook.' });
  }
};
