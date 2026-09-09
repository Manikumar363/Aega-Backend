import Subscriber from '../models/subscriber.js';
import { sendNewsletterEmail } from '../utils/mailer.js';

const normalizeText = (value) => String(value || '').trim();

export const createSubscriber = async (req, res) => {
  try {
    const email = normalizeText(req.body.email).toLowerCase();
    if (!email) {
      return res.status(400).json({ error: 'Email address is required.' });
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      return res.status(400).json({ error: 'Please provide a valid email address.' });
    }

    const existing = await Subscriber.findOne({ email });
    if (existing) {
      return res.status(409).json({ error: 'This email is already subscribed.' });
    }

    const subscriber = new Subscriber({ email });
    await subscriber.save();

    return res.status(201).json({
      message: 'Subscribed successfully.',
      subscriber
    });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
};

export const getSubscribers = async (req, res) => {
  try {
    const subscribers = await Subscriber.find().sort({ subscribedAt: -1 });
    return res.json(subscribers);
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
};

export const deleteSubscriber = async (req, res) => {
  try {
    const { id } = req.params;
    const subscriber = await Subscriber.findById(id);
    if (!subscriber) {
      return res.status(404).json({ error: 'Subscriber not found.' });
    }

    await Subscriber.deleteOne({ _id: id });
    return res.json({ message: 'Subscriber removed successfully.' });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
};

export const broadcastNewsletter = async (req, res) => {
  try {
    const subject = normalizeText(req.body.subject);
    const content = normalizeText(req.body.content);

    if (!subject || !content) {
      return res.status(400).json({ error: 'Subject and content are required.' });
    }

    const subscribers = await Subscriber.find({});
    if (!subscribers || subscribers.length === 0) {
      return res.status(200).json({
        success: true,
        message: 'No subscribers registered yet. Once users subscribe on the marketing website, updates will be sent to them.',
        succeeded: 0,
        failed: 0
      });
    }

    // Send emails in parallel
    const sendPromises = subscribers.map((sub) =>
      sendNewsletterEmail({
        email: sub.email,
        subject,
        content
      })
    );

    const results = await Promise.allSettled(sendPromises);
    const succeeded = results.filter((r) => r.status === 'fulfilled').length;
    const failed = results.filter((r) => r.status === 'rejected').length;

    return res.status(200).json({
      success: true,
      message: `Broadcast completed. Successfully dispatched to ${succeeded} subscriber${succeeded === 1 ? '' : 's'}${failed > 0 ? `, failed for ${failed}` : ''}.`,
      succeeded,
      failed
    });
  } catch (error) {
    console.error('Error broadcasting newsletter:', error);
    return res.status(500).json({ error: error.message || 'Failed to broadcast newsletter' });
  }
};
