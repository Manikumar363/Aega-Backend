import mongoose from 'mongoose';
import Complaint from '../models/complaint.js';
import University from '../models/university.js';
import AgentProfile from '../models/agentProfile.js';
import Company from '../models/company.js';
import User from '../models/user.js';
import { sendComplaintReplyEmail, sendComplaintRaisedEmail, sendComplaintSubmittedConfirmationEmail } from '../utils/mailer.js';


const normalizeText = (value) => String(value || '').trim();

const normalizeEvidenceFiles = (evidenceFilesPayload) => {
  if (!Array.isArray(evidenceFilesPayload)) {
    return [];
  }

  return evidenceFilesPayload
    .map((item) => {
      if (!item || typeof item !== 'object') {
        return null;
      }

      const fileUrl = normalizeText(item.fileUrl);
      if (!fileUrl) {
        return null;
      }

      const fileName = normalizeText(item.fileName) || fileUrl.split('/').pop() || null;
      return { fileUrl, fileName };
    })
    .filter(Boolean);
};

export const createComplaint = async (req, res) => {
  try {
    const user = req.user || {};
    const fallbackFirst = user.firstName || (user.name ? user.name.split(' ')[0] : 'User');
    const fallbackLast = user.lastName || (user.name ? user.name.split(' ').slice(1).join(' ') : 'Member');
    const fallbackEmail = user.email || 'user@aega.com';

    const complaintPayload = {
      targetType: req.body.targetType ? normalizeText(req.body.targetType).toLowerCase() : 'agent',
      targetId: req.body.targetId ? normalizeText(req.body.targetId) : null,
      firstName: normalizeText(req.body.firstName || fallbackFirst),
      lastName: normalizeText(req.body.lastName || fallbackLast),
      emailAddress: normalizeText(req.body.emailAddress || req.body.email || fallbackEmail),
      phoneNumber: normalizeText(req.body.phoneNumber || req.body.phone || '+44 20 7946 0912'),
      countryOfResidence: normalizeText(req.body.countryOfResidence || req.body.country || 'UK'),
      agentNameOrCompany: normalizeText(req.body.agentNameOrCompany || req.body.universityName || req.body.companyName || req.body.agentName || req.body.name || req.body.targetName || 'N/A'),
      aegaReferenceNumber: normalizeText(req.body.aegaReferenceNumber),
      typeOfComplaint: normalizeText(req.body.typeOfComplaint || req.body.reason || req.body.subject || 'General Complaint'),
      description: normalizeText(req.body.description || req.body.complaintDescription || req.body.message || req.body.details || req.body.reason || req.body.notes || 'No description provided'),
      evidenceFiles: normalizeEvidenceFiles(req.body.evidenceFiles),
      acceptedDeclaration: req.body.acceptedDeclaration !== undefined ? Boolean(req.body.acceptedDeclaration) : true
    };

    const requiredFields = [
      'firstName',
      'lastName',
      'emailAddress',
      'agentNameOrCompany',
      'typeOfComplaint',
      'description'
    ].filter((field) => !complaintPayload[field]);

    if (requiredFields.length > 0) {
      return res.status(400).json({
        error: `Missing required fields: ${requiredFields.join(', ')}`
      });
    }

    if (!complaintPayload.acceptedDeclaration) {
      return res.status(400).json({ error: 'acceptedDeclaration must be true.' });
    }

    const complaint = new Complaint(complaintPayload);
    await complaint.save();

    // Trigger confirmation email to complainant in background (non-blocking)
    setImmediate(() => {
      sendComplaintSubmittedConfirmationEmail({
        email: complaint.emailAddress,
        fullName: `${complaint.firstName} ${complaint.lastName}`.trim(),
        complaintId: complaint.aegaReferenceNumber || complaint._id,
        typeOfComplaint: complaint.typeOfComplaint,
        targetName: complaint.agentNameOrCompany
      }).catch((err) => {
        console.error('Error sending complaint confirmation email:', err.message);
      });
    });

    return res.status(201).json({
      message: 'Complaint submitted successfully.',
      complaintId: complaint._id,
      status: complaint.status
    });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
};

export const getComplaints = async (_req, res) => {
  try {
    const complaints = await Complaint.find()
      .populate('repliedBy', 'firstName lastName email')
      .populate('replies.repliedBy', 'firstName lastName email')
      .sort({ createdAt: -1 });
    return res.json(complaints);
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
};

export const replyToComplaint = async (req, res) => {
  try {
    const complaint = await Complaint.findById(req.params.complaintId);
    if (!complaint) {
      return res.status(404).json({ error: 'Complaint not found.' });
    }

    const replyMessage = normalizeText(req.body.replyMessage || req.body.message);
    if (!replyMessage) {
      return res.status(400).json({ error: 'replyMessage is required.' });
    }

    let emailSent = true;
    let emailError = null;

    try {
      await sendComplaintReplyEmail({
        email: complaint.emailAddress,
        fullName: `${complaint.firstName} ${complaint.lastName}`.trim(),
        complaintReference: complaint.aegaReferenceNumber || complaint._id,
        replyMessage
      });
    } catch (error) {
      emailSent = false;
      emailError = error.message;
    }

    const newReply = {
      replyMessage,
      repliedBy: req.user.id,
      repliedAt: new Date()
    };

    if (!complaint.replies) {
      complaint.replies = [];
    }
    complaint.replies.push(newReply);

    // Keep top-level fields for backward compatibility
    complaint.replyMessage = replyMessage;
    complaint.repliedBy = req.user.id;
    complaint.repliedAt = newReply.repliedAt;
    complaint.status = 'resolved';
    
    await complaint.save();

    const updated = await Complaint.findById(complaint._id)
      .populate('repliedBy', 'firstName lastName email')
      .populate('replies.repliedBy', 'firstName lastName email');

    return res.status(200).json({
      message: emailSent
        ? 'Complaint replied successfully and email sent.'
        : 'Complaint reply saved, but email could not be sent.',
      complaint: updated,
      email: {
        sent: emailSent,
        error: emailError
      }
    });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
};

export const updateComplaintStatus = async (req, res) => {
  try {
    const { status } = req.body;
    if (!['submitted', 'in-review', 'resolved', 'rejected'].includes(status)) {
      return res.status(400).json({ error: 'Invalid status.' });
    }

    const complaint = await Complaint.findById(req.params.complaintId);
    if (!complaint) {
      return res.status(404).json({ error: 'Complaint not found.' });
    }

    complaint.status = status;
    await complaint.save();

    const updated = await Complaint.findById(complaint._id)
      .populate('repliedBy', 'firstName lastName email')
      .populate('replies.repliedBy', 'firstName lastName email');

    return res.json({ success: true, complaint: updated });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
};

// GET: Fetch complaints for a specific target (agent, company, university)
export const getTargetComplaints = async (req, res) => {
  try {
    const { targetType, targetId } = req.query;

    if (!targetType || !targetId) {
      return res.status(400).json({ error: 'targetType and targetId query parameters are required.' });
    }

    const complaints = await Complaint.find({ targetType, targetId }).sort({ createdAt: -1 });
    return res.json(complaints);
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
};

// POST: Admin raise complaint against a target
export const raiseTargetComplaint = async (req, res) => {
  try {
    const targetType = normalizeText(req.body.targetType || 'university').toLowerCase();
    const targetId = normalizeText(req.body.targetId || req.body.id || req.body._id);
    const typeOfComplaint = normalizeText(req.body.typeOfComplaint || req.body.reason || req.body.subject || 'General Complaint');
    const description = normalizeText(req.body.description || req.body.complaintDescription || req.body.message || req.body.details || req.body.reason || 'No description provided');

    if (!typeOfComplaint || !description) {
      return res.status(400).json({ error: 'typeOfComplaint and description are required.' });
    }

    if (!['agent', 'company', 'university'].includes(targetType)) {
      return res.status(400).json({ error: 'targetType must be one of: agent, company, university.' });
    }

    // Retrieve target email & name
    let targetEmail = null;
    let targetName = normalizeText(req.body.targetName || req.body.agentNameOrCompany || req.body.name || req.body.companyName || req.body.universityName);

    const isValidObjId = mongoose.Types.ObjectId.isValid(targetId);

    if (targetType === 'university') {
      let university = isValidObjId ? await University.findById(targetId) : null;
      if (!university && isValidObjId) {
        university = await University.findOne({ userId: targetId });
      }
      if (!university && targetId) {
        university = await University.findOne({
          $or: [{ name: targetId }, { email: targetId }]
        });
      }
      if (university) {
        targetEmail = university.email;
        targetName = university.name;
      } else if (isValidObjId) {
        const user = await User.findById(targetId);
        if (user) {
          targetEmail = user.email;
          targetName = user.name || user.companyName || targetName || 'University Member';
        }
      }
    } else if (targetType === 'agent') {
      let agent = isValidObjId ? await AgentProfile.findById(targetId) : null;
      if (!agent && isValidObjId) {
        agent = await AgentProfile.findOne({ userId: targetId });
      }
      if (agent) {
        targetEmail = agent.emailId;
        targetName = agent.fullName;
      } else if (isValidObjId) {
        const user = await User.findById(targetId);
        if (user) {
          targetEmail = user.email;
          targetName = user.name || `${user.firstName || ''} ${user.lastName || ''}`.trim() || targetName || 'Agent Member';
        }
      }
    } else if (targetType === 'company') {
      let company = isValidObjId ? await Company.findById(targetId) : null;
      if (!company && isValidObjId) {
        company = await Company.findOne({ agentId: targetId });
      }
      if (company) {
        targetEmail = company.emailId || company.email;
        targetName = company.companyName || company.name;
      } else if (isValidObjId) {
        const user = await User.findById(targetId);
        if (user) {
          targetEmail = user.email;
          targetName = user.companyName || user.name || targetName || 'Company Member';
        }
      }
    }

    const complaint = new Complaint({
      targetType: targetType.toLowerCase(),
      targetId: targetId || null,
      firstName: req.user?.firstName || 'Aega',
      lastName: req.user?.lastName || 'Admin',
      emailAddress: req.user?.email || 'admin@aega.com',
      phoneNumber: req.user?.phone || 'N/A',
      countryOfResidence: 'UK',
      agentNameOrCompany: targetName || 'Target Entity',
      typeOfComplaint,
      description,
      acceptedDeclaration: true,
      status: 'submitted'
    });

    await complaint.save();

    // Trigger email notification in background
    if (targetEmail) {
      setImmediate(() => {
        sendComplaintRaisedEmail({
          email: targetEmail,
          targetName,
          typeOfComplaint,
          description
        }).catch((mailErr) => {
          console.error('Failed to notify target of admin raised complaint:', mailErr.message);
        });
      });
    }

    return res.status(201).json({
      message: 'Complaint raised successfully.',
      data: complaint
    });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
};

export const deleteComplaint = async (req, res) => {
  try {
    const complaint = await Complaint.findByIdAndDelete(req.params.complaintId);
    if (!complaint) {
      return res.status(404).json({ error: 'Complaint not found.' });
    }
    return res.status(200).json({ success: true, message: 'Complaint deleted successfully.' });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
};