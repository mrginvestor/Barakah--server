const {
  defaultSummitFeedbackEmailService,
  buildFeedbackGreetingEmail,
  DEFAULT_SUBJECT,
  DEFAULT_FEEDBACK_URL,
  DEFAULT_BODY_TEMPLATE,
} = require('../services/summitFeedbackEmailService');

function isAuthorizedInvestorMissionAdmin(admin) {
  if (!admin) return false;
  if (admin.role === 'ROLE_ADMIN') return true;
  if (admin.role === 'INVESTOR_MISSION_ADMIN') {
    if (Array.isArray(admin.allowedEvents) && admin.allowedEvents.length > 0) {
      return admin.allowedEvents.includes('INVESTOR_MISSION_2026');
    }
    return true;
  }
  return false;
}

function createSummitFeedbackController({
  feedbackService = defaultSummitFeedbackEmailService,
  logger = console,
} = {}) {
  async function getOverview(req, res) {
    try {
      if (!isAuthorizedInvestorMissionAdmin(req.admin)) {
        return res.status(403).json({ success: false, message: 'Authorized Investor Mission administrator access is required.' });
      }

      const { participants, summary } = await feedbackService.loadAllSummitParticipants();
      return res.json({
        success: true,
        participants,
        summary,
        defaults: {
          subject: DEFAULT_SUBJECT,
          feedbackUrl: DEFAULT_FEEDBACK_URL,
          bodyText: DEFAULT_BODY_TEMPLATE,
        },
      });
    } catch (error) {
      logger.error('Failed to load Participant Feedback & Greetings overview:', error);
      return res.status(500).json({
        success: false,
        message: 'Failed to load participant feedback & greetings overview.',
      });
    }
  }

  async function previewTemplate(req, res) {
    try {
      if (!isAuthorizedInvestorMissionAdmin(req.admin)) {
        return res.status(403).json({ success: false, message: 'Authorized Investor Mission administrator access is required.' });
      }

      const { subject, bodyText, feedbackUrl, participantName } = req.body || {};
      const rendered = buildFeedbackGreetingEmail({
        subject,
        bodyText,
        feedbackUrl,
        participantName: participantName || 'Valued Participant',
      });

      return res.json({
        success: true,
        preview: rendered,
      });
    } catch (error) {
      return res.status(error.statusCode || 400).json({
        success: false,
        message: error.message || 'Failed to preview email template.',
      });
    }
  }

  async function sendTest(req, res) {
    try {
      if (!isAuthorizedInvestorMissionAdmin(req.admin)) {
        return res.status(403).json({ success: false, message: 'Authorized Investor Mission administrator access is required.' });
      }

      const { testEmail, recipientName, subject, bodyText, feedbackUrl } = req.body || {};
      const result = await feedbackService.sendTestEmail({
        testEmail: testEmail || req.admin?.email,
        recipientName: recipientName || req.admin?.displayName || 'Solidarity Admin',
        subject,
        bodyText,
        feedbackUrl,
      });

      return res.json(result);
    } catch (error) {
      logger.error('Failed to send test feedback & greetings email:', error);
      return res.status(error.statusCode || 500).json({
        success: false,
        message: error.message || 'Failed to send test email.',
      });
    }
  }

  async function sendBulkOrSelected(req, res) {
    try {
      if (!isAuthorizedInvestorMissionAdmin(req.admin)) {
        return res.status(403).json({ success: false, message: 'Authorized Investor Mission administrator access is required.' });
      }

      const {
        scope,
        registrationIds,
        subject,
        bodyText,
        feedbackUrl,
        confirmed,
      } = req.body || {};

      const adminUser = req.admin?.email || req.admin?.username || 'admin';
      const result = await feedbackService.sendCampaignEmails({
        scope,
        registrationIds,
        subject,
        bodyText,
        feedbackUrl,
        confirmed: confirmed === true,
        adminUser,
      });

      return res.json(result);
    } catch (error) {
      logger.error('Failed to send participant feedback & greetings emails:', error);
      return res.status(error.statusCode || 500).json({
        success: false,
        message: error.message || 'Failed to send feedback & greetings emails.',
      });
    }
  }

  async function retryFailed(req, res) {
    try {
      if (!isAuthorizedInvestorMissionAdmin(req.admin)) {
        return res.status(403).json({ success: false, message: 'Authorized Investor Mission administrator access is required.' });
      }

      const { registrationIds, subject, bodyText, feedbackUrl, confirmed } = req.body || {};
      const adminUser = req.admin?.email || req.admin?.username || 'admin';

      const result = await feedbackService.retryFailedEmails({
        registrationIds,
        subject,
        bodyText,
        feedbackUrl,
        confirmed: confirmed === true,
        adminUser,
      });

      return res.json(result);
    } catch (error) {
      logger.error('Failed to retry participant feedback & greetings emails:', error);
      return res.status(error.statusCode || 500).json({
        success: false,
        message: error.message || 'Failed to retry failed emails.',
      });
    }
  }

  async function refreshStatus(req, res) {
    try {
      if (!isAuthorizedInvestorMissionAdmin(req.admin)) {
        return res.status(403).json({ success: false, message: 'Authorized Investor Mission administrator access is required.' });
      }

      const result = await feedbackService.refreshProviderDeliveryStatus();
      return res.json(result);
    } catch (error) {
      logger.error('Failed to refresh Resend delivery statuses:', error);
      return res.status(500).json({
        success: false,
        message: error.message || 'Failed to check provider delivery status.',
      });
    }
  }

  return {
    getOverview,
    previewTemplate,
    sendTest,
    sendBulkOrSelected,
    retryFailed,
    refreshStatus,
  };
}

module.exports = {
  createSummitFeedbackController,
  defaultSummitFeedbackController: createSummitFeedbackController(),
};
