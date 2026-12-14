import crypto from 'crypto';
import User from '../models/user.js';
import Subscription from '../models/subscription.js';
import PaymentTransaction from '../models/paymentTransaction.js';
import flywireService from '../services/flywireService.js';
import revolutService from '../services/revolutService.js';

const safeUnixToDate = (value) => {
  if (!value || typeof value !== 'number') return null;
  return new Date(value * 1000);
};

const safeIsoDate = (value) => {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
};

// Calculate exact yearly membership fee in GBP
export const calculateYearlyFeeGbp = ({
  planName,
  category = 'agent',
  officesCount = 1,
  pricingModel = 'overview', // 'overview' | 'detailed'
  isStartup = false,
  hasIcefDiscount = false,
  educatorType = 'single_hei'
}) => {
  if (planName === 'Customised') return 0; // POA

  let baseAmount = 0;
  const offices = Math.max(1, parseInt(officesCount, 10) || 1);

  if (category === 'educator') {
    if (educatorType === 'multi_campus') return 0; // POA
    if (planName === 'Elements') {
      if (educatorType === 'single_hei') baseAmount = 3000;
      else if (educatorType === 'pathway_college' || educatorType === 'branch_campus') baseAmount = 500;
    } else if (planName === 'Pro') {
      if (educatorType === 'single_hei') baseAmount = 6500;
      else if (educatorType === 'pathway_college' || educatorType === 'branch_campus') baseAmount = 1500;
    }
  } else {
    // Agent Category
    if (pricingModel === 'overview') {
      const rate = planName === 'Elements' ? 500 : 1200;
      baseAmount = rate * offices;
    } else {
      // Detailed Fee Schedule
      if (planName === 'Elements') {
        if (isStartup && offices === 1) {
          baseAmount = 300;
        } else {
          baseAmount = 1000; // 1st office
          if (offices >= 2) baseAmount += 400; // 2nd office
          if (offices >= 3) baseAmount += (offices - 2) * 300; // 3rd+ office
        }
      } else if (planName === 'Pro') {
        baseAmount = 2500; // 1st office
        if (offices >= 2) baseAmount += 950; // 2nd office
        if (offices >= 3) baseAmount += (offices - 2) * 750; // 3rd+ office
      }
    }
  }

  // ICEF 10% discount
  if (hasIcefDiscount) {
    baseAmount = Math.round(baseAmount * 0.9);
  }

  return baseAmount;
};

const LOCAL_LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '0.0.0.0', '::1', '[::1]']);

function buildPaymentSummary(sub, txRecord = null, orderData = null) {
  const amountPaidGbp = sub?.amountPaidGbp ?? txRecord?.amountPaidGbp ?? 0;
  const amountMinor = sub?.amountMinor ?? txRecord?.amountMinor ?? amountPaidGbp * 100;
  const currency = (
    sub?.currency ||
    txRecord?.currency ||
    orderData?.currency ||
    orderData?.order_amount?.currency ||
    'GBP'
  ).toUpperCase();

  return {
    membershipName: sub?.planName || txRecord?.planName || 'Elements',
    category: sub?.category || txRecord?.category || 'agent',
    educatorType: sub?.educatorType ?? txRecord?.educatorType ?? null,
    officesCount: sub?.officesCount ?? txRecord?.officesCount ?? 1,
    amountPaidGbp,
    amountMinor,
    currency,
    billingCycle: sub?.billingCycle || txRecord?.billingCycle || 'yearly',
    paymentReference:
      txRecord?.revolutOrderId ||
      sub?.revolutOrderId ||
      sub?.revolutSetupOrderId ||
      txRecord?.orderId ||
      null,
    subscriptionReference:
      sub?.revolutSubscriptionId || txRecord?.revolutSubscriptionId || null,
    externalReference:
      txRecord?.externalReference || sub?.revolutExternalReference || null,
    paymentStatus:
      txRecord?.status ||
      (sub?.status === 'active' ? 'completed' : sub?.status || 'pending'),
    subscriptionStatus: sub?.status || 'none',
    nextBillingDate: sub?.nextBillingDate || sub?.currentPeriodEnd || null,
    currentPeriodStart: sub?.currentPeriodStart || null,
    currentPeriodEnd: sub?.currentPeriodEnd || null,
    paidAt: txRecord?.paidAt || null,
    paymentMethodType: txRecord?.paymentMethodType || null,
    provider: sub?.provider || sub?.paymentProvider || txRecord?.provider || 'revolut'
  };
}

/**
 * Resolve the official Revolut `setup_order_redirect_url` using configured `FRONTEND_URL`
 * (or `REVOLUT_REDIRECT_BASE_URL` when tunneling local dev).
 * Revolut rejects `localhost` / loopback hosts in `setup_order_redirect_url`, so we omit
 * the parameter only when all configured hosts are local loopback (unless explicitly forced).
 */
function resolveRevolutRedirectTarget({ externalReference, planName, clientSuccessUrl }) {
  const confirmationPath = `/pricing/confirmation?provider=revolut&plan=${encodeURIComponent(
    planName
  )}&ref=${encodeURIComponent(externalReference)}`;

  const redirectOverride = (process.env.REVOLUT_REDIRECT_BASE_URL || '').trim().replace(/\/$/, '');
  const frontendEnv = (process.env.FRONTEND_URL || '').trim().replace(/\/$/, '');

  const candidates = [redirectOverride, frontendEnv];
  if (clientSuccessUrl && typeof clientSuccessUrl === 'string') {
    try {
      const parsedClient = new URL(clientSuccessUrl);
      if (['http:', 'https:'].includes(parsedClient.protocol)) {
        candidates.push(parsedClient.origin);
      }
    } catch {
      // ignore malformed client URL
    }
  }

  for (const baseCandidate of candidates) {
    if (!baseCandidate) continue;
    try {
      const parsed = new URL(baseCandidate);
      if (!['http:', 'https:'].includes(parsed.protocol)) continue;
      const isLoopback = LOCAL_LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
      if (!isLoopback || process.env.ALLOW_LOCALHOST_REVOLUT_REDIRECT === 'true') {
        return {
          setupOrderRedirectUrl: `${parsed.origin}${confirmationPath}`,
          confirmationPath,
          redirectUrlOmittedForLocalhost: false
        };
      }
    } catch {
      // ignore malformed base URL
    }
  }

  console.warn(
    'FRONTEND_URL is set to a local loopback host; omitting Revolut setup_order_redirect_url to avoid host validation rejection. Set FRONTEND_URL or REVOLUT_REDIRECT_BASE_URL to a public URL to enable automatic redirect back.'
  );

  return {
    setupOrderRedirectUrl: null,
    confirmationPath,
    redirectUrlOmittedForLocalhost: true
  };
}

/**
 * Shared idempotent membership activation helper.
 * Must ONLY be called after server-side Revolut API verification or verified webhook confirmation.
 */
async function activateVerifiedRevolutMembership({
  userId,
  txRecord = null,
  orderId = null,
  subscriptionId = null,
  orderData = null,
  subscriptionData = null
}) {
  const resolvedUserId = userId || txRecord?.userId;
  if (!resolvedUserId) {
    throw new Error('Cannot activate membership without a userId.');
  }

  const resolvedOrderId = orderId || orderData?.id || txRecord?.revolutOrderId || null;
  let effectiveTx = txRecord;
  if (!effectiveTx && resolvedOrderId) {
    effectiveTx = await PaymentTransaction.findOne({ revolutOrderId: resolvedOrderId });
  }

  const existingSub = await Subscription.findOne({ userId: resolvedUserId });

  // Idempotency guard: prevent duplicate membership activation when webhook & redirect verify race
  if (
    effectiveTx?.status === 'completed' &&
    existingSub?.status === 'active' &&
    (!resolvedOrderId || existingSub.revolutOrderId === resolvedOrderId)
  ) {
    await User.findByIdAndUpdate(resolvedUserId, {
      hasActiveSubscription: true,
      subscription: existingSub._id
    });
    return { subscription: existingSub, transaction: effectiveTx, alreadyActivated: true };
  }

  const now = new Date();
  const oneYearLater = new Date(now);
  oneYearLater.setFullYear(oneYearLater.getFullYear() + 1);

  const periodStart =
    safeIsoDate(subscriptionData?.current_cycle_start) ||
    safeIsoDate(subscriptionData?.created_at) ||
    now;
  const periodEnd =
    safeIsoDate(subscriptionData?.current_cycle_end) ||
    safeIsoDate(subscriptionData?.next_billing_date) ||
    oneYearLater;

  const sub = existingSub || new Subscription({ userId: resolvedUserId });

  const planName = effectiveTx?.planName || sub.planName || 'Elements';
  const category = effectiveTx?.category || sub.category || 'agent';
  const educatorType = effectiveTx?.educatorType ?? sub.educatorType ?? null;
  const pricingModel = effectiveTx?.pricingModel || sub.pricingModel || 'overview';
  const officesCount = effectiveTx?.officesCount || sub.officesCount || 1;
  const agentsCount = effectiveTx?.agentsCount ?? sub.agentsCount ?? null;
  const tier = effectiveTx?.tier ?? sub.tier ?? null;
  const businessModel = effectiveTx?.businessModel ?? sub.businessModel ?? null;
  const isStartup = effectiveTx?.isStartup ?? sub.isStartup ?? false;
  const hasIcefDiscount = effectiveTx?.hasIcefDiscount ?? sub.hasIcefDiscount ?? false;

  const orderAmountMinor =
    typeof orderData?.amount === 'number'
      ? orderData.amount
      : typeof orderData?.order_amount?.value === 'number'
        ? orderData.order_amount.value
        : effectiveTx?.amountMinor || 0;

  const amountPaidGbp =
    effectiveTx?.amountPaidGbp ||
    (orderAmountMinor > 0 ? Math.round(orderAmountMinor / 100) : sub.amountPaidGbp || 0);

  sub.planName = planName;
  sub.category = category;
  sub.educatorType = educatorType;
  sub.pricingModel = pricingModel;
  sub.officesCount = officesCount;
  sub.agentsCount = agentsCount;
  sub.tier = tier;
  sub.businessModel = businessModel;
  sub.isStartup = isStartup;
  sub.hasIcefDiscount = hasIcefDiscount;
  sub.amountPaidGbp = amountPaidGbp;
  sub.amountMinor = orderAmountMinor || amountPaidGbp * 100;
  sub.currency = (orderData?.currency || orderData?.order_amount?.currency || effectiveTx?.currency || 'GBP').toUpperCase();
  sub.billingCycle = 'yearly';

  sub.paymentProvider = 'revolut';
  sub.provider = 'revolut';
  sub.revolutCustomerId =
    subscriptionData?.customer_id ||
    orderData?.customer?.id ||
    effectiveTx?.revolutCustomerId ||
    sub.revolutCustomerId;
  sub.revolutSubscriptionId =
    subscriptionId ||
    subscriptionData?.id ||
    orderData?.subscription_data?.subscription_id ||
    effectiveTx?.revolutSubscriptionId ||
    sub.revolutSubscriptionId;
  sub.revolutOrderId = resolvedOrderId || sub.revolutOrderId;
  sub.revolutSetupOrderId =
    subscriptionData?.setup_order_id || sub.revolutSetupOrderId || sub.revolutOrderId;
  sub.revolutExternalReference =
    effectiveTx?.externalReference || sub.revolutExternalReference || null;

  sub.providerCustomerId = sub.revolutCustomerId || sub.providerCustomerId;
  sub.providerSubscriptionId = sub.revolutSubscriptionId || sub.providerSubscriptionId;
  sub.providerPaymentId = sub.revolutOrderId || sub.providerPaymentId;

  sub.status = 'active';
  sub.currentPeriodStart = periodStart;
  sub.currentPeriodEnd = periodEnd;
  sub.nextBillingDate = safeIsoDate(subscriptionData?.next_billing_date) || periodEnd;
  sub.cancelAtPeriodEnd = false;
  sub.canceledAt = null;
  sub.updatedAt = now;

  await sub.save();

  if (effectiveTx) {
    effectiveTx.subscriptionId = sub._id;
    effectiveTx.status = 'completed';
    effectiveTx.paidAt = effectiveTx.paidAt || safeIsoDate(orderData?.completed_at) || now;
    effectiveTx.paymentMethodType =
      orderData?.payments?.[0]?.payment_method?.type || effectiveTx.paymentMethodType || 'card';
    effectiveTx.revolutOrderId = sub.revolutOrderId;
    effectiveTx.revolutSubscriptionId = sub.revolutSubscriptionId;
    effectiveTx.updatedAt = now;
    await effectiveTx.save();
  }

  await User.findByIdAndUpdate(resolvedUserId, {
    hasActiveSubscription: true,
    subscription: sub._id
  });

  return { subscription: sub, transaction: effectiveTx, alreadyActivated: false };
}

/**
 * Revolut Hosted Checkout + Recurring Subscription Creation
 * POST /api/subscription/revolut/create-checkout-session
 */
export const createRevolutCheckoutSession = async (req, res) => {
  try {
    const userId = req.user.id;
    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ error: 'User not found.' });
    }

    const {
      planName,
      category = 'agent',
      pricingModel = 'overview',
      officesCount = 1,
      agentsCount = null,
      tier = null,
      businessModel = null,
      isStartup = false,
      hasIcefDiscount = false,
      educatorType = 'single_hei',
      successUrl: clientSuccessUrl
    } = req.body;

    if (!['Elements', 'Pro', 'Customised'].includes(planName)) {
      return res.status(400).json({ error: 'Invalid plan selected.' });
    }

    if (planName === 'Customised' || educatorType === 'multi_campus') {
      return res.status(400).json({
        error: 'Customised / Network Rate plans require Price on Application (POA). Please contact sales.'
      });
    }

    if (!revolutService.isConfigured()) {
      return res.status(503).json({
        error: 'Revolut sandbox credentials (REVOLUT_API_KEY) are not configured on the server.'
      });
    }

    const amountGbp = calculateYearlyFeeGbp({
      planName,
      category,
      officesCount,
      pricingModel,
      isStartup,
      hasIcefDiscount,
      educatorType
    });

    if (amountGbp <= 0) {
      return res.status(400).json({ error: 'Invalid price calculated.' });
    }

    const amountMinor = amountGbp * 100; // GBP in pence
    const normalizedOffices = Math.max(1, parseInt(officesCount, 10) || 1);
    const normalizedEducatorType = category === 'educator' ? educatorType : null;
    const existingSub = await Subscription.findOne({ userId });

    // Prevent duplicate active subscription creation for the exact same active plan
    const isSameActivePlan =
      existingSub?.status === 'active' &&
      existingSub.planName === planName &&
      existingSub.category === category &&
      (existingSub.amountMinor || existingSub.amountPaidGbp * 100) === amountMinor &&
      (!existingSub.currentPeriodEnd || existingSub.currentPeriodEnd > new Date());

    if (isSameActivePlan) {
      return res.status(409).json({
        error: `You already have an active ${planName} membership for this plan.`,
        alreadyActive: true,
        subscription: existingSub,
        confirmationUrl: `/pricing/confirmation?provider=revolut&plan=${encodeURIComponent(planName)}`
      });
    }

    // Reuse an in-flight pending Revolut checkout for the same plan/amount to avoid duplicate subscriptions on retries/double-clicks
    const thirtyMinsAgo = new Date(Date.now() - 30 * 60 * 1000);
    const recentPendingTx = await PaymentTransaction.findOne({
      userId,
      provider: 'revolut',
      status: 'pending',
      planName,
      category,
      amountMinor,
      officesCount: normalizedOffices,
      isStartup: Boolean(isStartup),
      hasIcefDiscount: Boolean(hasIcefDiscount),
      createdAt: { $gte: thirtyMinsAgo }
    }).sort({ createdAt: -1 });

    if (recentPendingTx?.revolutOrderId) {
      try {
        const pendingOrder = await revolutService.getOrder(recentPendingTx.revolutOrderId);
        const pendingOrderState = String(pendingOrder?.state || '').toLowerCase();

        if (['completed', 'authorised'].includes(pendingOrderState)) {
          const revSub = recentPendingTx.revolutSubscriptionId
            ? await revolutService.getSubscription(recentPendingTx.revolutSubscriptionId).catch(() => null)
            : null;
          const activated = await activateVerifiedRevolutMembership({
            userId,
            txRecord: recentPendingTx,
            orderId: recentPendingTx.revolutOrderId,
            subscriptionId: recentPendingTx.revolutSubscriptionId,
            orderData: pendingOrder,
            subscriptionData: revSub
          });
          const reusedConfirmationUrl = `/pricing/confirmation?provider=revolut&plan=${encodeURIComponent(
            planName
          )}${
            recentPendingTx.externalReference
              ? `&ref=${encodeURIComponent(recentPendingTx.externalReference)}`
              : ''
          }&orderId=${encodeURIComponent(recentPendingTx.revolutOrderId)}`;

          return res.json({
            success: true,
            alreadyPaid: true,
            provider: 'revolut',
            orderId: recentPendingTx.revolutOrderId,
            revolutOrderId: recentPendingTx.revolutOrderId,
            revolutSubscriptionId: recentPendingTx.revolutSubscriptionId,
            externalReference: recentPendingTx.externalReference || null,
            confirmationUrl: reusedConfirmationUrl,
            subscription: activated.subscription,
            paymentSummary: buildPaymentSummary(activated.subscription, activated.transaction, pendingOrder)
          });
        }

        if (pendingOrderState === 'pending' && pendingOrder?.checkout_url) {
          const reusedConfirmationUrl = `/pricing/confirmation?provider=revolut&plan=${encodeURIComponent(
            planName
          )}${
            recentPendingTx.externalReference
              ? `&ref=${encodeURIComponent(recentPendingTx.externalReference)}`
              : ''
          }&orderId=${encodeURIComponent(recentPendingTx.revolutOrderId)}`;

          return res.json({
            success: true,
            reusedPendingCheckout: true,
            provider: 'revolut',
            checkoutUrl: pendingOrder.checkout_url,
            url: pendingOrder.checkout_url,
            orderId: recentPendingTx.revolutOrderId,
            revolutOrderId: recentPendingTx.revolutOrderId,
            revolutSubscriptionId: recentPendingTx.revolutSubscriptionId,
            subscriptionId: recentPendingTx.revolutSubscriptionId,
            externalReference: recentPendingTx.externalReference || null,
            confirmationUrl: reusedConfirmationUrl
          });
        }
      } catch {
        // Fall through to create a fresh Revolut checkout session if pending order lookup fails
      }
    }

    const externalReference = `aega_${userId}_${planName}_${crypto.randomUUID().slice(0, 12)}`;
    const {
      setupOrderRedirectUrl,
      confirmationPath,
      redirectUrlOmittedForLocalhost
    } = resolveRevolutRedirectTarget({
      externalReference,
      planName,
      clientSuccessUrl
    });

    // 1. Create or reuse Revolut Customer
    const revolutCustomer = await revolutService.getOrCreateCustomer({
      user,
      existingCustomerId: existingSub?.revolutCustomerId
    });

    // 2. Create or reuse Revolut Subscription Plan + Variation (P1Y)
    const { revolutPlanId, revolutPlanVariationId } =
      await revolutService.getOrCreateSubscriptionPlan({
        planName,
        category,
        amountMinor,
        currency: 'GBP',
        cycleDuration: 'P1Y'
      });

    // 3. Create Revolut Subscription (starts in pending & creates setup_order_id)
    const idempotencyKey = crypto.randomUUID();

    const revolutSub = await revolutService.createSubscription({
      planVariationId: revolutPlanVariationId,
      customerId: revolutCustomer.id,
      externalReference,
      setupOrderRedirectUrl,
      idempotencyKey
    });

    const setupOrderId = revolutSub?.setup_order_id;
    if (!setupOrderId) {
      throw new Error('Revolut subscription did not return a setup_order_id.');
    }

    // 4. Retrieve setup order to obtain Revolut Hosted Checkout URL
    const setupOrder = await revolutService.getOrder(setupOrderId);
    const checkoutUrl = setupOrder?.checkout_url;

    if (!checkoutUrl) {
      throw new Error('Revolut setup order did not return a checkout_url.');
    }

    // 5. Log pending transaction (membership stays unactivated until verified!)
    await PaymentTransaction.create({
      userId,
      subscriptionId: existingSub?._id || null,
      provider: 'revolut',
      revolutOrderId: setupOrderId,
      orderId: setupOrderId,
      revolutSubscriptionId: revolutSub.id,
      revolutCustomerId: revolutCustomer.id,
      externalReference,
      planName,
      category,
      educatorType: normalizedEducatorType,
      pricingModel,
      officesCount: normalizedOffices,
      agentsCount: agentsCount ? Number(agentsCount) : null,
      tier,
      businessModel,
      isStartup: Boolean(isStartup),
      hasIcefDiscount: Boolean(hasIcefDiscount),
      amountPaidGbp: amountGbp,
      amountMinor,
      currency: 'GBP',
      billingCycle: 'yearly',
      status: 'pending'
    });

    // Only create/update a pending Subscription record if the user has no active subscription yet,
    // so cancelling an upgrade checkout does not revoke their existing active membership.
    if (!existingSub) {
      const pendingSub = await Subscription.create({
        userId,
        planName,
        category,
        educatorType: normalizedEducatorType,
        pricingModel,
        officesCount: normalizedOffices,
        agentsCount: agentsCount ? Number(agentsCount) : null,
        tier,
        businessModel,
        isStartup: Boolean(isStartup),
        hasIcefDiscount: Boolean(hasIcefDiscount),
        amountPaidGbp: amountGbp,
        amountMinor,
        currency: 'GBP',
        billingCycle: 'yearly',
        paymentProvider: 'revolut',
        provider: 'revolut',
        revolutCustomerId: revolutCustomer.id,
        revolutPlanId,
        revolutPlanVariationId,
        revolutSubscriptionId: revolutSub.id,
        revolutSetupOrderId: setupOrderId,
        revolutOrderId: setupOrderId,
        revolutExternalReference: externalReference,
        providerCustomerId: revolutCustomer.id,
        providerSubscriptionId: revolutSub.id,
        providerPaymentId: setupOrderId,
        status: 'pending',
        cancelAtPeriodEnd: false
      });

      await User.findByIdAndUpdate(userId, { subscription: pendingSub._id });
    } else if (existingSub.status !== 'active') {
      existingSub.planName = planName;
      existingSub.category = category;
      existingSub.educatorType = normalizedEducatorType;
      existingSub.pricingModel = pricingModel;
      existingSub.officesCount = normalizedOffices;
      existingSub.agentsCount = agentsCount ? Number(agentsCount) : null;
      existingSub.tier = tier;
      existingSub.businessModel = businessModel;
      existingSub.isStartup = Boolean(isStartup);
      existingSub.hasIcefDiscount = Boolean(hasIcefDiscount);
      existingSub.amountPaidGbp = amountGbp;
      existingSub.amountMinor = amountMinor;
      existingSub.currency = 'GBP';
      existingSub.paymentProvider = 'revolut';
      existingSub.provider = 'revolut';
      existingSub.revolutCustomerId = revolutCustomer.id;
      existingSub.revolutPlanId = revolutPlanId;
      existingSub.revolutPlanVariationId = revolutPlanVariationId;
      existingSub.revolutSubscriptionId = revolutSub.id;
      existingSub.revolutSetupOrderId = setupOrderId;
      existingSub.revolutOrderId = setupOrderId;
      existingSub.revolutExternalReference = externalReference;
      existingSub.status = 'pending';
      existingSub.updatedAt = new Date();
      await existingSub.save();
    }

    return res.json({
      success: true,
      provider: 'revolut',
      checkoutUrl,
      url: checkoutUrl,
      orderId: setupOrderId,
      revolutOrderId: setupOrderId,
      revolutSubscriptionId: revolutSub.id,
      subscriptionId: revolutSub.id,
      externalReference,
      confirmationUrl: `${confirmationPath}&orderId=${encodeURIComponent(setupOrderId)}`,
      redirectUrlOmittedForLocalhost
    });
  } catch (error) {
    console.error('Revolut checkout error:', error);
    const statusCode = error.status >= 400 && error.status < 500 ? error.status : 500;
    return res.status(statusCode).json({
      error: error.message || 'Failed to create Revolut checkout session.'
    });
  }
};

/**
 * Verify Revolut Payment / Subscription state on backend before activating membership.
 * POST /api/subscription/revolut/verify-payment
 */
export const verifyRevolutPayment = async (req, res) => {
  try {
    const userId = req.user.id;
    let { orderId, subscriptionId, ref, externalReference } = req.body || {};
    const resolvedRef = ref || externalReference || null;

    if (!revolutService.isConfigured()) {
      return res.status(503).json({
        verified: false,
        error: 'Revolut credentials are not configured on the server.'
      });
    }

    const existingSub = await Subscription.findOne({ userId });
    const hasExplicitIdentifier = Boolean(orderId || subscriptionId || resolvedRef);

    // Securely associate returning user with their own transaction & subscription
    const idClauses = [];
    if (orderId) {
      idClauses.push({ revolutOrderId: orderId }, { orderId });
    }
    if (resolvedRef) {
      idClauses.push({ externalReference: resolvedRef });
    }
    if (subscriptionId) {
      idClauses.push({ revolutSubscriptionId: subscriptionId });
    }

    let txRecord = null;
    if (hasExplicitIdentifier) {
      txRecord = await PaymentTransaction.findOne({
        userId,
        $or: idClauses
      }).sort({ createdAt: -1 });

      const subMatchesUser = Boolean(
        existingSub &&
          ((orderId &&
            (existingSub.revolutOrderId === orderId ||
              existingSub.revolutSetupOrderId === orderId)) ||
            (resolvedRef && existingSub.revolutExternalReference === resolvedRef) ||
            (subscriptionId && existingSub.revolutSubscriptionId === subscriptionId))
      );

      if (!txRecord && !subMatchesUser) {
        // Ensure another user's payment reference cannot be probed or claimed
        const ownedElsewhere =
          (await PaymentTransaction.exists({ $or: idClauses })) ||
          (await Subscription.exists({
            $or: [
              ...(orderId ? [{ revolutOrderId: orderId }, { revolutSetupOrderId: orderId }] : []),
              ...(resolvedRef ? [{ revolutExternalReference: resolvedRef }] : []),
              ...(subscriptionId ? [{ revolutSubscriptionId: subscriptionId }] : [])
            ]
          }));

        if (ownedElsewhere) {
          return res.status(403).json({
            verified: false,
            error: 'This payment reference does not belong to your account.'
          });
        }

        return res.status(404).json({
          verified: false,
          status: 'none',
          message: 'No matching Revolut checkout session was found for your account.'
        });
      }
    } else {
      txRecord = await PaymentTransaction.findOne({
        userId,
        provider: 'revolut'
      }).sort({ createdAt: -1 });
    }

    orderId =
      orderId ||
      txRecord?.revolutOrderId ||
      existingSub?.revolutOrderId ||
      existingSub?.revolutSetupOrderId;
    subscriptionId =
      subscriptionId ||
      txRecord?.revolutSubscriptionId ||
      existingSub?.revolutSubscriptionId;

    if (!orderId && !subscriptionId) {
      return res.status(404).json({
        verified: false,
        status: 'none',
        message: 'No pending Revolut order or subscription found to verify.'
      });
    }

    // If webhook already finalized this payment & activated the subscription, return verified without duplicate work
    if (
      txRecord?.status === 'completed' &&
      existingSub?.status === 'active' &&
      (!orderId || existingSub.revolutOrderId === orderId)
    ) {
      return res.json({
        success: true,
        verified: true,
        alreadyActivated: true,
        webhookConfirmed: true,
        status: existingSub.status,
        orderState: 'COMPLETED',
        subscription: existingSub,
        transaction: txRecord,
        paymentSummary: buildPaymentSummary(existingSub, txRecord),
        message: 'Revolut payment already verified and membership active.'
      });
    }

    let orderData = null;
    if (orderId) {
      orderData = await revolutService.getOrder(orderId);
      if (!subscriptionId && orderData?.subscription_data?.subscription_id) {
        subscriptionId = orderData.subscription_data.subscription_id;
      }
    }

    let subscriptionData = null;
    if (subscriptionId) {
      subscriptionData = await revolutService.getSubscription(subscriptionId);
    }

    const orderState = String(orderData?.state || '').toLowerCase();
    const subState = String(subscriptionData?.state || '').toLowerCase();

    const isPaid =
      ['completed', 'authorised'].includes(orderState) || subState === 'active';

    if (isPaid) {
      const { subscription: activatedSub, transaction: finalTx, alreadyActivated } =
        await activateVerifiedRevolutMembership({
          userId,
          txRecord,
          orderId,
          subscriptionId,
          orderData,
          subscriptionData
        });

      return res.json({
        success: true,
        verified: true,
        alreadyActivated,
        status: activatedSub.status,
        orderState: orderData?.state || null,
        subscription: activatedSub,
        transaction: finalTx,
        paymentSummary: buildPaymentSummary(activatedSub, finalTx, orderData),
        message: 'Revolut payment verified and membership activated.'
      });
    }

    if (
      ['failed', 'cancelled', 'canceled', 'declined'].includes(orderState) ||
      subState === 'cancelled'
    ) {
      if (txRecord && txRecord.status === 'pending') {
        txRecord.status =
          orderState === 'cancelled' || orderState === 'canceled'
            ? 'cancelled'
            : orderState === 'declined'
              ? 'declined'
              : 'failed';
        txRecord.failureReason = `Order state: ${orderData?.state || subscriptionData?.state}`;
        txRecord.updatedAt = new Date();
        await txRecord.save();
      }

      return res.json({
        success: false,
        verified: false,
        status: txRecord?.status || 'failed',
        orderState: orderData?.state || null,
        subscription: existingSub || null,
        transaction: txRecord || null,
        paymentSummary: buildPaymentSummary(existingSub, txRecord, orderData),
        message: 'Payment was not completed or was cancelled.'
      });
    }

    return res.json({
      success: false,
      verified: false,
      status: 'pending',
      webhookPending: true,
      orderState: orderData?.state || 'pending',
      subscription: existingSub || null,
      transaction: txRecord || null,
      paymentSummary: buildPaymentSummary(existingSub, txRecord, orderData),
      message: 'Payment is still awaiting confirmation from Revolut.'
    });
  } catch (error) {
    console.error('Revolut payment verification error:', error);
    return res.status(500).json({
      verified: false,
      error: error.message || 'Failed to verify Revolut payment.'
    });
  }
};

/**
 * Cancel an active or pending Revolut subscription
 * POST /api/subscription/revolut/cancel-subscription
 */
export const cancelRevolutSubscription = async (req, res) => {
  try {
    const userId = req.user.id;
    const subscription = await Subscription.findOne({ userId });
    if (!subscription) {
      return res.status(404).json({ error: 'No subscription found for this account.' });
    }

    const revolutSubId =
      req.body?.subscriptionId ||
      subscription.revolutSubscriptionId ||
      subscription.providerSubscriptionId;

    if (
      revolutSubId &&
      revolutService.isConfigured() &&
      !['cancelled', 'canceled', 'finished'].includes(String(subscription.status).toLowerCase())
    ) {
      try {
        await revolutService.cancelSubscription(revolutSubId);
      } catch (err) {
        // If Revolut already marks it cancelled/finished, allow local sync to continue
        if (err.status !== 409 && err.status !== 404) {
          throw err;
        }
      }
    }

    subscription.status = 'cancelled';
    subscription.cancelAtPeriodEnd = true;
    subscription.canceledAt = new Date();
    subscription.updatedAt = new Date();
    await subscription.save();

    await User.findByIdAndUpdate(userId, {
      hasActiveSubscription: false
    });

    return res.json({
      message: 'Revolut subscription cancelled successfully. No future billing cycles will be charged.',
      subscription
    });
  } catch (error) {
    console.error('Error cancelling Revolut subscription:', error);
    return res.status(500).json({
      error: error.message || 'Failed to cancel Revolut subscription.'
    });
  }
};

/**
 * Payment / Invoice History
 * GET /api/subscription/payment-history
 */
export const getPaymentHistory = async (req, res) => {
  try {
    const userId = req.user.id;
    const [subscription, transactions] = await Promise.all([
      Subscription.findOne({ userId }),
      PaymentTransaction.find({ userId }).sort({ createdAt: -1 })
    ]);

    if (transactions.length === 0 && subscription && subscription.status !== 'none') {
      return res.json({
        subscription,
        transactions: [
          {
            _id: subscription._id,
            provider: subscription.provider || subscription.paymentProvider || 'flywire',
            orderId: subscription.revolutOrderId || subscription.providerPaymentId,
            revolutOrderId: subscription.revolutOrderId,
            revolutSubscriptionId: subscription.revolutSubscriptionId,
            stripeSubscriptionId: subscription.stripeSubscriptionId,
            planName: subscription.planName,
            category: subscription.category,
            officesCount: subscription.officesCount,
            billingCycle: subscription.billingCycle,
            amountPaidGbp: subscription.amountPaidGbp,
            amountMinor: subscription.amountMinor || subscription.amountPaidGbp * 100,
            currency: (subscription.currency || 'GBP').toUpperCase(),
            status: subscription.status,
            createdAt: subscription.createdAt
          }
        ]
      });
    }

    return res.json({
      subscription: subscription || null,
      transactions
    });
  } catch (error) {
    console.error('Error fetching payment history:', error);
    return res.status(500).json({ error: 'Failed to fetch payment history.' });
  }
};

/**
 * Revolut Webhook Handler
 * POST /api/subscription/revolut/webhook
 */
export const revolutWebhookHandler = async (req, res) => {
  const signature = req.headers['revolut-signature'];
  const timestamp = req.headers['revolut-request-timestamp'];
  const rawBody =
    req.rawBody ||
    (Buffer.isBuffer(req.body) ? req.body.toString('utf8') : JSON.stringify(req.body || {}));

  const isVerified = revolutService.verifyWebhookSignature(rawBody, signature, timestamp);
  if (!isVerified) {
    return res.status(401).send('Revolut webhook signature verification failed.');
  }

  try {
    const event = Buffer.isBuffer(req.body)
      ? JSON.parse(req.body.toString('utf8'))
      : req.body || {};

    const eventType = String(event.event || '').toUpperCase();
    const orderId = event.order_id || event.data?.id || null;
    const subscriptionId =
      event.subscription_id || event.data?.subscription_id || null;

    switch (eventType) {
      case 'ORDER_COMPLETED':
      case 'ORDER_AUTHORISED': {
        if (!orderId) break;

        // Re-fetch authoritative order state from Revolut
        const orderData = revolutService.isConfigured()
          ? await revolutService.getOrder(orderId)
          : { id: orderId, state: 'completed' };

        const resolvedSubId =
          subscriptionId || orderData?.subscription_data?.subscription_id || null;

        let txRecord = await PaymentTransaction.findOne({ revolutOrderId: orderId });
        let sub =
          (resolvedSubId
            ? await Subscription.findOne({ revolutSubscriptionId: resolvedSubId })
            : null) ||
          (await Subscription.findOne({
            $or: [{ revolutSetupOrderId: orderId }, { revolutOrderId: orderId }]
          }));

        // Recurring renewal cycle: create a new transaction log linked to parent subscription
        if (!txRecord && sub) {
          const orderMinor =
            typeof orderData?.amount === 'number'
              ? orderData.amount
              : typeof orderData?.order_amount?.value === 'number'
                ? orderData.order_amount.value
                : sub.amountMinor || sub.amountPaidGbp * 100;

          txRecord = await PaymentTransaction.create({
            userId: sub.userId,
            subscriptionId: sub._id,
            provider: 'revolut',
            revolutOrderId: orderId,
            orderId,
            revolutSubscriptionId: resolvedSubId || sub.revolutSubscriptionId,
            revolutCustomerId: sub.revolutCustomerId,
            planName: sub.planName,
            category: sub.category,
            educatorType: sub.educatorType,
            pricingModel: sub.pricingModel,
            officesCount: sub.officesCount,
            agentsCount: sub.agentsCount,
            tier: sub.tier,
            businessModel: sub.businessModel,
            isStartup: sub.isStartup,
            hasIcefDiscount: sub.hasIcefDiscount,
            amountPaidGbp: Math.round(orderMinor / 100),
            amountMinor: orderMinor,
            currency: (orderData?.currency || sub.currency || 'GBP').toUpperCase(),
            billingCycle: sub.billingCycle || 'yearly',
            status: 'pending',
            rawEvent: event
          });
        }

        const targetUserId = txRecord?.userId || sub?.userId;
        if (targetUserId) {
          if (txRecord?.status === 'completed' && sub?.status === 'active' && sub?.revolutOrderId === orderId) {
            break;
          }

          let subscriptionData = null;
          if (resolvedSubId && revolutService.isConfigured()) {
            subscriptionData = await revolutService.getSubscription(resolvedSubId).catch(() => null);
          }

          await activateVerifiedRevolutMembership({
            userId: targetUserId,
            txRecord,
            orderId,
            subscriptionId: resolvedSubId,
            orderData,
            subscriptionData
          });
        }
        break;
      }

      case 'ORDER_PAYMENT_FAILED':
      case 'ORDER_PAYMENT_DECLINED':
      case 'ORDER_CANCELLED': {
        if (!orderId) break;
        const mappedStatus =
          eventType === 'ORDER_CANCELLED'
            ? 'cancelled'
            : eventType === 'ORDER_PAYMENT_DECLINED'
              ? 'declined'
              : 'failed';

        const txRecord = await PaymentTransaction.findOne({ revolutOrderId: orderId });
        if (txRecord) {
          txRecord.status = mappedStatus;
          txRecord.failureReason = eventType;
          txRecord.rawEvent = event;
          txRecord.updatedAt = new Date();
          await txRecord.save();
        }
        break;
      }

      case 'SUBSCRIPTION_INITIATED': {
        if (!subscriptionId) break;
        const sub = await Subscription.findOne({ revolutSubscriptionId: subscriptionId });
        if (sub && revolutService.isConfigured()) {
          const revSub = await revolutService.getSubscription(subscriptionId).catch(() => null);
          if (String(revSub?.state || '').toLowerCase() === 'active') {
            await activateVerifiedRevolutMembership({
              userId: sub.userId,
              subscriptionId,
              subscriptionData: revSub
            });
          }
        }
        break;
      }

      case 'SUBSCRIPTION_OVERDUE': {
        if (!subscriptionId) break;
        const sub = await Subscription.findOneAndUpdate(
          { revolutSubscriptionId: subscriptionId },
          { status: 'overdue', updatedAt: new Date() },
          { new: true }
        );
        if (sub) {
          await User.findByIdAndUpdate(sub.userId, { hasActiveSubscription: false });
        }
        break;
      }

      case 'SUBSCRIPTION_CANCELLED':
      case 'SUBSCRIPTION_FINISHED': {
        if (!subscriptionId) break;
        const nextStatus = eventType === 'SUBSCRIPTION_FINISHED' ? 'finished' : 'cancelled';
        const sub = await Subscription.findOneAndUpdate(
          { revolutSubscriptionId: subscriptionId },
          {
            status: nextStatus,
            cancelAtPeriodEnd: true,
            canceledAt: new Date(),
            updatedAt: new Date()
          },
          { new: true }
        );
        if (sub) {
          await User.findByIdAndUpdate(sub.userId, { hasActiveSubscription: false });
        }
        break;
      }

      default:
        console.log(`Unhandled Revolut webhook event: ${eventType}`);
    }

    return res.json({ received: true });
  } catch (err) {
    console.error('Error handling Revolut webhook event:', err);
    return res.status(500).send('Revolut webhook handler error.');
  }
};

// ============================================================================
// LEGACY FLYWIRE HANDLERS (retained until Revolut is fully tested)
// ============================================================================

export const createCheckoutSession = async (req, res) => {
  try {
    const userId = req.user.id;
    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ error: 'User not found.' });
    }

    const {
      planName,
      category = 'agent',
      pricingModel = 'overview',
      officesCount = 1,
      isStartup = false,
      hasIcefDiscount = false,
      educatorType = 'single_hei'
    } = req.body;

    if (!['Elements', 'Pro', 'Customised'].includes(planName)) {
      return res.status(400).json({ error: 'Invalid plan selected.' });
    }

    if (planName === 'Customised') {
      return res.status(400).json({
        error: 'Customised plan requires Price on Application (POA). Please contact sales.'
      });
    }

    const amountGbp = calculateYearlyFeeGbp({
      planName,
      category,
      pricingModel,
      officesCount,
      isStartup,
      hasIcefDiscount,
      educatorType
    });

    if (amountGbp <= 0) {
      return res.status(400).json({ error: 'Invalid price calculated.' });
    }

    const frontendDomain = (process.env.FRONTEND_URL || 'http://localhost:4000').replace(/\/$/, '');
    const successUrl = `${frontendDomain}/pricing?success=true&plan=${planName}`;
    const cancelUrl = `${frontendDomain}/pricing?canceled=true`;

    // Check if Flywire is configured
    if (!flywireService.isConfigured()) {
      // Mock activation mode for development/sandbox environment without live API credentials
      const oneYearLater = new Date();
      oneYearLater.setFullYear(oneYearLater.getFullYear() + 1);

      let sub = await Subscription.findOne({ userId });
      if (sub) {
        sub.planName = planName;
        sub.category = category;
        sub.educatorType = educatorType;
        sub.officesCount = officesCount;
        sub.isStartup = isStartup;
        sub.hasIcefDiscount = hasIcefDiscount;
        sub.amountPaidGbp = amountGbp;
        sub.paymentProvider = 'mock';
        sub.provider = 'mock';
        sub.status = 'active';
        sub.currentPeriodStart = new Date();
        sub.currentPeriodEnd = oneYearLater;
        sub.cancelAtPeriodEnd = false;
        sub.updatedAt = new Date();
        await sub.save();
      } else {
        sub = await Subscription.create({
          userId,
          planName,
          category,
          educatorType,
          officesCount,
          isStartup,
          hasIcefDiscount,
          amountPaidGbp: amountGbp,
          paymentProvider: 'mock',
          provider: 'mock',
          status: 'active',
          currentPeriodStart: new Date(),
          currentPeriodEnd: oneYearLater,
          cancelAtPeriodEnd: false
        });
      }

      user.hasActiveSubscription = true;
      user.subscription = sub._id;
      await user.save();

      return res.json({
        url: `${successUrl}&mock=true`,
        mock: true,
        message: 'Mock subscription activated successfully.'
      });
    }

    const session = await flywireService.createCheckoutSession({
      userId,
      userEmail: user.email,
      userName: user.name,
      planName,
      category,
      amountGbp,
      officesCount,
      isStartup,
      hasIcefDiscount,
      educatorType,
      successUrl,
      cancelUrl
    });

    return res.json({ url: session.url, sessionId: session.id });
  } catch (error) {
    console.error('Flywire checkout error:', error);
    return res.status(500).json({ error: error.message || 'Failed to create checkout session.' });
  }
};

export const getSubscriptionStatus = async (req, res) => {
  try {
    const userId = req.user.id;
    const [user, subscription, latestTx] = await Promise.all([
      User.findById(userId).populate('subscription'),
      Subscription.findOne({ userId }),
      PaymentTransaction.findOne({ userId }).sort({ createdAt: -1 })
    ]);

    return res.json({
      hasActiveSubscription: user?.hasActiveSubscription || subscription?.status === 'active',
      subscription: subscription || null,
      transaction: latestTx || null,
      paymentSummary: subscription || latestTx ? buildPaymentSummary(subscription, latestTx) : null
    });
  } catch (error) {
    console.error('Error fetching subscription status:', error);
    return res.status(500).json({ error: 'Server error.' });
  }
};

export const cancelSubscription = async (req, res) => {
  try {
    const userId = req.user.id;
    const subscription = await Subscription.findOne({ userId });
    if (!subscription) {
      return res.status(404).json({ error: 'No active subscription found.' });
    }

    if (subscription.paymentProvider === 'revolut' || subscription.revolutSubscriptionId) {
      return cancelRevolutSubscription(req, res);
    }

    if (subscription.providerSubscriptionId) {
      await flywireService.cancelSubscription(subscription.providerSubscriptionId);
    }

    subscription.cancelAtPeriodEnd = true;
    subscription.updatedAt = new Date();
    await subscription.save();

    return res.json({
      message: 'Subscription cancellation scheduled at end of period.',
      subscription
    });
  } catch (error) {
    console.error('Error canceling subscription:', error);
    return res.status(500).json({ error: error.message || 'Failed to cancel subscription.' });
  }
};

export const reactivateSubscription = async (req, res) => {
  try {
    const userId = req.user.id;
    const subscription = await Subscription.findOne({ userId });
    if (!subscription) {
      return res.status(404).json({ error: 'No subscription found.' });
    }

    if (subscription.paymentProvider === 'revolut' || subscription.revolutSubscriptionId) {
      return res.status(400).json({
        error: 'Cancelled Revolut subscriptions cannot be reactivated. Please start a new subscription from Pricing.'
      });
    }

    subscription.cancelAtPeriodEnd = false;
    subscription.updatedAt = new Date();
    await subscription.save();

    return res.json({
      message: 'Subscription reactivated successfully.',
      subscription
    });
  } catch (error) {
    console.error('Error reactivating subscription:', error);
    return res.status(500).json({ error: error.message || 'Failed to reactivate subscription.' });
  }
};

export const subscriptionWebhookHandler = async (req, res) => {
  const signature = req.headers['x-flywire-signature'] || req.headers['stripe-signature'];
  const isVerified = flywireService.verifyWebhookSignature(req.body, signature);

  if (!isVerified) {
    return res.status(400).send('Webhook signature verification failed.');
  }

  try {
    const body = req.body || {};
    const payload = body.data || body.object || body;
    const metadata = payload.metadata || {};

    const userId = metadata.userId || payload.userId;
    const planName = metadata.planName || payload.planName;
    const amountGbp = Number(metadata.amountGbp || payload.amountGbp || payload.amount || 0);

    if (userId && planName) {
      const oneYearLater = new Date();
      oneYearLater.setFullYear(oneYearLater.getFullYear() + 1);

      let sub = await Subscription.findOne({ userId });
      if (!sub) {
        sub = new Subscription({ userId });
      }

      sub.planName = planName;
      sub.category = metadata.category || 'agent';
      sub.officesCount = Number(metadata.officesCount || 1);
      sub.isStartup = metadata.isStartup === 'true';
      sub.hasIcefDiscount = metadata.hasIcefDiscount === 'true';
      sub.amountPaidGbp = amountGbp;
      sub.paymentProvider = 'flywire';
      sub.provider = 'flywire';
      sub.providerCustomerId = String(payload.payer?.id || payload.customer || '');
      sub.providerSubscriptionId = String(payload.id || payload.session_id || payload.subscription || '');
      sub.providerPaymentId = String(payload.payment_id || payload.transaction_id || '');

      // Legacy fallback mapping
      sub.stripeCustomerId = sub.providerCustomerId;
      sub.stripeSubscriptionId = sub.providerSubscriptionId;

      sub.status = 'active';
      sub.currentPeriodStart = new Date();
      sub.currentPeriodEnd = oneYearLater;
      sub.cancelAtPeriodEnd = false;
      sub.updatedAt = new Date();
      await sub.save();

      await User.findByIdAndUpdate(userId, {
        hasActiveSubscription: true,
        subscription: sub._id
      });
    }

    return res.json({ received: true });
  } catch (err) {
    console.error('Error handling Flywire webhook event:', err);
    return res.status(500).send('Webhook handler error.');
  }
};
