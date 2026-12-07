const test = require('node:test');
const assert = require('node:assert/strict');
const {
  DEFAULT_SUBJECT,
  DEFAULT_FEEDBACK_URL,
  DEFAULT_BODY_TEMPLATE,
  buildFeedbackGreetingEmail,
  createSummitFeedbackEmailService,
} = require('./summitFeedbackEmailService');
const { createSummitFeedbackController } = require('../controllers/summitFeedbackController');

function createInMemoryDeliveryModel(initial = []) {
  const store = new Map();
  for (const item of initial) {
    store.set(String(item.registrationId), { ...item });
  }

  return {
    find: async (filter = {}) => {
      const results = [];
      for (const doc of store.values()) {
        if (filter.campaignKey && doc.campaignKey !== filter.campaignKey) continue;
        if (filter.emailStatus && doc.emailStatus !== filter.emailStatus) continue;
        if (filter.registrationId?.$in && !filter.registrationId.$in.includes(doc.registrationId)) continue;
        results.push({ ...doc });
      }
      return results;
    },
    findOne: async (filter = {}) => {
      const doc = store.get(String(filter.registrationId));
      return doc ? { ...doc } : null;
    },
    findOneAndUpdate: async (filter, update) => {
      const regId = String(filter.registrationId);
      const existing = store.get(regId) || {
        campaignKey: filter.campaignKey,
        registrationId: regId,
        attemptCount: 0,
      };
      const updated = {
        ...existing,
        ...(update.$set || {}),
        attemptCount: (existing.attemptCount || 0) + (update.$inc?.attemptCount || 0),
      };
      store.set(regId, updated);
      return { ...updated };
    },
    _dump: () => Array.from(store.values()),
  };
}

test('buildFeedbackGreetingEmail personalizes participant name, renders CTA button, and escapes HTML', () => {
  const compiled = buildFeedbackGreetingEmail({
    subject: DEFAULT_SUBJECT,
    bodyText: DEFAULT_BODY_TEMPLATE,
    feedbackUrl: DEFAULT_FEEDBACK_URL,
    participantName: 'Abdul <script>alert(1)</script>',
  });

  assert.strictEqual(compiled.subject, 'Thank You for Being Part of Our Summit!');
  assert.match(compiled.text, /Assalamu Alaikum Abdul <script>alert\(1\)<\/script>,/);
  assert.match(compiled.text, /Share Your Feedback: https:\/\/docs\.google\.com\/forms/);
  assert.match(compiled.html, /Plus\+Jakarta\+Sans/);
  assert.match(compiled.html, /Assalamu Alaikum Abdul &lt;script&gt;alert\(1\)&lt;\/script&gt;,/);
  assert.strictEqual(compiled.html.includes('<script>alert(1)</script>'), false);
  assert.match(compiled.html, /href="https:\/\/docs\.google\.com\/forms\/d\/e\/1FAIpQLSdchHfE3UXMmWpRCBfKvHKyX_viBRvk-fdAJSQDIQgXIZ2joA\/viewform"[^>]*>\s*Share Your Feedback\s*<\/a>/);
});

test('buildFeedbackGreetingEmail rejects invalid feedback URLs', () => {
  assert.throws(
    () =>
      buildFeedbackGreetingEmail({
        feedbackUrl: 'javascript:alert(1)',
        participantName: 'Amina',
      }),
    /must start with http/i
  );
});

test('sendCampaignEmails enforces explicit confirmation and dispatches individual Resend emails per scope without CC/BCC', async () => {
  const mockRegistrations = [
    {
      registrationId: 'SS26-00001',
      fullName: 'Confirmed One',
      email: 'one@example.com',
      registrationApproved: true,
      paymentApproved: true,
      registrationStatus: 'CONFIRMED',
      paymentStatus: 'PAID',
      status: 'Confirmed',
    },
    {
      registrationId: 'SS26-00002',
      fullName: 'Pending Two',
      email: 'two@example.com',
      registrationApproved: false,
      paymentApproved: false,
      registrationStatus: 'PENDING_APPROVAL',
      paymentStatus: 'PENDING_VERIFICATION',
      status: 'Pending',
    },
    {
      registrationId: 'SS26-00003',
      fullName: 'Confirmed Three',
      email: 'three@example.com',
      registrationApproved: true,
      paymentApproved: true,
      registrationStatus: 'CONFIRMED',
      paymentStatus: 'PAID',
      status: 'Checked-In',
    },
  ];

  const deliveryModel = createInMemoryDeliveryModel();
  const sentPayloads = [];
  let seq = 0;

  const mockResend = {
    emails: {
      send: async (payload) => {
        sentPayloads.push(payload);
        seq += 1;
        return { data: { id: `re_msg_${seq}` }, error: null };
      },
    },
  };

  const service = createSummitFeedbackEmailService({
    registrationModel: { find: async () => mockRegistrations },
    deliveryModel,
    resendClient: mockResend,
    batchSize: 2,
    batchDelayMs: 0,
  });

  // 1. Requires confirmation
  await assert.rejects(
    () => service.sendCampaignEmails({ scope: 'CONFIRMED', confirmed: false }),
    /confirmation is required/i
  );

  // 2. Confirmed participants only
  const confirmedRes = await service.sendCampaignEmails({
    scope: 'CONFIRMED',
    confirmed: true,
    adminUser: 'SIO Coimbatore',
  });

  assert.strictEqual(confirmedRes.submitted, 2);
  assert.strictEqual(confirmedRes.failed, 0);
  assert.strictEqual(confirmedRes.skipped, 0);
  assert.strictEqual(sentPayloads.length, 2);

  for (const payload of sentPayloads) {
    assert.strictEqual(Array.isArray(payload.to), true);
    assert.strictEqual(payload.to.length, 1, 'Each email must have exactly 1 recipient');
    assert.strictEqual(payload.cc, undefined);
    assert.strictEqual(payload.bcc, undefined);
  }

  // Must record SUBMITTED (not DELIVERED) until Resend confirms delivery
  const storedAfterConfirmed = deliveryModel._dump();
  assert.strictEqual(storedAfterConfirmed.every((d) => d.emailStatus === 'SUBMITTED'), true);

  // 3. Re-running ALL must skip the 2 already-submitted confirmed participants and send only to Pending Two
  const allRes = await service.sendCampaignEmails({
    scope: 'ALL',
    confirmed: true,
    adminUser: 'SIO Coimbatore',
  });

  assert.strictEqual(allRes.totalAttempted, 1);
  assert.strictEqual(allRes.submitted, 1);
  assert.strictEqual(allRes.skipped, 2);
  assert.strictEqual(sentPayloads[2].to[0], 'two@example.com');
  assert.match(sentPayloads[2].html, /Assalamu Alaikum Pending Two,/);
});

test('sendCampaignEmails supports SELECTED scope, tracks FAILED emails, and retries only failed recipients', async () => {
  const mockRegistrations = [
    {
      registrationId: 'SS26-00010',
      fullName: 'Fail Then Succeed',
      email: 'retry@example.com',
      registrationApproved: true,
      paymentApproved: true,
      registrationStatus: 'CONFIRMED',
      paymentStatus: 'PAID',
    },
    {
      registrationId: 'SS26-00011',
      fullName: 'Not Selected',
      email: 'skip@example.com',
      registrationApproved: true,
      paymentApproved: true,
      registrationStatus: 'CONFIRMED',
      paymentStatus: 'PAID',
    },
  ];

  const deliveryModel = createInMemoryDeliveryModel();
  let shouldFail = true;

  const mockResend = {
    emails: {
      send: async (payload) => {
        if (shouldFail) {
          return { data: null, error: { statusCode: 429, name: 'rate_limit_exceeded', message: 'Too many requests' } };
        }
        return { data: { id: 're_retry_ok' }, error: null };
      },
      get: async (id) => ({
        data: { id, last_event: 'delivered' },
        error: null,
      }),
    },
  };

  const service = createSummitFeedbackEmailService({
    registrationModel: { find: async () => mockRegistrations },
    deliveryModel,
    resendClient: mockResend,
    batchSize: 2,
    batchDelayMs: 0,
  });

  const firstTry = await service.sendCampaignEmails({
    scope: 'SELECTED',
    registrationIds: ['SS26-00010'],
    confirmed: true,
  });

  assert.strictEqual(firstTry.submitted, 0);
  assert.strictEqual(firstTry.failed, 1);
  assert.strictEqual((await deliveryModel.findOne({ registrationId: 'SS26-00010' })).emailStatus, 'FAILED');
  assert.strictEqual(await deliveryModel.findOne({ registrationId: 'SS26-00011' }), null);

  // Retry failed
  shouldFail = false;
  const retryRes = await service.retryFailedEmails({ confirmed: true });
  assert.strictEqual(retryRes.submitted, 1);
  assert.strictEqual(retryRes.failed, 0);
  assert.strictEqual((await deliveryModel.findOne({ registrationId: 'SS26-00010' })).emailStatus, 'SUBMITTED');

  // Refresh provider delivery status promotes SUBMITTED -> DELIVERED only when Resend reports delivered
  const refreshRes = await service.refreshProviderDeliveryStatus();
  assert.strictEqual(refreshRes.checked, 1);
  assert.strictEqual(refreshRes.delivered, 1);
  assert.strictEqual((await deliveryModel.findOne({ registrationId: 'SS26-00010' })).emailStatus, 'DELIVERED');
});

test('sendTestEmail sends personalized [TEST] email via Resend without modifying delivery records', async () => {
  const deliveryModel = createInMemoryDeliveryModel();
  const sentPayloads = [];
  const service = createSummitFeedbackEmailService({
    registrationModel: { find: async () => [] },
    deliveryModel,
    resendClient: {
      emails: {
        send: async (payload) => {
          sentPayloads.push(payload);
          return { data: { id: 're_test_1' }, error: null };
        },
      },
    },
    batchDelayMs: 0,
  });

  const res = await service.sendTestEmail({
    testEmail: 'admin@halalwealth.finance',
    recipientName: 'Organizer',
  });

  assert.strictEqual(res.success, true);
  assert.strictEqual(res.providerMessageId, 're_test_1');
  assert.strictEqual(sentPayloads.length, 1);
  assert.strictEqual(sentPayloads[0].subject, `[TEST] ${DEFAULT_SUBJECT}`);
  assert.strictEqual(deliveryModel._dump().length, 0);
});

test('summitFeedbackController enforces authorization on admin endpoints', async () => {
  const controller = createSummitFeedbackController({
    feedbackService: {
      loadAllSummitParticipants: async () => ({ participants: [], summary: {} }),
      sendTestEmail: async () => ({ success: true }),
      sendCampaignEmails: async () => ({ success: true }),
      retryFailedEmails: async () => ({ success: true }),
      refreshProviderDeliveryStatus: async () => ({ success: true }),
    },
  });

  let status = 0;
  let json = null;
  const res = {
    status: (code) => {
      status = code;
      return { json: (data) => { json = data; } };
    },
    json: (data) => { json = data; },
  };

  await controller.getOverview({ admin: { role: 'ROLE_USER' } }, res);
  assert.strictEqual(status, 403);
  assert.strictEqual(json.success, false);

  status = 0;
  await controller.sendBulkOrSelected(
    { admin: { role: 'INVESTOR_MISSION_ADMIN', allowedEvents: ['OTHER_EVENT'] }, body: { confirmed: true } },
    res
  );
  assert.strictEqual(status, 403);
});


test('Feedback & Greetings email uses Solidarity branding without Halal Wealth in sender, header, footer, or content', async () => {
  const compiled = buildFeedbackGreetingEmail({
    subject: DEFAULT_SUBJECT,
    bodyText: DEFAULT_BODY_TEMPLATE,
    feedbackUrl: DEFAULT_FEEDBACK_URL,
    participantName: 'Aisha',
  });

  assert.match(compiled.html, /SIO Coimbatore &bull; Solidarity/);
  assert.match(compiled.html, /Investor Mission 2026 &bull; SIO Coimbatore &amp; Solidarity/);
  assert.match(compiled.html, /Solidarity Organising Team/);
  assert.match(compiled.text, /Solidarity/);
  assert.doesNotMatch(compiled.html, /Halal Wealth/i);
  assert.doesNotMatch(compiled.html, /halalwealth\.finance/i);
  assert.doesNotMatch(compiled.text, /Halal Wealth/i);

  const prevEmailFromName = process.env.EMAIL_FROM_NAME;
  const prevImFromName = process.env.INVESTOR_MISSION_EMAIL_FROM_NAME;
  const sentPayloads = [];
  process.env.EMAIL_FROM_NAME = 'Halal Wealth Webinar';
  process.env.INVESTOR_MISSION_EMAIL_FROM_NAME = 'Investor Mission 2026';

  try {
    const service = createSummitFeedbackEmailService({
      registrationModel: { find: async () => [] },
      deliveryModel: {
        find: async () => [],
        findOneAndUpdate: async () => ({}),
      },
      resendClient: {
        emails: {
          send: async (payload) => {
            sentPayloads.push(payload);
            return { data: { id: 'resend-solidarity-1' } };
          },
        },
      },
      batchDelayMs: 0,
    });

    await service.sendTestEmail({
      testEmail: 'solidarity@example.com',
      subject: DEFAULT_SUBJECT,
      bodyText: DEFAULT_BODY_TEMPLATE,
      feedbackUrl: DEFAULT_FEEDBACK_URL,
    });

    assert.strictEqual(sentPayloads.length, 1);
    assert.match(sentPayloads[0].from, /^"?Solidarity \| Investor Mission 2026"? </);
    assert.doesNotMatch(sentPayloads[0].from, /Halal Wealth/i);
  } finally {
    if (prevEmailFromName === undefined) delete process.env.EMAIL_FROM_NAME;
    else process.env.EMAIL_FROM_NAME = prevEmailFromName;

    if (prevImFromName === undefined) delete process.env.INVESTOR_MISSION_EMAIL_FROM_NAME;
    else process.env.INVESTOR_MISSION_EMAIL_FROM_NAME = prevImFromName;
  }
});
