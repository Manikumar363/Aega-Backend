import crypto from 'crypto';
import RevolutPlan from '../models/revolutPlan.js';

const PLACEHOLDER_PREFIXES = ['your_', 'replace_', 'changeme', 'example_'];

function isPlaceholder(val) {
  if (!val || typeof val !== 'string') return true;
  const lower = val.trim().toLowerCase();
  if (!lower) return true;
  return PLACEHOLDER_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

class RevolutService {
  getApiKey() {
    return (process.env.REVOLUT_API_KEY || '').trim();
  }

  getBaseUrl() {
    const raw = (process.env.REVOLUT_BASE_URL || 'https://sandbox-merchant.revolut.com').trim();
    return raw.replace(/\/$/, '');
  }

  getApiVersion() {
    return (process.env.REVOLUT_API_VERSION || '2026-08-17').trim();
  }

  getWebhookSecret() {
    return (process.env.REVOLUT_WEBHOOK_SECRET || '').trim();
  }

  isSandbox() {
    return this.getBaseUrl().includes('sandbox-merchant.revolut.com');
  }

  isConfigured() {
    return !isPlaceholder(this.getApiKey());
  }

  async request(path, { method = 'GET', body, headers = {} } = {}) {
    if (!this.isConfigured()) {
      throw new Error('Revolut sandbox/live API key (REVOLUT_API_KEY) is not configured.');
    }

    const url = `${this.getBaseUrl()}${path}`;
    const reqHeaders = {
      Authorization: `Bearer ${this.getApiKey()}`,
      'Revolut-Api-Version': this.getApiVersion(),
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...headers
    };

    const response = await fetch(url, {
      method,
      headers: reqHeaders,
      body: body !== undefined ? JSON.stringify(body) : undefined
    });

    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { raw: text };
    }

    if (!response.ok) {
      const msg =
        data?.message ||
        data?.error_description ||
        data?.error ||
        `Revolut API request failed (${response.status})`;
      const err = new Error(msg);
      err.status = response.status;
      err.details = data;
      throw err;
    }

    return data;
  }

  /**
   * Create a customer in Revolut Merchant API (POST /api/customers).
   */
  async createCustomer({ email, fullName, phone }) {
    const payload = {
      email,
      ...(fullName ? { full_name: fullName } : {}),
      ...(phone && /^\+[1-9]\d{6,14}$/.test(String(phone).trim()) ? { phone: String(phone).trim() } : {})
    };

    return this.request('/api/customers', {
      method: 'POST',
      body: payload
    });
  }

  /**
   * Retrieve an existing customer or create a new one in Revolut.
   */
  async getOrCreateCustomer({ user, existingCustomerId }) {
    if (existingCustomerId) {
      try {
        const existing = await this.request(`/api/customers/${existingCustomerId}`);
        if (existing?.id) return existing;
      } catch {
        // Fall through to create if not found in current environment (e.g. sandbox reset)
      }
    }

    return this.createCustomer({
      email: user.email,
      fullName: user.name || `${user.firstName || ''} ${user.lastName || ''}`.trim() || user.email,
      phone: user.phone || null
    });
  }

  /**
   * Reuse or create a Revolut Subscription Plan + Variation (POST /api/subscription-plans).
   */
  async getOrCreateSubscriptionPlan({
    planName,
    category = 'agent',
    amountMinor,
    currency = 'GBP',
    cycleDuration = 'P1Y'
  }) {
    const upperCurrency = String(currency || 'GBP').toUpperCase();
    const isSandbox = this.isSandbox();
    const planKey = `${planName}_${category}_${amountMinor}_${upperCurrency}_${cycleDuration}_${isSandbox ? 'sandbox' : 'live'}`;

    const cached = await RevolutPlan.findOne({ planKey });
    if (cached) {
      return {
        revolutPlanId: cached.revolutPlanId,
        revolutPlanVariationId: cached.revolutPlanVariationId
      };
    }

    const planPayload = {
      name: `AEGA ${planName} (${category.toUpperCase()}) - £${(amountMinor / 100).toFixed(2)}/${cycleDuration}`,
      variations: [
        {
          phases: [
            {
              ordinal: 1,
              cycle_duration: cycleDuration,
              amount: Number(amountMinor),
              currency: upperCurrency
            }
          ]
        }
      ]
    };

    const created = await this.request('/api/subscription-plans', {
      method: 'POST',
      body: planPayload
    });

    const revolutPlanId = created?.id;
    const revolutPlanVariationId = created?.variations?.[0]?.id;

    if (!revolutPlanId || !revolutPlanVariationId) {
      throw new Error('Revolut subscription plan creation did not return a plan variation ID.');
    }

    await RevolutPlan.findOneAndUpdate(
      { planKey },
      {
        planKey,
        name: planPayload.name,
        amountMinor: Number(amountMinor),
        currency: upperCurrency,
        cycleDuration,
        revolutPlanId,
        revolutPlanVariationId,
        isSandbox
      },
      { upsert: true, new: true }
    );

    return { revolutPlanId, revolutPlanVariationId };
  }

  /**
   * Create a subscription in Revolut Billing & Subscriptions API (POST /api/subscriptions).
   * Starts in "pending" state and generates a setup_order_id for initial payment collection.
   */
  async createSubscription({
    planVariationId,
    customerId,
    externalReference,
    setupOrderRedirectUrl,
    idempotencyKey
  }) {
    const payload = {
      plan_variation_id: planVariationId,
      customer_id: customerId,
      ...(externalReference ? { external_reference: String(externalReference) } : {}),
      ...(setupOrderRedirectUrl ? { setup_order_redirect_url: setupOrderRedirectUrl } : {})
    };

    return this.request('/api/subscriptions', {
      method: 'POST',
      headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {},
      body: payload
    });
  }

  /**
   * Retrieve a subscription from Revolut (GET /api/subscriptions/{subscription_id}).
   */
  async getSubscription(subscriptionId) {
    return this.request(`/api/subscriptions/${subscriptionId}`);
  }

  /**
   * Cancel a subscription in Revolut (POST /api/subscriptions/{subscription_id}/cancel).
   */
  async cancelSubscription(subscriptionId) {
    if (!this.isConfigured() || !subscriptionId) {
      return null;
    }

    return this.request(`/api/subscriptions/${subscriptionId}/cancel`, {
      method: 'POST'
    });
  }

  /**
   * Create a one-time Merchant API order (POST /api/orders).
   */
  async createOrder({
    amountMinor,
    currency = 'GBP',
    description,
    customerId,
    merchantOrderExtRef,
    redirectUrl,
    metadata
  }) {
    const payload = {
      amount: Number(amountMinor),
      currency: String(currency || 'GBP').toUpperCase(),
      ...(description ? { description } : {}),
      ...(customerId ? { customer: { id: customerId } } : {}),
      ...(merchantOrderExtRef ? { merchant_order_ext_ref: String(merchantOrderExtRef) } : {}),
      ...(redirectUrl ? { redirect_url: redirectUrl } : {}),
      ...(metadata ? { metadata } : {})
    };

    return this.request('/api/orders', {
      method: 'POST',
      body: payload
    });
  }

  /**
   * Retrieve an order from Revolut Merchant API (GET /api/orders/{order_id}).
   */
  async getOrder(orderId) {
    return this.request(`/api/orders/${orderId}`);
  }

  /**
   * Verify Revolut webhook HMAC SHA-256 signature per official Revolut docs:
   * payload_to_sign = "v1." + Revolut-Request-Timestamp + "." + rawBody
   * Revolut-Signature header may contain comma-separated v1=<hex> signatures during secret rotation.
   */
  verifyWebhookSignature(rawBody, signatureHeader, timestampHeader, toleranceMs = 5 * 60 * 1000) {
    const secret = this.getWebhookSecret();
    if (isPlaceholder(secret)) {
      console.error('Revolut webhook rejected: REVOLUT_WEBHOOK_SECRET is not configured.');
      return false;
    }

    if (!rawBody || !signatureHeader || !timestampHeader) {
      return false;
    }

    const tsNum = Number(timestampHeader);
    if (!Number.isFinite(tsNum)) {
      return false;
    }

    // Revolut-Request-Timestamp is UNIX timestamp in milliseconds
    if (Math.abs(Date.now() - tsNum) > toleranceMs) {
      console.warn('Revolut webhook rejected: timestamp outside replay tolerance window.');
      return false;
    }

    const rawString = Buffer.isBuffer(rawBody)
      ? rawBody.toString('utf8')
      : typeof rawBody === 'string'
        ? rawBody
        : JSON.stringify(rawBody);

    const payloadToSign = `v1.${timestampHeader}.${rawString}`;
    const expectedHex = crypto
      .createHmac('sha256', secret)
      .update(payloadToSign)
      .digest('hex');

    const expectedBuf = Buffer.from(expectedHex, 'utf8');

    const signatures = String(signatureHeader)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    for (const sigEntry of signatures) {
      const hexPart = sigEntry.startsWith('v1=') ? sigEntry.slice(3) : sigEntry;
      const providedBuf = Buffer.from(hexPart, 'utf8');
      if (
        providedBuf.length === expectedBuf.length &&
        crypto.timingSafeEqual(providedBuf, expectedBuf)
      ) {
        return true;
      }
    }

    return false;
  }
}

export default new RevolutService();
