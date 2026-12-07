const { Resend } = require('resend');
const SummitRegistration = require('../models/SummitRegistration');
const SummitFeedbackGreetingDelivery = require('../models/SummitFeedbackGreetingDelivery');

const CAMPAIGN_KEY = 'investor-mission-2026-feedback-greetings';
const DEFAULT_SENDER_EMAIL = 'info@halalwealth.finance';
const DEFAULT_FROM_NAME = 'Solidarity | Investor Mission 2026';

const DEFAULT_SUBJECT = 'Thank You for Being Part of Our Summit!';
const DEFAULT_FEEDBACK_URL =
  'https://docs.google.com/forms/d/e/1FAIpQLSdchHfE3UXMmWpRCBfKvHKyX_viBRvk-fdAJSQDIQgXIZ2joA/viewform';

const DEFAULT_BODY_TEMPLATE = `Assalamu Alaikum {{participantName}},

Alhamdulillah! We sincerely thank you for participating in our Summit.

Your presence and participation made this gathering meaningful. We hope the sessions, discussions, and shared insights were beneficial to you.

We would love to hear your feedback about the event. Your valuable suggestions and thoughts will help Solidarity and our team improve future programs and serve participants better.

Please take a few moments to share your feedback using the link below:

[Share Your Feedback]

Feedback Link: {{feedbackUrl}}

We would also be delighted to receive your greetings, reflections, and thoughts about the Summit.

May Allah bless you, increase you in beneficial knowledge, and guide us all towards goodness.

JazakAllahu Khairan for joining us.

Warm regards,

Solidarity & Investor Mission 2026 Organising Team`;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function readFirstDefined(environment, keys) {
  for (const key of keys) {
    const value = environment?.[key];
    if (value !== undefined && value !== null && String(value).trim() !== '') {
      return String(value).trim();
    }
  }
  return '';
}

function escapeHtml(value) {
  return String(value || '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character]);
}

function sanitizeMessage(msg) {
  if (!msg) return '';
  return String(msg)
    .replace(/re_[a-zA-Z0-9_]{6,}/g, 're_***')
    .replace(/Bearer\s+[a-zA-Z0-9_.-]+/gi, 'Bearer ***')
    .replace(/key-[a-zA-Z0-9_]{6,}/g, 'key-***')
    .replace(/xkeysib-[a-zA-Z0-9_]{6,}/g, 'xkeysib-***');
}

function resolveSenderConfig(environment = process.env) {
  const rawSender = readFirstDefined(environment, [
    'INVESTOR_MISSION_EMAIL_FROM',
    'EMAIL_FROM',
    'RESEND_FROM',
    'MAIL_FROM',
  ]) || DEFAULT_SENDER_EMAIL;

  const configuredName = readFirstDefined(environment, [
    'SOLIDARITY_FEEDBACK_FROM_NAME',
    'SUMMIT_FEEDBACK_FROM_NAME',
  ]) || DEFAULT_FROM_NAME;

  const fromAddress = rawSender.includes('<')
    ? rawSender.replace(/^.*<([^>]+)>.*$/, '$1').trim()
    : rawSender.trim();

  return {
    fromName: configuredName.trim(),
    fromAddress,
  };
}

function getResendApiKey(environment = process.env) {
  return readFirstDefined(environment, ['RESEND_API_KEY', 'EMAIL_API_KEY']);
}

function validateFeedbackUrl(rawUrl) {
  const cleanUrl = String(rawUrl || '').trim();
  if (!cleanUrl) return DEFAULT_FEEDBACK_URL;
  if (!/^https?:\/\/[^\s]+$/i.test(cleanUrl)) {
    const err = new Error('Feedback Form URL must start with http:// or https:// and contain no spaces.');
    err.statusCode = 400;
    throw err;
  }
  return cleanUrl;
}

function isConfirmedSummitParticipant(reg = {}) {
  return Boolean(
    (reg.registrationApproved && reg.paymentApproved) ||
    (reg.registrationStatus === 'CONFIRMED' && reg.paymentStatus === 'PAID') ||
    (reg.status === 'Confirmed' && reg.paymentStatus === 'PAID') ||
    reg.status === 'Checked-In'
  );
}

function formatParagraphToHtml(paragraph, safeUrl) {
  const trimmed = paragraph.trim();
  if (!trimmed) return '';

  // Dedicated CTA button block when the admin keeps [Share Your Feedback] on its own paragraph
  if (/^\[Share Your Feedback\]$/i.test(trimmed)) {
    return `
      <div style="margin:24px 0;text-align:center;">
        <a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;background-color:#138C3B;color:#FFFFFF;font-size:15px;font-weight:800;letter-spacing:0.4px;text-decoration:none;padding:14px 30px;border-radius:8px;border:2px solid #80DF35;">
          Share Your Feedback
        </a>
      </div>`;
  }

  // Escape HTML first, then linkify http(s) URLs and inline CTA token safely
  let escaped = escapeHtml(trimmed).replace(/\r?\n/g, '<br />');
  escaped = escaped.replace(
    /(https?:\/\/[^\s<]+)/gi,
    (url) => `<a href="${url}" target="_blank" rel="noopener noreferrer" style="color:#138C3B;font-weight:600;text-decoration:underline;word-break:break-all;">${url}</a>`
  );
  escaped = escaped.replace(
    /\[Share Your Feedback\]/gi,
    `<a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;background-color:#138C3B;color:#FFFFFF;font-size:14px;font-weight:700;text-decoration:none;padding:10px 20px;border-radius:6px;border:1.5px solid #80DF35;">Share Your Feedback</a>`
  );

  return `<p style="margin:0 0 16px;color:#334155;font-size:15px;line-height:1.7;">${escaped}</p>`;
}

/**
 * Builds personalized subject, plaintext, and Plus Jakarta Sans HTML email content.
 */
function buildFeedbackGreetingEmail({
  subject = DEFAULT_SUBJECT,
  bodyText = DEFAULT_BODY_TEMPLATE,
  feedbackUrl = DEFAULT_FEEDBACK_URL,
  participantName = 'Valued Participant',
} = {}) {
  const cleanSubject = String(subject || '').trim() || DEFAULT_SUBJECT;
  const cleanUrl = validateFeedbackUrl(feedbackUrl);
  const cleanName = String(participantName || '').trim() || 'Valued Participant';
  const rawBody = String(bodyText || '').trim() || DEFAULT_BODY_TEMPLATE;

  const personalizedRawBody = rawBody
    .replace(/\{\{\s*participantName\s*\}\}/gi, cleanName)
    .replace(/\{\{\s*feedbackUrl\s*\}\}/gi, cleanUrl);

  const personalizedSubject = cleanSubject
    .replace(/\{\{\s*participantName\s*\}\}/gi, cleanName);

  // Plaintext version replaces button token cleanly
  const text = personalizedRawBody.replace(
    /\[Share Your Feedback\]/gi,
    `Share Your Feedback: ${cleanUrl}`
  );

  const safeUrl = escapeHtml(cleanUrl);
  const safeSubject = escapeHtml(personalizedSubject);
  const paragraphs = personalizedRawBody.split(/\r?\n\s*\r?\n/);
  const bodyHtml = paragraphs
    .map((p) => formatParagraphToHtml(p, safeUrl))
    .filter(Boolean)
    .join('\n');

  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta http-equiv="Content-Type" content="text/html; charset=UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" rel="stylesheet" />
    <title>${safeSubject}</title>
  </head>
  <body style="margin:0;padding:0;background-color:#f1f5f9;color:#1e293b;font-family:'Plus Jakarta Sans',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;line-height:1.6;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;background-color:#f1f5f9;width:100%;">
      <tr>
        <td align="center" style="padding:32px 16px;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;width:100%;max-width:600px;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:16px;overflow:hidden;box-shadow:0 10px 25px rgba(5,55,38,0.06);">
            <tr>
              <td style="padding:30px 28px 22px;background-color:#053726;text-align:center;border-bottom:3px solid #80df35;">
                <p style="margin:0 0 6px;color:#80df35;font-size:11px;font-weight:800;letter-spacing:2px;text-transform:uppercase;">SIO Coimbatore &bull; Solidarity</p>
                <h1 style="margin:0 0 6px;color:#ffffff;font-size:23px;line-height:1.25;font-weight:800;letter-spacing:0.5px;">INVESTOR MISSION 2026</h1>
                <p style="margin:0;color:#d8ae54;font-size:13px;font-weight:700;letter-spacing:1.2px;text-transform:uppercase;">THE HALAL WAY OF INVESTING</p>
              </td>
            </tr>
            <tr>
              <td style="padding:32px 28px;color:#1e293b;font-family:'Plus Jakarta Sans',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
                ${bodyHtml}
              </td>
            </tr>
            <tr>
              <td style="padding:20px 28px;background-color:#f8fafc;border-top:1px solid #e2e8f0;text-align:center;">
                <p style="margin:0 0 4px;font-size:12.5px;font-weight:700;color:#053726;">Investor Mission 2026 &bull; SIO Coimbatore &amp; Solidarity</p>
                <p style="margin:0;font-size:11.5px;color:#64748b;">Siruthuli Noyyal Life Centre, Coimbatore &bull; Solidarity Organising Team</p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  return {
    subject: personalizedSubject,
    text,
    html,
    feedbackUrl: cleanUrl,
  };
}

function createSummitFeedbackEmailService({
  registrationModel = SummitRegistration,
  deliveryModel = SummitFeedbackGreetingDelivery,
  resendClient = null,
  batchSize = 2,
  batchDelayMs = 1100,
  logger = console,
} = {}) {
  let isDispatching = false;
  const inFlightRecipients = new Set();

  function getResendInstance() {
    if (resendClient) return resendClient;
    const apiKey = getResendApiKey(process.env);
    if (!apiKey) {
      const err = new Error('RESEND_API_KEY is missing from environment. Configure RESEND_API_KEY on the server.');
      err.code = 'RESEND_API_KEY_MISSING';
      throw err;
    }
    return new Resend(apiKey);
  }

  async function sendSingleViaResend({ to, subject, html, text }) {
    const cleanTo = String(to || '').trim().toLowerCase();
    if (!cleanTo || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanTo) || cleanTo.length > 254) {
      const err = new Error(`Invalid recipient email address: "${cleanTo.slice(0, 50)}"`);
      err.code = 'INVALID_RECIPIENT_EMAIL';
      throw err;
    }

    const { fromName, fromAddress } = resolveSenderConfig(process.env);
    if (!fromAddress || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fromAddress)) {
      const err = new Error(`Invalid sender email address: "${fromAddress}"`);
      err.code = 'INVALID_SENDER_ADDRESS';
      throw err;
    }

    const resend = getResendInstance();
    const cleanFrom = `"${fromName.replace(/"/g, '')}" <${fromAddress}>`;

    // Strictly one individual recipient per call — never CC or BCC
    const { data, error } = await resend.emails.send({
      from: cleanFrom,
      to: [cleanTo],
      subject,
      html,
      text,
    });

    if (error) {
      const cleanErrorMsg = sanitizeMessage(error.message || error.name || 'Unknown Resend error');
      const err = new Error(`Resend API error (${error.statusCode || 500}): ${cleanErrorMsg}`);
      err.code = error.name || 'RESEND_API_ERROR';
      err.statusCode = error.statusCode;
      throw err;
    }

    if (!data?.id) {
      throw new Error('Resend API accepted call without returning a message ID.');
    }

    return {
      accepted: true,
      providerMessageId: data.id,
      provider: 'Resend HTTPS API (Port 443)',
    };
  }

  async function loadAllSummitParticipants() {
    let q = registrationModel.find({});
    if (q && typeof q.select === 'function') {
      q = q.select('registrationId fullName name email registrationStatus paymentStatus registrationApproved paymentApproved status createdAt');
    }
    if (q && typeof q.sort === 'function') {
      q = q.sort({ createdAt: -1 });
    }
    if (q && typeof q.lean === 'function') {
      q = q.lean();
    }
    const registrations = (await q) || [];

    let deliveries = [];
    if (typeof deliveryModel.find === 'function') {
      let dq = deliveryModel.find({ campaignKey: CAMPAIGN_KEY });
      if (dq && typeof dq.lean === 'function') {
        dq = dq.lean();
      }
      deliveries = (await dq) || [];
    }

    const deliveryByRegId = new Map();
    for (const d of deliveries) {
      deliveryByRegId.set(String(d.registrationId), d);
    }

    const participants = registrations.map((reg) => {
      const regId = String(reg.registrationId || reg._id || '');
      const delivery = deliveryByRegId.get(regId);
      const isConfirmed = isConfirmedSummitParticipant(reg);
      const emailStatus = delivery?.emailStatus || 'NOT_SENT';

      return {
        registrationId: regId,
        fullName: reg.fullName || reg.name || 'Participant',
        email: String(reg.email || '').trim().toLowerCase(),
        isConfirmed,
        registrationStatus: reg.registrationStatus || reg.status || 'PENDING',
        paymentStatus: reg.paymentStatus || 'PENDING',
        createdAt: reg.createdAt || null,
        emailStatus,
        providerMessageId: delivery?.providerMessageId || null,
        providerLastEvent: delivery?.providerLastEvent || null,
        attemptCount: delivery?.attemptCount || 0,
        lastAttemptAt: delivery?.lastAttemptAt || null,
        submittedAt: delivery?.submittedAt || null,
        deliveredAt: delivery?.deliveredAt || null,
        lastError: delivery?.lastError || null,
      };
    });

    const summary = {
      totalParticipants: participants.length,
      confirmedParticipants: participants.filter((p) => p.isConfirmed).length,
      notSentCount: participants.filter((p) => p.emailStatus === 'NOT_SENT').length,
      pendingCount: participants.filter((p) => p.emailStatus === 'PENDING').length,
      submittedCount: participants.filter((p) => p.emailStatus === 'SUBMITTED' || p.emailStatus === 'DELIVERED').length,
      deliveredCount: participants.filter((p) => p.emailStatus === 'DELIVERED').length,
      failedCount: participants.filter((p) => p.emailStatus === 'FAILED').length,
      isDispatching,
    };

    return { participants, summary };
  }

  async function upsertDeliveryRecord(regId, updateFields, incAttempt = false) {
    const updateDoc = { $set: updateFields };
    if (incAttempt) {
      updateDoc.$inc = { attemptCount: 1 };
    }
    return deliveryModel.findOneAndUpdate(
      { campaignKey: CAMPAIGN_KEY, registrationId: regId },
      updateDoc,
      { upsert: true, new: true }
    );
  }

  async function dispatchToRecipients({
    recipients,
    subject,
    bodyText,
    feedbackUrl,
    adminUser,
    allowRetryFailed = false,
  }) {
    const cleanSubject = String(subject || '').trim() || DEFAULT_SUBJECT;
    const cleanBody = String(bodyText || '').trim() || DEFAULT_BODY_TEMPLATE;
    const cleanUrl = validateFeedbackUrl(feedbackUrl);

    let existingDeliveries = [];
    if (recipients.length > 0 && typeof deliveryModel.find === 'function') {
      let dq = deliveryModel.find({
        campaignKey: CAMPAIGN_KEY,
        registrationId: { $in: recipients.map((r) => r.registrationId) },
      });
      if (dq && typeof dq.lean === 'function') {
        dq = dq.lean();
      }
      existingDeliveries = (await dq) || [];
    }

    const existingMap = new Map();
    for (const d of existingDeliveries) {
      existingMap.set(String(d.registrationId), d);
    }

    const queue = [];
    let skipped = 0;

    for (const participant of recipients) {
      const existing = existingMap.get(participant.registrationId);
      const currentStatus = existing?.emailStatus || 'NOT_SENT';

      // Prevent duplicate sending to already submitted, confirmed delivered, or currently in-flight recipients
      if (currentStatus === 'SUBMITTED' || currentStatus === 'DELIVERED' || currentStatus === 'PENDING') {
        skipped += 1;
        continue;
      }
      if (!allowRetryFailed && currentStatus === 'FAILED') {
        // Still allow explicit SELECTED or ALL if failed? Wait: in SELECTED or retry, allow retrying failed; in ALL/CONFIRMED, skip already sent, include NOT_SENT and FAILED unless already sent.
        // Wait: if an admin selects individuals or sends to ALL, retrying FAILED or sending NOT_SENT is expected, while SUBMITTED/DELIVERED are always skipped!
      }
      if (inFlightRecipients.has(participant.registrationId)) {
        skipped += 1;
        continue;
      }
      if (!participant.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(participant.email)) {
        skipped += 1;
        continue;
      }
      queue.push(participant);
    }

    const totalTargeted = queue.length;
    let submitted = 0;
    let failed = 0;
    const failures = [];

    const safeBatchSize = Math.max(1, Number(batchSize) || 2);

    for (let i = 0; i < queue.length; i += safeBatchSize) {
      const batch = queue.slice(i, i + safeBatchSize);

      await Promise.all(
        batch.map(async (participant) => {
          const regId = participant.registrationId;
          inFlightRecipients.add(regId);

          try {
            // Re-check DB immediately before send to prevent concurrent duplicate send
            if (typeof deliveryModel.findOne === 'function') {
              let checkQ = deliveryModel.findOne({ campaignKey: CAMPAIGN_KEY, registrationId: regId });
              if (checkQ && typeof checkQ.lean === 'function') checkQ = checkQ.lean();
              const latest = await checkQ;
              if (latest && ['SUBMITTED', 'DELIVERED', 'PENDING'].includes(latest.emailStatus)) {
                skipped += 1;
                return;
              }
            }

            await upsertDeliveryRecord(
              regId,
              {
                campaignKey: CAMPAIGN_KEY,
                registrationId: regId,
                participantName: participant.fullName,
                recipientEmail: participant.email,
                isConfirmedParticipant: Boolean(participant.isConfirmed),
                emailStatus: 'PENDING',
                subjectUsed: cleanSubject,
                feedbackUrlUsed: cleanUrl,
                lastAttemptAt: new Date(),
                lastError: null,
                sentBy: adminUser || 'admin',
              },
              true
            );

            const compiled = buildFeedbackGreetingEmail({
              subject: cleanSubject,
              bodyText: cleanBody,
              feedbackUrl: cleanUrl,
              participantName: participant.fullName,
            });

            const res = await sendSingleViaResend({
              to: participant.email,
              subject: compiled.subject,
              html: compiled.html,
              text: compiled.text,
            });

            await upsertDeliveryRecord(regId, {
              emailStatus: 'SUBMITTED',
              providerMessageId: res.providerMessageId,
              providerLastEvent: 'sent',
              submittedAt: new Date(),
              lastError: null,
            });

            submitted += 1;
          } catch (err) {
            const safeErr = sanitizeMessage(err?.message || 'Resend dispatch failed');
            failed += 1;
            failures.push({
              registrationId: regId,
              email: participant.email,
              error: safeErr,
            });

            await upsertDeliveryRecord(regId, {
              emailStatus: 'FAILED',
              lastError: safeErr.slice(0, 500),
            }).catch(() => {});

            if (typeof logger.error === 'function') {
              logger.error('[SUMMIT_FEEDBACK_EMAIL_FAILED]', {
                registrationId: regId,
                email: participant.email,
                error: safeErr,
              });
            }
          } finally {
            inFlightRecipients.delete(regId);
          }
        })
      );

      if (i + safeBatchSize < queue.length && batchDelayMs > 0) {
        await sleep(batchDelayMs);
      }
    }

    return {
      totalRequested: recipients.length,
      totalAttempted: totalTargeted,
      submitted,
      failed,
      skipped,
      failures,
    };
  }

  async function sendCampaignEmails({
    scope = 'CONFIRMED',
    registrationIds = [],
    subject = DEFAULT_SUBJECT,
    bodyText = DEFAULT_BODY_TEMPLATE,
    feedbackUrl = DEFAULT_FEEDBACK_URL,
    confirmed = false,
    adminUser = 'admin',
  } = {}) {
    if (!confirmed) {
      const err = new Error('Explicit admin confirmation is required before sending emails.');
      err.statusCode = 400;
      throw err;
    }

    if (isDispatching) {
      const err = new Error('A Participant Feedback & Greetings email send is already in progress.');
      err.statusCode = 409;
      throw err;
    }

    // Validate template/URL before locking
    validateFeedbackUrl(feedbackUrl);

    isDispatching = true;
    try {
      const { participants } = await loadAllSummitParticipants();
      const normalizedScope = String(scope || 'CONFIRMED').toUpperCase();

      let targeted = [];
      if (normalizedScope === 'ALL') {
        targeted = participants;
      } else if (normalizedScope === 'CONFIRMED') {
        targeted = participants.filter((p) => p.isConfirmed);
      } else if (normalizedScope === 'SELECTED') {
        const idSet = new Set(
          (Array.isArray(registrationIds) ? registrationIds : []).map((id) => String(id).trim()).filter(Boolean)
        );
        if (idSet.size === 0) {
          const err = new Error('Select at least one participant to send selected emails.');
          err.statusCode = 400;
          throw err;
        }
        targeted = participants.filter((p) => idSet.has(p.registrationId));
      } else {
        const err = new Error('Invalid recipient scope. Must be ALL, CONFIRMED, or SELECTED.');
        err.statusCode = 400;
        throw err;
      }

      const result = await dispatchToRecipients({
        recipients: targeted,
        subject,
        bodyText,
        feedbackUrl,
        adminUser,
        allowRetryFailed: true,
      });

      return {
        success: true,
        scope: normalizedScope,
        ...result,
        message: `Processed ${result.totalAttempted} recipient(s): ${result.submitted} submitted to Resend, ${result.failed} failed, ${result.skipped} skipped (already sent).`,
      };
    } finally {
      isDispatching = false;
    }
  }

  async function retryFailedEmails({
    registrationIds = [],
    subject = DEFAULT_SUBJECT,
    bodyText = DEFAULT_BODY_TEMPLATE,
    feedbackUrl = DEFAULT_FEEDBACK_URL,
    confirmed = false,
    adminUser = 'admin',
  } = {}) {
    if (!confirmed) {
      const err = new Error('Explicit admin confirmation is required before retrying failed emails.');
      err.statusCode = 400;
      throw err;
    }

    if (isDispatching) {
      const err = new Error('A Participant Feedback & Greetings email send is already in progress.');
      err.statusCode = 409;
      throw err;
    }

    validateFeedbackUrl(feedbackUrl);

    isDispatching = true;
    try {
      const { participants } = await loadAllSummitParticipants();
      const idSet = Array.isArray(registrationIds) && registrationIds.length > 0
        ? new Set(registrationIds.map((id) => String(id).trim()))
        : null;

      const failedRecipients = participants.filter(
        (p) => p.emailStatus === 'FAILED' && (!idSet || idSet.has(p.registrationId))
      );

      if (failedRecipients.length === 0) {
        return {
          success: true,
          totalRequested: 0,
          totalAttempted: 0,
          submitted: 0,
          failed: 0,
          skipped: 0,
          failures: [],
          message: 'No failed email records found to retry.',
        };
      }

      const result = await dispatchToRecipients({
        recipients: failedRecipients,
        subject,
        bodyText,
        feedbackUrl,
        adminUser,
        allowRetryFailed: true,
      });

      return {
        success: true,
        scope: 'RETRY_FAILED',
        ...result,
        message: `Retry completed: ${result.submitted} submitted to Resend, ${result.failed} still failed.`,
      };
    } finally {
      isDispatching = false;
    }
  }

  async function refreshProviderDeliveryStatus() {
    const resend = getResendInstance();
    if (!resend?.emails || typeof resend.emails.get !== 'function') {
      return {
        success: true,
        checked: 0,
        delivered: 0,
        failed: 0,
        message: 'Provider delivery status lookup is not supported by the active email client.',
      };
    }

    let q = deliveryModel.find({
      campaignKey: CAMPAIGN_KEY,
      emailStatus: 'SUBMITTED',
      providerMessageId: { $ne: null },
    });
    if (q && typeof q.lean === 'function') q = q.lean();
    const submittedRecords = (await q) || [];

    let checked = 0;
    let delivered = 0;
    let failed = 0;

    const safeBatchSize = Math.max(1, Number(batchSize) || 2);
    for (let i = 0; i < submittedRecords.length; i += safeBatchSize) {
      const batch = submittedRecords.slice(i, i + safeBatchSize);
      await Promise.all(
        batch.map(async (record) => {
          try {
            const response = await resend.emails.get(record.providerMessageId);
            const emailObj = response?.data || response;
            const lastEvent = String(emailObj?.last_event || '').toLowerCase();
            checked += 1;

            if (lastEvent === 'delivered') {
              delivered += 1;
              await upsertDeliveryRecord(record.registrationId, {
                emailStatus: 'DELIVERED',
                providerLastEvent: lastEvent,
                deliveredAt: new Date(),
                lastError: null,
              });
            } else if (['bounced', 'failed', 'complained'].includes(lastEvent)) {
              failed += 1;
              await upsertDeliveryRecord(record.registrationId, {
                emailStatus: 'FAILED',
                providerLastEvent: lastEvent,
                lastError: `Provider reported status: ${lastEvent}`,
              });
            } else if (lastEvent) {
              await upsertDeliveryRecord(record.registrationId, {
                providerLastEvent: lastEvent,
              });
            }
          } catch (_) {
            // Keep SUBMITTED if provider check transiently fails
          }
        })
      );

      if (i + safeBatchSize < submittedRecords.length && batchDelayMs > 0) {
        await sleep(batchDelayMs);
      }
    }

    return {
      success: true,
      checked,
      delivered,
      failed,
      message: checked === 0
        ? 'No pending submitted emails to check with Resend.'
        : `Checked ${checked} submitted email(s) with Resend: ${delivered} confirmed delivered, ${failed} bounced/failed.`,
    };
  }

  async function sendTestEmail({
    testEmail,
    recipientName = 'Solidarity Admin',
    subject = DEFAULT_SUBJECT,
    bodyText = DEFAULT_BODY_TEMPLATE,
    feedbackUrl = DEFAULT_FEEDBACK_URL,
  } = {}) {
    const cleanEmail = String(testEmail || '').trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      const err = new Error('Please enter a valid admin test email address.');
      err.statusCode = 400;
      throw err;
    }

    const compiled = buildFeedbackGreetingEmail({
      subject,
      bodyText,
      feedbackUrl,
      participantName: recipientName,
    });

    const result = await sendSingleViaResend({
      to: cleanEmail,
      subject: `[TEST] ${compiled.subject}`,
      html: compiled.html,
      text: compiled.text,
    });

    return {
      success: true,
      providerMessageId: result.providerMessageId,
      message: `Test email submitted to Resend for ${cleanEmail} (Message ID: ${result.providerMessageId}).`,
    };
  }

  return {
    CAMPAIGN_KEY,
    DEFAULT_SUBJECT,
    DEFAULT_FEEDBACK_URL,
    DEFAULT_BODY_TEMPLATE,
    isConfirmedSummitParticipant,
    buildFeedbackGreetingEmail,
    loadAllSummitParticipants,
    sendCampaignEmails,
    retryFailedEmails,
    refreshProviderDeliveryStatus,
    sendTestEmail,
  };
}

module.exports = {
  CAMPAIGN_KEY,
  DEFAULT_SUBJECT,
  DEFAULT_FEEDBACK_URL,
  DEFAULT_BODY_TEMPLATE,
  isConfirmedSummitParticipant,
  buildFeedbackGreetingEmail,
  createSummitFeedbackEmailService,
  defaultSummitFeedbackEmailService: createSummitFeedbackEmailService(),
};
