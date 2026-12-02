import nodemailer from 'nodemailer';

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST || 'smtp.gmail.com',
  port: parseInt(process.env.SMTP_PORT || '587'),
  secure: process.env.SMTP_SECURE === 'true',
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_PASSWORD
  }
});

export const sendOtpEmail = async (email, otp, userName) => {
  const mailOptions = {
    from: process.env.EMAIL_FROM || process.env.EMAIL_USER,
    to: email,
    subject: 'Password Reset OTP',
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h2 style="color: #333;">Password Reset Request</h2>
        <p>Hi ${userName},</p>
        <p>We received a request to reset your password. Use the OTP below to proceed:</p>
        <div style="background-color: #f0f0f0; padding: 20px; border-radius: 5px; text-align: center; margin: 20px 0;">
          <h1 style="color: #007bff; letter-spacing: 5px; margin: 0;">${otp}</h1>
        </div>
        <p>This OTP is valid for 10 minutes.</p>
        <p>If you did not request a password reset, please ignore this email.</p>
        <hr style="border: none; border-top: 1px solid #ddd; margin: 30px 0;">
        <p style="color: #666; font-size: 12px;">This is an automated email. Please do not reply.</p>
      </div>
    `
  };

  return transporter.sendMail(mailOptions);
};

export const verifyTransporter = async () => {
  try {
    await transporter.verify();
    console.log('Email service is ready');
    return true;
  } catch (error) {
    console.error('Email service error:', error.message);
    return false;
  }
};

export const sendAgentCredentialsEmail = async ({ email, fullName, password }) => {
  const appName = process.env.APP_NAME || 'AEGA';
  const mailOptions = {
    from: process.env.EMAIL_FROM || process.env.EMAIL_USER,
    to: email,
    subject: `${appName} Agent Account Credentials`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h2 style="color: #333;">Welcome to ${appName}</h2>
        <p>Hi ${fullName},</p>
        <p>Your agent account has been created successfully.</p>
        <div style="background-color: #f0f0f0; padding: 16px; border-radius: 6px; margin: 16px 0;">
          <p style="margin: 4px 0;"><strong>Email:</strong> ${email}</p>
          <p style="margin: 4px 0;"><strong>Temporary Password:</strong> ${password}</p>
        </div>
        <p>Please login and change your password immediately.</p>
        <hr style="border: none; border-top: 1px solid #ddd; margin: 24px 0;">
        <p style="color: #666; font-size: 12px;">This is an automated email. Please do not reply.</p>
      </div>
    `
  };

  if (process.env.EMAIL_USER && process.env.EMAIL_PASSWORD) {
    setImmediate(() => {
      transporter.sendMail(mailOptions).catch((err) => {
        console.error('[EMAIL ERROR] Failed to send agent credentials email:', err.message);
      });
    });
  }
  return Promise.resolve({ simulated: true, to: email, subject: mailOptions.subject });
};

export const sendComplaintReplyEmail = async ({ email, fullName, complaintReference, replyMessage }) => {
  const appName = process.env.APP_NAME || 'AEGA';
  const fromEmail = process.env.EMAIL_FROM || process.env.EMAIL_USER || 'no-reply@aega.com';
  const mailOptions = {
    from: `${appName} Support <${fromEmail}>`,
    to: email,
    subject: `${appName} Enquiry / Complaint Response${complaintReference ? ` - ${complaintReference}` : ''}`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #eee; border-radius: 8px; overflow: hidden;">
        <div style="background-color: #03081D; padding: 20px; text-align: center;">
          <h2 style="color: #F68E2D; margin: 0;">${appName} Support Response</h2>
        </div>
        <div style="padding: 24px; background-color: #ffffff;">
          <p style="color: #333; font-size: 16px;">Dear ${fullName || 'Valued User'},</p>
          <p style="color: #555; line-height: 1.6;">Thank you for reaching out to us. We have reviewed your enquiry${complaintReference ? ` (Ref: <strong>${complaintReference}</strong>)` : ''} and provided the following response:</p>
          <div style="background-color: #f7f7f7; border-left: 4px solid #F68E2D; padding: 16px; border-radius: 4px; margin: 20px 0; color: #222; font-size: 15px; line-height: 1.6; white-space: pre-wrap;">${replyMessage}</div>
          <p style="color: #555; line-height: 1.6;">If you have any further questions or require additional assistance, please reply directly to this email or visit our portal.</p>
          <p style="color: #333; margin-top: 24px;">Kind regards,<br/><strong>${appName} Support Team</strong></p>
        </div>
        <div style="background-color: #f9f9f9; padding: 12px; text-align: center; border-top: 1px solid #eee;">
          <p style="color: #888; font-size: 12px; margin: 0;">This is an automated notification from ${appName}.</p>
        </div>
      </div>
    `
  };

  console.log(`[EMAIL DISPATCH] Triggering reply email to ${email} for enquiry ref ${complaintReference || 'N/A'}`);
  if (process.env.EMAIL_USER && process.env.EMAIL_PASSWORD) {
    return transporter.sendMail(mailOptions);
  }
  return Promise.resolve({ simulated: true, to: email, subject: mailOptions.subject });
};

export const sendUniversityCredentialsEmail = async ({ email, fullName, password }) => {
  const appName = process.env.APP_NAME || 'AEGA';
  const mailOptions = {
    from: process.env.EMAIL_FROM || process.env.EMAIL_USER,
    to: email,
    subject: `${appName} University Account Credentials`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h2 style="color: #333;">Welcome to ${appName}</h2>
        <p>Hi ${fullName},</p>
        <p>Your university account has been created successfully.</p>
        <div style="background-color: #f0f0f0; padding: 16px; border-radius: 6px; margin: 16px 0;">
          <p style="margin: 4px 0;"><strong>Email:</strong> ${email}</p>
          <p style="margin: 4px 0;"><strong>Temporary Password:</strong> ${password}</p>
        </div>
        <p>Please login and change your password immediately.</p>
        <hr style="border: none; border-top: 1px solid #ddd; margin: 24px 0;">
        <p style="color: #666; font-size: 12px;">This is an automated email. Please do not reply.</p>
      </div>
    `
  };

  if (process.env.EMAIL_USER && process.env.EMAIL_PASSWORD) {
    setImmediate(() => {
      transporter.sendMail(mailOptions).catch((err) => {
        console.error('[EMAIL ERROR] Failed to send university credentials email:', err.message);
      });
    });
  }
  return Promise.resolve({ simulated: true, to: email, subject: mailOptions.subject });
};

export const sendUniversityAcceptEmail = async ({ email, name, notes }) => {
  const appName = process.env.APP_NAME || 'AEGA';
  const mailOptions = {
    from: process.env.EMAIL_FROM || process.env.EMAIL_USER,
    to: email,
    subject: `${appName} University Account Approved`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h2 style="color: #28a745;">Congratulations! Account Approved</h2>
        <p>Hi ${name},</p>
        <p>Your university account has been accepted by the admin.</p>
        ${notes ? `<div style="background-color: #f7f7f7; padding: 16px; border-radius: 6px; margin: 16px 0;">
          <strong>Admin Notes:</strong><br/>
          ${notes}
        </div>` : ''}
        <p>You can now log in to the AEGA platform using your registered credentials.</p>
        <hr style="border: none; border-top: 1px solid #ddd; margin: 24px 0;">
        <p style="color: #666; font-size: 12px;">This is an automated email. Please do not reply.</p>
      </div>
    `
  };

  return transporter.sendMail(mailOptions);
};

export const sendUniversityRejectEmail = async ({ email, name, reason, notes }) => {
  const appName = process.env.APP_NAME || 'AEGA';
  const mailOptions = {
    from: process.env.EMAIL_FROM || process.env.EMAIL_USER,
    to: email,
    subject: `${appName} University Account Status`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h2 style="color: #dc3545;">Account Registration Update</h2>
        <p>Hi ${name},</p>
        <p>Your university account registration was reviewed and is currently not accepted.</p>
        <div style="background-color: #f7f7f7; padding: 16px; border-radius: 6px; margin: 16px 0;">
          <strong>Reason:</strong> ${reason || 'Does not meet requirements'}<br/>
          ${notes ? `<strong>Notes:</strong> ${notes}` : ''}
        </div>
        <p>Please contact our support team if you believe this is an error or need further clarification.</p>
        <hr style="border: none; border-top: 1px solid #ddd; margin: 24px 0;">
        <p style="color: #666; font-size: 12px;">This is an automated email. Please do not reply.</p>
      </div>
    `
  };

  return transporter.sendMail(mailOptions);
};

export const sendComplaintRaisedEmail = async ({ email, targetName, typeOfComplaint, description }) => {
  const appName = process.env.APP_NAME || 'AEGA';
  const fromEmail = process.env.EMAIL_FROM || process.env.EMAIL_USER || 'no-reply@aega.com';
  const mailOptions = {
    from: `${appName} Compliance <${fromEmail}>`,
    to: email,
    subject: `[${appName} Compliance Notice] New Complaint Notification - ${typeOfComplaint}`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #eee; border-radius: 8px; overflow: hidden;">
        <div style="background-color: #03081D; padding: 20px; text-align: center;">
          <h2 style="color: #F68E2D; margin: 0;">${appName} Compliance Notification</h2>
        </div>
        <div style="padding: 24px; background-color: #ffffff;">
          <p style="color: #333; font-size: 16px;">Dear ${targetName || 'Valued Partner'},</p>
          <p style="color: #555; line-height: 1.6;">A compliance notice / complaint has been registered regarding your account:</p>
          <div style="background-color: #fef7f0; border-left: 4px solid #F68E2D; padding: 16px; border-radius: 4px; margin: 20px 0;">
            <p style="margin: 0 0 8px 0; color: #333;"><strong>Type of Complaint:</strong> ${typeOfComplaint}</p>
            <p style="margin: 0; color: #555; line-height: 1.5; white-space: pre-wrap;"><strong>Details:</strong> ${description}</p>
          </div>
          <p style="color: #555; line-height: 1.6;">Please review your account and compliance records in the portal, or contact the compliance team for clarification.</p>
          <p style="color: #333; margin-top: 24px;">Kind regards,<br/><strong>${appName} Compliance & Audit Team</strong></p>
        </div>
        <div style="background-color: #f9f9f9; padding: 12px; text-align: center; border-top: 1px solid #eee;">
          <p style="color: #888; font-size: 12px; margin: 0;">This is an automated notification from ${appName}.</p>
        </div>
      </div>
    `
  };

  console.log(`[EMAIL DISPATCH] Triggering complaint notification email to ${email}`);
  if (process.env.EMAIL_USER && process.env.EMAIL_PASSWORD) {
    try {
      return await transporter.sendMail(mailOptions);
    } catch (err) {
      console.warn(`[EMAIL DISPATCH ERROR] Error sending complaint email to ${email}:`, err.message);
      return { simulated: false, error: err.message, to: email };
    }
  }
  return Promise.resolve({ simulated: true, to: email });
};

export const sendComplaintSubmittedConfirmationEmail = async ({ email, fullName, complaintId, typeOfComplaint, targetName }) => {
  const appName = process.env.APP_NAME || 'AEGA';
  const mailOptions = {
    from: process.env.EMAIL_FROM || process.env.EMAIL_USER,
    to: email,
    subject: `[${appName}] Complaint Submission Confirmation - Ref: ${complaintId}`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #eee; border-radius: 8px; overflow: hidden;">
        <div style="background-color: #03081D; padding: 20px; text-align: center;">
          <h2 style="color: #F68E2D; margin: 0;">${appName} Complaint Confirmation</h2>
        </div>
        <div style="padding: 24px; background-color: #ffffff;">
          <p style="color: #333; font-size: 16px;">Dear ${fullName || 'Valued User'},</p>
          <p style="color: #555; line-height: 1.6;">Thank you for submitting your complaint. We have received your complaint and our compliance team will review it thoroughly.</p>
          <div style="background-color: #f7f7f7; border-left: 4px solid #F68E2D; padding: 16px; border-radius: 4px; margin: 20px 0;">
            <p style="margin: 4px 0;"><strong>Complaint Reference:</strong> ${complaintId}</p>
            <p style="margin: 4px 0;"><strong>Subject / Type:</strong> ${typeOfComplaint}</p>
            ${targetName ? `<p style="margin: 4px 0;"><strong>Target Entity:</strong> ${targetName}</p>` : ''}
            <p style="margin: 4px 0;"><strong>Status:</strong> Submitted / In Review</p>
          </div>
          <p style="color: #555; line-height: 1.6;">We will notify you once there is an update on your complaint.</p>
          <p style="color: #333; margin-top: 24px;">Kind regards,<br/><strong>${appName} Compliance Team</strong></p>
        </div>
        <div style="background-color: #f9f9f9; padding: 12px; text-align: center; border-top: 1px solid #eee;">
          <p style="color: #888; font-size: 12px; margin: 0;">This is an automated confirmation from ${appName}.</p>
        </div>
      </div>
    `
  };

  if (process.env.EMAIL_USER && process.env.EMAIL_PASSWORD) {
    return transporter.sendMail(mailOptions);
  }
  return Promise.resolve({ simulated: true, to: email, subject: mailOptions.subject });
};

export const sendContactInquiryEmail = async ({ name, email, phone, subject, message }) => {
  const appName = process.env.APP_NAME || 'AEGA';
  const supportEmail = process.env.SUPPORT_EMAIL || process.env.EMAIL_USER;
  const mailOptions = {
    from: process.env.EMAIL_FROM || process.env.EMAIL_USER,
    to: supportEmail,
    replyTo: email,
    subject: `[${appName} Support Inquiry] ${subject || 'New Contact Request'}`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #eee; padding: 20px; border-radius: 8px;">
        <h2 style="color: #F58A07; border-bottom: 2px solid #F58A07; padding-bottom: 10px; margin-top: 0;">New Support Inquiry</h2>
        <p>You have received a new contact submission from the public marketing site:</p>
        <table style="width: 100%; border-collapse: collapse; margin: 20px 0;">
          <tr>
            <td style="padding: 8px 0; font-weight: bold; width: 120px; border-bottom: 1px solid #f4f4f4;">Name:</td>
            <td style="padding: 8px 0; border-bottom: 1px solid #f4f4f4;">${name}</td>
          </tr>
          <tr>
            <td style="padding: 8px 0; font-weight: bold; border-bottom: 1px solid #f4f4f4;">Email:</td>
            <td style="padding: 8px 0; border-bottom: 1px solid #f4f4f4;"><a href="mailto:${email}">${email}</a></td>
          </tr>
          <tr>
            <td style="padding: 8px 0; font-weight: bold; border-bottom: 1px solid #f4f4f4;">Phone:</td>
            <td style="padding: 8px 0; border-bottom: 1px solid #f4f4f4;">${phone || 'N/A'}</td>
          </tr>
          <tr>
            <td style="padding: 8px 0; font-weight: bold; border-bottom: 1px solid #f4f4f4;">Subject:</td>
            <td style="padding: 8px 0; border-bottom: 1px solid #f4f4f4;">${subject || 'N/A'}</td>
          </tr>
        </table>
        <div style="background-color: #f9f9f9; padding: 15px; border-radius: 6px; border-left: 4px solid #F58A07; margin-top: 20px;">
          <strong style="display: block; margin-bottom: 10px; color: #555;">Message:</strong>
          <p style="margin: 0; white-space: pre-wrap; color: #333; line-height: 1.6;">${message}</p>
        </div>
        <hr style="border: none; border-top: 1px solid #eee; margin: 30px 0;">
        <p style="color: #888; font-size: 11px; text-align: center; margin-bottom: 0;">This email was generated automatically by the ${appName} Contact Form.</p>
      </div>
    `
  };

  return transporter.sendMail(mailOptions);
};

export const sendNewsletterEmail = async ({ email, subject, content }) => {
  const appName = process.env.APP_NAME || 'AEGA';
  const fromEmail = process.env.EMAIL_FROM || process.env.EMAIL_USER || 'no-reply@aega.com';
  const mailOptions = {
    from: `${appName} Updates <${fromEmail}>`,
    to: email,
    subject: subject,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; line-height: 1.6; color: #333;">
        <div style="background-color: #03081D; padding: 25px; text-align: center; border-radius: 8px 8px 0 0;">
          <h1 style="color: #fff; margin: 0; font-size: 24px; font-weight: bold; text-transform: uppercase; letter-spacing: 1px;">${appName} Updates</h1>
        </div>
        <div style="padding: 24px; border: 1px solid #eee; border-top: none; border-radius: 0 0 8px 8px; background-color: #fff;">
          ${content.replace(/\n/g, '<br/>')}
        </div>
        <hr style="border: none; border-top: 1px solid #eee; margin: 24px 0;">
        <p style="color: #999; font-size: 11px; text-align: center; margin-bottom: 0;">
          You received this email because you subscribed to receive updates from ${appName}.
        </p>
      </div>
    `
  };

  console.log(`[NEWSLETTER DISPATCH] Dispatching newsletter to ${email} (Subject: ${subject})`);
  if (process.env.EMAIL_USER && process.env.EMAIL_PASSWORD) {
    try {
      return await transporter.sendMail(mailOptions);
    } catch (err) {
      console.warn(`[NEWSLETTER ERROR] Error sending to ${email}:`, err.message);
      return { simulated: false, error: err.message, to: email };
    }
  }

  return { simulated: true, to: email, subject };
};


export const sendStudentInterviewInvitationEmail = async ({
  email,
  studentName,
  agentName,
  interviewLink,
  expiresAt,
  scheduledAt,
  timezone,
  instructions = []
}) => {
  const appName = process.env.APP_NAME || 'AEGA';
  const fromEmail = process.env.EMAIL_FROM || process.env.EMAIL_USER || 'no-reply@aega.world';
  const expiryStr = expiresAt ? new Date(expiresAt).toUTCString() : '72 hours from receipt';
  const scheduleBlock = scheduledAt
    ? `<p style="margin: 6px 0;"><strong>Scheduled Slot:</strong> ${new Date(scheduledAt).toUTCString()} (${timezone || 'UTC'})</p>`
    : '';
  const instructionsHtml = Array.isArray(instructions) && instructions.length > 0
    ? `<ul style="padding-left: 18px; color: #444; line-height: 1.6;">${instructions
        .map((item) => `<li><strong>${item.title}:</strong> ${item.description}</li>`)
        .join('')}</ul>`
    : '';

  const mailOptions = {
    from: `${appName} Admissions <${fromEmail}>`,
    to: email,
    subject: `[${appName}] AI Pre-CAS Student Interview Invitation`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 620px; margin: 0 auto; border: 1px solid #e5e7eb; border-radius: 8px; overflow: hidden;">
        <div style="background-color: #03081D; padding: 24px; text-align: center;">
          <h2 style="color: #F7941D; margin: 0; letter-spacing: 0.5px;">AEGA AI Student Interview</h2>
        </div>
        <div style="padding: 24px; background-color: #ffffff; color: #222;">
          <p style="font-size: 16px;">Dear <strong>${studentName || 'Student'}</strong>,</p>
          <p style="line-height: 1.6; color: #444;">
            You have been invited${agentName ? ` by <strong>${agentName}</strong>` : ''} to complete your AEGA AI Voice Readiness Interview.
          </p>
          <div style="background-color: #f8fafc; border-left: 4px solid #F7941D; padding: 14px 16px; border-radius: 4px; margin: 18px 0;">
            ${scheduleBlock}
            <p style="margin: 6px 0;"><strong>Link Expires:</strong> ${expiryStr}</p>
          </div>
          ${instructionsHtml ? `<h3 style="font-size: 14px; color: #03081D; margin-top: 20px;">Interview Instructions</h3>${instructionsHtml}` : ''}
          <div style="text-align: center; margin: 28px 0;">
            <a href="${interviewLink}" style="background-color: #F7941D; color: #ffffff; text-decoration: none; padding: 14px 28px; border-radius: 6px; font-weight: bold; display: inline-block;">
              Open Interview Portal
            </a>
          </div>
          <p style="font-size: 12px; color: #666; word-break: break-all;">
            If the button does not work, copy and paste this secure link into your browser:<br/>
            <a href="${interviewLink}">${interviewLink}</a>
          </p>
        </div>
        <div style="background-color: #f9fafb; padding: 12px; text-align: center; border-top: 1px solid #e5e7eb;">
          <p style="color: #888; font-size: 12px; margin: 0;">Automated invitation from ${appName}.</p>
        </div>
      </div>
    `
  };

  if (process.env.EMAIL_USER && process.env.EMAIL_PASSWORD) {
    try {
      return await transporter.sendMail(mailOptions);
    } catch (err) {
      console.warn('[INTERVIEW EMAIL ERROR] Failed to send invitation:', err.message);
      return { simulated: false, error: err.message, to: email };
    }
  }
  console.log(`[SIMULATED EMAIL] Interview invitation to ${email}: ${interviewLink}`);
  return { simulated: true, to: email, subject: mailOptions.subject, interviewLink };
};

export const sendStudentInterviewRescheduledEmail = async ({
  email,
  studentName,
  agentName,
  interviewLink,
  previousScheduledAt,
  newScheduledAt,
  timezone,
  expiresAt,
  reason
}) => {
  const appName = process.env.APP_NAME || 'AEGA';
  const fromEmail = process.env.EMAIL_FROM || process.env.EMAIL_USER || 'no-reply@aega.world';

  const mailOptions = {
    from: `${appName} Admissions <${fromEmail}>`,
    to: email,
    subject: `[${appName}] Your AI Student Interview Has Been Rescheduled`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 620px; margin: 0 auto; border: 1px solid #e5e7eb; border-radius: 8px; overflow: hidden;">
        <div style="background-color: #03081D; padding: 24px; text-align: center;">
          <h2 style="color: #F7941D; margin: 0;">Interview Rescheduled</h2>
        </div>
        <div style="padding: 24px; background-color: #ffffff; color: #222;">
          <p style="font-size: 16px;">Dear <strong>${studentName || 'Student'}</strong>,</p>
          <p style="line-height: 1.6; color: #444;">
            Your AEGA AI Student Interview${agentName ? ` with <strong>${agentName}</strong>` : ''} has been rescheduled.
          </p>
          <div style="background-color: #f8fafc; border-left: 4px solid #F7941D; padding: 14px 16px; border-radius: 4px; margin: 18px 0;">
            ${previousScheduledAt ? `<p style="margin: 6px 0;"><strong>Previous Time:</strong> ${new Date(previousScheduledAt).toUTCString()}</p>` : ''}
            <p style="margin: 6px 0;"><strong>New Scheduled Time:</strong> ${new Date(newScheduledAt).toUTCString()} (${timezone || 'UTC'})</p>
            ${expiresAt ? `<p style="margin: 6px 0;"><strong>Link Expires:</strong> ${new Date(expiresAt).toUTCString()}</p>` : ''}
            ${reason ? `<p style="margin: 6px 0;"><strong>Note:</strong> ${reason}</p>` : ''}
          </div>
          <div style="text-align: center; margin: 26px 0;">
            <a href="${interviewLink}" style="background-color: #F7941D; color: #ffffff; text-decoration: none; padding: 14px 28px; border-radius: 6px; font-weight: bold; display: inline-block;">
              Confirm & Join Interview
            </a>
          </div>
        </div>
      </div>
    `
  };

  if (process.env.EMAIL_USER && process.env.EMAIL_PASSWORD) {
    try {
      return await transporter.sendMail(mailOptions);
    } catch (err) {
      console.warn('[INTERVIEW EMAIL ERROR] Failed to send reschedule notice:', err.message);
      return { simulated: false, error: err.message, to: email };
    }
  }
  console.log(`[SIMULATED EMAIL] Interview rescheduled for ${email}: ${newScheduledAt}`);
  return { simulated: true, to: email, subject: mailOptions.subject };
};

export const sendStudentInterviewCancelledEmail = async ({
  email,
  studentName,
  agentName,
  reason
}) => {
  const appName = process.env.APP_NAME || 'AEGA';
  const fromEmail = process.env.EMAIL_FROM || process.env.EMAIL_USER || 'no-reply@aega.world';

  const mailOptions = {
    from: `${appName} Admissions <${fromEmail}>`,
    to: email,
    subject: `[${appName}] AI Student Interview Cancelled`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 620px; margin: 0 auto; border: 1px solid #e5e7eb; border-radius: 8px; overflow: hidden;">
        <div style="background-color: #03081D; padding: 24px; text-align: center;">
          <h2 style="color: #E03137; margin: 0;">Interview Cancelled</h2>
        </div>
        <div style="padding: 24px; background-color: #ffffff; color: #222;">
          <p style="font-size: 16px;">Dear <strong>${studentName || 'Student'}</strong>,</p>
          <p style="line-height: 1.6; color: #444;">
            Your scheduled AEGA AI Student Interview${agentName ? ` arranged by <strong>${agentName}</strong>` : ''} has been cancelled.
          </p>
          ${reason ? `<div style="background-color: #fef2f2; border-left: 4px solid #E03137; padding: 14px 16px; border-radius: 4px; margin: 18px 0;"><strong>Reason:</strong> ${reason}</div>` : ''}
          <p style="color: #555;">Please contact your recruitment counsellor if a new invitation is required.</p>
        </div>
      </div>
    `
  };

  if (process.env.EMAIL_USER && process.env.EMAIL_PASSWORD) {
    try {
      return await transporter.sendMail(mailOptions);
    } catch (err) {
      console.warn('[INTERVIEW EMAIL ERROR] Failed to send cancellation notice:', err.message);
      return { simulated: false, error: err.message, to: email };
    }
  }
  console.log(`[SIMULATED EMAIL] Interview cancelled for ${email}`);
  return { simulated: true, to: email, subject: mailOptions.subject };
};

export const sendAgentInterviewCompletedEmail = async ({
  email,
  agentName,
  studentName,
  overallScore,
  recommendation
}) => {
  const appName = process.env.APP_NAME || 'AEGA';
  const fromEmail = process.env.EMAIL_FROM || process.env.EMAIL_USER || 'no-reply@aega.world';

  const mailOptions = {
    from: `${appName} Admissions <${fromEmail}>`,
    to: email,
    subject: `[${appName}] AI Interview Report Ready - ${studentName}`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 620px; margin: 0 auto; border: 1px solid #e5e7eb; border-radius: 8px; overflow: hidden;">
        <div style="background-color: #03081D; padding: 24px; text-align: center;">
          <h2 style="color: #F7941D; margin: 0;">Student AI Interview Completed</h2>
        </div>
        <div style="padding: 24px; background-color: #ffffff; color: #222;">
          <p>Hi <strong>${agentName || 'Agent'}</strong>,</p>
          <p><strong>${studentName}</strong> has completed their AI Student Interview.</p>
          <div style="background-color: #f8fafc; border-left: 4px solid #22C55E; padding: 14px 16px; border-radius: 4px; margin: 18px 0;">
            ${typeof overallScore === 'number' ? `<p style="margin: 6px 0;"><strong>Overall Score:</strong> ${overallScore}/100</p>` : ''}
            ${recommendation ? `<p style="margin: 6px 0;"><strong>Recommendation:</strong> ${recommendation}</p>` : ''}
          </div>
          <p>Sign in to Student Management in the AEGA dashboard to review the full transcript and structured evaluation report.</p>
        </div>
      </div>
    `
  };

  if (process.env.EMAIL_USER && process.env.EMAIL_PASSWORD) {
    try {
      return await transporter.sendMail(mailOptions);
    } catch (err) {
      console.warn('[INTERVIEW EMAIL ERROR] Failed to notify agent:', err.message);
      return { simulated: false, error: err.message, to: email };
    }
  }
  console.log(`[SIMULATED EMAIL] Agent notification to ${email} for ${studentName}`);
  return { simulated: true, to: email, subject: mailOptions.subject };
};
