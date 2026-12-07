const mongoose = require('mongoose');

const summitFeedbackGreetingDeliverySchema = new mongoose.Schema({
  campaignKey: {
    type: String,
    required: true,
    default: 'investor-mission-2026-feedback-greetings',
    trim: true,
  },
  registrationId: {
    type: String,
    required: true,
    trim: true,
  },
  participantName: {
    type: String,
    default: '',
    trim: true,
  },
  recipientEmail: {
    type: String,
    required: true,
    trim: true,
    lowercase: true,
  },
  isConfirmedParticipant: {
    type: Boolean,
    default: false,
  },
  emailStatus: {
    type: String,
    enum: ['NOT_SENT', 'PENDING', 'SUBMITTED', 'DELIVERED', 'FAILED'],
    default: 'NOT_SENT',
  },
  providerMessageId: {
    type: String,
    default: null,
    trim: true,
  },
  providerLastEvent: {
    type: String,
    default: null,
    trim: true,
  },
  subjectUsed: {
    type: String,
    default: '',
    trim: true,
  },
  feedbackUrlUsed: {
    type: String,
    default: '',
    trim: true,
  },
  attemptCount: {
    type: Number,
    default: 0,
  },
  lastAttemptAt: {
    type: Date,
    default: null,
  },
  submittedAt: {
    type: Date,
    default: null,
  },
  deliveredAt: {
    type: Date,
    default: null,
  },
  lastError: {
    type: String,
    default: null,
  },
  sentBy: {
    type: String,
    default: null,
    trim: true,
  },
}, { timestamps: true });

// Prevent duplicate tracking records per participant for this campaign
summitFeedbackGreetingDeliverySchema.index({ campaignKey: 1, registrationId: 1 }, { unique: true });
summitFeedbackGreetingDeliverySchema.index({ campaignKey: 1, emailStatus: 1 });
summitFeedbackGreetingDeliverySchema.index({ recipientEmail: 1 });

module.exports = mongoose.model(
  'SummitFeedbackGreetingDelivery',
  summitFeedbackGreetingDeliverySchema,
  'summitfeedbackgreetingdeliveries'
);
