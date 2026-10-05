import crypto from 'crypto';
import User from '../models/user.js';
import AgentProfile from '../models/agentProfile.js';
import { sendAgentCredentialsEmail, sendUniversityCredentialsEmail } from '../utils/mailer.js';
import University from '../models/university.js';
import UniversityRequest from '../models/universityRequest.js';
import Company from '../models/company.js';

const normalizeText = (value) => String(value || '').trim();

const defaultAuthorization = {
  addAgent: false,
  editAgent: false,
  assignUni: false,
  addOffice: false,
  editOffice: false,
  removeOffice: false,
  assignRegion: false,
  assignCourse: false,
  removeAgent: false
};

const generatePassword = () => {
  const base = crypto.randomBytes(8).toString('base64url').slice(0, 10);
  return `${base}#9aA`;
};

const normalizeAuthorization = (authorizationPayload, existingAuthorization = {}) => {
  const incomingAuthorization = authorizationPayload && typeof authorizationPayload === 'object'
    ? authorizationPayload
    : {};

  return {
    ...defaultAuthorization,
    ...existingAuthorization,
    ...Object.fromEntries(
      Object.entries(incomingAuthorization).map(([key, value]) => [key, Boolean(value)])
    )
  };
};

export const createUniversityRequest = async (req, res) => {
  try {
    const universityId = normalizeText(req.body.universityId);
    const universityName = normalizeText(req.body.name || req.body.universityName);
    const email = normalizeText(req.body.email || req.body.universityEmail).toLowerCase();
    const phone = normalizeText(req.body.mobile || req.body.phone);
    const location = normalizeText(req.body.location);
    const message = normalizeText(req.body.message || req.body.note);

    if (!universityId && !universityName) {
      return res.status(400).json({ error: 'universityId or name is required.' });
    }

    let university = universityId
      ? await University.findById(universityId)
      : await University.findOne({ name: universityName });

    if (!university && email) {
      // Check duplicate email in parallel
      const [existingUni, existingUser] = await Promise.all([
        University.findOne({ email }).lean(),
        User.findOne({ email }).lean()
      ]);
      if (existingUni || existingUser) {
        return res.status(409).json({ error: 'University already exist with this emailid', message: 'University already exist with this emailid' });
      }

      // Create linked user
      const tempPassword = `UniPass@${Math.floor(1000 + Math.random() * 9000)}`;
      const newUser = new User({
        name: universityName,
        email,
        phone: phone || null,
        password: tempPassword,
        role: 'university'
      });
      await newUser.save();

      // Notify the university with login credentials in background (non-blocking)
      setImmediate(() => {
        sendUniversityCredentialsEmail({
          email,
          fullName: universityName,
          password: tempPassword
        }).catch((mailErr) => {
          console.error('Failed to send university credentials email from request in background:', mailErr);
        });
      });

      university = new University({
        userId: newUser._id,
        createdBy: req.user.id,
        name: universityName,
        email,
        phone: phone || null,
        city: location || null,
        country: 'United Kingdom'
      });
      await university.save();
    }

    if (!university) {
      return res.status(400).json({ error: 'Please provide university email to create a new university.' });
    }

    const existingPending = await UniversityRequest.findOne({
      agentId: req.user.id,
      universityId: university._id,
      status: 'pending'
    }).lean();

    if (existingPending) {
      return res.status(409).json({ error: 'A pending request already exists for this university.' });
    }

    const universityRequest = new UniversityRequest({
      agentId: req.user.id,
      agentRole: req.user.role,
      agentBusinessType: req.user.businessType || null,
      universityId: university._id,
      universityName: university.name,
      universityEmail: university.email,
      message: message || null
    });

    await universityRequest.save();

    return res.status(201).json({
      message: 'University added successfully.',
      university,
      request: universityRequest
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ error: 'University already exist with this emailid', message: 'University already exist with this emailid' });
    }
    return res.status(500).json({ error: error.message });
  }
};

export const getMyUniversityRequestById = async (req, res) => {
  try {
    const request = await UniversityRequest.findOne({
      _id: req.params.requestId,
      agentId: req.user.id
    })
      .populate('universityId', 'name email region country city logo status complianceScore numberOfAudits activeAlerts riskLevel')
      .lean();

    if (!request) {
      return res.status(404).json({ error: 'University request not found.' });
    }

    return res.json(request);
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
};

export const deleteMyUniversityRequest = async (req, res) => {
  try {
    const request = await UniversityRequest.findOne({
      _id: req.params.requestId,
      agentId: req.user.id
    });

    if (!request) {
      return res.status(404).json({ error: 'University request not found.' });
    }

    if (request.status !== 'pending') {
      return res.status(400).json({ error: 'Only pending requests can be deleted.' });
    }

    await UniversityRequest.deleteOne({ _id: request._id });

    return res.json({ message: 'University request deleted successfully.' });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
};

export const getMyUniversityRequests = async (req, res) => {
  try {
    const requests = await UniversityRequest.find({ agentId: req.user.id })
      .sort({ createdAt: -1 })
      .populate('universityId', 'name email region country city logo status complianceScore numberOfAudits activeAlerts riskLevel')
      .lean();

    return res.json(requests);
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
};

export const getUniversityRequestsForUniversity = async (req, res) => {
  try {
    const university = await University.findOne({ userId: req.user.id });
    if (!university) {
      return res.status(404).json({ error: 'University profile not found.' });
    }

    const requests = await UniversityRequest.find({ universityId: university._id })
      .sort({ createdAt: -1 })
      .populate('agentId', 'name email role businessType phone createdAt')
      .lean();

    const agentIds = requests.map(r => r.agentId?._id || r.agentId).filter(Boolean);
    const agentProfiles = await AgentProfile.find({ userId: { $in: agentIds } })
      .select('userId complianceScore numberOfAudits activeAlerts riskLevel mobileNumber designation')
      .lean();

    const profileMap = new Map(agentProfiles.map(p => [String(p.userId), p]));

    const enrichedRequests = requests.map(request => {
      const agentIdStr = String(request.agentId?._id || request.agentId);
      const profile = profileMap.get(agentIdStr);
      return {
        ...request,
        agentProfile: profile ? {
          id: profile._id,
          complianceScore: profile.complianceScore ?? 100,
          numberOfAudits: profile.numberOfAudits ?? 0,
          activeAlerts: profile.activeAlerts ?? 0,
          riskLevel: profile.riskLevel || 'LOW',
          mobileNumber: profile.mobileNumber || null,
          designation: profile.designation || null
        } : null
      };
    });

    return res.json(enrichedRequests);
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
};

export const getMyUniversityRequestsForAgent = async (req, res) => {
  try {
    const requests = await UniversityRequest.find({ agentId: req.user.id })
      .sort({ createdAt: -1 })
      .populate('universityId', 'name email region country city logo status complianceScore numberOfAudits activeAlerts riskLevel')
      .lean();

    return res.json(requests);
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
};

const reviewUniversityRequest = async (req, res, status) => {
  try {
    const university = await University.findOne({ userId: req.user.id });
    if (!university) {
      return res.status(404).json({ error: 'University profile not found.' });
    }

    const universityRequest = await UniversityRequest.findOne({
      _id: req.params.requestId,
      universityId: university._id
    });

    if (!universityRequest) {
      return res.status(404).json({ error: 'University request not found.' });
    }

    if (universityRequest.status !== 'pending') {
      return res.status(400).json({ error: 'University request has already been reviewed.' });
    }

    universityRequest.status = status;
    universityRequest.reviewNote = normalizeText(req.body.reviewNote) || null;
    universityRequest.reviewedBy = req.user.id;
    universityRequest.reviewedAt = new Date();
    universityRequest.updatedAt = new Date();

    await universityRequest.save();

    return res.json({
      message: `University request ${status} successfully.`,
      request: universityRequest
    });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
};

export const acceptUniversityRequest = async (req, res) => reviewUniversityRequest(req, res, 'accepted');

export const rejectUniversityRequest = async (req, res) => reviewUniversityRequest(req, res, 'rejected');

export const createAgent = async (req, res) => {
  try {
    const rawFullName = normalizeText(req.body.fullName || req.body.name || req.body.companyName || req.body.firstName);
    const nameParts = rawFullName ? rawFullName.split(' ') : [];
    const firstName = nameParts[0] || rawFullName || '';
    const lastName = nameParts.slice(1).join(' ') || '';

    const officeLocation = normalizeText(req.body.officeLocation || req.body.office || req.body.location || req.body.city) || 'HQ';
    const doc1 = normalizeText(req.body.companyDocument1 || req.body.document1);
    const doc2 = normalizeText(req.body.companyDocument2 || req.body.document2);

    const payload = {
      fullName: rawFullName,
      firstName,
      lastName,
      emailId: normalizeText(req.body.emailId || req.body.email).toLowerCase(),
      mobileNumber: normalizeText(req.body.mobileNumber || req.body.mobile),
      designation: normalizeText(req.body.designation) || 'Agent',
      office: officeLocation,
      officeLocation,
      country: normalizeText(req.body.country) || 'United Kingdom',
      companyDocument1: doc1,
      companyDocument2: doc2
    };

    if (!payload.fullName || !payload.emailId || !payload.mobileNumber) {
      return res.status(400).json({ error: 'Please fill in all mandatory fields.' });
    }

    const [existingUser, existingProfile] = await Promise.all([
      User.findOne({ email: payload.emailId }).lean(),
      AgentProfile.findOne({ emailId: payload.emailId }).lean()
    ]);
    if (existingUser || existingProfile) {
      return res.status(409).json({ error: 'Company already exist with this emailid', message: 'Company already exist with this emailid' });
    }

    const authorization = normalizeAuthorization(req.body.authorization);

    const generatedPassword = generatePassword();

    const userDocs = [];
    if (doc1) userDocs.push({ label: 'supportingDocument1', path: doc1, originalName: doc1.split('/').pop() || 'document1' });
    if (doc2) userDocs.push({ label: 'supportingDocument2', path: doc2, originalName: doc2.split('/').pop() || 'document2' });

    const user = new User({
      firstName: payload.firstName,
      lastName: payload.lastName,
      name: payload.fullName,
      email: payload.emailId,
      password: generatedPassword,
      role: 'agent',
      businessType: req.user.businessType || null,
      city: officeLocation,
      phone: payload.mobileNumber,
      authorization,
      companyDocument1: doc1,
      companyDocument2: doc2,
      documents: userDocs
    });

    await user.save();

    const profile = new AgentProfile({
      userId: user._id,
      fullName: payload.fullName,
      firstName: payload.firstName,
      lastName: payload.lastName,
      emailId: payload.emailId,
      mobileNumber: payload.mobileNumber,
      designation: payload.designation,
      office: payload.office,
      officeLocation: payload.officeLocation,
      country: payload.country,
      companyDocument1: doc1,
      companyDocument2: doc2,
      document1: doc1,
      document2: doc2,
      authorization,
      createdBy: req.user.id
    });

    await profile.save();

    console.log('New agent credentials:', {
      email: payload.emailId,
      password: generatedPassword
    });

    let emailSent = true;
    let emailError = null;

    try {
      await Promise.race([
        sendAgentCredentialsEmail({
          email: payload.emailId,
          fullName: payload.fullName,
          password: generatedPassword
        }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('Email send timeout')), 2500))
      ]);
    } catch (error) {
      emailSent = false;
      emailError = error.message;
    }

    const baseResponse = {
      message: 'Agent added successfully',
      agent: {
        id: profile._id,
        userId: user._id,
        fullName: profile.fullName,
        firstName: profile.firstName,
        lastName: profile.lastName,
        emailId: profile.emailId,
        mobileNumber: profile.mobileNumber,
        designation: profile.designation,
        office: profile.office,
        country: profile.country,
        authorization: profile.authorization,
        complianceScore: profile.complianceScore !== undefined ? profile.complianceScore : 100,
        numberOfAudits: profile.numberOfAudits !== undefined ? profile.numberOfAudits : 0,
        activeAlerts: profile.activeAlerts !== undefined ? profile.activeAlerts : 0,
        riskLevel: profile.riskLevel || 'LOW'
      },
      credentials: {
        email: payload.emailId,
        password: generatedPassword
      },
      email: {
        sent: emailSent,
        error: emailError
      }
    };

    return res.status(201).json(baseResponse);
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ error: 'Company already exist with this emailid', message: 'Company already exist with this emailid' });
    }
    return res.status(500).json({ error: error.message });
  }
};

const buildAgentResponse = (profile, user) => {
  const nameStr = user?.name || profile.fullName || `${user?.firstName || profile.firstName || ''} ${user?.lastName || profile.lastName || ''}`.trim() || 'Agent';
  const rawMobile = user?.phone || profile.mobileNumber;
  const isDummyMobile = !rawMobile || rawMobile === '+0 000 000 0000' || rawMobile === '+0 000 000 000' || rawMobile.startsWith('+0 000');
  const mobileNumber = isDummyMobile ? 'N/A' : rawMobile;

  const rawOffice = user?.city || profile.officeLocation || profile.office;
  const isDummyOffice = !rawOffice || rawOffice === 'HQ' || rawOffice === 'Not Specified';
  const office = isDummyOffice ? 'N/A' : rawOffice;

  const country = user?.country || profile.country || 'N/A';
  const avatar = user?.profilePic || user?.avatar || profile.avatar || null;
  const email = user?.email || profile.emailId || 'N/A';
  const businessType = user?.businessType || (profile.designation?.toLowerCase().includes('b2b') ? 'b2b' : 'b2c');
  const designation = profile.designation || (businessType === 'b2b' ? 'B2B Owner' : 'Agent');

  const doc1 = profile.companyDocument1 || profile.document1 || (user?.documents && user.documents[0] ? user.documents[0].path : user?.companyDocument1) || '';
  const doc2 = profile.companyDocument2 || profile.document2 || (user?.documents && user.documents[1] ? user.documents[1].path : user?.companyDocument2) || '';

  return {
    id: profile._id,
    userId: user?._id || profile.userId,
    fullName: nameStr,
    name: nameStr,
    firstName: user?.firstName || profile.firstName || nameStr,
    lastName: user?.lastName !== undefined ? user.lastName : (profile.lastName || ''),
    emailId: email,
    mobileNumber: mobileNumber,
    designation: designation,
    office: office,
    location: office,
    officeLocation: office,
    country: country,
    avatar: avatar,
    businessType: businessType,
    authorization: profile.authorization || user?.authorization || {},
    companyDocument1: doc1,
    companyDocument2: doc2,
    document1: doc1,
    document2: doc2,
    complianceScore: profile.complianceScore !== undefined ? profile.complianceScore : 100,
    numberOfAudits: profile.numberOfAudits !== undefined ? profile.numberOfAudits : 0,
    activeAlerts: profile.activeAlerts !== undefined ? profile.activeAlerts : 0,
    riskLevel: profile.riskLevel || 'LOW',
    createdAt: profile.createdAt || user?.createdAt,
    createdBy: profile.createdBy,
    user: user
      ? {
          id: user._id,
          email: user.email,
          role: user.role,
          name: user.name,
          phone: user.phone,
          city: user.city,
          country: user.country,
          businessType: user.businessType,
          avatar: avatar,
          profilePic: avatar,
          companyDocument1: doc1,
          companyDocument2: doc2,
          documents: user.documents || []
        }
      : null
  };
};

export const getAgents = async (req, res) => {
  try {
    const agents = await AgentProfile.find({
      createdBy: req.user.id,
      userId: { $ne: req.user.id }
    })
      .sort({ createdAt: -1 })
      .populate('userId', 'name email firstName lastName role businessType phone city country profilePic avatar createdAt');

    return res.json(
      agents.map((agent) => buildAgentResponse(agent, agent.userId))
    );
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
};

export const getAgentById = async (req, res) => {
  try {
    const agent = await AgentProfile.findOne({ _id: req.params.agentId, createdBy: req.user.id })
      .populate('userId', 'name email firstName lastName role businessType phone city country profilePic avatar createdAt');

    if (!agent) {
      return res.status(404).json({ error: 'Agent not found.' });
    }

    return res.json(buildAgentResponse(agent, agent.userId));
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
};

export const updateAgent = async (req, res) => {
  try {
    const agent = await AgentProfile.findOne({ _id: req.params.agentId, createdBy: req.user.id });
    if (!agent) {
      return res.status(404).json({ error: 'Agent not found.' });
    }

    const user = await User.findById(agent.userId);
    if (!user) {
      return res.status(404).json({ error: 'Linked user account not found.' });
    }

    const nextEmail = normalizeText(req.body.emailId || req.body.email).toLowerCase() || agent.emailId;
    const emailOwner = await User.findOne({ email: nextEmail, _id: { $ne: user._id } });
    if (emailOwner) {
      return res.status(409).json({ error: 'Another user already exists with this email.' });
    }

    const rawFullName = normalizeText(req.body.fullName || req.body.name || req.body.companyName || req.body.firstName);
    let nextFirstName = agent.firstName;
    let nextLastName = agent.lastName;
    let nextFullName = agent.fullName || `${agent.firstName || ''} ${agent.lastName || ''}`.trim();

    if (rawFullName) {
      nextFullName = rawFullName;
      const parts = rawFullName.split(' ');
      nextFirstName = parts[0] || rawFullName;
      nextLastName = parts.slice(1).join(' ') || '';
    }

    const officeLoc = normalizeText(req.body.officeLocation || req.body.office || req.body.location || req.body.city);

    agent.fullName = nextFullName;
    agent.firstName = nextFirstName;
    agent.lastName = nextLastName;
    agent.emailId = nextEmail;
    agent.mobileNumber = normalizeText(req.body.mobileNumber || req.body.mobile) || agent.mobileNumber;
    agent.designation = normalizeText(req.body.designation) || agent.designation;
    agent.office = officeLoc || agent.office;
    agent.officeLocation = officeLoc || agent.officeLocation;
    agent.country = normalizeText(req.body.country) || agent.country;

    if (req.body.companyDocument1 || req.body.document1) {
      agent.companyDocument1 = normalizeText(req.body.companyDocument1 || req.body.document1);
      agent.document1 = agent.companyDocument1;
    }
    if (req.body.companyDocument2 || req.body.document2) {
      agent.companyDocument2 = normalizeText(req.body.companyDocument2 || req.body.document2);
      agent.document2 = agent.companyDocument2;
    }

    if (req.body.authorization) {
      agent.authorization = normalizeAuthorization(req.body.authorization, agent.authorization.toObject?.() || agent.authorization);
    }

    user.firstName = nextFirstName;
    user.lastName = nextLastName;
    user.name = nextFullName;
    user.email = nextEmail;
    user.phone = agent.mobileNumber;
    user.city = officeLoc || user.city;
    user.country = agent.country;
    if (req.body.authorization) {
      user.authorization = agent.authorization;
    }

    // Persist documents on user
    if (agent.companyDocument1 || agent.companyDocument2) {
      const docs = [];
      if (agent.companyDocument1) {
        docs.push({
          label: 'supportingDocument1',
          originalName: agent.companyDocument1.split('/').pop() || 'document1',
          path: agent.companyDocument1
        });
      }
      if (agent.companyDocument2) {
        docs.push({
          label: 'supportingDocument2',
          originalName: agent.companyDocument2.split('/').pop() || 'document2',
          path: agent.companyDocument2
        });
      }
      user.documents = docs;
      user.companyDocument1 = agent.companyDocument1;
      user.companyDocument2 = agent.companyDocument2;
    }

    await user.save();
    await agent.save();

    const updatedUser = await User.findById(user._id).select('name email firstName lastName role businessType phone city country profilePic avatar documents createdAt');

    return res.json({
      message: 'Agent updated successfully.',
      agent: buildAgentResponse(agent, updatedUser)
    });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
};

export const deleteAgent = async (req, res) => {
  try {
    const agent = await AgentProfile.findOne({ _id: req.params.agentId, createdBy: req.user.id });
    if (!agent) {
      return res.status(404).json({ error: 'Agent not found.' });
    }

    await Promise.all([
      AgentProfile.deleteOne({ _id: agent._id }),
      User.deleteOne({ _id: agent.userId }),
      Company.deleteMany({ agentId: agent.userId }),
      UniversityRequest.deleteMany({ agentId: agent.userId })
    ]);

    return res.json({ message: 'Agent deleted successfully.' });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
};

export const getAllAgentsForAdmin = async (req, res) => {
  try {
    // Self-healing: Ensure AgentProfile documents exist for all users with role 'agent'
    const agentUsers = await User.find({ role: 'agent' });
    for (const user of agentUsers) {
      const profileExists = await AgentProfile.exists({ userId: user._id });
      if (!profileExists) {
        const parts = (user.name || '').split(' ');
        const firstName = user.firstName || parts[0] || 'Agent';
        const lastName = user.lastName || parts.slice(1).join(' ') || 'User';

        await AgentProfile.create({
          userId: user._id,
          firstName,
          lastName,
          emailId: user.email,
          mobileNumber: user.phone || 'N/A',
          designation: user.businessType === 'b2b' ? 'B2B Owner' : 'Agent',
          office: user.city || 'N/A',
          country: user.country || 'Not Specified',
          createdBy: user._id,
          complianceScore: 100,
          numberOfAudits: 0,
          activeAlerts: 0,
          riskLevel: 'LOW'
        });
      }
    }

    const queryFilter = {};
    if (req.query.createdBy) {
      queryFilter.createdBy = req.query.createdBy;
    }

    const agents = await AgentProfile.find(queryFilter)
      .sort({ createdAt: -1 })
      .populate('userId', 'name email firstName lastName role businessType phone city country profilePic avatar createdAt')
      .populate('createdBy', 'name email role businessType');

    return res.json(
      agents.map((agent) => buildAgentResponse(agent, agent.userId))
    );
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
};

export const getAgentByIdForAdmin = async (req, res) => {
  try {
    const agent = await AgentProfile.findById(req.params.agentId)
      .populate('userId', 'name email firstName lastName role businessType phone city country profilePic avatar createdAt')
      .populate('createdBy', 'name email role businessType');

    if (!agent) {
      return res.status(404).json({ error: 'Agent not found.' });
    }

    return res.json(buildAgentResponse(agent, agent.userId));
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
};

export const adminUpdateAgent = async (req, res) => {
  try {
    const { agentId } = req.params;
    const agent = await AgentProfile.findById(agentId);
    if (!agent) {
      return res.status(404).json({ error: 'Agent not found.' });
    }

    const user = await User.findById(agent.userId);
    if (!user) {
      return res.status(404).json({ error: 'Linked user account not found.' });
    }

    const nextEmail = normalizeText(req.body.emailId).toLowerCase() || agent.emailId;
    const emailOwner = await User.findOne({ email: nextEmail, _id: { $ne: user._id } });
    if (emailOwner) {
      return res.status(409).json({ error: 'Another user already exists with this email.' });
    }

    const rawFullName = normalizeText(req.body.fullName || req.body.name || `${req.body.firstName || ''} ${req.body.lastName || ''}`.trim());
    let nextFirstName = agent.firstName;
    let nextLastName = agent.lastName;
    let nextFullName = rawFullName || agent.fullName || `${agent.firstName || ''} ${agent.lastName || ''}`.trim();

    if (rawFullName) {
      nextFullName = rawFullName;
      const parts = rawFullName.split(' ');
      nextFirstName = parts[0] || rawFullName;
      nextLastName = parts.slice(1).join(' ') || '';
    } else if (req.body.firstName || req.body.lastName) {
      nextFirstName = normalizeText(req.body.firstName) || agent.firstName;
      nextLastName = normalizeText(req.body.lastName) || agent.lastName;
      nextFullName = `${nextFirstName} ${nextLastName}`.trim();
    }

    const officeLoc = normalizeText(req.body.officeLocation || req.body.office || req.body.location || req.body.city);

    agent.fullName = nextFullName;
    agent.firstName = nextFirstName;
    agent.lastName = nextLastName;
    agent.emailId = nextEmail;
    agent.mobileNumber = normalizeText(req.body.mobileNumber) || agent.mobileNumber;
    agent.designation = normalizeText(req.body.designation) || agent.designation;
    agent.office = officeLoc || agent.office;
    agent.officeLocation = officeLoc || agent.officeLocation;
    agent.country = normalizeText(req.body.country) || agent.country;

    if (req.body.companyDocument1 || req.body.document1) {
      agent.companyDocument1 = normalizeText(req.body.companyDocument1 || req.body.document1);
      agent.document1 = agent.companyDocument1;
    }
    if (req.body.companyDocument2 || req.body.document2) {
      agent.companyDocument2 = normalizeText(req.body.companyDocument2 || req.body.document2);
      agent.document2 = agent.companyDocument2;
    }

    if (req.body.authorization) {
      agent.authorization = normalizeAuthorization(req.body.authorization, agent.authorization?.toObject?.() || agent.authorization);
    }

    user.firstName = nextFirstName;
    user.lastName = nextLastName;
    user.name = nextFullName;
    user.email = nextEmail;
    user.phone = agent.mobileNumber !== 'N/A' ? agent.mobileNumber : user.phone;
    user.country = agent.country !== 'N/A' ? agent.country : user.country;
    user.city = officeLoc !== 'N/A' ? officeLoc : user.city;
    if (req.body.authorization) {
      user.authorization = agent.authorization;
    }

    // Persist documents on user
    if (agent.companyDocument1 || agent.companyDocument2) {
      const docs = [];
      if (agent.companyDocument1) {
        docs.push({
          label: 'supportingDocument1',
          originalName: agent.companyDocument1.split('/').pop() || 'document1',
          path: agent.companyDocument1
        });
      }
      if (agent.companyDocument2) {
        docs.push({
          label: 'supportingDocument2',
          originalName: agent.companyDocument2.split('/').pop() || 'document2',
          path: agent.companyDocument2
        });
      }
      user.documents = docs;
      user.companyDocument1 = agent.companyDocument1;
      user.companyDocument2 = agent.companyDocument2;
    }

    await user.save();
    await agent.save();

    const updatedUser = await User.findById(user._id).select('name email firstName lastName role businessType phone city country profilePic avatar documents createdAt');

    return res.json({
      message: 'Agent updated successfully.',
      agent: buildAgentResponse(agent, updatedUser)
    });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
};

export const adminDeleteAgent = async (req, res) => {
  try {
    const { agentId } = req.params;
    const agent = await AgentProfile.findById(agentId);
    if (!agent) {
      return res.status(404).json({ error: 'Agent not found.' });
    }

    const deletePromises = [
      AgentProfile.deleteOne({ _id: agent._id })
    ];

    if (agent.userId) {
      deletePromises.push(User.deleteOne({ _id: agent.userId }));
      deletePromises.push(Company.deleteMany({ agentId: agent.userId }));
      deletePromises.push(UniversityRequest.deleteMany({ agentId: agent.userId }));
    }

    await Promise.allSettled(deletePromises);

    return res.json({ message: 'Agent deleted successfully.' });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
};