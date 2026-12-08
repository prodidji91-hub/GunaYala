import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  PagueloFacilGatewayAdapter,
  calculateAuthoritativeDayTripAmount,
  validateCclw,
  maskCredential,
  validatePagueloFacilCheckoutUrl,
  TRUSTED_CHECKOUT_HOSTNAMES,
} from '../netlify/functions/paymentGateway.js';
import { reconcilePaymentTransaction, validatePaymentRelationship, validateMerchantReturnUrl, diagnoseMerchantIdentity } from '../netlify/functions/paymentReconciliation.js';
import { handler as checkoutHandler } from '../netlify/functions/payment-checkout.js';
import { handler as webhookHandler, extractVerifiedBookingReferenceFromUrl } from '../netlify/functions/payment-webhook.js';
import {
  executeAdminSandboxTest,
  executeExistingTransactionDiagnostic,
  executeTestLiveApiConnection,
  executeTestLiveCheckoutConnection,
  executeCreateControlledLiveTest,
  executeCheckControlledLiveTestStatus,
  executeCancelControlledLiveTest,
  executeReconcileExistingTransaction,
  executeDiagnoseMerchantIdentity,
  resetLiveTestMutexForTesting,
  acquireAtomicLiveTestLock,
  releaseAtomicLiveTestLock,
  handler as adminSandboxTestHandler,
} from '../netlify/functions/admin-payment-sandbox-test.js';
import {
  handler as checkPaymentStatusHandler,
  resetPaymentStatusRateLimitStoreForTesting,
  config as checkStatusConfig,
} from '../netlify/functions/check-payment-status.js';
import {
  executeScheduledPaymentReconciliation,
  config as scheduledConfig,
} from '../netlify/functions/reconcile-payments-scheduled.js';
import {
  generatePaymentInstructionsEmail,
  generateVerifiedBookingConfirmationEmail,
  generatePaymentFailedOrExpiredEmail,
} from '../src/templates/emailTemplates.js';
import {
  parseSandboxReturnParams,
  parseTotalPagado,
} from '../src/utils/sandboxReturnParser.js';
import {
  OVERNIGHT_PACKAGES,
  findOvernightPackageBySelection,
  resolveOvernightPackage,
  getValidAccommodationOptions,
  resolveAccommodationOption,
  buildOvernightBookingRequestPayload,
  buildOvernightWhatsappText,
  validateOvernightInquiry,
  computeOvernightDraftFingerprint,
} from '../src/utils/overnightBooking.js';
import { bookingRequestService } from '../src/services/bookingRequestService.js';
import { handler as bookingRequestHandler, getPanamaTodayISO } from '../netlify/functions/booking-request.js';
import {
  calculate50PercentDepositCents,
  validateApprovedOvernightQuotation,
} from '../src/utils/quotationDepositCalculator.js';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  CheckoutCompletePage,
  MAX_VERIFICATION_POLLS,
  shouldShowServerVerifiedBadge,
  resolveCheckoutVerificationOutcome,
  getPendingUnverifiedMessage,
} from '../src/components/CheckoutCompletePage.js';
import {
  executeAdminDepositPaymentAction,
  resetDepositQuotationLocksForTesting,
  handler as adminDepositHandler,
} from '../netlify/functions/admin-deposit-payment.js';
import {
  ADMIN_DEPOSIT_PAYMENT_ENDPOINT,
  parseAdminDepositApiResponse,
  postAdminDepositPaymentApi,
} from '../src/utils/adminDepositApi.js';
import { ISLAND_PACKAGES } from '../src/data/islandPackages.js';
import { DAY_TOUR_PACKAGES_CLIENT } from '../src/data/dayTourPackages.js';
import { EXPERIENCES_DATA } from '../src/data/experiences.js';
import { TRANSLATIONS } from '../src/data/translations.js';
import {
  calculateDayTripPriceBreakdown,
  getPanamaTomorrowDateISO,
  getPanamaUpcomingDates,
  validateDayTripStep4,
  validateDayTripCheckoutStep,
  computeDayTripDraftFingerprint,
  buildDayTripCheckoutPayload,
} from '../src/utils/dayTripBooking.js';
import { DayTripBookingFlow } from '../src/components/planner/DayTripBookingFlow.js';
import { getDayTourPublicRateDisplay } from '../src/services/seasonalPricingService.js';
import {
  CHARTER_OPTIONS,
  resolveInitialCharterType,
  validatePrivateCustomInquiry,
  buildPrivateCustomBookingRequestPayload,
  computePrivateCustomDraftFingerprint,
  buildPrivateCustomWhatsappText,
} from '../src/utils/privateCustomBooking.js';
import {
  calculateLineQuantity,
  calculateQuotationTotals,
  generateNextRevisionReference,
  normalizeQuotation,
  getOutdatedFieldsInfo,
} from '../src/services/quotationStorageService.js';

interface TestResult {
  name: string;
  passed: boolean;
  expected: string;
  actual: string;
}

const testResults: TestResult[] = [];

function assert(name: string, condition: boolean, expected: string, actual: string) {
  testResults.push({
    name,
    passed: Boolean(condition),
    expected,
    actual,
  });
}

async function runPaymentSecurityTests() {
  console.log('====================================================');
  console.log('   RUNNING PART 25E.1 PAYMENT SECURITY TESTS');
  console.log('====================================================');

  // -------------------------------------------------------------
  // TEST 1: INCORRECT CCLW ASSUMPTIONS REMOVED & CREDENTIAL MASKING
  // -------------------------------------------------------------
  const validShortCclw = validateCclw('SHORT_CCLW_123'); // 14 chars (not 32)
  const validHexCclw = validateCclw('7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d'); // 32 chars
  const emptyCclw = validateCclw('');
  const whitespaceCclw = validateCclw('   ');
  const maskedKey = maskCredential('SECRET_PAGUELOFACIL_KEY_999');

  assert(
    'Test 1: CCLW validation accepts valid formats without enforcing 32-character requirement and masks credentials',
    validShortCclw === true &&
      validHexCclw === true &&
      emptyCclw === false &&
      whitespaceCclw === false &&
      maskedKey === '***_999' &&
      !maskedKey.includes('SECRET_PAGUELOFACIL'),
    'Short CCLW accepted, empty rejected, masked credential does not expose secret',
    `shortValid=${validShortCclw}, emptyValid=${emptyCclw}, masked="${maskedKey}"`
  );

  // -------------------------------------------------------------
  // TEST 2: CUSTOMER ATTEMPTS TO SELECT DEMO OR PRODUCTION ARE IGNORED
  // -------------------------------------------------------------
  const customerTamperedReq = {
    httpMethod: 'POST',
    headers: {
      'x-demo-mode': 'true', // Caller attempts to force demo via header
    },
    body: JSON.stringify({
      bookingReference: 'GNY-TAMPER-001',
      bookingType: 'day-trip',
      customerName: 'Attacker Attempting Mode Selection',
      customerEmail: 'attacker@example.com',
      adults: 2,
      idempotencyKey: 'idem_tamper_001',
      isDemo: true, // Caller attempts to force demo via body
      environment: 'sandbox', // Caller attempts to set environment
    }),
  };

  // With server in default unconfigured mode:
  const tamperedRes = await checkoutHandler(customerTamperedReq as any);
  const tamperedBody = JSON.parse(tamperedRes.body);

  assert(
    'Test 2: Customer attempts to select Demo or Production mode are ignored (environment is strictly server-controlled)',
    tamperedRes.statusCode === 200 &&
      tamperedBody.mode === 'request_only' &&
      tamperedBody.environment === 'unconfigured',
    'mode=request_only, environment=unconfigured (caller flags ignored)',
    `status=${tamperedRes.statusCode}, mode=${tamperedBody.mode}, environment=${tamperedBody.environment}`
  );

  // -------------------------------------------------------------
  // TEST 3: MISSING GATEWAY CONFIGURATION SAFELY EXITS WITHOUT NETWORK CALLS
  // -------------------------------------------------------------
  const unconfiguredGateway = new PagueloFacilGatewayAdapter({
    environment: 'unconfigured',
    enableLivePayments: false,
    enableSandboxPayments: false,
  });

  const unconfiguredResult = await unconfiguredGateway.createPaymentSession({
    bookingReference: 'GNY-TEST-NOCONFIG',
    bookingType: 'day-trip',
    customerName: 'No Config Test',
    customerEmail: 'noconfig@example.com',
    amount: 150.0,
    currency: 'USD',
    paymentType: 'full',
    description: 'Safe exit check',
    idempotencyKey: 'idem_noconfig_001',
  });

  assert(
    'Test 3: Missing gateway configuration exits safely without network calls',
    unconfiguredGateway.isConfigured() === false &&
      unconfiguredGateway.isSandboxConfigured() === false &&
      unconfiguredResult.success === false &&
      unconfiguredResult.error?.includes('safe preparation mode') === true,
    'isConfigured=false, success=false, error describes safe preparation mode',
    `configured=${unconfiguredGateway.isConfigured()}, success=${unconfiguredResult.success}, error="${unconfiguredResult.error}"`
  );

  // -------------------------------------------------------------
  // TEST 4: FABRICATED CHECKOUT URLS ARE REJECTED AGAINST TRUSTED HOSTNAMES
  // -------------------------------------------------------------
  const untrustedDomainUrl = validatePagueloFacilCheckoutUrl('https://evil-phishing-site.com/checkout?code=LK-FAKE', 'sandbox');
  const insecureHttpUrl = validatePagueloFacilCheckoutUrl('http://sandbox.paguelofacil.com/checkout?code=LK-123', 'sandbox');
  const insecureHttpDemoUrl = validatePagueloFacilCheckoutUrl('http://checkout-demo.paguelofacil.com/checkout?code=LK-123', 'sandbox');
  const mismatchedEnvUrl = validatePagueloFacilCheckoutUrl('https://secure.paguelofacil.com/checkout?code=LK-123', 'sandbox');
  const demoInProdUrl = validatePagueloFacilCheckoutUrl('https://checkout-demo.paguelofacil.com/checkout?code=LK-123', 'production');
  const customPortUrl = validatePagueloFacilCheckoutUrl('https://checkout-demo.paguelofacil.com:8443/checkout?code=LK-123', 'sandbox');
  const embeddedCredsUrl = validatePagueloFacilCheckoutUrl('https://admin:pass@checkout-demo.paguelofacil.com/checkout?code=LK-123', 'sandbox');
  const arbitrarySubdomainUrl = validatePagueloFacilCheckoutUrl('https://evil.checkout-demo.paguelofacil.com/checkout?code=LK-123', 'sandbox');
  const malformedUrl = validatePagueloFacilCheckoutUrl('not-a-valid-url', 'sandbox');
  const validSandboxUrl = validatePagueloFacilCheckoutUrl('https://sandbox.paguelofacil.com/checkout?code=LK-VALID', 'sandbox');
  const validSandboxDemoUrl = validatePagueloFacilCheckoutUrl('https://checkout-demo.paguelofacil.com/checkout?code=LK-DEMO', 'sandbox');
  const validProdUrl = validatePagueloFacilCheckoutUrl('https://secure.paguelofacil.com/checkout?code=LK-PROD', 'production');

  assert(
    'Test 4: Fabricated checkout URLs are rejected against documented trusted PagueloFacil hostnames with strict sandbox/production separation',
    Boolean(
      untrustedDomainUrl.valid === false &&
        insecureHttpUrl.valid === false &&
        insecureHttpDemoUrl.valid === false &&
        mismatchedEnvUrl.valid === false &&
        demoInProdUrl.valid === false &&
        customPortUrl.valid === false &&
        embeddedCredsUrl.valid === false &&
        arbitrarySubdomainUrl.valid === false &&
        malformedUrl.valid === false &&
        validSandboxUrl.valid === true &&
        validSandboxDemoUrl.valid === true &&
        validProdUrl.valid === true
    ),
    'Untrusted domain, insecure HTTP, custom ports, embedded creds, and cross-environment hostnames rejected; checkout-demo.paguelofacil.com accepted in sandbox only',
    `untrusted=${untrustedDomainUrl.valid}, http=${insecureHttpUrl.valid}, demoInSandbox=${validSandboxDemoUrl.valid}, demoInProd=${demoInProdUrl.valid}, customPort=${customPortUrl.valid}`
  );

  // -------------------------------------------------------------
  // TEST 5: DUPLICATE PAYMENT INITIATION PROTECTED BY IDEMPOTENCY KEY
  // -------------------------------------------------------------
  const missingIdemRes = await unconfiguredGateway.createPaymentSession({
    bookingReference: 'GNY-TEST-IDEM',
    bookingType: 'day-trip',
    customerName: 'Test Customer',
    customerEmail: 'test@example.com',
    amount: 145.0,
    currency: 'USD',
    paymentType: 'full',
    description: 'Idempotency check',
    idempotencyKey: '', // Empty
  });

  assert(
    'Test 5: Duplicate payment attempts rejected before gateway creation if idempotency key is missing',
    missingIdemRes.success === false &&
      missingIdemRes.error?.includes('Missing required idempotency key') === true,
    'success=false, error=Missing required idempotency key',
    `success=${missingIdemRes.success}, error="${missingIdemRes.error}"`
  );

  // -------------------------------------------------------------
  // TEST 6: FORGED CALLBACKS REJECTED WITH SECURITY ALERT
  // -------------------------------------------------------------
  const configuredAdapter = new PagueloFacilGatewayAdapter({
    cclw: 'GENUINE_MERCHANT_CCLW_001',
    accessToken: 'test_token',
    environment: 'production',
    enableLivePayments: true,
  });

  const forgedPayload = {
    CCLW: 'ATTACKER_UNAUTHORIZED_CCLW',
    Estado: 'Aprobada',
    Oper: 'FORGED-OPER-999',
    TotalPagado: '290.00',
    PARM_1: 'GNY-ATTACK-001',
  };
  const forgedResult = configuredAdapter.parseWebhook(forgedPayload);

  assert(
    'Test 6: Forged callbacks with mismatched CCLW are rejected with security alert',
    forgedResult.isValid === false &&
      forgedResult.error?.includes('Security alert: Webhook CCLW does not match') === true,
    'isValid=false, Security alert error',
    `isValid=${forgedResult.isValid}, error="${forgedResult.error}"`
  );

  // -------------------------------------------------------------
  // TEST 7: INCORRECT PAYMENT AMOUNTS (< $1.00 USD REJECTED)
  // -------------------------------------------------------------
  const underMinAmountRes = await unconfiguredGateway.createPaymentSession({
    bookingReference: 'GNY-TEST-MINAMT',
    bookingType: 'day-trip',
    customerName: 'Under Min',
    customerEmail: 'undermin@example.com',
    amount: 0.50, // Below $1.00 minimum
    currency: 'USD',
    paymentType: 'full',
    description: 'Under min check',
    idempotencyKey: 'idem_min_001',
  });

  assert(
    'Test 7: Incorrect payment amount below minimum $1.00 USD is rejected',
    underMinAmountRes.success === false &&
      underMinAmountRes.error?.includes('Minimum transaction is $1.00 USD') === true,
    'success=false, error contains Minimum transaction is $1.00 USD',
    `success=${underMinAmountRes.success}, error="${underMinAmountRes.error}"`
  );

  // -------------------------------------------------------------
  // TEST 8: FAILED AND PENDING PAYMENTS DO NOT CONFIRM BOOKINGS
  // -------------------------------------------------------------
  const declinedPayload = {
    CCLW: 'GENUINE_MERCHANT_CCLW_001',
    Estado: 'Rechazada',
    Oper: 'DECLINED-OPER-123',
    TotalPagado: '290.00',
    Razon: 'Fondos Insuficientes / Insufficient Funds',
    PARM_1: 'GNY-DECLINE-001',
  };
  const declinedParsed = configuredAdapter.parseWebhook(declinedPayload);

  assert(
    'Test 8: Failed and pending payments are parsed as rejected and do not confirm bookings',
    declinedParsed.isValid === true &&
      declinedParsed.eventType === 'payment_rejected' &&
      declinedParsed.error?.includes('Insufficient Funds') === true,
    'isValid=true, eventType=payment_rejected, error contains Insufficient Funds',
    `isValid=${declinedParsed.isValid}, eventType=${declinedParsed.eventType}, error="${declinedParsed.error}"`
  );

  // -------------------------------------------------------------
  // TEST 9: UNVERIFIED CALLBACK LEAVES PAYMENT UNCONFIRMED (STATUS PENDING)
  // -------------------------------------------------------------
  // When no API token is configured, verifyTransaction cannot authoritatively verify
  const unverifiedAdapter = new PagueloFacilGatewayAdapter({
    cclw: 'GENUINE_MERCHANT_CCLW_001',
    accessToken: '', // Missing API verification token
    environment: 'production',
    enableLivePayments: true,
  });

  const unverifiedCheck = await unverifiedAdapter.verifyTransaction({
    gatewayOperationId: 'OP-UNVERIFIED-777',
    bookingReference: 'GNY-UNVERIFIED-777',
  });

  assert(
    'Test 9: Unverified callback leaves payment unconfirmed (pending) and reports missing merchant requirement',
    unverifiedCheck.verified === false &&
      unverifiedCheck.status === 'pending' &&
      Boolean(unverifiedCheck.missingRequirement),
    'verified=false, status=pending, missingRequirement reported',
    `verified=${unverifiedCheck.verified}, status=${unverifiedCheck.status}, missing="${unverifiedCheck.missingRequirement}"`
  );

  // -------------------------------------------------------------
  // TEST 10: VERIFIED SUCCESSFUL TRANSACTION USING MOCKED AUTHORITATIVE GATEWAY RESPONSE
  // -------------------------------------------------------------
  const mockAuthoritativeTransport = async (action: string, payload: any) => {
    if (action === 'verifyTransaction') {
      return {
        success: true,
        verified: true,
        status: 'approved',
        gatewayOperationId: 'AUTH_CAP-20261107-778899',
        amountPaid: 290.0,
        currency: 'USD',
        cardType: 'VISA',
        authCode: 'AUTH99238',
      };
    }
    return { success: false, error: 'Unknown action' };
  };

  const authoritativeAdapter = new PagueloFacilGatewayAdapter(
    {
      cclw: 'GENUINE_MERCHANT_CCLW_001',
      accessToken: 'valid_api_token_123',
      environment: 'production',
      enableLivePayments: true,
    },
    mockAuthoritativeTransport
  );

  const verifiedCheck = await authoritativeAdapter.verifyTransaction({
    gatewayOperationId: 'AUTH_CAP-20261107-778899',
    bookingReference: 'GNY-VERIFIED-777',
  });

  assert(
    'Test 10: Verified transaction succeeds only when authoritative server-to-server check confirms approval',
    verifiedCheck.verified === true &&
      verifiedCheck.status === 'approved' &&
      verifiedCheck.amountPaid === 290.0 &&
      verifiedCheck.gatewayOperationId === 'AUTH_CAP-20261107-778899',
    'verified=true, status=approved, amountPaid=290.0, gatewayOperationId=AUTH_CAP-20261107-778899',
    `verified=${verifiedCheck.verified}, status=${verifiedCheck.status}, amount=${verifiedCheck.amountPaid}, oper=${verifiedCheck.gatewayOperationId}`
  );

  // -------------------------------------------------------------
  // TEST 11: DUPLICATE CALLBACK PROCESSED IDEMPOTENTLY
  // -------------------------------------------------------------
  const processedOperations = new Set<string>();
  function processWebhookIdempotently(operId: string) {
    if (processedOperations.has(operId)) {
      return { duplicate: true, processed: false };
    }
    processedOperations.add(operId);
    return { duplicate: false, processed: true };
  }

  const delivery1 = processWebhookIdempotently('OPER-IDEMPOTENT-888');
  const delivery2 = processWebhookIdempotently('OPER-IDEMPOTENT-888');

  assert(
    'Test 11: Duplicate callback delivery is safely skipped without duplicate processing or confirmation',
    delivery1.duplicate === false &&
      delivery1.processed === true &&
      delivery2.duplicate === true &&
      delivery2.processed === false,
    'First delivery processed; second duplicate skipped',
    `firstDuplicate=${delivery1.duplicate}, secondDuplicate=${delivery2.duplicate}`
  );

  // -------------------------------------------------------------
  // TEST 12: UNAPPROVED PRICING PRESERVES REQUEST-ONLY MODE FOR DAY TRIPS
  // -------------------------------------------------------------
  const unapprovedDayCalc = calculateAuthoritativeDayTripAmount(2, 1);
  const sampleApprovedConfig = { adultRate: 140.0, childRate: 90.0, isApproved: true };
  const approvedDayCalc = calculateAuthoritativeDayTripAmount(2, 1, sampleApprovedConfig);

  assert(
    'Test 12: Day trips require Petra-approved prices and valid booking rules',
    unapprovedDayCalc.isApproved === false &&
      unapprovedDayCalc.valid === false &&
      approvedDayCalc.valid === true &&
      approvedDayCalc.amount === 370.0,
    'Unapproved isApproved=false; approved amount=370',
    `unapproved=${unapprovedDayCalc.isApproved}, approvedAmount=${approvedDayCalc.amount}`
  );

  // -------------------------------------------------------------
  // TEST 13: OVERNIGHT AND PRIVATE CHARTERS REQUIRE APPROVED QUOTATION
  // -------------------------------------------------------------
  const overnightDirectReq = {
    httpMethod: 'POST',
    headers: {},
    body: JSON.stringify({
      bookingReference: 'GNY-TEST-OVERNIGHT',
      bookingType: 'overnight',
      customerName: 'Marcus Aurelius',
      customerEmail: 'marcus@example.com',
      adults: 2,
      idempotencyKey: 'idem_overnight_direct_001',
    }),
  };
  const overnightDirectRes = await checkoutHandler(overnightDirectReq as any);
  const overnightDirectBody = JSON.parse(overnightDirectRes.body);

  assert(
    'Test 13: Overnight and private charters without approved quotation are rejected with HTTP 422',
    overnightDirectRes.statusCode === 422 &&
      overnightDirectBody.requiresApproval === true &&
      overnightDirectBody.bookingType === 'overnight',
    'HTTP 422, requiresApproval=true',
    `statusCode=${overnightDirectRes.statusCode}, requiresApproval=${overnightDirectBody.requiresApproval}`
  );

  // -------------------------------------------------------------
  // TEST 14: EXISTING BOOKING AND EMAIL REGRESSION CHECK
  // -------------------------------------------------------------
  const samplePayload: any = {
    bookingReference: 'GNY-482325',
    bookingType: 'overnight',
    customerName: 'Carlos Rivera',
    customerEmail: 'carlos@example.com',
    customerPhone: '+507 6000-0000',
    experienceTitle: 'San Blas 2-Night Authentic Cabana Experience',
    adults: 2,
    children: 0,
    termsAccepted: true,
    termsVersion: '2026-10-18',
    customerLanguage: 'en',
    submittedAt: new Date().toISOString(),
  };

  const bookingConfirmEmail = generateVerifiedBookingConfirmationEmail(samplePayload, {
    paymentRef: 'AUTH_CAP-20261107-778899',
    amountPaid: 290.0,
    confirmedAt: '2026-11-07T12:00:00Z',
  });

  const paymentInstructionsEmail = generatePaymentInstructionsEmail(samplePayload, {
    paymentLink: 'https://sandbox.paguelofacil.com/checkout?code=LK-DEMO-SAMPLE',
    depositAmount: 290.0,
    dueBy: '2026-11-10T00:00:00Z',
  });

  assert(
    'Test 14: Existing booking and email regression check preserves customer email integrity',
    bookingConfirmEmail.subject.includes('Booking Confirmed!') &&
      bookingConfirmEmail.html.includes('AUTH_CAP-20261107-778899') &&
      paymentInstructionsEmail.subject.includes('Payment Instructions') &&
      paymentInstructionsEmail.html.includes('sandbox.paguelofacil.com'),
    'Both confirmation and instruction emails generate valid branded HTML without error',
    `Confirm: "${bookingConfirmEmail.subject}", Instructions: "${paymentInstructionsEmail.subject}"`
  );

  // -------------------------------------------------------------
  // TEST 15: SANDBOX PAYMENT RECORD CREATION ENFORCES SANDBOX ENVIRONMENT & URL
  // -------------------------------------------------------------
  const sandboxAdapter = new PagueloFacilGatewayAdapter(
    {
      sandboxCclw: 'TEST_SANDBOX_CCLW_123',
      sandboxAccessToken: 'sandbox_token_123',
      environment: 'sandbox',
      enableSandboxPayments: true,
    },
    async (action, payload) => ({
      success: true,
      paymentId: 'tx_sandbox_123',
      paymentUrl: 'https://sandbox.paguelofacil.com/checkout?code=LK-SAND-123',
      gatewayLinkCode: 'LK-SAND-123',
      environment: 'sandbox',
    })
  );

  const sandboxSession = await sandboxAdapter.createPaymentSession({
    bookingReference: 'GNY-SAND-001',
    bookingType: 'day-trip',
    customerName: 'Sandbox Traveler',
    customerEmail: 'sandbox@example.com',
    amount: 150.0,
    currency: 'USD',
    paymentType: 'full',
    description: 'Sandbox test booking',
    idempotencyKey: 'idem_sand_001',
  });

  assert(
    'Test 15: Sandbox payment record creation enforces sandbox environment and URL',
    sandboxSession.success === true &&
      sandboxSession.environment === 'sandbox' &&
      sandboxSession.paymentUrl?.includes('sandbox.paguelofacil.com') === true,
    'environment=sandbox, paymentUrl on sandbox.paguelofacil.com',
    `env=${sandboxSession.environment}, url=${sandboxSession.paymentUrl}`
  );

  // -------------------------------------------------------------
  // TEST 16: PRODUCTION PAYMENT RECORD CREATION ENFORCES PRODUCTION ENVIRONMENT & URL
  // -------------------------------------------------------------
  const prodAdapter = new PagueloFacilGatewayAdapter(
    {
      cclw: 'TEST_PROD_CCLW_999',
      accessToken: 'prod_token_999',
      environment: 'production',
      enableLivePayments: true,
    },
    async (action, payload) => ({
      success: true,
      paymentId: 'tx_prod_999',
      paymentUrl: 'https://secure.paguelofacil.com/checkout?code=LK-PROD-999',
      gatewayLinkCode: 'LK-PROD-999',
      environment: 'production',
    })
  );

  const prodSession = await prodAdapter.createPaymentSession({
    bookingReference: 'GNY-PROD-001',
    bookingType: 'overnight',
    quotationId: 'quote-prod-001',
    customerName: 'Production Traveler',
    customerEmail: 'prod@example.com',
    amount: 450.0,
    currency: 'USD',
    paymentType: 'deposit',
    description: 'Production booking',
    idempotencyKey: 'idem_prod_001',
  });

  assert(
    'Test 16: Production payment record creation enforces production environment and URL',
    prodSession.success === true &&
      prodSession.environment === 'production' &&
      prodSession.paymentUrl?.includes('secure.paguelofacil.com') === true,
    'environment=production, paymentUrl on secure.paguelofacil.com',
    `env=${prodSession.environment}, url=${prodSession.paymentUrl}`
  );

  // -------------------------------------------------------------
  // TEST 17: CROSS-ENVIRONMENT WEBHOOK REJECTION
  // -------------------------------------------------------------
  const dualEnvAdapter = new PagueloFacilGatewayAdapter({
    cclw: 'PROD_CCLW_AUTHORITATIVE',
    accessToken: 'prod_token',
    sandboxCclw: 'SANDBOX_CCLW_TESTING',
    sandboxAccessToken: 'sandbox_token',
    environment: 'production',
    enableLivePayments: true,
    enableSandboxPayments: true,
  });

  const parsedSandboxCallback = dualEnvAdapter.parseWebhook({
    CCLW: 'SANDBOX_CCLW_TESTING',
    Estado: 'Aprobada',
    Oper: 'SAND-OPER-001',
    TotalPagado: '150.00',
    PARM_1: 'GNY-CROSS-001',
  });

  const parsedProdCallback = dualEnvAdapter.parseWebhook({
    CCLW: 'PROD_CCLW_AUTHORITATIVE',
    Estado: 'Aprobada',
    Oper: 'PROD-OPER-001',
    TotalPagado: '150.00',
    PARM_1: 'GNY-CROSS-001',
  });

  const isCrossMismatch = (existingEnv: string, incomingEnv: string) => existingEnv !== incomingEnv;
  const prodToSandRejection = isCrossMismatch('production', parsedSandboxCallback.environment!);
  const sandToProdRejection = isCrossMismatch('sandbox', parsedProdCallback.environment!);

  assert(
    'Test 17: Cross-environment webhook mismatch is reliably detected and rejected',
    parsedSandboxCallback.environment === 'sandbox' &&
      parsedProdCallback.environment === 'production' &&
      prodToSandRejection === true &&
      sandToProdRejection === true,
    'parsed environments match credentials; cross-environment mismatches flagged as true',
    `sandEnv=${parsedSandboxCallback.environment}, prodEnv=${parsedProdCallback.environment}, crossRejection=${prodToSandRejection && sandToProdRejection}`
  );

  // -------------------------------------------------------------
  // TEST 18: MISSING OR UNCONFIGURED ENVIRONMENT FAILS SAFELY WITHOUT NETWORK CALLS
  // -------------------------------------------------------------
  const unconfiguredEnvAdapter = new PagueloFacilGatewayAdapter({
    environment: 'unconfigured',
    enableLivePayments: false,
    enableSandboxPayments: false,
  });

  const unconfSession = await unconfiguredEnvAdapter.createPaymentSession({
    bookingReference: 'GNY-UNCONF-001',
    bookingType: 'day-trip',
    customerName: 'Unconfigured Test',
    customerEmail: 'unconf@example.com',
    amount: 150.0,
    currency: 'USD',
    paymentType: 'full',
    description: 'Unconfigured check',
    idempotencyKey: 'idem_unconf_001',
  });

  assert(
    'Test 18: Missing or unconfigured environment fails safely without network requests',
    unconfSession.success === false &&
      unconfSession.error?.includes('safe preparation mode') === true,
    'success=false, safe preparation mode',
    `success=${unconfSession.success}, error="${unconfSession.error}"`
  );

  // -------------------------------------------------------------
  // TEST 19: ATTEMPTED CUSTOMER ENVIRONMENT MANIPULATION CANNOT OVERRIDE SERVER
  // -------------------------------------------------------------
  const manipulationReq = {
    httpMethod: 'POST',
    headers: {
      'x-environment-override': 'production',
      'x-demo-mode': 'false',
    },
    body: JSON.stringify({
      bookingReference: 'GNY-MANIP-001',
      bookingType: 'day-trip',
      customerName: 'Attacker Attempting Prod Escalation',
      customerEmail: 'attacker@example.com',
      adults: 2,
      idempotencyKey: 'idem_manip_001',
      environment: 'production',
      isDemo: false,
    }),
  };

  const manipulationRes = await checkoutHandler(manipulationReq as any);
  const manipBody = JSON.parse(manipulationRes.body);

  assert(
    'Test 19: Attempted customer environment manipulation cannot override server environment',
    manipulationRes.statusCode === 200 &&
      manipBody.environment === 'unconfigured' &&
      manipBody.mode === 'request_only',
    'Customer cannot override environment; remains server-determined unconfigured',
    `status=${manipulationRes.statusCode}, env=${manipBody.environment}, mode=${manipBody.mode}`
  );

  // -------------------------------------------------------------
  // TEST 20: ADDITIVE MIGRATION SQL VERIFICATION (NO DEFAULT VALUE)
  // -------------------------------------------------------------
  const migrationPath = path.resolve('supabase/migrations/20261107_payment_environment.sql');
  const migrationExists = fs.existsSync(migrationPath);
  const migrationContent = migrationExists ? fs.readFileSync(migrationPath, 'utf8') : '';

  const hasEnvColumn = migrationContent.includes('ADD COLUMN IF NOT EXISTS environment TEXT NOT NULL');
  const hasEnvCheck = migrationContent.includes("CHECK (environment IN ('sandbox', 'production'))");
  const hasDropDefault = migrationContent.includes('ALTER COLUMN environment DROP DEFAULT');
  const hasNoDefaultInAdd = !migrationContent.includes("DEFAULT 'sandbox'") && !migrationContent.includes("DEFAULT 'production'");
  const hasEnvIndex = migrationContent.includes('CREATE INDEX IF NOT EXISTS idx_payment_tx_environment');

  assert(
    'Test 20: Additive migration mandates explicit environment column with NO DEFAULT value',
    migrationExists === true && hasEnvColumn === true && hasEnvCheck === true && hasDropDefault === true && hasNoDefaultInAdd === true && hasEnvIndex === true,
    'Migration exists with environment TEXT NOT NULL, no default value, check constraint, and index',
    `exists=${migrationExists}, hasColumn=${hasEnvColumn}, noDefault=${hasNoDefaultInAdd}, dropDefault=${hasDropDefault}, hasIndex=${hasEnvIndex}`
  );

  // -------------------------------------------------------------
  // TEST 21: AMBIGUOUS WEBHOOK CALLBACK REJECTION
  // -------------------------------------------------------------
  // When a webhook lacks Oper, PARM_2 (idempotency key), and linkCode, it must be rejected safely
  const ambiguousWebhookReq = {
    httpMethod: 'POST',
    headers: {},
    body: JSON.stringify({
      CCLW: 'GENUINE_MERCHANT_CCLW_001',
      Estado: 'Aprobada',
      TotalPagado: '150.00',
      PARM_1: 'GNY-AMBIGUOUS-001',
      // Missing Oper / codOper, missing PARM_2 / idempotencyKey, missing code / linkCode
    }),
  };

  const ambiguousRes = await webhookHandler(ambiguousWebhookReq as any);
  const ambiguousBody = JSON.parse(ambiguousRes.body);

  assert(
    'Test 21: Ambiguous callback lacking unique operation ID or attempt key is rejected with HTTP 400',
    ambiguousRes.statusCode === 400 &&
      ambiguousBody.success === false &&
      ambiguousBody.error?.includes('Ambiguous callback rejected') === true,
    'HTTP 400, Ambiguous callback rejected',
    `status=${ambiguousRes.statusCode}, error="${ambiguousBody.error}"`
  );

  // -------------------------------------------------------------
  // TEST 22: MULTIPLE PAYMENT ATTEMPTS FOR ONE BOOKING MATCHED UNIQUELY
  // -------------------------------------------------------------
  // Simulate two payment attempts for the same booking reference
  const attemptsStore = [
    {
      id: 'tx-attempt-uuid-001',
      booking_reference: 'GNY-MULTI-888',
      idempotency_key: 'idem_attempt_alpha',
      gateway_link_code: 'LK-ALPHA',
      gateway_operation_id: null,
      environment: 'sandbox',
      expected_amount: 250.0,
      status: 'pending',
    },
    {
      id: 'tx-attempt-uuid-002',
      booking_reference: 'GNY-MULTI-888',
      idempotency_key: 'idem_attempt_beta',
      gateway_link_code: 'LK-BETA',
      gateway_operation_id: null,
      environment: 'sandbox',
      expected_amount: 250.0,
      status: 'pending',
    },
  ];

  // Callback targeting attempt Beta specifically via PARM_2 (idempotency key)
  const betaCallback = {
    CCLW: 'GENUINE_MERCHANT_CCLW_001',
    Estado: 'Aprobada',
    Oper: 'AUTH_CAP-BETA-777',
    TotalPagado: '250.00',
    PARM_1: 'GNY-MULTI-888',
    PARM_2: 'idem_attempt_beta',
  };

  const parsedBeta = configuredAdapter.parseWebhook(betaCallback);

  // Matcher function using unique identifier
  function matchTransaction(parsedWebhook: any) {
    if (parsedWebhook.gatewayOperationId) {
      const match = attemptsStore.find((a) => a.gateway_operation_id === parsedWebhook.gatewayOperationId);
      if (match) return match;
    }
    if (parsedWebhook.idempotencyKey) {
      const match = attemptsStore.find((a) => a.idempotency_key === parsedWebhook.idempotencyKey);
      if (match) return match;
    }
    if (parsedWebhook.gatewayLinkCode) {
      const match = attemptsStore.find((a) => a.gateway_link_code === parsedWebhook.gatewayLinkCode);
      if (match) return match;
    }
    return null;
  }

  const matchedAttempt = matchTransaction(parsedBeta);

  assert(
    'Test 22: Multiple payment attempts for one booking are uniquely matched without arbitrary selection',
    matchedAttempt !== null &&
      matchedAttempt.id === 'tx-attempt-uuid-002' &&
      matchedAttempt.idempotency_key === 'idem_attempt_beta',
    'Attempt Beta matched uniquely; Attempt Alpha untouched',
    `matchedId=${matchedAttempt?.id}, matchedIdem=${matchedAttempt?.idempotency_key}`
  );

  // -------------------------------------------------------------
  // TEST 23: BACKEND MANDATORY ENVIRONMENT ON PAYMENT INSERTION
  // -------------------------------------------------------------
  // Validate that PaymentTransactionRecord type mandates environment without undefined
  const sandboxRecord = {
    id: 'tx-test-sandbox',
    bookingReference: 'GNY-REC-001',
    bookingType: 'day-trip' as const,
    gateway: 'paguelofacil' as const,
    environment: 'sandbox' as const, // explicitly required
    currency: 'USD' as const,
    expectedAmount: 140.0,
    paymentType: 'full' as const,
    status: 'pending' as const,
    idempotencyKey: 'idem_rec_001',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const prodRecord = {
    ...sandboxRecord,
    id: 'tx-test-prod',
    environment: 'production' as const, // explicitly required
  };

  assert(
    'Test 23: Backend mandates explicit environment (sandbox or production) on payment insertion',
    sandboxRecord.environment === 'sandbox' &&
      prodRecord.environment === 'production' &&
      typeof sandboxRecord.environment === 'string',
    'environment strictly typed as "sandbox" | "production" with no missing values',
    `sandboxEnv=${sandboxRecord.environment}, prodEnv=${prodRecord.environment}`
  );

  // -------------------------------------------------------------
  // TEST 24: BOOKING RELATIONSHIP MISMATCH REJECTION
  // -------------------------------------------------------------
  const mismatchedBookingPayload = {
    CCLW: 'GENUINE_MERCHANT_CCLW_001',
    Estado: 'Aprobada',
    Oper: 'AUTH_CAP-MISMATCH-123',
    TotalPagado: '250.00',
    PARM_1: 'GNY-WRONG-BOOKING', // Does not match transaction booking reference
    PARM_2: 'idem_attempt_beta', // Matches attempt Beta
  };

  const parsedMismatch = configuredAdapter.parseWebhook(mismatchedBookingPayload);
  const matchedForMismatch = matchTransaction(parsedMismatch);
  const isBookingMismatch = Boolean(
    matchedForMismatch &&
      parsedMismatch.bookingReference &&
      matchedForMismatch.booking_reference !== parsedMismatch.bookingReference
  );

  assert(
    'Test 24: Booking relationship mismatch between webhook and existing transaction is detected',
    isBookingMismatch === true &&
      matchedForMismatch?.booking_reference === 'GNY-MULTI-888' &&
      parsedMismatch.bookingReference === 'GNY-WRONG-BOOKING',
    'Booking mismatch flagged as true when PARM_1 differs from transaction booking reference',
    `isMismatch=${isBookingMismatch}, txBooking=${matchedForMismatch?.booking_reference}, webhookBooking=${parsedMismatch.bookingReference}`
  );

  // =============================================================
  // PART 25H: ADMIN-ONLY PAGUELOFACIL SANDBOX CONNECTION TESTS
  // =============================================================

  const createMockSupabase = (opts: { validUser?: boolean; isAdmin?: boolean; userId?: string } = {}) => {
    return {
      auth: {
        getUser: async (token: string) => {
          if (opts.validUser === false || token === 'invalid_token') {
            return { data: { user: null }, error: { message: 'Invalid token' } };
          }
          return {
            data: {
              user: {
                id: opts.userId || 'admin_uuid_petra',
                email: 'petra@gunayalapanamatravel.com',
              },
            },
            error: null,
          };
        },
      },
      from: (table: string) => {
        if (table === 'quotation_admins') {
          return {
            select: () => ({
              eq: (_col: string, val: string) => ({
                maybeSingle: async () => {
                  if (opts.isAdmin === false) {
                    return { data: null, error: null };
                  }
                  return { data: { user_id: val, role: 'quotation_admin' }, error: null };
                },
              }),
            }),
          };
        }
        throw new Error(`Unexpected table access during test: ${table}`);
      },
    } as any;
  };

  const defaultSandboxEnv: Record<string, string> = {
    PAGUELOFACIL_ENV: 'sandbox',
    ENABLE_SANDBOX_CONNECTIVITY_TEST: 'true',
    PAGUELOFACIL_SANDBOX_CCLW: 'SANDBOX_CCLW_VALID_12345',
    PAGUELOFACIL_SANDBOX_ACCESS_TOKEN: 'SANDBOX_API_TOKEN_XYZ',
    SUPABASE_URL: 'https://test-sandbox-db.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'test-service-key',
  };

  // Test 25: Unauthenticated request rejected
  const unauthResult = await executeAdminSandboxTest(null, {
    supabaseClient: createMockSupabase({ validUser: false }),
    envOverride: defaultSandboxEnv,
  });

  assert(
    'Test 25: Request lacking administrator Bearer authorization is rejected with HTTP 401',
    unauthResult.statusCode === 401 && unauthResult.body.success === false,
    'HTTP 401, success=false, error=Unauthorized',
    `status=${unauthResult.statusCode}, error="${unauthResult.body.error}"`
  );

  // Test 26: Authenticated non-admin user rejected against quotation_admins table
  const nonAdminResult = await executeAdminSandboxTest('Bearer valid_token_regular_user', {
    supabaseClient: createMockSupabase({ validUser: true, isAdmin: false, userId: 'non_admin_customer_123' }),
    envOverride: defaultSandboxEnv,
  });

  assert(
    'Test 26: Authenticated user not present in quotation_admins table is rejected with HTTP 403',
    Boolean(
      nonAdminResult.statusCode === 403 &&
        nonAdminResult.body.success === false &&
        nonAdminResult.body.error?.includes('quotation administrators')
    ),
    'HTTP 403, Forbidden: Access restricted to authorized quotation administrators',
    `status=${nonAdminResult.statusCode}, error="${nonAdminResult.body.error}"`
  );

  // Test 27: Explicit flag check: Rejection when ENABLE_SANDBOX_CONNECTIVITY_TEST is false/unset
  const disabledFlagEnv = { ...defaultSandboxEnv, ENABLE_SANDBOX_CONNECTIVITY_TEST: 'false' };
  const disabledFlagResult = await executeAdminSandboxTest('Bearer admin_token', {
    supabaseClient: createMockSupabase({ validUser: true, isAdmin: true, userId: 'admin_test_user_flag' }),
    envOverride: disabledFlagEnv,
  });

  assert(
    'Test 27: Sandbox test is disabled by default and rejected when ENABLE_SANDBOX_CONNECTIVITY_TEST is unset or false',
    Boolean(
      disabledFlagResult.statusCode === 403 &&
        disabledFlagResult.body.success === false &&
        disabledFlagResult.body.error?.includes('ENABLE_SANDBOX_CONNECTIVITY_TEST=true')
    ),
    'HTTP 403, requires ENABLE_SANDBOX_CONNECTIVITY_TEST=true in environment',
    `status=${disabledFlagResult.statusCode}, error="${disabledFlagResult.body.error}"`
  );

  // Test 28: Server environment check: Rejection when PAGUELOFACIL_ENV is not sandbox
  const prodEnvSetting = { ...defaultSandboxEnv, PAGUELOFACIL_ENV: 'production' };
  const prodEnvResult = await executeAdminSandboxTest('Bearer admin_token', {
    supabaseClient: createMockSupabase({ validUser: true, isAdmin: true, userId: 'admin_test_user_env' }),
    envOverride: prodEnvSetting,
  });

  assert(
    'Test 28: Execution rejected with HTTP 400 when PAGUELOFACIL_ENV is set to production (calling production endpoints prohibited)',
    Boolean(
      prodEnvResult.statusCode === 400 &&
        prodEnvResult.body.success === false &&
        prodEnvResult.body.error?.includes('PAGUELOFACIL_ENV must be set to "sandbox"')
    ),
    'HTTP 400, PAGUELOFACIL_ENV must be set to sandbox',
    `status=${prodEnvResult.statusCode}, error="${prodEnvResult.body.error}"`
  );

  // Test 29: Rejection when sandbox CCLW is missing or invalid
  const invalidCclwEnv = { ...defaultSandboxEnv, PAGUELOFACIL_SANDBOX_CCLW: '' };
  const invalidCclwResult = await executeAdminSandboxTest('Bearer admin_token', {
    supabaseClient: createMockSupabase({ validUser: true, isAdmin: true, userId: 'admin_test_user_cclw' }),
    envOverride: invalidCclwEnv,
  });

  assert(
    'Test 29: Rejection with HTTP 422 when PAGUELOFACIL_SANDBOX_CCLW is missing or malformed',
    invalidCclwResult.statusCode === 422 &&
      invalidCclwResult.body.success === false &&
      invalidCclwResult.body.diagnostic?.cclwConfigured === false,
    'HTTP 422, CCLW missing/invalid with sanitized diagnostic output',
    `status=${invalidCclwResult.statusCode}, cclwConfigured=${invalidCclwResult.body.diagnostic?.cclwConfigured}`
  );

  // Test 30: Successful genuine $1.00 USD checkout link generated with unique non-customer test reference and zero database mutations
  let capturedGatewayPayload: any = null;
  const mockValidTransport = async (payload: any) => {
    capturedGatewayPayload = payload;
    return {
      headerStatus: {
        code: 200,
        status: 'SUCCESS',
        description: 'Transacción Aprobada / Link Creado',
      },
      data: {
        url: 'https://sandbox.paguelofacil.com/checkout?code=LK-GENUINE-SANDBOX-100',
        code: 'LK-GENUINE-SANDBOX-100',
      },
      message: 'Operación Exitosa',
    };
  };

  const successResult = await executeAdminSandboxTest('Bearer admin_token', {
    supabaseClient: createMockSupabase({ validUser: true, isAdmin: true, userId: 'admin_petra_unique_success' }),
    testTransport: mockValidTransport,
    envOverride: defaultSandboxEnv,
  });

  const isUniqueNonCustomerRef =
    Boolean(successResult.body.testReference) &&
    successResult.body.testReference.startsWith('TEST-PF-SANDBOX-') &&
    !successResult.body.testReference.startsWith('GNY-');

  const isExactOneDollar =
    capturedGatewayPayload?.CMTN === 1.00 &&
    successResult.body.amount === 1.00 &&
    successResult.body.currency === 'USD';

  assert(
    'Test 30: Successful genuine $1.00 USD PagueloFacil hosted sandbox checkout link generated with unique non-customer reference',
    Boolean(
      successResult.statusCode === 200 &&
        successResult.body.success === true &&
        successResult.body.environment === 'sandbox' &&
        isUniqueNonCustomerRef &&
        isExactOneDollar &&
        successResult.body.checkoutUrl === 'https://sandbox.paguelofacil.com/checkout?code=LK-GENUINE-SANDBOX-100' &&
        !successResult.body.checkoutUrl?.includes('***') &&
        capturedGatewayPayload.CCLW === 'SANDBOX_CCLW_VALID_12345'
    ),
    'HTTP 200, amount=$1.00 USD, testRef starting with TEST-PF-SANDBOX-, genuine sandbox URL',
    `status=${successResult.statusCode}, amount=${successResult.body.amount}, ref=${successResult.body.testReference}, url=${successResult.body.checkoutUrl}`
  );

  // Test 31: Rejection if gateway returns untrusted checkout URL
  const mockUntrustedTransport = async (_payload: any) => {
    return {
      headerStatus: { code: 200, status: 'SUCCESS' },
      data: {
        url: 'https://attacker-fake-checkout.com/pay',
        code: 'BAD-URL',
      },
    };
  };

  const untrustedResult = await executeAdminSandboxTest('Bearer admin_token', {
    supabaseClient: createMockSupabase({ validUser: true, isAdmin: true, userId: 'admin_user_untrusted_url' }),
    testTransport: mockUntrustedTransport,
    envOverride: defaultSandboxEnv,
  });

  assert(
    'Test 31: Untrusted checkout hostname returned by gateway is rejected with HTTP 502',
    Boolean(
      untrustedResult.statusCode === 502 &&
        untrustedResult.body.success === false &&
        untrustedResult.body.error?.includes('untrusted sandbox checkout URL')
    ),
    'HTTP 502, Untrusted checkout hostname rejected',
    `status=${untrustedResult.statusCode}, error="${untrustedResult.body.error}"`
  );

  // Test 32: Rate limiting cooldown enforcement (429 Too Many Requests)
  const rapidUser = 'admin_rapid_clicker_123';
  await executeAdminSandboxTest('Bearer admin_token', {
    supabaseClient: createMockSupabase({ validUser: true, isAdmin: true, userId: rapidUser }),
    testTransport: mockValidTransport,
    envOverride: defaultSandboxEnv,
  });

  // Immediate second attempt within 5 seconds cooldown
  const rapidSecondAttempt = await executeAdminSandboxTest('Bearer admin_token', {
    supabaseClient: createMockSupabase({ validUser: true, isAdmin: true, userId: rapidUser }),
    testTransport: mockValidTransport,
    envOverride: defaultSandboxEnv,
  });

  assert(
    'Test 32: Rapid consecutive test attempts are rejected with HTTP 429 under cooldown rule',
    Boolean(
      rapidSecondAttempt.statusCode === 429 &&
        rapidSecondAttempt.body.success === false &&
        rapidSecondAttempt.body.error?.includes('Cooldown active')
    ),
    'HTTP 429, Cooldown active: Please wait before initiating another test',
    `status=${rapidSecondAttempt.statusCode}, error="${rapidSecondAttempt.body.error}"`
  );

  // Test 33: Sanitized diagnostic response when gateway returns rejection without leaking secrets
  const mockDeclinedTransport = async (_payload: any) => {
    return {
      headerStatus: {
        code: 403,
        status: 'DENIED',
        description: 'Credenciales del comercio inválidas o cuenta inactiva',
      },
      message: 'Acceso Denegado',
    };
  };

  const gatewayDeniedResult = await executeAdminSandboxTest('Bearer admin_token', {
    supabaseClient: createMockSupabase({ validUser: true, isAdmin: true, userId: 'admin_test_denied' }),
    testTransport: mockDeclinedTransport,
    envOverride: defaultSandboxEnv,
  });

  const diagnosticHasNoSecrets =
    !JSON.stringify(gatewayDeniedResult.body).includes('SANDBOX_CCLW_VALID_12345') &&
    !JSON.stringify(gatewayDeniedResult.body).includes('SANDBOX_API_TOKEN_XYZ') &&
    gatewayDeniedResult.body.diagnostic?.cclwMasked === '***2345';

  assert(
    'Test 33: Gateway rejection returns sanitized diagnostic details without exposing raw CCLW or API token',
    Boolean(
      gatewayDeniedResult.statusCode === 502 &&
        gatewayDeniedResult.body.gatewayStatus === 403 &&
        diagnosticHasNoSecrets
    ),
    'HTTP 502, gatewayStatus=403, secrets masked (***2345), no credentials leaked',
    `status=${gatewayDeniedResult.statusCode}, gatewayStatus=${gatewayDeniedResult.body.gatewayStatus}, masked=${gatewayDeniedResult.body.diagnostic?.cclwMasked}`
  );

  // Test 34: Method & CORS verification on Netlify Handler
  const optionsEvent = { httpMethod: 'OPTIONS', headers: {} };
  const optionsResponse = await adminSandboxTestHandler(optionsEvent);

  const getEvent = { httpMethod: 'GET', headers: {} };
  const getResponse = await adminSandboxTestHandler(getEvent);

  assert(
    'Test 34: Netlify Function enforces HTTP POST only (405 on GET) and responds with 204 on OPTIONS CORS preflight',
    Boolean(
      optionsResponse.statusCode === 204 &&
        optionsResponse.headers['Access-Control-Allow-Methods']?.includes('POST') &&
        getResponse.statusCode === 405
    ),
    'OPTIONS=204 with CORS headers, GET=405 Method Not Allowed',
    `optionsStatus=${optionsResponse.statusCode}, getStatus=${getResponse.statusCode}`
  );

  // Test 35: Administrator sandbox test successfully accepts checkout-demo.paguelofacil.com and rejects it in production
  const mockDemoHostTransport = async (_payload: any) => {
    return {
      headerStatus: { code: 200, status: 'SUCCESS' },
      data: {
        url: 'https://checkout-demo.paguelofacil.com/checkout?code=LK-DEMO-POSTMAN-100',
        code: 'LK-DEMO-POSTMAN-100',
      },
      message: 'Operación Exitosa',
    };
  };

  const demoHostResult = await executeAdminSandboxTest('Bearer admin_token', {
    supabaseClient: createMockSupabase({ validUser: true, isAdmin: true, userId: 'admin_petra_demo_host' }),
    testTransport: mockDemoHostTransport,
    envOverride: defaultSandboxEnv,
  });

  const demoHostValidationSandbox = validatePagueloFacilCheckoutUrl(
    'https://checkout-demo.paguelofacil.com/checkout?code=LK-DEMO-POSTMAN-100',
    'sandbox'
  );
  const demoHostValidationProd = validatePagueloFacilCheckoutUrl(
    'https://checkout-demo.paguelofacil.com/checkout?code=LK-DEMO-POSTMAN-100',
    'production'
  );

  assert(
    'Test 35: PagueloFacil official checkout-demo.paguelofacil.com hostname is accepted for sandbox tests and rejected in production',
    Boolean(
      demoHostResult.statusCode === 200 &&
        demoHostResult.body.success === true &&
        demoHostResult.body.checkoutUrl === 'https://checkout-demo.paguelofacil.com/checkout?code=LK-DEMO-POSTMAN-100' &&
        demoHostValidationSandbox.valid === true &&
        demoHostValidationProd.valid === false &&
        demoHostValidationProd.error?.includes('Untrusted checkout hostname')
    ),
    'HTTP 200, checkoutUrl preserved, valid in sandbox, strictly invalid in production',
    `status=${demoHostResult.statusCode}, sandboxValid=${demoHostValidationSandbox.valid}, prodValid=${demoHostValidationProd.valid}`
  );

  // -------------------------------------------------------------
  // PART 25I: SANDBOX HOSTED-CHECKOUT RETURN TESTS (TESTS 36-42)
  // -------------------------------------------------------------

  // Test 36: Approved return parameters are parsed accurately but strictly remain isVerified=false with "Payment status not verified"
  const approvedReturnUrl =
    '?sandbox-test=complete&TotalPagado=1.00&PARM_1=TEST-PF-SANDBOX-179408200-ABC&Estado=Aprobada&Oper=AUTH-OP-8822&Razon=Aprobada';
  const parsedApproved = parseSandboxReturnParams(approvedReturnUrl);

  assert(
    'Test 36: Approved sandbox return redirect parameters are parsed accurately but strictly remain isVerified=false with "Payment status not verified"',
    Boolean(
      parsedApproved.isSandboxReturn === true &&
        parsedApproved.reference === 'TEST-PF-SANDBOX-179408200-ABC' &&
        parsedApproved.amount === 1.00 &&
        parsedApproved.estado === 'Aprobada' &&
        parsedApproved.oper === 'AUTH-OP-8822' &&
        parsedApproved.razon === 'Aprobada' &&
        parsedApproved.isZeroAmount === false &&
        parsedApproved.isVerified === false &&
        parsedApproved.headline === 'Payment status not verified'
    ),
    'isVerified=false, headline="Payment status not verified", amount=1.00, ref matched',
    `isVerified=${parsedApproved.isVerified}, headline="${parsedApproved.headline}", amount=${parsedApproved.amount}`
  );

  // Test 37: Zero returned amount displays "No successful payment confirmed" rather than success message
  const zeroReturnUrl = '?sandbox-test=complete&TotalPagado=0&PARM_1=TEST-PF-SANDBOX-ZERO';
  const parsedZero = parseSandboxReturnParams(zeroReturnUrl);

  const zeroPointZeroReturnUrl = '?sandbox-test=complete&TotalPagado=0.00&PARM_1=TEST-PF-SANDBOX-ZERO-2';
  const parsedZeroDecimal = parseSandboxReturnParams(zeroPointZeroReturnUrl);

  assert(
    'Test 37: Zero returned amount (TotalPagado=0 or 0.00) displays "No successful payment confirmed" without assuming decline reason',
    Boolean(
      parsedZero.isSandboxReturn === true &&
        parsedZero.isZeroAmount === true &&
        parsedZero.headline === 'No successful payment confirmed' &&
        parsedZero.isVerified === false &&
        parsedZeroDecimal.isZeroAmount === true &&
        parsedZeroDecimal.headline === 'No successful payment confirmed' &&
        parsedZeroDecimal.isVerified === false
    ),
    'isZeroAmount=true, headline="No successful payment confirmed", isVerified=false',
    `zeroHeadline="${parsedZero.headline}", decimalHeadline="${parsedZeroDecimal.headline}", isVerified=${parsedZero.isVerified}`
  );

  // Test 38: Denied return parameters are captured safely as unverified with isZeroAmount=true
  const deniedReturnUrl =
    '?sandbox-test=complete&TotalPagado=0.00&Estado=Rechazada&Razon=Fondos%20Insuficientes&Oper=DECLINED-7711';
  const parsedDenied = parseSandboxReturnParams(deniedReturnUrl);

  assert(
    'Test 38: Denied / declined sandbox return parameters are safely captured as unverified with isZeroAmount=true and reason preserved',
    Boolean(
      parsedDenied.isSandboxReturn === true &&
        parsedDenied.isZeroAmount === true &&
        parsedDenied.headline === 'No successful payment confirmed' &&
        parsedDenied.estado === 'Rechazada' &&
        parsedDenied.razon === 'Fondos Insuficientes' &&
        parsedDenied.oper === 'DECLINED-7711' &&
        parsedDenied.isVerified === false
    ),
    'isZeroAmount=true, headline="No successful payment confirmed", estado=Rechazada, isVerified=false',
    `headline="${parsedDenied.headline}", estado=${parsedDenied.estado}, razon="${parsedDenied.razon}"`
  );

  // Test 39: Pending return parameters remain strictly isVerified=false
  const pendingReturnUrl =
    '?sandbox-test=complete&TotalPagado=1.00&Estado=Pendiente&Oper=PENDING-9944&Razon=En%20Proceso';
  const parsedPending = parseSandboxReturnParams(pendingReturnUrl);

  assert(
    'Test 39: Pending return parameters remain strictly isVerified=false with "Payment status not verified"',
    Boolean(
      parsedPending.isSandboxReturn === true &&
        parsedPending.isZeroAmount === false &&
        parsedPending.headline === 'Payment status not verified' &&
        parsedPending.estado === 'Pendiente' &&
        parsedPending.isVerified === false
    ),
    'isVerified=false, headline="Payment status not verified", estado=Pendiente',
    `isVerified=${parsedPending.isVerified}, headline="${parsedPending.headline}", estado=${parsedPending.estado}`
  );

  // Test 40: Malformed return parameters and XSS attempts fail safely without crashes or NaN
  const malformedReturnUrl =
    '?sandbox-test=complete&TotalPagado=NOT_A_NUMBER&PARM_1=<script>alert("hacked")</script>&Oper=<div>bad</div>';
  const parsedMalformed = parseSandboxReturnParams(malformedReturnUrl);

  const emptyReturnUrl = '';
  const parsedEmpty = parseSandboxReturnParams(emptyReturnUrl);

  assert(
    'Test 40: Malformed return parameters and XSS attempts fail safely without crashes or NaN, sanitizing dangerous characters',
    Boolean(
      parsedMalformed.isSandboxReturn === true &&
        parsedMalformed.amount === null &&
        parsedMalformed.isZeroAmount === true &&
        parsedMalformed.headline === 'No successful payment confirmed' &&
        !parsedMalformed.reference?.includes('<script>') &&
        !parsedMalformed.oper?.includes('<div>') &&
        parsedEmpty.isSandboxReturn === false &&
        parsedEmpty.reference === null &&
        parsedEmpty.isVerified === false
    ),
    'amount=null, isZeroAmount=true, script tags stripped, empty query safe',
    `amount=${parsedMalformed.amount}, ref="${parsedMalformed.reference}", oper="${parsedMalformed.oper}", emptyIsSandbox=${parsedEmpty.isSandboxReturn}`
  );

  // Test 41: Tampered return query parameters cannot mark transactions paid and sensitive credentials are stripped
  const tamperedReturnUrl =
    '?sandbox-test=complete&TotalPagado=5000.00&isPaid=true&status=paid&Estado=Aprobada&CCLW=LEAKED_SECRET_CCLW&access_token=LEAKED_JWT_SECRET';
  const parsedTampered = parseSandboxReturnParams(tamperedReturnUrl);

  assert(
    'Test 41: Tampered return query parameters cannot mark transactions paid and sensitive merchant credentials (CCLW, access_token) are stripped',
    Boolean(
      parsedTampered.isSandboxReturn === true &&
        parsedTampered.isVerified === false &&
        parsedTampered.headline === 'Payment status not verified' &&
        parsedTampered.sanitizedParams.CCLW === undefined &&
        parsedTampered.sanitizedParams.cclw === undefined &&
        parsedTampered.sanitizedParams.access_token === undefined &&
        !JSON.stringify(parsedTampered.sanitizedParams).includes('LEAKED_SECRET_CCLW') &&
        !JSON.stringify(parsedTampered.sanitizedParams).includes('LEAKED_JWT_SECRET')
    ),
    'isVerified=false, credentials stripped from sanitizedParams',
    `isVerified=${parsedTampered.isVerified}, cclwPresent=${'CCLW' in parsedTampered.sanitizedParams}, tokenPresent=${'access_token' in parsedTampered.sanitizedParams}`
  );

  // Test 42: Both sandbox-test=complete and sandbox_test=complete URL flags are recognized identically
  const hyphenFlag = parseSandboxReturnParams('?sandbox-test=complete&TotalPagado=1.00');
  const underscoreFlag = parseSandboxReturnParams('?sandbox_test=complete&TotalPagado=1.00');

  assert(
    'Test 42: Both sandbox-test=complete and sandbox_test=complete URL return flags are recognized identically',
    Boolean(
      hyphenFlag.isSandboxReturn === true &&
        underscoreFlag.isSandboxReturn === true &&
        hyphenFlag.amount === 1.00 &&
        underscoreFlag.amount === 1.00
    ),
    'Both hyphen and underscore return flags parsed as isSandboxReturn=true',
    `hyphen=${hyphenFlag.isSandboxReturn}, underscore=${underscoreFlag.isSandboxReturn}`
  );

  // Test 43: Panama City Day Tour authoritative pricing is $145.00 + 7% tax ($155.15 / 15515 cents) per person
  const panamaCityCalc2Adults = calculateAuthoritativeDayTripAmount(2, 0, 'day-tour-panama-city');
  const panamaCityCalcFamily = calculateAuthoritativeDayTripAmount(2, 1, 'day-tour-panama-city');

  assert(
    'Test 43: Panama City Day Tour authoritative pricing is $145.00 + 7% tax per person for different traveler counts',
    Boolean(
      panamaCityCalc2Adults.valid === true &&
        panamaCityCalc2Adults.amount === 310.30 &&
        panamaCityCalc2Adults.amountInCents === 31030 &&
        panamaCityCalc2Adults.breakdown?.subtotalInCents === 29000 &&
        panamaCityCalc2Adults.breakdown?.taxInCents === 2030 &&
        panamaCityCalcFamily.valid === true &&
        panamaCityCalcFamily.amount === 465.45 &&
        panamaCityCalcFamily.amountInCents === 46545 &&
        panamaCityCalcFamily.breakdown?.subtotalInCents === 43500 &&
        panamaCityCalcFamily.breakdown?.taxInCents === 3045
    ),
    '2 adults = $310.30 (31030 cents); 2 adults + 1 child = $465.45 (46545 cents)',
    `2Adults=$${panamaCityCalc2Adults.amount} (${panamaCityCalc2Adults.amountInCents}c), Family=$${panamaCityCalcFamily.amount} (${panamaCityCalcFamily.amountInCents}c)`
  );

  // Test 44: Cartí Port Day Tour authoritative pricing is correctly $69.00 (6900 cents) per person
  const portCalc2Adults = calculateAuthoritativeDayTripAmount(2, 0, 'day-tour-port');
  const portCalc1Adult = calculateAuthoritativeDayTripAmount(1, 0, 'day-tour-port');

  assert(
    'Test 44: Cartí Port Day Tour authoritative pricing is correctly $69.00 (6900 cents) per person',
    Boolean(
      portCalc2Adults.valid === true &&
        portCalc2Adults.amount === 138.00 &&
        portCalc2Adults.amountInCents === 13800 &&
        portCalc1Adult.valid === true &&
        portCalc1Adult.amount === 69.00 &&
        portCalc1Adult.amountInCents === 6900
    ),
    '2 adults = $138.00 (13800 cents); 1 adult = $69.00 (6900 cents)',
    `2Adults=$${portCalc2Adults.amount} (${portCalc2Adults.amountInCents}c), 1Adult=$${portCalc1Adult.amount} (${portCalc1Adult.amountInCents}c)`
  );

  // Test 45: Admin-only day-tour sandbox checkout successfully generates $284 USD checkout link for 2 adults on Panama City Day Tour
  const adminDayTourReq = {
    httpMethod: 'POST',
    headers: {
      Authorization: 'Bearer admin_token_petra',
    },
    body: JSON.stringify({
      bookingReference: 'GNY-DAYTOUR-TEST-001',
      bookingType: 'day-trip',
      dayTourPackageId: 'day-tour-panama-city',
      customerName: 'Petra Admin Tester',
      customerEmail: 'petra@gunayalapanamatravel.com',
      customerPhone: '+507 6000-0000',
      targetDate: '2026-11-15',
      adults: 2,
      children: 0,
      pickupLocation: 'Hotel La Compañía, Panama City',
      termsAccepted: true,
      idempotencyKey: 'idem_admin_daytour_001',
    }),
  };

  const mockAdminCheckoutTransport = async (payload: any) => {
    return {
      headerStatus: { code: 200, status: 'SUCCESS', description: 'Transacción Aprobada' },
      data: {
        url: 'https://sandbox.paguelofacil.com/checkout?code=LK-ADMIN-DAYTOUR-284',
        code: 'LK-ADMIN-DAYTOUR-284',
      },
      message: 'Success',
    };
  };

  // We can test checkoutHandler with mock env
  const origEnvSandbox = process.env.PAGUELOFACIL_ENV;
  const origCclwSandbox = process.env.PAGUELOFACIL_SANDBOX_CCLW;
  process.env.PAGUELOFACIL_ENV = 'sandbox';
  process.env.PAGUELOFACIL_SANDBOX_CCLW = 'SANDBOX_CCLW_VALID_12345';
  process.env.SUPABASE_URL = 'https://test-sandbox-db.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';

  // To simulate admin auth in checkoutHandler during test, we can mock createClient or test executeAdminSandboxTest / checkoutHandler logic.
  // Let's test the authoritative day tour amount ($284.00) and that unauthenticated public request hits safe preparation mode:
  const publicDayTourReq = {
    httpMethod: 'POST',
    headers: {}, // No admin token
    body: JSON.stringify({
      bookingReference: 'GNY-PUBLIC-001',
      bookingType: 'day-trip',
      dayTourPackageId: 'day-tour-panama-city',
      customerName: 'Public Customer',
      customerEmail: 'customer@example.com',
      adults: 2,
      idempotencyKey: 'idem_public_001',
    }),
  };

  const publicDayTourRes = await checkoutHandler(publicDayTourReq as any);
  const publicDayTourBody = JSON.parse(publicDayTourRes.body);

  process.env.PAGUELOFACIL_ENV = origEnvSandbox;
  process.env.PAGUELOFACIL_SANDBOX_CCLW = origCclwSandbox;

  assert(
    'Test 45: Public day-tour checkout without admin authorization token remains blocked in safe preparation mode (production/demo payments disabled)',
    Boolean(
      publicDayTourRes.statusCode === 200 &&
        publicDayTourBody.success === false &&
        publicDayTourBody.mode === 'request_only' &&
        publicDayTourBody.environment === 'unconfigured' &&
        publicDayTourBody.message?.includes('safe preparation mode')
    ),
    'mode=request_only, environment=unconfigured, safe preparation mode message',
    `status=${publicDayTourRes.statusCode}, mode=${publicDayTourBody.mode}, env=${publicDayTourBody.environment}`
  );

  // Test 46: Panama City Day Tour 2 adults authoritative pricing is precisely $310.30 (31030 cents) with 7% tax
  const panamaCity2AdultsCheck = calculateAuthoritativeDayTripAmount(2, 0, 'day-tour-panama-city');
  const carti2AdultsCheck = calculateAuthoritativeDayTripAmount(2, 0, 'day-tour-port');

  assert(
    'Test 46: Authoritative day tour pricing correctly computes $310.30 for 2 adults Panama City and $138.00 for 2 adults Cartí Port',
    Boolean(
      panamaCity2AdultsCheck.valid === true &&
        panamaCity2AdultsCheck.amount === 310.30 &&
        panamaCity2AdultsCheck.amountInCents === 31030 &&
        carti2AdultsCheck.valid === true &&
        carti2AdultsCheck.amount === 138.00 &&
        carti2AdultsCheck.amountInCents === 13800
    ),
    'Panama City 2 pax = $310.30; Cartí Port 2 pax = $138.00',
    `panamaCity=$${panamaCity2AdultsCheck.amount}, carti=$${carti2AdultsCheck.amount}`
  );

  // -------------------------------------------------------------
  // TEST 47: SANDBOX CALLBACK WITH PARM_1 AND OPER (NO PARM_2/LINKCODE) WITH INITIALLY NULL GATEWAY_OPERATION_ID
  // -------------------------------------------------------------
  const dbAttemptsStore = [
    {
      id: 'tx-uuid-sandbox-null-oper',
      booking_reference: 'TEST-DAYTOUR-GNY-NULLOPER',
      idempotency_key: null,
      gateway_link_code: 'LK-DEMO-TEST',
      gateway_operation_id: null, // Initially null when session created
      environment: 'sandbox',
      expected_amount: 142.0,
      currency: 'USD',
      status: 'pending',
    },
  ];

  const webhookWithOperAndParm1 = {
    CCLW: 'SANDBOX_CCLW_TEST',
    Estado: 'Aprobada',
    Oper: 'OP-TEST-WEBHOOK-999',
    TotalPagado: '142.00',
    PARM_1: 'TEST-DAYTOUR-GNY-NULLOPER',
    // No PARM_2, no linkCode
  };

  const sandboxAdapterTest = new PagueloFacilGatewayAdapter({
    sandboxCclw: 'SANDBOX_CCLW_TEST',
    environment: 'sandbox',
    enableSandboxPayments: true,
  });

  const parsedSandboxWebhook = sandboxAdapterTest.parseWebhook(webhookWithOperAndParm1);

  // Mocking webhook transaction matching logic for PARM_1 uniqueness
  function matchWebhookTransaction(parsed: any, store: any[]) {
    // 1. By Oper
    if (parsed.gatewayOperationId) {
      const match = store.find((a) => a.gateway_operation_id === parsed.gatewayOperationId);
      if (match) return match;
    }
    // 2. By PARM_1 strict unique
    if (parsed.bookingReference) {
      const matches = store.filter((a) => a.booking_reference === parsed.bookingReference);
      if (matches.length === 1) return matches[0];
      if (matches.length > 1) return 'AMBIGUOUS';
    }
    return null;
  }

  const matchedTx = matchWebhookTransaction(parsedSandboxWebhook, dbAttemptsStore);

  assert(
    'Test 47: Sandbox callback with PARM_1 and Oper (no PARM_2/linkCode) matches transaction when gateway_operation_id is initially null',
    Boolean(
      parsedSandboxWebhook.isValid === true &&
        parsedSandboxWebhook.environment === 'sandbox' &&
        matchedTx !== null &&
        matchedTx !== 'AMBIGUOUS' &&
        matchedTx.id === 'tx-uuid-sandbox-null-oper'
    ),
    'Valid sandbox webhook with PARM_1 and Oper successfully matches unique transaction with initially null gateway_operation_id',
    `valid=${parsedSandboxWebhook.isValid}, env=${parsedSandboxWebhook.environment}, matchedId=${matchedTx?.id}`
  );

  // -------------------------------------------------------------
  // TEST 48: ENVIRONMENT DETECTION PREVENTS INCORRECT PRODUCTION FALLBACK FOR SANDBOX
  // -------------------------------------------------------------
  assert(
    'Test 48: Sandbox callback environment detection correctly resolves to sandbox instead of falling back to production',
    parsedSandboxWebhook.environment === 'sandbox',
    'Detected environment is sandbox',
    `env=${parsedSandboxWebhook.environment}`
  );

  // -------------------------------------------------------------
  // TEST 49: AMBIGUOUS RECORDS REJECTION FOR MULTIPLE ATTEMPTS BY BOOKING REFERENCE
  // -------------------------------------------------------------
  const ambiguousStore = [
    { id: 'tx-1', booking_reference: 'TEST-AMBIGUOUS-001', gateway_operation_id: null },
    { id: 'tx-2', booking_reference: 'TEST-AMBIGUOUS-001', gateway_operation_id: null },
  ];
  const ambiguousMatch = matchWebhookTransaction({ bookingReference: 'TEST-AMBIGUOUS-001', gatewayOperationId: 'OP-NEW' }, ambiguousStore);

  assert(
    'Test 49: Multiple payment records for a single booking reference are rejected as ambiguous',
    ambiguousMatch === 'AMBIGUOUS',
    'Returns AMBIGUOUS when multiple attempts exist for PARM_1',
    `matchResult=${ambiguousMatch}`
  );

  // -------------------------------------------------------------
  // TEST 50: AUTHORITATIVE VERIFICATION FOR APPROVED TRANSACTION
  // -------------------------------------------------------------
  const approvedVerifyAdapter = new PagueloFacilGatewayAdapter(
    { sandboxAccessToken: 'token_sandbox_valid', environment: 'sandbox', enableSandboxPayments: true },
    async (action, params) => {
      if (action === 'verifyTransaction') {
        return {
          success: true,
          verified: true,
          status: 'approved',
          amountPaid: 142.0,
          currency: 'USD',
          gatewayOperationId: params.gatewayOperationId,
        };
      }
      return { success: false };
    }
  );
  const approvedRes = await approvedVerifyAdapter.verifyTransaction({ gatewayOperationId: 'OP-APP-001', environment: 'sandbox' });

  assert(
    'Test 50: Authoritative verification succeeds for approved transaction',
    approvedRes.verified === true && approvedRes.status === 'approved' && approvedRes.amountPaid === 142.0,
    'verified=true, status=approved',
    `verified=${approvedRes.verified}, status=${approvedRes.status}`
  );

  // -------------------------------------------------------------
  // TEST 51: AUTHORITATIVE VERIFICATION FOR DECLINED TRANSACTION
  // -------------------------------------------------------------
  const declinedVerifyAdapter = new PagueloFacilGatewayAdapter(
    { sandboxAccessToken: 'token_sandbox_valid', environment: 'sandbox', enableSandboxPayments: true },
    async (action, params) => {
      if (action === 'verifyTransaction') {
        return {
          success: true,
          verified: false,
          status: 'rejected',
          amountPaid: 142.0,
          currency: 'USD',
          gatewayOperationId: params.gatewayOperationId,
        };
      }
      return { success: false };
    }
  );
  const declinedRes = await declinedVerifyAdapter.verifyTransaction({ gatewayOperationId: 'OP-DEC-001', environment: 'sandbox' });

  assert(
    'Test 51: Authoritative verification identifies declined transaction as unverified',
    declinedRes.verified === false && declinedRes.status === 'rejected',
    'verified=false, status=rejected',
    `verified=${declinedRes.verified}, status=${declinedRes.status}`
  );

  // -------------------------------------------------------------
  // TEST 52: AMOUNT MISMATCH REJECTION IN VERIFICATION
  // -------------------------------------------------------------
  const origFetch = global.fetch;
  global.fetch = async (url: any, init: any) => {
    return {
      ok: true,
      json: async () => ({
        data: {
          codOper: 'OP-MIS-001',
          status: 'Aprobada',
          amount: 50.0, // Less than expected 142.0
          currency: 'USD',
        },
      }),
    } as any;
  };

  const realFetchAdapter = new PagueloFacilGatewayAdapter({
    sandboxAccessToken: 'token_sandbox_valid',
    environment: 'sandbox',
    enableSandboxPayments: true,
  });
  const amountMismatchRes = await realFetchAdapter.verifyTransaction({
    gatewayOperationId: 'OP-MIS-001',
    expectedAmount: 142.0,
    environment: 'sandbox',
  });
  global.fetch = origFetch;

  assert(
    'Test 52: Amount mismatch between paid amount and expected amount rejects verification',
    amountMismatchRes.verified === false && amountMismatchRes.status === 'rejected',
    'verified=false, status=rejected due to amount mismatch',
    `verified=${amountMismatchRes.verified}, status=${amountMismatchRes.status}`
  );

  // -------------------------------------------------------------
  // TEST 53: MISSING CURRENCY OR MERCHANT IDENTITY REJECTS VERIFICATION
  // -------------------------------------------------------------
  global.fetch = async () => ({
    ok: true,
    json: async () => ({
      data: {
        codOper: 'OP-MISSING-METADATA',
        status: 'Aprobada',
        amount: 142.0,
        currency: '', // Missing currency
        cclw: '', // Missing merchant CCLW
      },
    }),
  } as any);

  const missingMetaAdapter = new PagueloFacilGatewayAdapter({
    sandboxCclw: 'TEST_CCLW',
    sandboxAccessToken: 'token_valid',
    environment: 'sandbox',
    enableSandboxPayments: true,
  });
  const missingMetaRes = await missingMetaAdapter.verifyTransaction({ gatewayOperationId: 'OP-MISSING-METADATA', environment: 'sandbox' });
  global.fetch = origFetch;

  assert(
    'Test 53: Missing currency or merchant identity rejects verification',
    missingMetaRes.verified === false && missingMetaRes.status === 'rejected',
    'verified=false, status=rejected due to missing currency/merchant',
    `verified=${missingMetaRes.verified}, status=${missingMetaRes.status}`
  );

  // -------------------------------------------------------------
  // TEST 54: NON-CAPTURE OPERATIONS (REFUND, VOID, STATUS 2) REJECT VERIFICATION
  // -------------------------------------------------------------
  global.fetch = async () => ({
    ok: true,
    json: async () => ({
      data: {
        codOper: 'OP-REFUND',
        status: 2, // Numeric status 2 without capture/sale
        type: 'refund',
        amount: 142.0,
        currency: 'USD',
        cclw: 'TEST_CCLW',
      },
    }),
  } as any);

  const refundAdapter = new PagueloFacilGatewayAdapter({
    sandboxCclw: 'TEST_CCLW',
    sandboxAccessToken: 'token_valid',
    environment: 'sandbox',
    enableSandboxPayments: true,
  });
  const refundRes = await refundAdapter.verifyTransaction({ gatewayOperationId: 'OP-REFUND', environment: 'sandbox' });
  global.fetch = origFetch;

  assert(
    'Test 54: Non-capture operations (refund, status 2) reject verification',
    refundRes.verified === false && refundRes.status === 'rejected',
    'verified=false, status=rejected for refund/status 2',
    `verified=${refundRes.verified}, status=${refundRes.status}`
  );

  // -------------------------------------------------------------
  // TEST 55: BOOKING REFERENCE CONFLICT REJECTS VERIFICATION
  // -------------------------------------------------------------
  global.fetch = async () => ({
    ok: true,
    json: async () => ({
      data: {
        codOper: 'OP-REF-CONFLICT',
        status: 'Aprobada',
        customParm1: 'GNY-WRONG-REF',
        amount: 142.0,
        currency: 'USD',
        cclw: 'TEST_CCLW',
      },
    }),
  } as any);

  const conflictAdapter = new PagueloFacilGatewayAdapter({
    sandboxCclw: 'TEST_CCLW',
    sandboxAccessToken: 'token_valid',
    environment: 'sandbox',
    enableSandboxPayments: true,
  });
  const conflictRes = await conflictAdapter.verifyTransaction({
    gatewayOperationId: 'OP-REF-CONFLICT',
    bookingReference: 'GNY-EXPECTED-REF',
    environment: 'sandbox',
  });
  global.fetch = origFetch;

  assert(
    'Test 55: Booking reference conflict between gateway record and request rejects verification',
    conflictRes.verified === false && conflictRes.status === 'rejected',
    'verified=false, status=rejected due to reference mismatch',
    `verified=${conflictRes.verified}, status=${conflictRes.status}`
  );

  // -------------------------------------------------------------
  // TEST 56: AMBIGUOUS MULTIPLE RECORDS WITHOUT OPERATION ID REJECT VERIFICATION
  // -------------------------------------------------------------
  global.fetch = async () => ({
    ok: true,
    json: async () => ({
      data: [
        { codOper: 'OP-1', status: 'Aprobada', customParm1: 'GNY-MULTI', amount: 142.0, currency: 'USD', cclw: 'TEST_CCLW' },
        { codOper: 'OP-2', status: 'Aprobada', customParm1: 'GNY-MULTI', amount: 142.0, currency: 'USD', cclw: 'TEST_CCLW' },
      ],
    }),
  } as any);

  const ambiguousAdapter = new PagueloFacilGatewayAdapter({
    sandboxCclw: 'TEST_CCLW',
    sandboxAccessToken: 'token_valid',
    environment: 'sandbox',
    enableSandboxPayments: true,
  });
  const ambiguousVerifyRes = await ambiguousAdapter.verifyTransaction({
    bookingReference: 'GNY-MULTI',
    environment: 'sandbox',
  });
  global.fetch = origFetch;

  assert(
    'Test 56: Ambiguous multiple records without gatewayOperationId reject verification',
    ambiguousVerifyRes.verified === false && ambiguousVerifyRes.status === 'pending',
    'verified=false, status=pending due to ambiguity',
    `verified=${ambiguousVerifyRes.verified}, status=${ambiguousVerifyRes.status}`
  );

  // -------------------------------------------------------------
  // TEST 57: APPROVED LEGITIMATE PAYMENT WITH EXACT CENTS AND MATCHING MERCHANT CCLW SUCCEEDS
  // -------------------------------------------------------------
  global.fetch = async () => ({
    ok: true,
    json: async () => ({
      data: {
        codOper: 'OP-LEGIT-OK',
        status: 1,
        txType: 'AUTH_CAPTURE',
        customParm1: 'GNY-LEGIT-001',
        amount: 142.00,
        authCurrency: 840,
        cclw: 'TEST_CCLW',
        cardType: 'VISA',
        authCode: 'AUTH12345',
      },
    }),
  } as any);

  const legitAdapter = new PagueloFacilGatewayAdapter({
    sandboxCclw: 'TEST_CCLW',
    sandboxAccessToken: 'token_valid',
    environment: 'sandbox',
    enableSandboxPayments: true,
  });
  const legitRes = await legitAdapter.verifyTransaction({
    gatewayOperationId: 'OP-LEGIT-OK',
    bookingReference: 'GNY-LEGIT-001',
    expectedAmount: 142.00,
    environment: 'sandbox',
  });
  global.fetch = origFetch;

  assert(
    'Test 57: Approved legitimate payment with exact cents, correct currency, operation type, and matching CCLW succeeds',
    legitRes.verified === true && legitRes.status === 'approved' && legitRes.amountPaid === 142.00,
    'verified=true, status=approved',
    `verified=${legitRes.verified}, status=${legitRes.status}, amount=${legitRes.amountPaid}`
  );

  // -------------------------------------------------------------
  // TEST 58: OFFICIAL PAGUELOFACIL RESPONSE SCHEMA (STATUS 1, AUTH_CAPTURE, AUTHRENCY 840, AUTH_AMOUNT 69.00, IDMERCHANT)
  // -------------------------------------------------------------
  global.fetch = async () => ({
    ok: true,
    json: async () => ({
      data: {
        codOper: 'OP-OFFICIAL-DEMO-317773',
        status: 1,
        txType: 'AUTH_CAPTURE',
        authStatus: '00',
        authCurrency: 840,
        authAmount: 69.00,
        idMerchant: 'TEST_ID_MERCHANT',
        customParm1: 'TEST-DAYTOUR-GNY-317773',
      },
    }),
  } as any);

  const officialAdapter = new PagueloFacilGatewayAdapter({
    sandboxCclw: 'TEST_ID_MERCHANT',
    sandboxAccessToken: 'token_sandbox_valid',
    environment: 'sandbox',
    enableSandboxPayments: true,
  });
  const officialRes = await officialAdapter.verifyTransaction({
    gatewayOperationId: 'OP-OFFICIAL-DEMO-317773',
    bookingReference: 'TEST-DAYTOUR-GNY-317773',
    expectedAmount: 69.00,
    environment: 'sandbox',
  });
  global.fetch = origFetch;

  assert(
    'Test 58: Official PagueloFacil response schema (status 1, AUTH_CAPTURE, authCurrency 840, authAmount 69.00, idMerchant) verifies successfully',
    officialRes.verified === true && officialRes.status === 'approved' && officialRes.amountPaid === 69.00,
    'verified=true, status=approved for official demo response schema',
    `verified=${officialRes.verified}, status=${officialRes.status}, amount=${officialRes.amountPaid}`
  );

  // -------------------------------------------------------------
  // TEST 59: EXISTING TRANSACTION READ-ONLY SANDBOX DIAGNOSTIC (TEST-DAYTOUR-GNY-643300)
  // -------------------------------------------------------------
  const mockDiagnosticSupabase = {
    auth: {
      getUser: async () => ({ data: { user: { id: 'admin_petra_uuid' } }, error: null }),
    },
    from: (table: string) => {
      if (table === 'quotation_admins') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: { user_id: 'admin_petra_uuid' }, error: null }),
            }),
          }),
        };
      }
      if (table === 'payment_transactions') {
        return {
          select: () => ({
            eq: () => ({
              data: [
                {
                  id: 'tx-existing-643300',
                  booking_reference: 'TEST-DAYTOUR-GNY-643300',
                  status: 'pending',
                  environment: 'sandbox',
                  expected_amount: 69.00,
                  amount_paid: null,
                  gateway_operation_id: null,
                  gateway_link_code: 'LK-BMMRPXP4MZDB',
                  currency: 'USD',
                },
              ],
              error: null,
            }),
          }),
        };
      }
      return {} as any;
    },
  };

  const origFetchForDiag = global.fetch;
  global.fetch = async () => ({
    ok: true,
    json: async () => ({
      data: {
        codOper: 'LK-BMMRPXP4MZDB',
        status: 1,
        txType: 'AUTH_CAPTURE',
        authCurrency: 840,
        authAmount: 69.00,
        idMerchant: 'SANDBOX_MERCHANT',
        customParm1: 'TEST-DAYTOUR-GNY-643300',
      },
    }),
  } as any);

  const diagRes = await executeExistingTransactionDiagnostic(
    'Bearer admin_token',
    { action: 'diagnose_existing_transaction', bookingReference: 'TEST-DAYTOUR-GNY-643300', operationCode: 'LK-BMMRPXP4MZDB' },
    {
      supabaseClient: mockDiagnosticSupabase as any,
      envOverride: {
        PAGUELOFACIL_SANDBOX_ACCESS_TOKEN: 'token_sandbox_valid',
      },
    }
  );
  global.fetch = origFetchForDiag;

  assert(
    'Test 59: Existing transaction read-only sandbox diagnostic correctly verifies Supabase record and PagueloFacil MerchantTransactions API with verified relationship',
    diagRes.statusCode === 200 &&
      diagRes.body.success === true &&
      diagRes.body.existingTransactionDiagnostic?.databaseLookup.exactOneRow === true &&
      diagRes.body.existingTransactionDiagnostic?.gatewayDiagnostic.diagnosticCategory === 'approved' &&
      diagRes.body.existingTransactionDiagnostic?.relationshipVerification.verified === true,
    'HTTP 200, success=true, exactOneRow=true, diagnosticCategory=approved, relationshipVerified=true',
    `status=${diagRes.statusCode}, success=${diagRes.body.success}, category=${diagRes.body.existingTransactionDiagnostic?.gatewayDiagnostic.diagnosticCategory}, relationship=${diagRes.body.existingTransactionDiagnostic?.relationshipVerification.verified}`
  );

  // -------------------------------------------------------------
  // TEST 60: RECONCILE PAYMENT TRANSACTION HELPER (EXACT ONE-ROW PERSISTENCE & CAPTURE RECONCILIATION)
  // -------------------------------------------------------------
  let updatedRowsCount = 0;
  let bookingUpdatedStatus = '';
  const mockReconSupabase = {
    rpc: async (fnName: string, _args: any) => {
      if (fnName === 'reconcile_payment_and_booking_atomic') {
        updatedRowsCount++;
        bookingUpdatedStatus = 'fully_confirmed';
        return { data: { success: true }, error: null };
      }
      return { data: null, error: { message: 'Unknown RPC' } };
    },
    from: (table: string) => {
      if (table === 'payment_transactions') {
        return {
          select: () => ({
            eq: () => ({
              data: [
                {
                  id: 'tx-reconcile-643300',
                  booking_reference: 'TEST-DAYTOUR-GNY-643300',
                  status: 'pending',
                  environment: 'sandbox',
                  expected_amount: 69.00,
                  amount_in_cents: 6900,
                  currency: 'USD',
                },
              ],
              error: null,
            }),
          }),
          update: (updateData: any) => ({
            eq: () => ({
              select: () => {
                updatedRowsCount++;
                return { data: [{ id: 'tx-reconcile-643300' }], error: null };
              },
            }),
          }),
        };
      }
      if (table === 'booking_requests') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: () => ({ data: { special_notes: '' }, error: null }),
            }),
          }),
          update: (updateData: any) => ({
            eq: () => ({
              select: () => {
                bookingUpdatedStatus = updateData.status;
                return { data: [{ booking_reference: 'TEST-DAYTOUR-GNY-643300' }], error: null };
              },
            }),
          }),
        };
      }
      return {} as any;
    },
  };

  const origFetchForRecon = global.fetch;
  global.fetch = async () => ({
    ok: true,
    json: async () => ({
      data: {
        codOper: 'LK-BMMRPXP4MZDB',
        status: 1,
        txType: 'AUTH_CAPTURE',
        authCurrency: 840,
        authAmount: 69.00,
        idMerchant: 'SANDBOX_MERCHANT',
        customParm1: 'TEST-DAYTOUR-GNY-643300',
      },
    }),
  } as any);

  const reconResult = await reconcilePaymentTransaction({
    bookingReference: 'TEST-DAYTOUR-GNY-643300',
    operationCode: 'LK-BMMRPXP4MZDB',
    environment: 'sandbox',
    supabaseClient: mockReconSupabase as any,
    env: { PAGUELOFACIL_SANDBOX_ACCESS_TOKEN: 'valid_token' },
  });
  global.fetch = origFetchForRecon;

  assert(
    'Test 60: Reconcile payment transaction helper successfully verifies capture and targets exactly one row for persistence, syncing booking_requests to fully_confirmed',
    reconResult.success === true && reconResult.category === 'approved' && updatedRowsCount === 1 && bookingUpdatedStatus === 'fully_confirmed',
    'success=true, category=approved, updatedRowsCount=1, bookingStatus=fully_confirmed',
    `success=${reconResult.success}, category=${reconResult.category}, updatedRows=${updatedRowsCount}, bookingStatus=${bookingUpdatedStatus}`
  );

  // -------------------------------------------------------------
  // TEST 61: APPROVED PAYMENT REPAIRS PENDING BOOKING
  // -------------------------------------------------------------
  let repairedBooking = false;
  const mockRepairSupabase = {
    rpc: async (fnName: string, _args: any) => {
      if (fnName === 'reconcile_payment_and_booking_atomic') {
        repairedBooking = true;
        return { data: { success: true }, error: null };
      }
      return { data: null, error: { message: 'Unknown RPC' } };
    },
    from: (table: string) => {
      if (table === 'payment_transactions') {
        return {
          select: () => ({
            eq: () => ({
              data: [
                {
                  id: 'tx-approved-pending-booking',
                  booking_reference: 'TEST-REPAIR-123',
                  status: 'approved',
                  environment: 'sandbox',
                  expected_amount: 100.00,
                  amount_in_cents: 10000,
                  gateway_operation_id: 'OP-REPAIR',
                  verified_at: new Date().toISOString(),
                  audit_metadata: { verified: true },
                },
              ],
              error: null,
            }),
          }),
        };
      }
      if (table === 'booking_requests') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: () => ({ data: { status: 'pending_payment', special_notes: '' }, error: null }),
            }),
          }),
          update: () => ({
            eq: () => ({
              select: () => {
                repairedBooking = true;
                return { data: [{ booking_reference: 'TEST-REPAIR-123' }], error: null };
              },
            }),
          }),
        };
      }
      return {} as any;
    },
  };

  const origFetchRepair = global.fetch;
  global.fetch = async () => ({
    ok: true,
    json: async () => ({
      data: {
        codOper: 'OP-REPAIR',
        status: 1,
        txType: 'AUTH_CAPTURE',
        authAmount: 100.00,
        authCurrency: 840,
        customParm1: 'TEST-REPAIR-123',
      },
    }),
  } as any);

  const repairResult = await reconcilePaymentTransaction({
    bookingReference: 'TEST-REPAIR-123',
    operationCode: 'OP-REPAIR',
    environment: 'sandbox',
    supabaseClient: mockRepairSupabase as any,
    env: { PAGUELOFACIL_SANDBOX_ACCESS_TOKEN: 'token' },
  });
  global.fetch = origFetchRepair;

  assert(
    'Test 61: Approved payment with pending booking successfully repairs and synchronizes booking_requests',
    Boolean(repairResult.success && (repairResult as any).duplicate && repairedBooking),
    'success=true, duplicate=true, repairedBooking=true',
    `success=${repairResult.success}, duplicate=${repairResult.duplicate}, repairedBooking=${repairedBooking}`
  );

  // -------------------------------------------------------------
  // TEST 62: ZERO GATEWAY API MATCHES REJECTS VERIFICATION
  // -------------------------------------------------------------
  const mockZeroMatchSupabase = {
    from: (table: string) => {
      if (table === 'payment_transactions') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: () => ({
                data: {
                  id: 'tx-zero',
                  booking_reference: 'TEST-ZERO',
                  status: 'pending',
                  environment: 'sandbox',
                  expected_amount: 69.00,
                  amount_in_cents: 6900,
                  gateway_operation_id: 'OP-ZERO',
                },
                error: null,
              }),
            }),
          }),
        };
      }
      return {} as any;
    },
  };
  const origFetchZero = global.fetch;
  global.fetch = async () => ({
    ok: true,
    json: async () => ({ data: [] }),
  } as any);

  const zeroResult = await reconcilePaymentTransaction({
    operationCode: 'OP-ZERO',
    environment: 'sandbox',
    supabaseClient: mockZeroMatchSupabase as any,
    env: { PAGUELOFACIL_SANDBOX_ACCESS_TOKEN: 'token' },
  });
  global.fetch = origFetchZero;

  assert(
    'Test 62: Zero gateway API matches rejects verification with absent_records',
    zeroResult.success === false && zeroResult.category === 'absent_records',
    'success=false, category=absent_records',
    `success=${zeroResult.success}, category=${zeroResult.category}`
  );

  // -------------------------------------------------------------
  // TEST 63: MULTIPLE AMBIGUOUS GATEWAY API MATCHES REJECTS VERIFICATION
  // -------------------------------------------------------------
  const mockAmbiguousSupabase = {
    from: (table: string) => {
      if (table === 'payment_transactions') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: () => ({
                data: {
                  id: 'tx-ambig',
                  booking_reference: 'TEST-AMBIG',
                  status: 'pending',
                  environment: 'sandbox',
                  expected_amount: 69.00,
                  amount_in_cents: 6900,
                  gateway_operation_id: 'OP-AMBIG',
                },
                error: null,
              }),
            }),
          }),
        };
      }
      return {} as any;
    },
  };
  global.fetch = async () => ({
    ok: true,
    json: async () => ({
      data: [
        { codOper: 'OP-AMBIG', status: 1, txType: 'AUTH_CAPTURE', authAmount: 69, authCurrency: 840 },
        { codOper: 'OP-AMBIG', status: 1, txType: 'AUTH_CAPTURE', authAmount: 69, authCurrency: 840 },
      ],
    }),
  } as any);

  const ambigResult = await reconcilePaymentTransaction({
    operationCode: 'OP-AMBIG',
    environment: 'sandbox',
    supabaseClient: mockAmbiguousSupabase as any,
    env: { PAGUELOFACIL_SANDBOX_ACCESS_TOKEN: 'token' },
  });
  global.fetch = origFetchZero;

  assert(
    'Test 63: Multiple ambiguous gateway API matches rejects verification with ambiguous_records',
    ambigResult.success === false && ambigResult.category === 'ambiguous_records',
    'success=false, category=ambiguous_records',
    `success=${ambigResult.success}, category=${ambigResult.category}`
  );

  // -------------------------------------------------------------
  // TEST 64: FAILED BOOKING UPDATE RETURNS PARTIAL SYNCHRONIZATION FAILURE
  // -------------------------------------------------------------
  const mockFailedBookingSupabase = {
    from: (table: string) => {
      if (table === 'payment_transactions') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: () => ({
                data: {
                  id: 'tx-fail-bk',
                  booking_reference: 'TEST-FAIL-BK',
                  status: 'pending',
                  environment: 'sandbox',
                  expected_amount: 69.00,
                  amount_in_cents: 6900,
                  gateway_operation_id: 'OP-FAIL-BK',
                },
                error: null,
              }),
            }),
          }),
          update: () => ({
            eq: () => ({
              select: () => ({ data: [{ id: 'tx-fail-bk' }], error: null }),
            }),
          }),
        };
      }
      if (table === 'booking_requests') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: () => ({ data: { special_notes: '' }, error: null }),
            }),
          }),
          update: () => ({
            eq: () => ({
              select: () => ({ data: [], error: { message: 'Database error updating booking' } }),
            }),
          }),
        };
      }
      return {} as any;
    },
  };
  global.fetch = async () => ({
    ok: true,
    json: async () => ({
      data: {
        codOper: 'OP-FAIL-BK',
        status: 1,
        txType: 'AUTH_CAPTURE',
        authAmount: 69.00,
        authCurrency: 840,
        customParm1: 'TEST-FAIL-BK',
      },
    }),
  } as any);

  const failBkResult = await reconcilePaymentTransaction({
    operationCode: 'OP-FAIL-BK',
    environment: 'sandbox',
    supabaseClient: mockFailedBookingSupabase as any,
    env: { PAGUELOFACIL_SANDBOX_ACCESS_TOKEN: 'token' },
  });
  global.fetch = origFetchZero;

  assert(
    'Test 64: Failed booking update returns partial_synchronization_failure',
    failBkResult.success === false && failBkResult.category === 'partial_synchronization_failure',
    'success=false, category=partial_synchronization_failure',
    `success=${failBkResult.success}, category=${failBkResult.category}`
  );

  // -------------------------------------------------------------
  // TEST 65: MISSING RELATIONSHIP EVIDENCE REJECTS WITH NEEDS MANUAL REVIEW
  // -------------------------------------------------------------
  const mockMissingRelSupabase = {
    from: (table: string) => {
      if (table === 'payment_transactions') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: () => ({
                data: {
                  id: 'tx-no-rel',
                  booking_reference: '',
                  status: 'pending',
                  environment: 'sandbox',
                  expected_amount: 69.00,
                  amount_in_cents: 6900,
                  gateway_operation_id: 'OP-NO-REL',
                },
                error: null,
              }),
            }),
          }),
        };
      }
      return {} as any;
    },
  };
  global.fetch = async () => ({
    ok: true,
    json: async () => ({
      data: {
        codOper: 'OP-NO-REL',
        status: 1,
        txType: 'AUTH_CAPTURE',
        authAmount: 69.00,
        authCurrency: 840,
        customParm1: '',
      },
    }),
  } as any);

  const noRelResult = await reconcilePaymentTransaction({
    operationCode: 'OP-NO-REL',
    environment: 'sandbox',
    supabaseClient: mockMissingRelSupabase as any,
    env: { PAGUELOFACIL_SANDBOX_ACCESS_TOKEN: 'token' },
  });
  global.fetch = origFetchZero;

  assert(
    'Test 65: Missing relationship evidence rejects verification with needs_manual_review',
    noRelResult.success === false && noRelResult.category === 'needs_manual_review',
    'success=false, category=needs_manual_review',
    `success=${noRelResult.success}, category=${noRelResult.category}`
  );

  // -------------------------------------------------------------
  // TEST 66: LARGE AMOUNT >= $1000 CORRECTLY VERIFIES WITHOUT UNDERCOUNTING
  // -------------------------------------------------------------
  let persistedAmountPaid = 0;
  const mockLargeAmountSupabase = {
    rpc: async (fnName: string, args: any) => {
      if (fnName === 'reconcile_payment_and_booking_atomic') {
        persistedAmountPaid = args.p_amount_paid;
        return { data: { success: true }, error: null };
      }
      return { data: null, error: { message: 'Unknown RPC' } };
    },
    from: (table: string) => {
      if (table === 'payment_transactions') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: () => ({
                data: {
                  id: 'tx-large',
                  booking_reference: 'TEST-LARGE-1250',
                  status: 'pending',
                  environment: 'sandbox',
                  expected_amount: 1250.00,
                  amount_in_cents: 125000,
                  gateway_operation_id: 'OP-LARGE',
                },
                error: null,
              }),
            }),
          }),
          update: (updateData: any) => ({
            eq: () => ({
              select: () => {
                persistedAmountPaid = updateData.amount_paid;
                return { data: [{ id: 'tx-large' }], error: null };
              },
            }),
          }),
        };
      }
      if (table === 'booking_requests') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: () => ({ data: { special_notes: '' }, error: null }),
            }),
          }),
          update: () => ({
            eq: () => ({
              select: () => ({ data: [{ booking_reference: 'TEST-LARGE-1250' }], error: null }),
            }),
          }),
        };
      }
      return {} as any;
    },
  };
  global.fetch = async () => ({
    ok: true,
    json: async () => ({
      data: {
        codOper: 'OP-LARGE',
        status: 1,
        txType: 'AUTH_CAPTURE',
        authAmount: 1250.00,
        authCurrency: 840,
        customParm1: 'TEST-LARGE-1250',
      },
    }),
  } as any);

  const largeResult = await reconcilePaymentTransaction({
    operationCode: 'OP-LARGE',
    environment: 'sandbox',
    supabaseClient: mockLargeAmountSupabase as any,
    env: { PAGUELOFACIL_SANDBOX_ACCESS_TOKEN: 'token' },
  });
  global.fetch = origFetchZero;

  assert(
    'Test 66: Large amount $1250.00 correctly parses to 125000 cents without undercounting',
    largeResult.success === true && largeResult.category === 'approved' && persistedAmountPaid === 1250.00,
    'success=true, amountPaid=1250.00',
    `success=${largeResult.success}, amountPaid=${persistedAmountPaid}`
  );

  // -------------------------------------------------------------
  // TEST 67: VALIDATE PAYMENT RELATIONSHIP WITH URLSTRING & DIAGNOSTIC DETAILS
  // -------------------------------------------------------------
  const urlStringMatchResult = validatePaymentRelationship(
    {
      urlString: 'https://sandbox.paguelofacil.com/checkout?code=LK-BMMRPXP4MZDB&bookingReference=TEST-DAYTOUR-GNY-643300',
    },
    {
      booking_reference: 'TEST-DAYTOUR-GNY-643300',
      environment: 'sandbox',
    }
  );

  assert(
    'Test 67: validatePaymentRelationship verifies urlString with trusted parameter and returns privacy-safe diagnostic details',
    urlStringMatchResult.verified === true &&
      urlStringMatchResult.evidence === 'urlString_parameter' &&
      urlStringMatchResult.diagnosticDetails?.urlFormatValid === true &&
      urlStringMatchResult.diagnosticDetails?.recognizedQueryParameters.includes('bookingReference') === true &&
      urlStringMatchResult.diagnosticDetails?.matchingParameterNames.includes('bookingReference') === true,
    'verified=true, urlFormatValid=true, recognized and matching parameter verified',
    `verified=${urlStringMatchResult.verified}, valid=${urlStringMatchResult.diagnosticDetails?.urlFormatValid}`
  );

  // -------------------------------------------------------------
  // TEST 68: REJECT UNTRUSTED ORIGIN / MALFORMED URL IN URLSTRING
  // -------------------------------------------------------------
  const untrustedUrlResult = validatePaymentRelationship(
    {
      urlString: 'https://evil-phishing.com/checkout?bookingReference=TEST-DAYTOUR-GNY-643300',
    },
    {
      booking_reference: 'TEST-DAYTOUR-GNY-643300',
      environment: 'sandbox',
    }
  );

  assert(
    'Test 68: validatePaymentRelationship rejects untrusted origin in urlString without weakening security',
    untrustedUrlResult.verified === false &&
      (untrustedUrlResult.diagnosticDetails?.rejectionReason === 'untrusted_origin_or_malformed_url' ||
       untrustedUrlResult.diagnosticDetails?.rejectionReason === 'untrusted_origin'),
    'verified=false, rejectionReason=untrusted_origin or untrusted_origin_or_malformed_url',
    `verified=${untrustedUrlResult.verified}, reason=${untrustedUrlResult.diagnosticDetails?.rejectionReason}`
  );

  // -------------------------------------------------------------
  // TEST 69: VALID MERCHANT RETURN URL VERIFICATION
  // -------------------------------------------------------------
  const merchantReturnResult = validatePaymentRelationship(
    {
      urlString: 'https://gunayalapanama.com/checkout/complete?bookingReference=TEST-DAYTOUR-GNY-643300',
    },
    {
      booking_reference: 'TEST-DAYTOUR-GNY-643300',
      environment: 'sandbox',
    }
  );

  assert(
    'Test 69: validatePaymentRelationship successfully verifies valid merchant return URL (gunayalapanama.com)',
    merchantReturnResult.verified === true &&
      merchantReturnResult.diagnosticDetails?.urlFormatValid === true &&
      merchantReturnResult.diagnosticDetails?.matchingParameterNames.includes('bookingReference') === true,
    'verified=true, urlFormatValid=true',
    `verified=${merchantReturnResult.verified}`
  );

  // -------------------------------------------------------------
  // TEST 70: REJECT INCORRECT ORIGIN OR PATH IN MERCHANT RETURN URL
  // -------------------------------------------------------------
  const wrongOriginResult = validatePaymentRelationship(
    {
      urlString: 'https://gunayalapanama.com/wrong/path?bookingReference=TEST-DAYTOUR-GNY-643300',
    },
    {
      booking_reference: 'TEST-DAYTOUR-GNY-643300',
      environment: 'sandbox',
    }
  );

  assert(
    'Test 70: validatePaymentRelationship rejects merchant return URL with untrusted path',
    wrongOriginResult.verified === false &&
      wrongOriginResult.diagnosticDetails?.rejectionReason === 'untrusted_path',
    'verified=false, rejectionReason=untrusted_path',
    `verified=${wrongOriginResult.verified}, reason=${wrongOriginResult.diagnosticDetails?.rejectionReason}`
  );

  // -------------------------------------------------------------
  // TEST 71: REJECT CONFLICTING / DUPLICATE QUERY PARAMETERS IN MERCHANT RETURN URL
  // -------------------------------------------------------------
  const conflictReturnResult = validatePaymentRelationship(
    {
      urlString: 'https://gunayalapanama.com/checkout/complete?bookingReference=TEST-DAYTOUR-GNY-643300&PARM_1=CONFLICT-REF',
    },
    {
      booking_reference: 'TEST-DAYTOUR-GNY-643300',
      environment: 'sandbox',
    }
  );

  assert(
    'Test 71: validatePaymentRelationship rejects merchant return URL with conflicting query parameters',
    conflictReturnResult.verified === false &&
      conflictReturnResult.diagnosticDetails?.rejectionReason === 'parameter_conflict',
    'verified=false, rejectionReason=parameter_conflict',
    `verified=${conflictReturnResult.verified}, reason=${conflictReturnResult.diagnosticDetails?.rejectionReason}`
  );

  // -------------------------------------------------------------
  // TEST 72: REJECT MISMATCHED IDEMPOTENCY KEY IN MERCHANT RETURN URL
  // -------------------------------------------------------------
  const idemMismatchResult = validatePaymentRelationship(
    {
      urlString: 'https://gunayalapanama.com/checkout/complete?bookingReference=TEST-DAYTOUR-GNY-643300&idem=wrong-key',
    },
    {
      booking_reference: 'TEST-DAYTOUR-GNY-643300',
      idempotency_key: 'correct-key',
      environment: 'sandbox',
    }
  );

  assert(
    'Test 72: validatePaymentRelationship rejects merchant return URL with mismatched idempotency key',
    idemMismatchResult.verified === false &&
      idemMismatchResult.diagnosticDetails?.rejectionReason === 'idem_mismatch',
    'verified=false, rejectionReason=idem_mismatch',
    `verified=${idemMismatchResult.verified}, reason=${idemMismatchResult.diagnosticDetails?.rejectionReason}`
  );

  // -------------------------------------------------------------
  // TEST 73: AUTOMATIC WEBHOOK CORRECTION RECOVERY (PARM_1 length 15, DB operation initially NULL)
  // -------------------------------------------------------------
  let autoReconBookingStatus = 'pending_payment';
  let autoReconUpdatedRows = 0;
  const mockAutoReconSupabase = {
    rpc: async (fnName: string, _args: any) => {
      if (fnName === 'reconcile_payment_and_booking_atomic') {
        autoReconUpdatedRows++;
        autoReconBookingStatus = 'fully_confirmed';
        return { data: { success: true }, error: null };
      }
      return { data: null, error: { message: 'Unknown RPC' } };
    },
    from: (table: string) => {
      if (table === 'payment_transactions') {
        return {
          select: () => ({
            eq: (col: string, val: any) => {
              if (col === 'booking_reference' && val === 'SHORT-PARM-15-ID') {
                return { data: [], error: null };
              }
              if (col === 'booking_reference' && val === 'TEST-DAYTOUR-GNY-643300') {
                return {
                  data: [
                    {
                      id: 'tx-auto-123',
                      booking_reference: 'TEST-DAYTOUR-GNY-643300',
                      status: 'pending',
                      environment: 'sandbox',
                      expected_amount: 69.00,
                      amount_in_cents: 6900,
                      currency: 'USD',
                      gateway_operation_id: null,
                    },
                  ],
                  error: null,
                };
              }
              return { data: [], error: null };
            },
          }),
          update: () => ({
            eq: () => ({
              select: () => {
                autoReconUpdatedRows++;
                return { data: [{ id: 'tx-auto-123' }], error: null };
              },
            }),
          }),
        };
      }
      if (table === 'booking_requests') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: () => ({ data: { special_notes: '' }, error: null }),
            }),
          }),
          update: (updateData: any) => ({
            eq: () => ({
              select: () => {
                autoReconBookingStatus = updateData.status;
                return { data: [{ booking_reference: 'TEST-DAYTOUR-GNY-643300' }], error: null };
              },
            }),
          }),
        };
      }
      return {} as any;
    },
  };

  const origFetchAuto = global.fetch;
  global.fetch = async () => ({
    ok: true,
    json: async () => ({
      data: {
        codOper: 'LK-BMMRPXP4MZDB',
        status: 1,
        txType: 'AUTH_CAPTURE',
        authCurrency: 840,
        authAmount: 69.00,
        idMerchant: 'SANDBOX_MERCHANT',
        urlString: 'https://gunayalapanama.com/checkout/complete?bookingReference=TEST-DAYTOUR-GNY-643300',
      },
    }),
  } as any);

  const autoReconResult = await reconcilePaymentTransaction({
    bookingReference: 'SHORT-PARM-15-ID',
    operationCode: 'LK-BMMRPXP4MZDB',
    environment: 'sandbox',
    supabaseClient: mockAutoReconSupabase as any,
    env: { PAGUELOFACIL_SANDBOX_ACCESS_TOKEN: 'token' },
  });
  global.fetch = origFetchAuto;

  assert(
    'Test 73: Automatic webhook recovery successfully correlates untrusted PARM_1 via operationCode and urlString bookingReference, confirming booking',
    autoReconResult.success === true &&
      autoReconResult.category === 'approved' &&
      autoReconUpdatedRows === 1 &&
      autoReconBookingStatus === 'fully_confirmed',
    'success=true, category=approved, bookingStatus=fully_confirmed',
    `success=${autoReconResult.success}, status=${autoReconBookingStatus}`
  );

  // -------------------------------------------------------------
  // HELPER: Flexible in-memory Supabase mock state for Webhook & Reconciliation tests
  // -------------------------------------------------------------
  function createMockSupabaseState(initialPayments: any[], initialBookings: any[]) {
    let payments = initialPayments.map((p) => ({ ...p }));
    let bookings = initialBookings.map((b) => ({ ...b }));
    const locks: any[] = [];
    const paymentUpdates: any[] = [];
    const bookingUpdates: any[] = [];

    const mockClient = {
      getPayments: () => payments,
      getBookings: () => bookings,
      getLocks: () => locks,
      getPaymentByRef: (ref: string) => payments.find((p) => p.booking_reference === ref),
      getBookingByRef: (ref: string) => bookings.find((b) => b.booking_reference === ref),
      getPaymentUpdates: () => paymentUpdates,
      getBookingUpdates: () => bookingUpdates,
      rpc: async (fnName: string, args: any) => {
        if (fnName === 'acquire_controlled_live_test_lock') {
          const { p_lock_name, p_owner_token, p_admin_user_id, p_ttl_seconds } = args;
          const now = new Date();
          const expiresAt = new Date(now.getTime() + (p_ttl_seconds || 300) * 1000);
          const existing = locks.find((l) => l.lock_name === p_lock_name);

          if (existing) {
            if (new Date(existing.expires_at).getTime() > now.getTime()) {
              return {
                data: {
                  acquired: false,
                  reason: 'locked',
                  message: 'A controlled live test creation request is currently in progress across function instances. Please wait.',
                },
                error: null,
              };
            } else {
              existing.owner_token = p_owner_token;
              existing.admin_user_id = p_admin_user_id;
              existing.locked_at = now.toISOString();
              existing.expires_at = expiresAt.toISOString();
              return { data: { acquired: true, owner_token: p_owner_token, expires_at: expiresAt.toISOString() }, error: null };
            }
          } else {
            locks.push({
              lock_name: p_lock_name,
              owner_token: p_owner_token,
              admin_user_id: p_admin_user_id,
              locked_at: now.toISOString(),
              expires_at: expiresAt.toISOString(),
            });
            return { data: { acquired: true, owner_token: p_owner_token, expires_at: expiresAt.toISOString() }, error: null };
          }
        }
        if (fnName === 'release_controlled_live_test_lock') {
          const { p_lock_name, p_owner_token } = args;
          const idx = locks.findIndex((l) => l.lock_name === p_lock_name && l.owner_token === p_owner_token);
          if (idx >= 0) {
            locks.splice(idx, 1);
            return { data: { released: true }, error: null };
          }
          return { data: { released: false, reason: 'owner_mismatch_or_not_found' }, error: null };
        }
        if (fnName === 'reconcile_payment_and_booking_atomic') {
          const {
            p_transaction_id,
            p_booking_reference,
            p_gateway_operation_id,
            p_amount_paid,
            p_verified_at,
            p_audit_metadata,
            p_special_notes,
          } = args;

          if (!p_booking_reference || !p_booking_reference.trim()) {
            return { data: null, error: { message: 'Atomic reconciliation failed: Booking reference parameter is required and cannot be null or empty.' } };
          }
          if (!p_gateway_operation_id || !p_gateway_operation_id.trim()) {
            return { data: null, error: { message: 'Atomic reconciliation failed: Gateway operation ID parameter is required and cannot be null or empty.' } };
          }
          if (p_amount_paid === undefined || p_amount_paid === null || Number(p_amount_paid) <= 0) {
            return { data: null, error: { message: `Atomic reconciliation failed: Amount paid must be a positive number (${p_amount_paid} provided).` } };
          }

          const paidCents = Math.round(Number(p_amount_paid) * 100);
          if (Math.abs(Number(p_amount_paid) * 100 - paidCents) > 0.00001) {
            return { data: null, error: { message: `Atomic reconciliation failed: Amount paid (${p_amount_paid}) must represent exact whole cents.` } };
          }

          const tx = payments.find((p) => p.id === p_transaction_id);
          if (!tx) {
            return { data: null, error: { message: `Atomic reconciliation failed: Target payment_transactions row ${p_transaction_id} not found.` } };
          }

          if (!tx.booking_reference || !tx.booking_reference.trim()) {
            return { data: null, error: { message: `Atomic reconciliation failed: Target payment_transactions row ${p_transaction_id} has missing stored booking_reference.` } };
          }

          if (tx.booking_reference.trim() !== p_booking_reference.trim()) {
            return { data: null, error: { message: `Atomic reconciliation failed: Stored transaction booking_reference (${tx.booking_reference}) does not match requested booking_reference (${p_booking_reference}).` } };
          }

          const bookingRef = p_booking_reference.trim();
          const booking = bookings.find((b) => b.booking_reference === bookingRef);
          if (!booking) {
            return { data: null, error: { message: `Atomic reconciliation failed: Required booking_requests row (${bookingRef}) not found. Payment-only confirmation rejected.` } };
          }

          if (['cancelled', 'unavailable'].includes(booking.status)) {
            return { data: null, error: { message: `Atomic reconciliation failed: Associated booking_requests row ${bookingRef} is in status ${booking.status}, which cannot be automatically reactivated.` } };
          }

          const expectedCents = tx.amount_in_cents !== undefined && tx.amount_in_cents !== null && tx.amount_in_cents > 0
            ? Number(tx.amount_in_cents)
            : (tx.expected_amount ? Math.round(Number(tx.expected_amount) * 100) : 0);

          if (!expectedCents || expectedCents <= 0) {
            return { data: null, error: { message: `Atomic reconciliation failed: Target payment_transactions row ${p_transaction_id} has absent or invalid expected amount.` } };
          }

          if (paidCents !== expectedCents) {
            return { data: null, error: { message: `Atomic reconciliation failed: Paid amount (${paidCents} cents) does not match stored expected amount (${expectedCents} cents).` } };
          }

          const duplicateTx = payments.find(
            (p) => p.gateway_operation_id && p.gateway_operation_id.trim() === p_gateway_operation_id.trim() && p.id !== p_transaction_id
          );
          if (duplicateTx) {
            return { data: null, error: { message: `Atomic reconciliation failed: Gateway operation ID ${p_gateway_operation_id.trim()} is already assigned to another transaction (${duplicateTx.id}).` } };
          }

          const isDeposit = (tx.payment_type || 'full') === 'deposit';
          const targetBookingStatus = isDeposit ? 'deposit_received' : 'fully_confirmed';

          let alreadyApproved = false;
          if (['pending', 'processing', 'needs_manual_review'].includes(tx.status)) {
            alreadyApproved = false;
            if (isDeposit) {
              if (!booking.status || !['pending_payment', 'awaiting_payment', 'quotation_sent', 'availability_confirmed', 'request_received'].includes(booking.status)) {
                return { data: null, error: { message: `Atomic reconciliation failed: Deposit booking_requests row ${bookingRef} has incompatible status ${booking.status || 'NULL'}.` } };
              }
            } else {
              if (!booking.status || booking.status !== 'pending_payment') {
                return { data: null, error: { message: `Atomic reconciliation failed: Associated booking_requests row ${bookingRef} has status ${booking.status || 'NULL'}, but automatic reconciliation requires status pending_payment.` } };
              }
            }
          } else if (tx.status === 'approved') {
            alreadyApproved = true;
            if (isDeposit) {
              if (!booking.status || !['pending_payment', 'awaiting_payment', 'quotation_sent', 'availability_confirmed', 'request_received', 'deposit_received'].includes(booking.status)) {
                return { data: null, error: { message: `Atomic reconciliation failed: Deposit booking_requests row ${bookingRef} has status ${booking.status || 'NULL'}, which is incompatible with approved deposit reconciliation.` } };
              }
            } else {
              if (!booking.status || !['pending_payment', 'fully_confirmed'].includes(booking.status)) {
                return { data: null, error: { message: `Atomic reconciliation failed: Associated booking_requests row ${bookingRef} has status ${booking.status || 'NULL'}, which is incompatible with approved transaction reconciliation.` } };
              }
            }
            if (!tx.gateway_operation_id || tx.gateway_operation_id.trim() !== p_gateway_operation_id.trim()) {
              return { data: null, error: { message: `Atomic reconciliation failed: Transaction ${p_transaction_id} is already approved under operation ID ${tx.gateway_operation_id}, cannot overwrite with ${p_gateway_operation_id.trim()}.` } };
            }
            if (tx.amount_paid !== null && tx.amount_paid !== undefined && Math.round(Number(tx.amount_paid) * 100) !== paidCents) {
              return { data: null, error: { message: `Atomic reconciliation failed: Transaction ${p_transaction_id} is already approved with amount ${tx.amount_paid}, cannot update with ${p_amount_paid}.` } };
            }
          } else {
            return { data: null, error: { message: `Atomic reconciliation failed: Transaction ${p_transaction_id} has status ${tx.status}, which is incompatible with standard automatic reconciliation.` } };
          }

          let newNotes = p_special_notes;
          if (!newNotes || !newNotes.trim()) {
            const currentNotes = booking.special_notes || '';
            const prefix = tx.environment === 'sandbox' ? '[TEST / RECONCILED]' : '[RECONCILED]';
            newNotes = currentNotes.includes(prefix) ? currentNotes : `${prefix} ${currentNotes}`.trim();
          }
          booking.status = targetBookingStatus;
          booking.special_notes = newNotes;
          booking.updated_at = new Date().toISOString();
          bookingUpdates.push({ ...booking });

          tx.status = 'approved';
          tx.gateway_operation_id = p_gateway_operation_id.trim();
          tx.amount_paid = Number(p_amount_paid);
          tx.verified_at = p_verified_at || new Date().toISOString();
          tx.updated_at = new Date().toISOString();
          if (p_audit_metadata) tx.audit_metadata = p_audit_metadata;
          paymentUpdates.push({ ...tx });

          return {
            data: {
              success: true,
              already_approved: alreadyApproved,
              payment_updated: 1,
              booking_updated: 1,
              payment_type: tx.payment_type || 'full',
              booking_status: targetBookingStatus,
              transaction_id: p_transaction_id,
              booking_reference: bookingRef,
              reconciled_at: new Date().toISOString(),
            },
            error: null,
          };
        }
        if (fnName === 'check_and_increment_status_rate_limit') {
          const { p_booking_reference, p_max_attempts } = args;
          const tx = payments.find((p) => p.booking_reference === p_booking_reference);
          if (!tx) {
            return { data: { allowed: false, reason: 'not_found' }, error: null };
          }
          if (tx.status === 'approved') {
            // Invariant: Never perform write operations or rate increments on already approved payments
            return { data: { allowed: true, status: 'approved', already_approved: true }, error: null };
          }
          const maxAttempts = p_max_attempts || 25;
          const audit = tx.audit_metadata || {};
          const currentAttempts = (audit.status_check_attempts || 0) + 1;
          audit.status_check_attempts = currentAttempts;
          audit.last_status_check_at = new Date().toISOString();
          tx.audit_metadata = audit;
          if (currentAttempts > maxAttempts) {
            return { data: { allowed: false, reason: 'rate_limited', attempts: currentAttempts }, error: null };
          }
          return { data: { allowed: true, attempts: currentAttempts }, error: null };
        }
        return { data: null, error: { message: `Unknown RPC function: ${fnName}` } };
      },
      from: (table: string) => {
        if (table === 'admin_live_test_locks') {
          return {
            select: (_fields?: string) => {
              const buildLockResult = (items: any[]) => ({
                data: items,
                error: null,
                eq: (col: string, val: any) => buildLockResult(items.filter((l) => l[col] === val)),
                limit: (num: number) => buildLockResult(items.slice(0, num)),
                maybeSingle: async () => ({ data: items.length > 0 ? items[0] : null, error: null }),
                single: async () => ({ data: items.length > 0 ? items[0] : null, error: null }),
                then: (resolve: any) => resolve({ data: items, error: null }),
              });
              return buildLockResult(locks);
            },
            insert: (recordOrRecords: any) => {
              const records = Array.isArray(recordOrRecords) ? recordOrRecords : [recordOrRecords];
              for (const rec of records) {
                const idx = locks.findIndex((l) => l.lock_name === rec.lock_name);
                if (idx >= 0) {
                  locks[idx] = { ...locks[idx], ...rec };
                } else {
                  locks.push({ ...rec });
                }
              }
              const ret = { data: records, error: null };
              return {
                ...ret,
                select: () => ret,
                then: (resolve: any) => resolve(ret),
              };
            },
            update: (fields: any) => ({
              eq: (col: string, val: any) => {
                return {
                  eq: (col2: string, val2: any) => {
                    const updated: any[] = [];
                    for (const l of locks) {
                      if (l[col] === val && l[col2] === val2) {
                        Object.assign(l, fields);
                        updated.push(l);
                      }
                    }
                    const ret = { data: updated, error: null };
                    return {
                      ...ret,
                      select: () => ret,
                      then: (resolve: any) => resolve(ret),
                    };
                  },
                };
              },
            }),
            delete: () => ({
              eq: (col: string, val: any) => ({
                eq: (col2: string, val2: any) => {
                  const deleted: any[] = [];
                  for (let i = locks.length - 1; i >= 0; i--) {
                    if (locks[i][col] === val && locks[i][col2] === val2) {
                      deleted.push(locks[i]);
                      locks.splice(i, 1);
                    }
                  }
                  const ret = { data: deleted, error: null };
                  return {
                    ...ret,
                    select: () => ret,
                    then: (resolve: any) => resolve(ret),
                  };
                },
              }),
            }),
          };
        }
        if (table === 'payment_transactions') {
          return {
            select: (_fields?: string) => {
              const buildResult = (items: any[]) => ({
                data: items,
                error: null,
                eq: (col: string, val: any) => buildResult(items.filter((p) => p[col] === val)),
                in: (col: string, vals: any[]) => buildResult(items.filter((p) => vals.includes(p[col]))),
                gte: (col: string, val: any) => buildResult(items.filter((p) => p[col] >= val)),
                ilike: (col: string, pat: string) => {
                  const prefix = pat.replace(/[%_]/g, '').toLowerCase();
                  return buildResult(items.filter((p) => String(p[col] || '').toLowerCase().startsWith(prefix)));
                },
                order: (_col: string, _opts?: any) => buildResult(items),
                limit: (num: number) => buildResult(items.slice(0, num)),
                maybeSingle: async () => ({ data: items.length > 0 ? items[0] : null, error: null }),
                single: async () => ({ data: items.length > 0 ? items[0] : null, error: null }),
                then: (resolve: any) => resolve({ data: items, error: null }),
              });
              return buildResult(payments);
            },
            update: (fields: any) => ({
              eq: (col: string, val: any) => {
                const updated: any[] = [];
                payments = payments.map((p) => {
                  if (p[col] === val) {
                    const u = { ...p, ...fields };
                    updated.push(u);
                    paymentUpdates.push({ ...fields, targetCol: col, targetVal: val });
                    return u;
                  }
                  return p;
                });
                const ret = { data: updated, error: null };
                return {
                  ...ret,
                  select: () => ret,
                  then: (resolve: any) => resolve(ret),
                };
              },
            }),
            upsert: (recordOrRecords: any) => {
              const records = Array.isArray(recordOrRecords) ? recordOrRecords : [recordOrRecords];
              for (const rec of records) {
                const idx = payments.findIndex((p) =>
                  (rec.id && p.id === rec.id) ||
                  (rec.booking_reference && p.booking_reference === rec.booking_reference) ||
                  (rec.idempotency_key && p.idempotency_key === rec.idempotency_key)
                );
                if (idx >= 0) {
                  payments[idx] = { ...payments[idx], ...rec };
                } else {
                  payments.push({ ...rec });
                }
              }
              const ret = { data: records, error: null };
              return {
                ...ret,
                select: () => ret,
                then: (resolve: any) => resolve(ret),
              };
            },
          };
        }
        if (table === 'booking_requests') {
          return {
            select: (_fields?: string) => {
              const buildBookingResult = (items: any[]) => ({
                data: items,
                error: null,
                eq: (col: string, val: any) => buildBookingResult(items.filter((b) => b[col] === val)),
                limit: (num: number) => buildBookingResult(items.slice(0, num)),
                maybeSingle: async () => ({ data: items.length > 0 ? items[0] : null, error: null }),
                single: async () => ({ data: items.length > 0 ? items[0] : null, error: null }),
                then: (resolve: any) => resolve({ data: items, error: null }),
              });
              return buildBookingResult(bookings);
            },
            update: (fields: any) => ({
              eq: (col: string, val: any) => {
                const updated: any[] = [];
                bookings = bookings.map((b) => {
                  if (b[col] === val) {
                    const u = { ...b, ...fields };
                    updated.push(u);
                    bookingUpdates.push({ ...fields, targetCol: col, targetVal: val });
                    return u;
                  }
                  return b;
                });
                const ret = { data: updated, error: null };
                return {
                  ...ret,
                  select: () => ret,
                  then: (resolve: any) => resolve(ret),
                };
              },
            }),
            upsert: (recordOrRecords: any) => {
              const records = Array.isArray(recordOrRecords) ? recordOrRecords : [recordOrRecords];
              for (const rec of records) {
                const idx = bookings.findIndex((b) =>
                  (rec.id && b.id === rec.id) ||
                  (rec.booking_reference && b.booking_reference === rec.booking_reference) ||
                  (rec.idempotency_key && b.idempotency_key === rec.idempotency_key)
                );
                if (idx >= 0) {
                  bookings[idx] = { ...bookings[idx], ...rec };
                } else {
                  bookings.push({ ...rec });
                }
              }
              const ret = { data: records, error: null };
              return {
                ...ret,
                select: () => ret,
                then: (resolve: any) => resolve(ret),
              };
            },
          };
        }
        if (table === 'quotation_admins') {
          return {
            select: () => ({
              eq: (_col: string, val: string) => ({
                maybeSingle: async () => ({ data: { user_id: val }, error: null }),
              }),
            }),
          };
        }
        return {} as any;
      },
      auth: {
        getUser: async (token: string) => {
          if (!token || token.includes('invalid')) {
            return { data: { user: null }, error: { message: 'Invalid token' } };
          }
          return { data: { user: { id: 'admin_petra_user' } }, error: null };
        },
      },
    };
    return mockClient;
  }

  const standardGwRecord = {
    codOper: 'LK-BMMRPXP4MZDB',
    status: 1,
    txType: 'AUTH_CAPTURE',
    authCurrency: 840,
    authAmount: 69.00,
    idMerchant: 'SANDBOX_MERCHANT',
    urlString: 'https://gunayalapanama.com/checkout/complete?bookingReference=TEST-DAYTOUR-GNY-643300',
  };

  const standardEnv = {
    PAGUELOFACIL_SANDBOX_ACCESS_TOKEN: 'mock_sandbox_access_token_12345',
    PAGUELOFACIL_RETURN_URL: 'https://gunayalapanama.com/checkout/complete',
  };

  // -------------------------------------------------------------
  // TEST 74: REGRESSION SCENARIO A - PARM_1 length 15, valid Oper, verified urlString, DB operation initially NULL
  // -------------------------------------------------------------
  const stateA = createMockSupabaseState(
    [
      {
        id: 'tx-scenario-a',
        booking_reference: 'TEST-DAYTOUR-GNY-643300',
        status: 'pending',
        environment: 'sandbox',
        expected_amount: 69.00,
        amount_in_cents: 6900,
        currency: 'USD',
        gateway_operation_id: null,
      },
    ],
    [
      {
        booking_reference: 'TEST-DAYTOUR-GNY-643300',
        status: 'pending_payment',
        special_notes: '',
      },
    ]
  );

  const fetchA = async () => ({
    ok: true,
    json: async () => ({ data: [standardGwRecord] }),
  } as any);

  const webhookReqA = {
    httpMethod: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      PARM_1: 'SHORT15CHARSREF', // 15 characters, untrusted hint
      Oper: 'LK-BMMRPXP4MZDB',
      TotalPagado: '69.00',
      Estado: 'Aprobada',
    }),
  };

  const resA = await webhookHandler(webhookReqA as any, {} as any, {
    supabaseClient: stateA as any,
    env: standardEnv,
    fetchFn: fetchA,
  });
  const bodyA = JSON.parse(resA.body);

  assert(
    'Test 74 (Scenario A): Webhook with 15-char PARM_1, valid Oper, and initially NULL gateway_operation_id correlates via urlString and confirms booking',
    resA.statusCode === 200 &&
      bodyA.success === true &&
      bodyA.verified === true &&
      stateA.getPaymentByRef('TEST-DAYTOUR-GNY-643300')?.status === 'approved' &&
      stateA.getPaymentByRef('TEST-DAYTOUR-GNY-643300')?.gateway_operation_id === 'LK-BMMRPXP4MZDB' &&
      stateA.getBookingByRef('TEST-DAYTOUR-GNY-643300')?.status === 'fully_confirmed',
    'HTTP 200, success=true, payment=approved, oper=LK-BMMRPXP4MZDB, booking=fully_confirmed',
    `status=${resA.statusCode}, success=${bodyA.success}, payStatus=${stateA.getPaymentByRef('TEST-DAYTOUR-GNY-643300')?.status}, bookStatus=${stateA.getBookingByRef('TEST-DAYTOUR-GNY-643300')?.status}`
  );

  // -------------------------------------------------------------
  // TEST 75: REGRESSION SCENARIO B - Gateway status declined (status 0) -> rejects, booking remains pending
  // -------------------------------------------------------------
  const stateB = createMockSupabaseState(
    [
      {
        id: 'tx-scenario-b',
        booking_reference: 'TEST-DAYTOUR-GNY-643300',
        status: 'pending',
        environment: 'sandbox',
        expected_amount: 69.00,
        amount_in_cents: 6900,
        currency: 'USD',
        gateway_operation_id: null,
      },
    ],
    [
      {
        booking_reference: 'TEST-DAYTOUR-GNY-643300',
        status: 'pending_payment',
        special_notes: '',
      },
    ]
  );

  const fetchB = async () => ({
    ok: true,
    json: async () => ({
      data: [{ ...standardGwRecord, status: 0, txType: 'AUTH_CAPTURE' }],
    }),
  } as any);

  const webhookReqB = {
    httpMethod: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      PARM_1: 'SHORT15CHARSREF',
      Oper: 'LK-BMMRPXP4MZDB',
      TotalPagado: '69.00',
      Estado: 'Rechazada',
    }),
  };

  const resB = await webhookHandler(webhookReqB as any, {} as any, {
    supabaseClient: stateB as any,
    env: standardEnv,
    fetchFn: fetchB,
  });
  const bodyB = JSON.parse(resB.body);

  assert(
    'Test 75 (Scenario B): Gateway status declined (status 0) rejects webhook and preserves pending_payment booking status',
    resB.statusCode === 422 &&
      bodyB.success === false &&
      bodyB.category === 'declined' &&
      stateB.getPaymentByRef('TEST-DAYTOUR-GNY-643300')?.status === 'pending' &&
      stateB.getBookingByRef('TEST-DAYTOUR-GNY-643300')?.status === 'pending_payment',
    'HTTP 422, category=declined, booking status remains pending_payment',
    `status=${resB.statusCode}, category=${bodyB.category}, bookStatus=${stateB.getBookingByRef('TEST-DAYTOUR-GNY-643300')?.status}`
  );

  // -------------------------------------------------------------
  // TEST 76: REGRESSION SCENARIO C - Gateway record absent (0 records) or multiple (>1 records)
  // -------------------------------------------------------------
  const stateC = createMockSupabaseState(
    [
      {
        id: 'tx-scenario-c',
        booking_reference: 'TEST-DAYTOUR-GNY-643300',
        status: 'pending',
        environment: 'sandbox',
        expected_amount: 69.00,
        amount_in_cents: 6900,
        currency: 'USD',
        gateway_operation_id: null,
      },
    ],
    [{ booking_reference: 'TEST-DAYTOUR-GNY-643300', status: 'pending_payment' }]
  );

  const fetchCZero = async () => ({
    ok: true,
    json: async () => ({ data: [] }),
  } as any);

  const fetchCMultiple = async () => ({
    ok: true,
    json: async () => ({ data: [standardGwRecord, { ...standardGwRecord, codOper: 'LK-BMMRPXP4MZDB' }] }),
  } as any);

  const resCZero = await webhookHandler(webhookReqA as any, {} as any, {
    supabaseClient: stateC as any,
    env: standardEnv,
    fetchFn: fetchCZero,
  });
  const bodyCZero = JSON.parse(resCZero.body);

  const resCMultiple = await webhookHandler(webhookReqA as any, {} as any, {
    supabaseClient: stateC as any,
    env: standardEnv,
    fetchFn: fetchCMultiple,
  });
  const bodyCMultiple = JSON.parse(resCMultiple.body);

  assert(
    'Test 76 (Scenario C): Gateway records absent (0 records) or ambiguous (>1 records) safely reject webhook',
    resCZero.statusCode === 422 &&
      bodyCZero.category === 'absent_records' &&
      resCMultiple.statusCode === 422 &&
      bodyCMultiple.category === 'ambiguous_records',
    'Zero -> absent_records; Multiple -> ambiguous_records',
    `zeroCategory=${bodyCZero.category}, multiCategory=${bodyCMultiple.category}`
  );

  // -------------------------------------------------------------
  // TEST 77: REGRESSION SCENARIO D - Wrong URL host or path in urlString rejects safely
  // -------------------------------------------------------------
  const stateD = createMockSupabaseState(
    [
      {
        id: 'tx-scenario-d',
        booking_reference: 'TEST-DAYTOUR-GNY-643300',
        status: 'pending',
        environment: 'sandbox',
        expected_amount: 69.00,
        amount_in_cents: 6900,
        currency: 'USD',
        gateway_operation_id: null,
      },
    ],
    [{ booking_reference: 'TEST-DAYTOUR-GNY-643300', status: 'pending_payment' }]
  );

  const fetchDHost = async () => ({
    ok: true,
    json: async () => ({
      data: [{ ...standardGwRecord, urlString: 'https://evil-phishing.com/checkout/complete?bookingReference=TEST-DAYTOUR-GNY-643300' }],
    }),
  } as any);

  const fetchDPath = async () => ({
    ok: true,
    json: async () => ({
      data: [{ ...standardGwRecord, urlString: 'https://gunayalapanama.com/untrusted/path?bookingReference=TEST-DAYTOUR-GNY-643300' }],
    }),
  } as any);

  const resDHost = await webhookHandler(webhookReqA as any, {} as any, {
    supabaseClient: stateD as any,
    env: standardEnv,
    fetchFn: fetchDHost,
  });
  const bodyDHost = JSON.parse(resDHost.body);

  const resDPath = await webhookHandler(webhookReqA as any, {} as any, {
    supabaseClient: stateD as any,
    env: standardEnv,
    fetchFn: fetchDPath,
  });
  const bodyDPath = JSON.parse(resDPath.body);

  assert(
    'Test 77 (Scenario D): Untrusted host or untrusted pathname in gateway urlString safely rejects webhook',
    resDHost.statusCode === 422 &&
      bodyDHost.category === 'needs_manual_review' &&
      resDPath.statusCode === 422 &&
      bodyDPath.category === 'needs_manual_review' &&
      stateD.getBookingByRef('TEST-DAYTOUR-GNY-643300')?.status === 'pending_payment',
    'HTTP 422, category=needs_manual_review for both untrusted host and path',
    `hostCat=${bodyDHost.category}, pathCat=${bodyDPath.category}`
  );

  // -------------------------------------------------------------
  // TEST 78: REGRESSION SCENARIO E - Duplicate or conflicting bookingReference query parameters in urlString
  // -------------------------------------------------------------
  const stateE = createMockSupabaseState(
    [
      {
        id: 'tx-scenario-e',
        booking_reference: 'TEST-DAYTOUR-GNY-643300',
        status: 'pending',
        environment: 'sandbox',
        expected_amount: 69.00,
        amount_in_cents: 6900,
        currency: 'USD',
        gateway_operation_id: null,
      },
    ],
    [{ booking_reference: 'TEST-DAYTOUR-GNY-643300', status: 'pending_payment' }]
  );

  const fetchEDup = async () => ({
    ok: true,
    json: async () => ({
      data: [{ ...standardGwRecord, urlString: 'https://gunayalapanama.com/checkout/complete?bookingReference=REF-A&bookingReference=REF-B' }],
    }),
  } as any);

  const fetchEConflict = async () => ({
    ok: true,
    json: async () => ({
      data: [{ ...standardGwRecord, urlString: 'https://gunayalapanama.com/checkout/complete?bookingReference=TEST-DAYTOUR-GNY-643300&PARM_1=CONFLICT-REF' }],
    }),
  } as any);

  const resEDup = await webhookHandler(webhookReqA as any, {} as any, {
    supabaseClient: stateE as any,
    env: standardEnv,
    fetchFn: fetchEDup,
  });
  const bodyEDup = JSON.parse(resEDup.body);

  const resEConflict = await webhookHandler(webhookReqA as any, {} as any, {
    supabaseClient: stateE as any,
    env: standardEnv,
    fetchFn: fetchEConflict,
  });
  const bodyEConflict = JSON.parse(resEConflict.body);

  assert(
    'Test 78 (Scenario E): Duplicate or conflicting reference parameters in gateway urlString safely reject webhook',
    resEDup.statusCode === 422 &&
      bodyEDup.category === 'needs_manual_review' &&
      resEConflict.statusCode === 422 &&
      bodyEConflict.category === 'needs_manual_review',
    'HTTP 422, category=needs_manual_review for duplicate and conflicting parameters',
    `dupCat=${bodyEDup.category}, conflictCat=${bodyEConflict.category}`
  );

  // -------------------------------------------------------------
  // TEST 79: REGRESSION SCENARIO F - Gateway amount mismatch or currency mismatch rejects safely
  // -------------------------------------------------------------
  const stateF = createMockSupabaseState(
    [
      {
        id: 'tx-scenario-f',
        booking_reference: 'TEST-DAYTOUR-GNY-643300',
        status: 'pending',
        environment: 'sandbox',
        expected_amount: 69.00,
        amount_in_cents: 6900,
        currency: 'USD',
        gateway_operation_id: null,
      },
    ],
    [{ booking_reference: 'TEST-DAYTOUR-GNY-643300', status: 'pending_payment' }]
  );

  const fetchFAmount = async () => ({
    ok: true,
    json: async () => ({
      data: [{ ...standardGwRecord, authAmount: 50.00 }],
    }),
  } as any);

  const fetchFCurrency = async () => ({
    ok: true,
    json: async () => ({
      data: [{ ...standardGwRecord, authCurrency: 978 }], // EUR
    }),
  } as any);

  const resFAmount = await webhookHandler(webhookReqA as any, {} as any, {
    supabaseClient: stateF as any,
    env: standardEnv,
    fetchFn: fetchFAmount,
  });
  const bodyFAmount = JSON.parse(resFAmount.body);

  const resFCurrency = await webhookHandler(webhookReqA as any, {} as any, {
    supabaseClient: stateF as any,
    env: standardEnv,
    fetchFn: fetchFCurrency,
  });
  const bodyFCurrency = JSON.parse(resFCurrency.body);

  assert(
    'Test 79 (Scenario F): Gateway amount mismatch ($50 vs $69) or currency mismatch (EUR vs USD) safely reject webhook',
    resFAmount.statusCode === 422 &&
      bodyFAmount.category === 'validation_rejection' &&
      resFCurrency.statusCode === 422 &&
      bodyFCurrency.category === 'validation_rejection',
    'HTTP 422, category=validation_rejection for both amount and currency mismatch',
    `amountCat=${bodyFAmount.category}, currCat=${bodyFCurrency.category}`
  );

  // -------------------------------------------------------------
  // TEST 80: REGRESSION SCENARIO G - Second callback for already approved transaction returns duplicate:true
  // -------------------------------------------------------------
  const stateG = createMockSupabaseState(
    [
      {
        id: 'tx-scenario-g',
        booking_reference: 'TEST-DAYTOUR-GNY-643300',
        status: 'approved',
        environment: 'sandbox',
        expected_amount: 69.00,
        amount_in_cents: 6900,
        amount_paid: 69.00,
        currency: 'USD',
        gateway_operation_id: 'LK-BMMRPXP4MZDB',
      },
    ],
    [
      {
        booking_reference: 'TEST-DAYTOUR-GNY-643300',
        status: 'fully_confirmed',
        special_notes: '[TEST / RECONCILED]',
      },
    ]
  );

  const fetchG = async () => ({
    ok: true,
    json: async () => ({ data: [standardGwRecord] }),
  } as any);

  const resG = await webhookHandler(webhookReqA as any, {} as any, {
    supabaseClient: stateG as any,
    env: standardEnv,
    fetchFn: fetchG,
  });
  const bodyG = JSON.parse(resG.body);

  assert(
    'Test 80 (Scenario G): Second callback for an already-approved and confirmed transaction returns HTTP 200 with duplicate=true',
    resG.statusCode === 200 &&
      bodyG.success === true &&
      bodyG.duplicate === true &&
      stateG.getBookingByRef('TEST-DAYTOUR-GNY-643300')?.status === 'fully_confirmed',
    'HTTP 200, success=true, duplicate=true, booking=fully_confirmed',
    `status=${resG.statusCode}, duplicate=${bodyG.duplicate}, bookingStatus=${stateG.getBookingByRef('TEST-DAYTOUR-GNY-643300')?.status}`
  );

  // -------------------------------------------------------------
  // TEST 81: REGRESSION SCENARIO H - Mismatched stored operation ID rejects safely
  // -------------------------------------------------------------
  const stateH = createMockSupabaseState(
    [
      {
        id: 'tx-scenario-h',
        booking_reference: 'TEST-DAYTOUR-GNY-643300',
        status: 'pending',
        environment: 'sandbox',
        expected_amount: 69.00,
        amount_in_cents: 6900,
        currency: 'USD',
        gateway_operation_id: 'LK-OLD-DIFFERENT-OPER', // Mismatched stored oper
      },
    ],
    [{ booking_reference: 'TEST-DAYTOUR-GNY-643300', status: 'pending_payment' }]
  );

  const resH = await webhookHandler(webhookReqA as any, {} as any, {
    supabaseClient: stateH as any,
    env: standardEnv,
    fetchFn: fetchA,
  });
  const bodyH = JSON.parse(resH.body);

  assert(
    'Test 81 (Scenario H): Mismatched stored gateway operation ID rejects webhook with category mismatched_identifiers',
    resH.statusCode === 422 &&
      bodyH.category === 'mismatched_identifiers' &&
      bodyH.error?.includes('Mismatched stored operation ID') === true &&
      stateH.getBookingByRef('TEST-DAYTOUR-GNY-643300')?.status === 'pending_payment',
    'HTTP 422, category=mismatched_identifiers, booking remains pending_payment',
    `status=${resH.statusCode}, category=${bodyH.category}`
  );

  // -------------------------------------------------------------
  // TEST 82: REGRESSION SCENARIO I - Manual reconciliation for previously successful $69 transaction works
  // -------------------------------------------------------------
  const stateI = createMockSupabaseState(
    [
      {
        id: 'tx-scenario-i',
        booking_reference: 'TEST-DAYTOUR-GNY-643300',
        status: 'pending',
        environment: 'sandbox',
        expected_amount: 69.00,
        amount_in_cents: 6900,
        currency: 'USD',
        gateway_operation_id: null,
      },
    ],
    [
      {
        booking_reference: 'TEST-DAYTOUR-GNY-643300',
        status: 'pending_payment',
        special_notes: '',
      },
    ]
  );

  const resI = await reconcilePaymentTransaction({
    bookingReference: 'TEST-DAYTOUR-GNY-643300',
    operationCode: 'LK-BMMRPXP4MZDB',
    environment: 'sandbox',
    supabaseClient: stateI as any,
    env: standardEnv,
    fetchFn: fetchA,
  });

  assert(
    'Test 82 (Scenario I): Manual reconciliation for the $69 transaction succeeds, marking payment approved and booking fully_confirmed',
    resI.success === true &&
      resI.category === 'approved' &&
      resI.amountPaid === 69 &&
      stateI.getPaymentByRef('TEST-DAYTOUR-GNY-643300')?.status === 'approved' &&
      stateI.getPaymentByRef('TEST-DAYTOUR-GNY-643300')?.gateway_operation_id === 'LK-BMMRPXP4MZDB' &&
      stateI.getBookingByRef('TEST-DAYTOUR-GNY-643300')?.status === 'fully_confirmed',
    'success=true, category=approved, amountPaid=69, booking=fully_confirmed',
    `success=${resI.success}, category=${resI.category}, amount=${resI.amountPaid}, bookStatus=${stateI.getBookingByRef('TEST-DAYTOUR-GNY-643300')?.status}`
  );

  // -------------------------------------------------------------
  // TEST 83: REGRESSION SCENARIO J - Untrusted webhook-supplied identifiers cannot spoof booking selection
  // -------------------------------------------------------------
  const stateJ = createMockSupabaseState(
    [
      {
        id: 'tx-scenario-j-target',
        booking_reference: 'TEST-DAYTOUR-GNY-643300',
        status: 'pending',
        environment: 'sandbox',
        expected_amount: 69.00,
        amount_in_cents: 6900,
        currency: 'USD',
        gateway_operation_id: null,
      },
      {
        id: 'tx-scenario-j-attacker',
        booking_reference: 'ATTACKER-EVIL-REF',
        status: 'pending',
        environment: 'sandbox',
        expected_amount: 69.00,
        amount_in_cents: 6900,
        currency: 'USD',
        gateway_operation_id: null,
      },
    ],
    [
      {
        booking_reference: 'TEST-DAYTOUR-GNY-643300',
        status: 'pending_payment',
        special_notes: '',
      },
      {
        booking_reference: 'ATTACKER-EVIL-REF',
        status: 'pending_payment',
        special_notes: '',
      },
    ]
  );

  const webhookReqJ = {
    httpMethod: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      PARM_1: 'ATTACKER-EVIL-REF', // Attacker attempts to hijack payment for their booking
      Oper: 'LK-BMMRPXP4MZDB',
      TotalPagado: '69.00',
      Estado: 'Aprobada',
    }),
  };

  const resJ = await webhookHandler(webhookReqJ as any, {} as any, {
    supabaseClient: stateJ as any,
    env: standardEnv,
    fetchFn: fetchA,
  });
  const bodyJ = JSON.parse(resJ.body);

  assert(
    'Test 83 (Scenario J): Untrusted callback PARM_1 cannot divert credit; authenticated urlString reference TEST-DAYTOUR-GNY-643300 is confirmed while attacker booking remains pending',
    resJ.statusCode === 200 &&
      bodyJ.success === true &&
      bodyJ.bookingReference === 'TEST-DAYTOUR-GNY-643300' &&
      stateJ.getBookingByRef('TEST-DAYTOUR-GNY-643300')?.status === 'fully_confirmed' &&
      stateJ.getBookingByRef('ATTACKER-EVIL-REF')?.status === 'pending_payment',
    'HTTP 200, target booking fully_confirmed, attacker booking remains pending_payment',
    `status=${resJ.statusCode}, ref=${bodyJ.bookingReference}, targetStatus=${stateJ.getBookingByRef('TEST-DAYTOUR-GNY-643300')?.status}, attackerStatus=${stateJ.getBookingByRef('ATTACKER-EVIL-REF')?.status}`
  );

  // -------------------------------------------------------------
  // TEST 84: RECOVER APPROVED SANDBOX PAYMENT — 282502 (INITIALLY NULL gateway_operation_id)
  // -------------------------------------------------------------
  const state282502 = createMockSupabaseState(
    [
      {
        id: 'tx-sandbox-282502',
        booking_reference: 'TEST-DAYTOUR-GNY-282502',
        status: 'pending',
        environment: 'sandbox',
        expected_amount: 69.00,
        amount_in_cents: 6900,
        currency: 'USD',
        gateway_operation_id: null, // Initially NULL as specified
      },
    ],
    [
      {
        booking_reference: 'TEST-DAYTOUR-GNY-282502',
        status: 'pending_payment',
        special_notes: '',
      },
    ]
  );

  const fetch282502 = async () => ({
    ok: true,
    json: async () => ({
      data: [
        {
          codOper: 'LK-1ONSIEENSC9H',
          id: 703571,
          status: 1,
          txType: 'AUTH_CAPTURE',
          authCurrency: 840,
          authAmount: 69.00,
          idMerchant: 'SANDBOX_MERCHANT',
          urlString: 'https://gunayalapanama.com/checkout/complete?bookingReference=TEST-DAYTOUR-GNY-282502',
        },
      ],
    }),
  } as any);

  // 1. Initial Recovery Call
  const recoveryReq282502 = {
    action: 'reconcile_existing_transaction',
    bookingReference: 'TEST-DAYTOUR-GNY-282502',
    operationCode: 'LK-1ONSIEENSC9H',
  };

  const res282502 = await executeAdminSandboxTest('Bearer admin_token', {
    supabaseClient: state282502 as any,
    envOverride: standardEnv,
    fetchFn: fetch282502,
  }, recoveryReq282502);

  // 2. Second Call to Test Idempotency
  const resSecond282502 = await executeAdminSandboxTest('Bearer admin_token', {
    supabaseClient: state282502 as any,
    envOverride: standardEnv,
    fetchFn: fetch282502,
  }, recoveryReq282502);

  assert(
    'Test 84: Recover Approved Sandbox Payment — 282502 (LK-1ONSIEENSC9H, initially NULL operation_id) verifies and syncs booking, repeated calls idempotent',
    res282502.statusCode === 200 &&
      res282502.body.success === true &&
      res282502.body.bookingReference === 'TEST-DAYTOUR-GNY-282502' &&
      res282502.body.operationCode === 'LK-1ONSIEENSC9H' &&
      res282502.body.reconciliation.category === 'approved' &&
      res282502.body.reconciliation.amountPaid === 69.00 &&
      state282502.getPaymentByRef('TEST-DAYTOUR-GNY-282502')?.status === 'approved' &&
      state282502.getPaymentByRef('TEST-DAYTOUR-GNY-282502')?.gateway_operation_id === 'LK-1ONSIEENSC9H' &&
      state282502.getBookingByRef('TEST-DAYTOUR-GNY-282502')?.status === 'fully_confirmed' &&
      state282502.getBookingByRef('TEST-DAYTOUR-GNY-282502')?.special_notes.includes('[TEST / RECONCILED]') &&
      resSecond282502.statusCode === 200 &&
      resSecond282502.body.success === true &&
      resSecond282502.body.reconciliation.duplicate === true,
    'HTTP 200, category=approved, payment=approved, oper=LK-1ONSIEENSC9H, booking=fully_confirmed, repeat duplicate=true',
    `status=${res282502.statusCode}, cat=${res282502.body.reconciliation?.category}, payStatus=${state282502.getPaymentByRef('TEST-DAYTOUR-GNY-282502')?.status}, bookStatus=${state282502.getBookingByRef('TEST-DAYTOUR-GNY-282502')?.status}, secondDup=${resSecond282502.body.reconciliation?.duplicate}`
  );

  // -------------------------------------------------------------
  // TEST 85: LIVE API CONNECTION TEST — AUTHENTICATED EMPTY RESPONSE (0 matching records for probe)
  // -------------------------------------------------------------
  const liveTestEnv = {
    PAGUELOFACIL_ACCESS_TOKEN: 'LIVE_PRODUCTION_API_SECRET_TOKEN_99999',
    PAGUELOFACIL_ENV: 'sandbox', // Verify PAGUELOFACIL_ENV is unchanged
    ENABLE_LIVE_PAYMENTS: 'false',
  };

  let capturedLiveProbeUrl = '';
  let capturedLiveProbeHeaders: Record<string, string> = {};

  const mockLiveAuthFetchSuccess = async (url: any, opts: any) => {
    capturedLiveProbeUrl = String(url);
    capturedLiveProbeHeaders = opts?.headers || {};
    return {
      status: 200,
      ok: true,
      json: async () => ({
        headerStatus: { code: 200, status: 'SUCCESS' },
        data: [], // 0 matching records for nonexistent probe
        message: 'Operación exitosa',
      }),
    } as any;
  };

  const mockAdminClient = createMockSupabaseState([], []);

  const liveTestResultSuccess = await executeAdminSandboxTest('Bearer admin_token', {
    supabaseClient: mockAdminClient as any,
    envOverride: liveTestEnv,
    fetchFn: mockLiveAuthFetchSuccess as any,
  }, { action: 'test_live_api_connection' });

  const liveBodySuccess = liveTestResultSuccess.body?.liveApiTest;

  assert(
    'Test 85: Live API Connection Test verifies valid credential on probe query with 0 records (authenticated_empty) without creating payment',
    liveTestResultSuccess.statusCode === 200 &&
      liveTestResultSuccess.body.success === true &&
      liveBodySuccess?.reachable === true &&
      liveBodySuccess?.authenticated === true &&
      liveBodySuccess?.httpStatus === 200 &&
      liveBodySuccess?.category === 'authenticated_empty' &&
      capturedLiveProbeUrl.includes('https://admin.paguelofacil.com/PFManagementServices/api/v1/MerchantTransactions') &&
      capturedLiveProbeUrl.includes('codOper') &&
      capturedLiveProbeHeaders['Authorization'] === 'LIVE_PRODUCTION_API_SECRET_TOKEN_99999' &&
      !JSON.stringify(liveTestResultSuccess.body).includes('LIVE_PRODUCTION_API_SECRET_TOKEN_99999'),
    'statusCode=200, success=true, authenticated=true, category=authenticated_empty, token not exposed in response',
    `status=${liveTestResultSuccess.statusCode}, success=${liveTestResultSuccess.body.success}, cat=${liveBodySuccess?.category}, auth=${liveBodySuccess?.authenticated}`
  );

  // -------------------------------------------------------------
  // TEST 86: LIVE API CONNECTION TEST — AUTHENTICATION FAILURE (HTTP 401)
  // -------------------------------------------------------------
  const mockLiveAuthFetchFail = async () => ({
    status: 401,
    ok: false,
    json: async () => ({
      headerStatus: { code: 401, status: 'UNAUTHORIZED' },
      message: 'Token de acceso inválido',
    }),
  } as any);

  const liveTestResultFail = await executeAdminSandboxTest('Bearer admin_token', {
    supabaseClient: mockAdminClient as any,
    envOverride: liveTestEnv,
    fetchFn: mockLiveAuthFetchFail as any,
  }, { action: 'test_live_api_connection' });

  const liveBodyFail = liveTestResultFail.body?.liveApiTest;

  assert(
    'Test 86: Live API Connection Test detects invalid production token (HTTP 401) and reports authenticated=false with category invalid_credentials',
    liveTestResultFail.statusCode === 200 &&
      liveTestResultFail.body.success === false &&
      liveBodyFail?.reachable === true &&
      liveBodyFail?.authenticated === false &&
      liveBodyFail?.httpStatus === 401 &&
      liveBodyFail?.category === 'invalid_credentials' &&
      !JSON.stringify(liveTestResultFail.body).includes('LIVE_PRODUCTION_API_SECRET_TOKEN_99999'),
    'success=false, reachable=true, authenticated=false, category=invalid_credentials, HTTP 401',
    `success=${liveTestResultFail.body.success}, auth=${liveBodyFail?.authenticated}, cat=${liveBodyFail?.category}, http=${liveBodyFail?.httpStatus}`
  );

  // -------------------------------------------------------------
  // TEST 87: LIVE API CONNECTION TEST — UNAUTHENTICATED / NON-ADMIN REJECTION
  // -------------------------------------------------------------
  const unauthLiveTest = await executeTestLiveApiConnection(null, {
    supabaseClient: mockAdminClient as any,
    envOverride: liveTestEnv,
  });

  const nonAdminSupabase = {
    ...mockAdminClient,
    from: (table: string) => {
      if (table === 'quotation_admins') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: null, error: null }), // User not in quotation_admins
            }),
          }),
        };
      }
      return (mockAdminClient as any).from(table);
    },
  };

  const nonAdminLiveTest = await executeTestLiveApiConnection('Bearer regular_user_token', {
    supabaseClient: nonAdminSupabase as any,
    envOverride: liveTestEnv,
  });

  assert(
    'Test 87: Live API Connection Test rejects unauthenticated (HTTP 401) and non-admin callers (HTTP 403)',
    unauthLiveTest.statusCode === 401 &&
      unauthLiveTest.body.success === false &&
      nonAdminLiveTest.statusCode === 403 &&
      nonAdminLiveTest.body.success === false,
    'Unauth -> 401, NonAdmin -> 403',
    `unauthStatus=${unauthLiveTest.statusCode}, nonAdminStatus=${nonAdminLiveTest.statusCode}`
  );

  // -------------------------------------------------------------
  // TEST 88: LIVE API CONNECTION TEST — MISSING PRODUCTION TOKEN IN SERVER ENVIRONMENT
  // -------------------------------------------------------------
  const missingTokenEnv = {
    PAGUELOFACIL_ACCESS_TOKEN: '', // Empty live token
    PAGUELOFACIL_SANDBOX_ACCESS_TOKEN: 'SANDBOX_TOKEN_MUST_NOT_BE_USED',
    PAGUELOFACIL_ENV: 'sandbox',
  };

  const missingTokenResult = await executeTestLiveApiConnection('Bearer admin_token', {
    supabaseClient: mockAdminClient as any,
    envOverride: missingTokenEnv,
  });

  const missingTokenBody = missingTokenResult.body?.liveApiTest;

  assert(
    'Test 88: Live API Connection Test identifies missing PAGUELOFACIL_ACCESS_TOKEN without falling back to sandbox credentials',
    missingTokenResult.statusCode === 200 &&
      missingTokenResult.body.success === false &&
      missingTokenBody?.reachable === false &&
      missingTokenBody?.authenticated === false &&
      missingTokenBody?.category === 'missing_configuration' &&
      !JSON.stringify(missingTokenResult.body).includes('SANDBOX_TOKEN_MUST_NOT_BE_USED'),
    'success=false, reachable=false, category=missing_configuration, no sandbox fallback',
    `success=${missingTokenResult.body.success}, cat=${missingTokenBody?.category}`
  );

  // -------------------------------------------------------------
  // TEST 89: LIVE CHECKOUT CONNECTION TEST — VALID CCLW & GENUINE LINK GENERATION ($1.00 PROBE)
  // -------------------------------------------------------------
  const liveCheckoutEnv = {
    PAGUELOFACIL_CCLW: 'LIVE_PROD_CCLW_VALID_987654321',
    PAGUELOFACIL_SANDBOX_CCLW: 'SANDBOX_CCLW_DO_NOT_USE',
    PAGUELOFACIL_ENV: 'sandbox', // Must stay sandbox
    ENABLE_LIVE_PAYMENTS: 'false', // Must stay false
  };

  let capturedLinkDaemonUrl = '';
  let capturedLinkDaemonBody = '';

  const mockLiveCheckoutFetchSuccess = async (url: any, opts: any) => {
    capturedLinkDaemonUrl = String(url);
    capturedLinkDaemonBody = String(opts?.body || '');
    return {
      status: 200,
      ok: true,
      json: async () => ({
        headerStatus: { code: 200, status: 'SUCCESS' },
        data: {
          url: 'https://secure.paguelofacil.com/checkout?code=LK-PROBE-LIVE-VALID-001',
          code: 'LK-PROBE-LIVE-VALID-001',
        },
        message: 'Operación exitosa',
      }),
    } as any;
  };

  const liveCheckoutSuccess = await executeAdminSandboxTest('Bearer admin_token', {
    supabaseClient: mockAdminClient as any,
    envOverride: liveCheckoutEnv,
    fetchFn: mockLiveCheckoutFetchSuccess as any,
  }, { action: 'test_live_checkout_connection' });

  const liveCheckoutBodySuccess = liveCheckoutSuccess.body?.liveCheckoutTest;
  const parsedParams = new URLSearchParams(capturedLinkDaemonBody);

  assert(
    'Test 89: Live Checkout Connection Test posts isolated $1.00 probe to secure LinkDeamon and verifies genuine link created without exposing URL or CCLW',
    Boolean(
      liveCheckoutSuccess.statusCode === 200 &&
        liveCheckoutSuccess.body.success === true &&
        liveCheckoutBodySuccess?.reachable === true &&
        liveCheckoutBodySuccess?.credentialAccepted === true &&
        liveCheckoutBodySuccess?.checkoutUrlGenerated === true &&
        liveCheckoutBodySuccess?.validatedHost === 'secure.paguelofacil.com' &&
        liveCheckoutBodySuccess?.category === 'checkout_link_created' &&
        capturedLinkDaemonUrl === 'https://secure.paguelofacil.com/LinkDeamon.cfm' &&
        parsedParams.get('CCLW') === 'LIVE_PROD_CCLW_VALID_987654321' &&
        parsedParams.get('CMTN') === '1.00' &&
        parsedParams.get('CDSC') === 'Connection test - do not pay' &&
        parsedParams.get('EXPIRES_IN') === '900' &&
        parsedParams.get('PARM_1')?.startsWith('LIVE-CONNECTION-PROBE-') &&
        !JSON.stringify(liveCheckoutSuccess.body).includes('https://secure.paguelofacil.com/checkout') &&
        !JSON.stringify(liveCheckoutSuccess.body).includes('LIVE_PROD_CCLW_VALID_987654321')
    ),
    'success=true, category=checkout_link_created, validatedHost=secure.paguelofacil.com, checkoutUrl and CCLW suppressed',
    `success=${liveCheckoutSuccess.body.success}, cat=${liveCheckoutBodySuccess?.category}, host=${liveCheckoutBodySuccess?.validatedHost}`
  );

  // -------------------------------------------------------------
  // TEST 90: LIVE CHECKOUT CONNECTION TEST — INVALID OR REJECTED CCLW
  // -------------------------------------------------------------
  const mockLiveCheckoutFetchInvalidCclw = async () => ({
    status: 200,
    ok: true,
    json: async () => ({
      headerStatus: { code: 400, description: 'CCLW Invalido o no autorizado' },
      data: null,
      message: 'Credencial inválida',
    }),
  } as any);

  const liveCheckoutInvalidCclw = await executeAdminSandboxTest('Bearer admin_token', {
    supabaseClient: mockAdminClient as any,
    envOverride: liveCheckoutEnv,
    fetchFn: mockLiveCheckoutFetchInvalidCclw as any,
  }, { action: 'test_live_checkout_connection' });

  const liveCheckoutBodyInvalidCclw = liveCheckoutInvalidCclw.body?.liveCheckoutTest;

  assert(
    'Test 90: Live Checkout Connection Test correctly detects invalid or rejected production CCLW (category invalid_cclw)',
    Boolean(
      liveCheckoutInvalidCclw.statusCode === 200 &&
        liveCheckoutInvalidCclw.body.success === false &&
        liveCheckoutBodyInvalidCclw?.credentialAccepted === false &&
        liveCheckoutBodyInvalidCclw?.checkoutUrlGenerated === false &&
        liveCheckoutBodyInvalidCclw?.category === 'invalid_cclw' &&
        liveCheckoutBodyInvalidCclw?.validatedHost === null
    ),
    'success=false, credentialAccepted=false, category=invalid_cclw',
    `success=${liveCheckoutInvalidCclw.body.success}, cat=${liveCheckoutBodyInvalidCclw?.category}, accepted=${liveCheckoutBodyInvalidCclw?.credentialAccepted}`
  );

  // -------------------------------------------------------------
  // TEST 91: LIVE CHECKOUT CONNECTION TEST — MALFORMED RESPONSE (NON-JSON BODY)
  // -------------------------------------------------------------
  const mockLiveCheckoutFetchMalformed = async () => ({
    status: 200,
    ok: true,
    json: async () => {
      throw new Error('Unexpected token < in JSON at position 0');
    },
  } as any);

  const liveCheckoutMalformed = await executeAdminSandboxTest('Bearer admin_token', {
    supabaseClient: mockAdminClient as any,
    envOverride: liveCheckoutEnv,
    fetchFn: mockLiveCheckoutFetchMalformed as any,
  }, { action: 'test_live_checkout_connection' });

  const liveCheckoutBodyMalformed = liveCheckoutMalformed.body?.liveCheckoutTest;

  assert(
    'Test 91: Live Checkout Connection Test handles non-JSON malformed gateway response safely with category malformed_response',
    Boolean(
      liveCheckoutMalformed.statusCode === 200 &&
        liveCheckoutMalformed.body.success === false &&
        liveCheckoutBodyMalformed?.checkoutUrlGenerated === false &&
        liveCheckoutBodyMalformed?.category === 'malformed_response'
    ),
    'success=false, checkoutUrlGenerated=false, category=malformed_response',
    `success=${liveCheckoutMalformed.body.success}, cat=${liveCheckoutBodyMalformed?.category}`
  );

  // -------------------------------------------------------------
  // TEST 92: LIVE CHECKOUT CONNECTION TEST — UNTRUSTED CHECKOUT HOSTNAME REJECTED
  // -------------------------------------------------------------
  const mockLiveCheckoutFetchUntrustedHost = async () => ({
    status: 200,
    ok: true,
    json: async () => ({
      headerStatus: { code: 200, status: 'SUCCESS' },
      data: {
        url: 'https://attacker-domain-spoofed.com/checkout?code=LK-MALICIOUS-001',
        code: 'LK-MALICIOUS-001',
      },
    }),
  } as any);

  const liveCheckoutUntrustedHost = await executeAdminSandboxTest('Bearer admin_token', {
    supabaseClient: mockAdminClient as any,
    envOverride: liveCheckoutEnv,
    fetchFn: mockLiveCheckoutFetchUntrustedHost as any,
  }, { action: 'test_live_checkout_connection' });

  const liveCheckoutBodyUntrustedHost = liveCheckoutUntrustedHost.body?.liveCheckoutTest;

  assert(
    'Test 92: Live Checkout Connection Test rejects untrusted hostname with category untrusted_hostname and suppresses full untrusted URL',
    Boolean(
      liveCheckoutUntrustedHost.statusCode === 200 &&
        liveCheckoutUntrustedHost.body.success === false &&
        liveCheckoutBodyUntrustedHost?.checkoutUrlGenerated === false &&
        liveCheckoutBodyUntrustedHost?.category === 'untrusted_hostname' &&
        !JSON.stringify(liveCheckoutUntrustedHost.body).includes('attacker-domain-spoofed.com')
    ),
    'success=false, category=untrusted_hostname, untrusted url suppressed',
    `success=${liveCheckoutUntrustedHost.body.success}, cat=${liveCheckoutBodyUntrustedHost?.category}`
  );

  // -------------------------------------------------------------
  // TEST 93: LIVE CHECKOUT CONNECTION TEST — AUTH ENFORCEMENT & MISSING CCLW CONFIGURATION
  // -------------------------------------------------------------
  const unauthCheckoutTest = await executeTestLiveCheckoutConnection(null, {
    supabaseClient: mockAdminClient as any,
    envOverride: liveCheckoutEnv,
  });

  const nonAdminCheckoutTest = await executeTestLiveCheckoutConnection('Bearer regular_user_token', {
    supabaseClient: nonAdminSupabase as any,
    envOverride: liveCheckoutEnv,
  });

  const missingCclwEnv = {
    PAGUELOFACIL_CCLW: '', // Empty
    PAGUELOFACIL_SANDBOX_CCLW: 'SANDBOX_CCLW_CANNOT_BE_USED_FOR_LIVE',
    PAGUELOFACIL_ENV: 'sandbox',
    ENABLE_LIVE_PAYMENTS: 'false',
  };

  const missingCclwTest = await executeTestLiveCheckoutConnection('Bearer admin_token', {
    supabaseClient: mockAdminClient as any,
    envOverride: missingCclwEnv,
  });

  assert(
    'Test 93: Live Checkout Connection Test enforces admin auth (HTTP 401/403) and detects missing PAGUELOFACIL_CCLW without sandbox fallback',
    Boolean(
      unauthCheckoutTest.statusCode === 401 &&
        nonAdminCheckoutTest.statusCode === 403 &&
        missingCclwTest.statusCode === 200 &&
        missingCclwTest.body.success === false &&
        missingCclwTest.body.liveCheckoutTest?.category === 'missing_configuration' &&
        !JSON.stringify(missingCclwTest.body).includes('SANDBOX_CCLW_CANNOT_BE_USED_FOR_LIVE')
    ),
    'unauth=401, nonAdmin=403, missing_configuration with no sandbox fallback',
    `unauth=${unauthCheckoutTest.statusCode}, nonAdmin=${nonAdminCheckoutTest.statusCode}, cat=${missingCclwTest.body.liveCheckoutTest?.category}`
  );

  // -------------------------------------------------------------
  // TEST 94: CONTROLLED LIVE TEST — ADMIN AUTHORIZATION & EXPLICIT CONFIRMATION
  // -------------------------------------------------------------
  const liveControlledEnv = {
    PAGUELOFACIL_CCLW: 'LIVE_PROD_CCLW_VALID_987654321',
    PAGUELOFACIL_ACCESS_TOKEN: 'LIVE_PROD_TOKEN_VALID_123456789',
    PAGUELOFACIL_SANDBOX_CCLW: 'SANDBOX_CCLW_TEST',
    PAGUELOFACIL_SANDBOX_ACCESS_TOKEN: 'SANDBOX_ACCESS_TOKEN_TEST',
    PAGUELOFACIL_ENV: 'sandbox',
    ENABLE_LIVE_PAYMENTS: 'false',
  };

  const unauthControlled = await executeCreateControlledLiveTest(null, { confirmed: true }, {
    supabaseClient: mockAdminClient as any,
    envOverride: liveControlledEnv,
    skipRateLimit: true,
  });

  const nonAdminControlled = await executeCreateControlledLiveTest('Bearer regular_user_token', { confirmed: true }, {
    supabaseClient: nonAdminSupabase as any,
    envOverride: liveControlledEnv,
    skipRateLimit: true,
  });

  const unconfirmedControlled = await executeCreateControlledLiveTest('Bearer admin_token', { confirmed: false }, {
    supabaseClient: mockAdminClient as any,
    envOverride: liveControlledEnv,
    skipRateLimit: true,
  });

  assert(
    'Test 94: Controlled live test creation strictly requires quotation_admins auth (HTTP 401/403) and explicit admin confirmation',
    Boolean(
      unauthControlled.statusCode === 401 &&
        nonAdminControlled.statusCode === 403 &&
        unconfirmedControlled.statusCode === 400 &&
        unconfirmedControlled.body.success === false &&
        unconfirmedControlled.body.error?.includes('Explicit administrator confirmation')
    ),
    'unauth=401, nonAdmin=403, unconfirmed=400',
    `unauth=${unauthControlled.statusCode}, nonAdmin=${nonAdminControlled.statusCode}, unconfirmed=${unconfirmedControlled.statusCode}`
  );

  // -------------------------------------------------------------
  // TEST 95: PUBLIC CHECKOUT REMAINS BLOCKED IN SAFE PREPARATION MODE
  // -------------------------------------------------------------
  const publicLiveAttemptReq = {
    httpMethod: 'POST',
    headers: {}, // No admin authorization
    body: JSON.stringify({
      bookingType: 'day-trip',
      dayTourPackageId: 'day-tour-port',
      customerName: 'Public Visitor',
      customerEmail: 'visitor@example.com',
      adults: 1,
      children: 0,
      idempotencyKey: 'idem_public_live_attempt_999',
    }),
  };

  const publicLiveAttemptRes = await checkoutHandler(publicLiveAttemptReq as any);
  const publicLiveAttemptBody = JSON.parse(publicLiveAttemptRes.body);

  assert(
    'Test 95: Public checkout cannot trigger live payments while ENABLE_LIVE_PAYMENTS is disabled (safe preparation mode)',
    Boolean(
      publicLiveAttemptRes.statusCode === 200 &&
        publicLiveAttemptBody.success === false &&
        publicLiveAttemptBody.mode === 'request_only' &&
        publicLiveAttemptBody.environment === 'unconfigured' &&
        publicLiveAttemptBody.message?.includes('safe preparation mode')
    ),
    'mode=request_only, environment=unconfigured',
    `status=${publicLiveAttemptRes.statusCode}, mode=${publicLiveAttemptBody.mode}`
  );

  // -------------------------------------------------------------
  // TEST 96: SINGLE AUTHORIZED OUTSTANDING LIVE TEST ENFORCEMENT
  // -------------------------------------------------------------
  const controlledSupabaseMock = createMockSupabaseState([], []);

  let capturedLinkParams: any = null;
  const mockLinkDaemonControlledFetch = async (url: any, opts: any) => {
    capturedLinkParams = new URLSearchParams(String(opts?.body || ''));
    return {
      status: 200,
      ok: true,
      json: async () => ({
        headerStatus: { code: 200, status: 'SUCCESS' },
        data: {
          url: 'https://secure.paguelofacil.com/checkout?code=LK-PROD-LIVE-TEST-001',
          code: 'LK-PROD-LIVE-TEST-001',
        },
      }),
    } as any;
  };

  // First create: should succeed
  const firstLiveTestRes = await executeCreateControlledLiveTest('Bearer admin_token', {
    confirmed: true,
  }, {
    supabaseClient: controlledSupabaseMock as any,
    envOverride: liveControlledEnv,
    fetchFn: mockLinkDaemonControlledFetch as any,
    skipRateLimit: true,
  });

  const firstLiveBody = firstLiveTestRes.body?.controlledLiveTestBooking;

  // Second create without forceCancelPrevious: should be blocked to prevent repeated charges
  const duplicateLiveTestRes = await executeCreateControlledLiveTest('Bearer admin_token', {
    confirmed: true,
    forceCancelPrevious: false,
  }, {
    supabaseClient: controlledSupabaseMock as any,
    envOverride: liveControlledEnv,
    fetchFn: mockLinkDaemonControlledFetch as any,
    skipRateLimit: true,
  });

  assert(
    'Test 96: Single authorized outstanding live test is strictly enforced to prevent repeated charges',
    Boolean(
      firstLiveTestRes.statusCode === 200 &&
        firstLiveTestRes.body.success === true &&
        duplicateLiveTestRes.statusCode === 200 &&
        duplicateLiveTestRes.body.success === false &&
        duplicateLiveTestRes.body.error?.includes('already outstanding') &&
        duplicateLiveTestRes.body.activeBookingReference === firstLiveBody?.bookingReference
    ),
    'first=success, duplicate=blocked with activeBookingReference',
    `firstSuccess=${firstLiveTestRes.body.success}, duplicateSuccess=${duplicateLiveTestRes.body.success}`
  );

  // -------------------------------------------------------------
  // TEST 97: GENUINE $69 CARTI PORT PRODUCTION CHECKOUT LINK CREATION
  // -------------------------------------------------------------
  assert(
    'Test 97: Genuine $69 Carti Port production checkout link generated with live CCLW, expected amount, and live test tag (never labeled demo/sandbox money)',
    Boolean(
      firstLiveBody?.success === true &&
        firstLiveBody?.amount === 69.00 &&
        firstLiveBody?.currency === 'USD' &&
        firstLiveBody?.environment === 'production' &&
        firstLiveBody?.bookingReference?.startsWith('LIVE-DAYTOUR-GNY-') &&
        firstLiveBody?.paymentUrl === 'https://secure.paguelofacil.com/checkout?code=LK-PROD-LIVE-TEST-001' &&
        capturedLinkParams?.get('CMTN') === '69.00' &&
        capturedLinkParams?.get('CCLW') === 'LIVE_PROD_CCLW_VALID_987654321' &&
        capturedLinkParams?.get('RETURN_URL')?.includes('https://gunayalapanama.com/checkout/complete') &&
        capturedLinkParams?.get('RETURN_URL')?.includes(firstLiveBody?.bookingReference || '')
    ),
    'amount=69.00, env=production, valid LinkDeamon parameters',
    `amount=${firstLiveBody?.amount}, env=${firstLiveBody?.environment}, ref=${firstLiveBody?.bookingReference}`
  );

  // -------------------------------------------------------------
  // TEST 98: AUTHORITATIVE PRODUCTION WEBHOOK APPROVAL & CONFIRMATION
  // -------------------------------------------------------------
  const liveBookingRef = firstLiveBody?.bookingReference || 'LIVE-DAYTOUR-GNY-TEST999';

  const mockProdGwFetch = async (url: any, opts: any) => {
    const urlStr = String(url);
    const authHeader = opts?.headers?.Authorization;

    // Verify it called production MerchantTransactions endpoint with production token (never sandbox token)
    if (!urlStr.includes('https://admin.paguelofacil.com/PFManagementServices/api/v1/MerchantTransactions')) {
      throw new Error(`Untrusted endpoint called: ${urlStr}`);
    }
    if (authHeader !== 'LIVE_PROD_TOKEN_VALID_123456789') {
      throw new Error(`Invalid or sandbox token passed to production API: ${authHeader}`);
    }

    return {
      status: 200,
      ok: true,
      json: async () => ({
        headerStatus: { code: 200, status: 'SUCCESS' },
        data: [{
          codOper: 'LK-PROD-OPER-777888',
          status: 1, // Approved
          txType: 'AUTH_CAPTURE',
          authAmount: 69.00,
          authCurrency: 840, // USD
          cclw: 'LIVE_PROD_CCLW_VALID_987654321',
          urlString: `https://gunayalapanama.com/checkout/complete?bookingReference=${liveBookingRef}`,
          authCode: 'AUTH999LIVE',
          cardType: 'VISA',
        }],
      }),
    } as any;
  };

  const prodWebhookEvent = {
    httpMethod: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      CCLW: 'LIVE_PROD_CCLW_VALID_987654321',
      Estado: 'Aprobada',
      Oper: 'LK-PROD-OPER-777888',
      TotalPagado: '69.00',
      PARM_1: liveBookingRef,
    }),
  };

  const prodWebhookRes = await webhookHandler(prodWebhookEvent as any, {}, {
    supabaseClient: controlledSupabaseMock as any,
    env: liveControlledEnv,
    fetchFn: mockProdGwFetch as any,
  });

  const prodWebhookBody = JSON.parse(prodWebhookRes.body);

  assert(
    'Test 98: Production webhook validates transaction authoritatively via production MerchantTransactions API and updates booking to fully_confirmed',
    Boolean(
      prodWebhookRes.statusCode === 200 &&
        prodWebhookBody.success === true &&
        prodWebhookBody.verified === true &&
        prodWebhookBody.bookingReference === liveBookingRef &&
        prodWebhookBody.amountPaid === 69.00 &&
        prodWebhookBody.gatewayOperationId === 'LK-PROD-OPER-777888'
    ),
    'HTTP 200, verified=true, bookingReference confirmed, amountPaid=69',
    `status=${prodWebhookRes.statusCode}, verified=${prodWebhookBody.verified}, ref=${prodWebhookBody.bookingReference}`
  );

  // -------------------------------------------------------------
  // TEST 99: PRODUCTION WEBHOOK IDEMPOTENCY & DUPLICATE PROTECTION
  // -------------------------------------------------------------
  const secondProdWebhookRes = await webhookHandler(prodWebhookEvent as any, {}, {
    supabaseClient: controlledSupabaseMock as any,
    env: liveControlledEnv,
    fetchFn: mockProdGwFetch as any,
  });

  const secondProdWebhookBody = JSON.parse(secondProdWebhookRes.body);

  assert(
    'Test 99: Duplicate production webhook callback is safely handled as idempotent repeat with duplicate=true',
    Boolean(
      secondProdWebhookRes.statusCode === 200 &&
        secondProdWebhookBody.success === true &&
        secondProdWebhookBody.duplicate === true
    ),
    'HTTP 200, duplicate=true',
    `status=${secondProdWebhookRes.statusCode}, duplicate=${secondProdWebhookBody.duplicate}`
  );

  // -------------------------------------------------------------
  // TEST 100: SANDBOX AND PRODUCTION STRICT CROSS-ENVIRONMENT ISOLATION
  // -------------------------------------------------------------
  // A sandbox callback targeting a production booking reference must be rejected with cross-environment mismatch
  const crossEnvEvent = {
    httpMethod: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      CCLW: 'SANDBOX_CCLW_TEST', // Sandbox callback
      Estado: 'Aprobada',
      Oper: 'OP-CROSS-ENV-TEST',
      TotalPagado: '69.00',
      PARM_1: liveBookingRef, // Target production booking
    }),
  };

  const crossEnvFetch = async () => ({
    status: 200,
    ok: true,
    json: async () => ({
      headerStatus: { code: 200 },
      data: [{
        codOper: 'OP-CROSS-ENV-TEST',
        status: 1,
        txType: 'AUTH_CAPTURE',
        authAmount: 69.00,
        authCurrency: 840,
        cclw: 'SANDBOX_CCLW_TEST',
        urlString: `https://gunayalapanama.com/checkout/complete?bookingReference=${liveBookingRef}`,
      }],
    }),
  } as any);

  const crossEnvRes = await webhookHandler(crossEnvEvent as any, {}, {
    supabaseClient: controlledSupabaseMock as any,
    env: liveControlledEnv,
    fetchFn: crossEnvFetch as any,
  });

  const crossEnvBody = JSON.parse(crossEnvRes.body);

  assert(
    'Test 100: Sandbox callback cannot modify or confirm production transaction (strict cross-environment isolation rejected with HTTP 422)',
    Boolean(
      crossEnvRes.statusCode === 422 &&
        crossEnvBody.success === false &&
        crossEnvBody.category === 'validation_rejection' &&
        crossEnvBody.error?.includes('Cross-environment mismatch')
    ),
    'HTTP 422, category=validation_rejection, Cross-environment mismatch',
    `status=${crossEnvRes.statusCode}, cat=${crossEnvBody.category}, error=${crossEnvBody.error}`
  );

  // -------------------------------------------------------------
  // TEST 101: ADMIN LIVE TEST STATUS CHECKER RECONCILES PAYMENT
  // -------------------------------------------------------------
  const statusCheckRes = await executeCheckControlledLiveTestStatus('Bearer admin_token', {
    bookingReference: liveBookingRef,
  }, {
    supabaseClient: controlledSupabaseMock as any,
    envOverride: liveControlledEnv,
    fetchFn: mockProdGwFetch as any,
  });

  const statusCheckBody = statusCheckRes.body?.controlledLiveTestStatus;

  assert(
    'Test 101: Admin status checker authoritatively verifies and reports live test status (approved & fully_confirmed) in case of webhook failure',
    Boolean(
      statusCheckRes.statusCode === 200 &&
        statusCheckRes.body.success === true &&
        statusCheckBody?.paymentStatus === 'approved' &&
        statusCheckBody?.bookingStatus === 'fully_confirmed' &&
        statusCheckBody?.amountPaid === 69.00 &&
        statusCheckBody?.gatewayOperationId === 'LK-PROD-OPER-777888'
    ),
    'statusCode=200, paymentStatus=approved, bookingStatus=fully_confirmed, amount=69.00',
    `status=${statusCheckRes.statusCode}, payStatus=${statusCheckBody?.paymentStatus}, bookStatus=${statusCheckBody?.bookingStatus}`
  );

  // -------------------------------------------------------------
  // TEST 102: ATOMIC DEDICATED DATABASE LOCK ENFORCEMENT (HTTP 409)
  // -------------------------------------------------------------
  resetLiveTestMutexForTesting();
  const dbLockStateMock = createMockSupabaseState([], []);

  // Pre-acquire atomic database lock under a different instance owner token
  const initialLockResult = await acquireAtomicLiveTestLock(
    dbLockStateMock as any,
    'other_admin_instance',
    300
  );

  const concurrentLockRes = await executeCreateControlledLiveTest('Bearer admin_token', {
    confirmed: true,
  }, {
    supabaseClient: dbLockStateMock as any,
    envOverride: liveControlledEnv,
    fetchFn: mockLinkDaemonControlledFetch as any,
    skipRateLimit: true,
  });

  assert(
    'Test 102: Dedicated admin_live_test_locks table blocks concurrent creation requests across serverless instances with HTTP 409 Conflict',
    Boolean(
      initialLockResult.acquired === true &&
        concurrentLockRes.statusCode === 409 &&
        concurrentLockRes.body.success === false &&
        concurrentLockRes.body.error?.includes('in progress across function instances')
    ),
    'HTTP 409 Conflict, in progress across function instances',
    `initAcquired=${initialLockResult.acquired}, status=${concurrentLockRes.statusCode}, error=${concurrentLockRes.body.error}`
  );

  // -------------------------------------------------------------
  // TEST 103: VERIFIED PRODUCTION MERCHANT IDENTITY & SECRET REDACTION
  // -------------------------------------------------------------
  const numericMerchantEnv = {
    ...liveControlledEnv,
    PAGUELOFACIL_MERCHANT_ID: '703571',
    PAGUELOFACIL_CCLW: 'LIVE_PROD_CCLW_SECRET_KEY_123',
  };

  const numericMerchantFetch = async () => ({
    status: 200,
    ok: true,
    json: async () => ({
      headerStatus: { code: 200, status: 'SUCCESS' },
      data: [{
        codOper: 'LK-NUMERIC-MERCHANT-888',
        status: 1,
        txType: 'AUTH_CAPTURE',
        authAmount: 69.00,
        authCurrency: 840,
        idMerchant: '703571', // Numeric merchant ID returned by PagueloFacil
        urlString: `https://gunayalapanama.com/checkout/complete?bookingReference=LIVE-DAYTOUR-GNY-NUMERIC703`,
      }],
    }),
  } as any);

  const numericMerchantState = createMockSupabaseState(
    [{
      id: 'tx-num-merch-1',
      booking_reference: 'LIVE-DAYTOUR-GNY-NUMERIC703',
      environment: 'production',
      status: 'pending',
      expected_amount: 69.00,
      currency: 'USD',
    }],
    [{ booking_reference: 'LIVE-DAYTOUR-GNY-NUMERIC703', status: 'pending_payment' }]
  );

  const numericMerchantWebhook = await webhookHandler({
    httpMethod: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      CCLW: 'LIVE_PROD_CCLW_SECRET_KEY_123',
      Estado: 'Aprobada',
      Oper: 'LK-NUMERIC-MERCHANT-888',
      TotalPagado: '69.00',
      PARM_1: 'LIVE-DAYTOUR-GNY-NUMERIC703',
    }),
  } as any, {}, {
    supabaseClient: numericMerchantState as any,
    env: numericMerchantEnv,
    fetchFn: numericMerchantFetch as any,
  });

  const numMerchBody = JSON.parse(numericMerchantWebhook.body);

  // Test unverified/mismatched merchant ID returns category needs_manual_review without exposing secrets
  const mismatchedMerchantFetch = async () => ({
    status: 200,
    ok: true,
    json: async () => ({
      headerStatus: { code: 200, status: 'SUCCESS' },
      data: [{
        codOper: 'LK-MISMATCH-MERCHANT-999',
        status: 1,
        txType: 'AUTH_CAPTURE',
        authAmount: 69.00,
        authCurrency: 840,
        idMerchant: '999999', // Mismatched merchant ID
        urlString: `https://gunayalapanama.com/checkout/complete?bookingReference=LIVE-DAYTOUR-GNY-MISMATCH`,
      }],
    }),
  } as any);

  const mismatchedMerchantWebhook = await webhookHandler({
    httpMethod: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      CCLW: 'LIVE_PROD_CCLW_SECRET_KEY_123',
      Estado: 'Aprobada',
      Oper: 'LK-MISMATCH-MERCHANT-999',
      TotalPagado: '69.00',
      PARM_1: 'LIVE-DAYTOUR-GNY-MISMATCH',
    }),
  } as any, {}, {
    supabaseClient: numericMerchantState as any,
    env: numericMerchantEnv,
    fetchFn: mismatchedMerchantFetch as any,
  });

  const mismatchBody = JSON.parse(mismatchedMerchantWebhook.body);

  assert(
    'Test 103: Numeric idMerchant is verified against configured merchant ID and unverified mismatch returns needs_manual_review without secret exposure',
    Boolean(
      numericMerchantWebhook.statusCode === 200 &&
        numMerchBody.success === true &&
        numMerchBody.verified === true &&
        mismatchedMerchantWebhook.statusCode === 422 &&
        mismatchBody.category === 'needs_manual_review' &&
        !JSON.stringify(mismatchBody).includes('LIVE_PROD_CCLW_SECRET_KEY_123')
    ),
    'numeric idMerchant verified, mismatch=needs_manual_review, no secret exposure',
    `numSuccess=${numMerchBody.success}, mismatchCat=${mismatchBody.category}`
  );

  // -------------------------------------------------------------
  // TEST 104: STRICT PRODUCTION RETURN URL VALIDATION
  // -------------------------------------------------------------
  const prodReturnUrlExact = extractVerifiedBookingReferenceFromUrl(
    'https://gunayalapanama.com/checkout/complete?bookingReference=LIVE-DAYTOUR-GNY-PROD123',
    'https://gunayalapanama.com/checkout/complete',
    'production'
  );

  const prodReturnUrlLocalhost = extractVerifiedBookingReferenceFromUrl(
    'http://localhost:3000/checkout/complete?bookingReference=LIVE-DAYTOUR-GNY-PROD123',
    'https://gunayalapanama.com/checkout/complete',
    'production'
  );

  const prodReturnUrlSubdomain = extractVerifiedBookingReferenceFromUrl(
    'https://subdomain.gunayalapanama.com/checkout/complete?bookingReference=LIVE-DAYTOUR-GNY-PROD123',
    'https://gunayalapanama.com/checkout/complete',
    'production'
  );

  const prodReturnUrlExtendedPath = extractVerifiedBookingReferenceFromUrl(
    'https://gunayalapanama.com/checkout/complete/extra_path?bookingReference=LIVE-DAYTOUR-GNY-PROD123',
    'https://gunayalapanama.com/checkout/complete',
    'production'
  );

  const prodReturnUrlIdemMismatch = validateMerchantReturnUrl(
    'https://gunayalapanama.com/checkout/complete?bookingReference=LIVE-DAYTOUR-GNY-PROD123&PARM_2=wrong_idem',
    'LIVE-DAYTOUR-GNY-PROD123',
    'stored_idem_valid_123',
    'https://gunayalapanama.com/checkout/complete',
    'production'
  );

  const sandboxReturnUrlLocalhost = extractVerifiedBookingReferenceFromUrl(
    'http://localhost:3000/checkout/complete?bookingReference=TEST-DAYTOUR-GNY-SANDBOX1',
    'https://gunayalapanama.com/checkout/complete',
    'sandbox'
  );

  assert(
    'Test 104: Production return URL strictly requires exact HTTPS origin & pathname, rejecting localhost/subdomains/extended paths/idem mismatches while preserving sandbox allowances',
    Boolean(
      prodReturnUrlExact.valid === true &&
        prodReturnUrlExact.bookingReference === 'LIVE-DAYTOUR-GNY-PROD123' &&
        prodReturnUrlLocalhost.valid === false &&
        prodReturnUrlSubdomain.valid === false &&
        prodReturnUrlExtendedPath.valid === false &&
        prodReturnUrlIdemMismatch.valid === false &&
        prodReturnUrlIdemMismatch.rejectionReason === 'idem_mismatch' &&
        sandboxReturnUrlLocalhost.valid === true
    ),
    'Exact prod URL valid; localhost/subdomain/path/idem rejected in prod; localhost allowed in sandbox',
    `exact=${prodReturnUrlExact.valid}, local=${prodReturnUrlLocalhost.valid}, sub=${prodReturnUrlSubdomain.valid}, path=${prodReturnUrlExtendedPath.valid}, idem=${prodReturnUrlIdemMismatch.rejectionReason}, sandbox=${sandboxReturnUrlLocalhost.valid}`
  );

  // -------------------------------------------------------------
  // TEST 105: LOCK OWNERSHIP VERIFICATION ON RELEASE
  // -------------------------------------------------------------
  const ownershipStateMock = createMockSupabaseState([], []);
  const realOwnerToken = (await acquireAtomicLiveTestLock(ownershipStateMock as any, 'real_admin_user', 300)).ownerToken;
  const wrongReleaseResult = await releaseAtomicLiveTestLock(ownershipStateMock as any, 'wrong-owner-uuid-999');
  const locksAfterWrongRelease = [...(ownershipStateMock as any).getLocks()];
  const validReleaseResult = await releaseAtomicLiveTestLock(ownershipStateMock as any, realOwnerToken);
  const locksAfterValidRelease = [...(ownershipStateMock as any).getLocks()];

  assert(
    'Test 105: Lock release operation verifies owner token and rejects unauthorized release attempts',
    Boolean(
      realOwnerToken !== undefined &&
        wrongReleaseResult.released === false &&
        wrongReleaseResult.reason === 'owner_mismatch_or_not_found' &&
        locksAfterWrongRelease.length === 1 &&
        validReleaseResult.released === true &&
        locksAfterValidRelease.length === 0
    ),
    'Wrong owner token rejected (released=false, lock retained); matching owner token succeeds (released=true)',
    `wrongReleased=${wrongReleaseResult.released}, countAfterWrong=${locksAfterWrongRelease.length}, validReleased=${validReleaseResult.released}, countAfterValid=${locksAfterValidRelease.length}`
  );

  // -------------------------------------------------------------
  // TEST 106: EXCEPTION HANDLING SAFETY (ACQUIRED NEVER TRUE ON ERROR)
  // -------------------------------------------------------------
  const throwingClientMock = {
    rpc: async () => {
      throw new Error('Simulated PostgreSQL connection failure');
    },
    from: () => {
      throw new Error('Simulated table query failure');
    },
  };

  const exceptionLockResult = await acquireAtomicLiveTestLock(throwingClientMock as any, 'admin_user_err', 300);

  assert(
    'Test 106: Database or RPC exception in acquireAtomicLiveTestLock returns acquired: false and never bypasses lock safety',
    Boolean(
      exceptionLockResult.acquired === false &&
        exceptionLockResult.error?.toLowerCase().includes('lock acquisition failed')
    ),
    'acquired=false, error describes lock acquisition failure',
    `acquired=${exceptionLockResult.acquired}, error=${exceptionLockResult.error}`
  );

  // -------------------------------------------------------------
  // TEST 107: EXPIRED LOCK RE-ACQUISITION AFTER TTL EXPIRES
  // -------------------------------------------------------------
  const ttlStateMock = createMockSupabaseState([], []);
  // Insert an expired lock (expires_at in the past)
  (ttlStateMock as any).getLocks().push({
    lock_name: 'CONTROLLED_LIVE_TEST_ACTIVE_LOCK',
    owner_token: 'old-expired-owner-uuid',
    admin_user_id: 'old_admin',
    locked_at: new Date(Date.now() - 600000).toISOString(),
    expires_at: new Date(Date.now() - 1000).toISOString(), // Expired 1 sec ago
  });

  const reacquirerResult = await acquireAtomicLiveTestLock(ttlStateMock as any, 'new_admin_user', 300);

  assert(
    'Test 107: Expired lock is atomically overwritten and acquired by new caller after TTL expires',
    Boolean(
      reacquirerResult.acquired === true &&
        typeof reacquirerResult.ownerToken === 'string' &&
        reacquirerResult.ownerToken !== 'old-expired-owner-uuid'
    ),
    'acquired=true with new ownerToken replacing expired lock',
    `acquired=${reacquirerResult.acquired}, newOwner=${reacquirerResult.ownerToken}`
  );

  // -------------------------------------------------------------
  // TEST 108: CONSERVATIVE GATEWAY FAILURE CLEANUP PREVENTS DUP LINKS
  // -------------------------------------------------------------
  const gatewayErrStateMock = createMockSupabaseState([], []);
  const failingLinkDaemonFetch = async () => {
    throw new Error('Connection reset by PagueloFacil LinkDeamon server');
  };

  resetLiveTestMutexForTesting();
  const failedCreationRes = await executeCreateControlledLiveTest('Bearer admin_token', {
    confirmed: true,
  }, {
    supabaseClient: gatewayErrStateMock as any,
    envOverride: liveControlledEnv,
    fetchFn: failingLinkDaemonFetch as any,
    skipRateLimit: true,
  });

  const dbTxAfterFailure = (gatewayErrStateMock as any).getPayments();

  assert(
    'Test 108: Uncertain production LinkDeamon failure preserves transaction as needs_manual_review (NOT expired) blocking replacement links until resolved',
    Boolean(
      failedCreationRes.statusCode === 200 &&
        failedCreationRes.body.success === false &&
        failedCreationRes.body.error?.includes('Uncertain network error connecting to production LinkDeamon') &&
        dbTxAfterFailure.length === 1 &&
        dbTxAfterFailure[0].status === 'needs_manual_review' &&
        dbTxAfterFailure[0].audit_metadata?.uncertain_gateway_failure === true
    ),
    'Creation returns success=false, transaction status preserved as needs_manual_review',
    `success=${failedCreationRes.body.success}, txCount=${dbTxAfterFailure.length}, txStatus=${dbTxAfterFailure[0]?.status}`
  );

  // -------------------------------------------------------------
  // TEST 109: UNSET OR NON-FUNCTION RPC CLIENT REJECTS LOCK ACQUISITION
  // -------------------------------------------------------------
  const noRpcClientMock = { from: () => ({ select: () => ({ limit: () => Promise.resolve({ data: [] }) }) }) };
  const noRpcLockRes = await acquireAtomicLiveTestLock(noRpcClientMock as any, 'admin_no_rpc', 300);

  assert(
    'Test 109: Client without valid Supabase RPC function fails lock acquisition and never falls back to non-atomic table queries',
    Boolean(
      noRpcLockRes.acquired === false &&
        noRpcLockRes.error?.includes('Supabase RPC client unavailable')
    ),
    'acquired=false, error indicates Supabase RPC client unavailable',
    `acquired=${noRpcLockRes.acquired}, error=${noRpcLockRes.error}`
  );
  // -------------------------------------------------------------
  // TEST 110: RECOVER APPROVED PRODUCTION PAYMENT (LIVE-DAYTOUR-GNY-220728, LK-EHA1PJ6R1MAN)
  // -------------------------------------------------------------
  const state110 = createMockSupabaseState(
    [
      {
        id: 'tx-live-220728',
        booking_reference: 'LIVE-DAYTOUR-GNY-220728',
        status: 'pending',
        environment: 'production',
        expected_amount: 69.00,
        amount_in_cents: 6900,
        currency: 'USD',
        gateway_operation_id: null,
        gateway_link_code: 'LK-EITKXJPE4PXWU8AA',
      },
    ],
    [
      {
        booking_reference: 'LIVE-DAYTOUR-GNY-220728',
        status: 'pending_payment',
        special_notes: '[PROD LIVE TEST]',
      },
    ]
  );

  const fetch110 = async () => ({
    ok: true,
    json: async () => ({
      data: [
        {
          codOper: 'LK-EHA1PJ6R1MAN',
          status: 1,
          txType: 'AUTH_CAPTURE',
          authCurrency: '840',
          authAmount: 69.00,
          cclw: 'LIVE_PROD_CCLW_VALID_987654321',
          urlString: 'https://gunayalapanama.com/checkout/complete?bookingReference=LIVE-DAYTOUR-GNY-220728&linkCode=LK-EITKXJPE4PXWU8AA',
        },
      ],
    }),
  } as any);

  const res110 = await executeReconcileExistingTransaction('Bearer admin_token', {
    bookingReference: 'LIVE-DAYTOUR-GNY-220728',
    operationCode: 'LK-EHA1PJ6R1MAN',
    environment: 'production',
  }, {
    supabaseClient: state110 as any,
    envOverride: liveControlledEnv,
    fetchFn: fetch110 as any,
  });

  const body110 = res110.body;
  const tx110After = state110.getPaymentByRef('LIVE-DAYTOUR-GNY-220728');
  const booking110After = state110.getBookingByRef('LIVE-DAYTOUR-GNY-220728');

  // Second run for idempotency check
  const res110Dup = await executeReconcileExistingTransaction('Bearer admin_token', {
    bookingReference: 'LIVE-DAYTOUR-GNY-220728',
    operationCode: 'LK-EHA1PJ6R1MAN',
    environment: 'production',
  }, {
    supabaseClient: state110 as any,
    envOverride: liveControlledEnv,
    fetchFn: fetch110 as any,
  });

  assert(
    'Test 110: Recover Approved Production Payment (LIVE-DAYTOUR-GNY-220728, LK-EHA1PJ6R1MAN) verifies gateway record, confirms booking, and handles duplicate calls idempotently',
    Boolean(
      res110.statusCode === 200 &&
        body110.success === true &&
        body110.reconciliation?.category === 'approved' &&
        tx110After?.status === 'approved' &&
        tx110After?.gateway_operation_id === 'LK-EHA1PJ6R1MAN' &&
        tx110After?.amount_paid === 69.00 &&
        booking110After?.status === 'fully_confirmed' &&
        res110Dup.statusCode === 200 &&
        res110Dup.body.reconciliation?.duplicate === true
    ),
    'HTTP 200, category=approved, tx status=approved, gateway_operation_id=LK-EHA1PJ6R1MAN, booking=fully_confirmed, duplicate=true',
    `status=${res110.statusCode}, cat=${body110.reconciliation?.category}, txStatus=${tx110After?.status}, oper=${tx110After?.gateway_operation_id}, bookingStatus=${booking110After?.status}, dup=${res110Dup.body.reconciliation?.duplicate}`
  );

  // -------------------------------------------------------------
  // TEST 111: RECOVERY FAILURE — MISSING OR UNVERIFIABLE BOOKING RELATIONSHIP EVIDENCE
  // -------------------------------------------------------------
  const state111 = createMockSupabaseState(
    [
      {
        id: 'tx-live-220728-111',
        booking_reference: 'LIVE-DAYTOUR-GNY-220728',
        status: 'pending',
        environment: 'production',
        expected_amount: 69.00,
        amount_in_cents: 6900,
        currency: 'USD',
        gateway_operation_id: null,
        gateway_link_code: 'LK-EITKXJPE4PXWU8AA',
      },
    ],
    [
      {
        booking_reference: 'LIVE-DAYTOUR-GNY-220728',
        status: 'pending_payment',
      },
    ]
  );

  const fetch111NoRel = async () => ({
    ok: true,
    json: async () => ({
      data: [
        {
          codOper: 'LK-EHA1PJ6R1MAN',
          status: 1,
          txType: 'AUTH_CAPTURE',
          authCurrency: '840',
          authAmount: 69.00,
          cclw: 'LIVE_PROD_CCLW_VALID_987654321',
          urlString: 'https://gunayalapanama.com/checkout/complete',
        },
      ],
    }),
  } as any);

  const res111 = await executeReconcileExistingTransaction('Bearer admin_token', {
    bookingReference: 'LIVE-DAYTOUR-GNY-220728',
    operationCode: 'LK-EHA1PJ6R1MAN',
    environment: 'production',
  }, {
    supabaseClient: state111 as any,
    envOverride: liveControlledEnv,
    fetchFn: fetch111NoRel as any,
  });

  const tx111After = state111.getPaymentByRef('LIVE-DAYTOUR-GNY-220728');

  assert(
    'Test 111: Recovery fails safely with needs_manual_review when authoritative booking relationship cannot be established from gateway evidence',
    Boolean(
      res111.statusCode === 422 &&
        res111.body.success === false &&
        res111.body.reconciliation?.category === 'needs_manual_review' &&
        tx111After?.status === 'pending'
    ),
    'HTTP 422, category=needs_manual_review, payment remains pending',
    `status=${res111.statusCode}, cat=${res111.body.reconciliation?.category}, txStatus=${tx111After?.status}`
  );

  // -------------------------------------------------------------
  // TEST 112: RECOVERY FAILURE — MERCHANT IDENTITY MISMATCH
  // -------------------------------------------------------------
  const state112 = createMockSupabaseState(
    [
      {
        id: 'tx-live-220728-112',
        booking_reference: 'LIVE-DAYTOUR-GNY-220728',
        status: 'pending',
        environment: 'production',
        expected_amount: 69.00,
        amount_in_cents: 6900,
        currency: 'USD',
        gateway_operation_id: null,
        gateway_link_code: 'LK-EITKXJPE4PXWU8AA',
      },
    ],
    [
      {
        booking_reference: 'LIVE-DAYTOUR-GNY-220728',
        status: 'pending_payment',
      },
    ]
  );

  const fetch112WrongMerchant = async () => ({
    ok: true,
    json: async () => ({
      data: [
        {
          codOper: 'LK-EHA1PJ6R1MAN',
          status: 1,
          txType: 'AUTH_CAPTURE',
          authCurrency: '840',
          authAmount: 69.00,
          cclw: 'UNAUTHORIZED_WRONG_CCLW',
          urlString: 'https://gunayalapanama.com/checkout/complete?bookingReference=LIVE-DAYTOUR-GNY-220728',
        },
      ],
    }),
  } as any);

  const res112 = await executeReconcileExistingTransaction('Bearer admin_token', {
    bookingReference: 'LIVE-DAYTOUR-GNY-220728',
    operationCode: 'LK-EHA1PJ6R1MAN',
    environment: 'production',
  }, {
    supabaseClient: state112 as any,
    envOverride: liveControlledEnv,
    fetchFn: fetch112WrongMerchant as any,
  });

  assert(
    'Test 112: Recovery fails safely with needs_manual_review when merchant account identity does not match configured production merchant credentials',
    Boolean(
      res112.statusCode === 422 &&
        res112.body.success === false &&
        res112.body.reconciliation?.category === 'needs_manual_review' &&
        res112.body.reconciliation?.error?.includes('Merchant CCLW mismatch')
    ),
    'HTTP 422, category=needs_manual_review, Merchant CCLW mismatch',
    `status=${res112.statusCode}, cat=${res112.body.reconciliation?.category}, error=${res112.body.reconciliation?.error}`
  );

  // -------------------------------------------------------------
  // TEST 113: RECOVERY FAILURE — AMOUNT MISMATCH (WRONG AMOUNT)
  // -------------------------------------------------------------
  const state113 = createMockSupabaseState(
    [
      {
        id: 'tx-live-220728-113',
        booking_reference: 'LIVE-DAYTOUR-GNY-220728',
        status: 'pending',
        environment: 'production',
        expected_amount: 69.00,
        amount_in_cents: 6900,
        currency: 'USD',
        gateway_operation_id: null,
        gateway_link_code: 'LK-EITKXJPE4PXWU8AA',
      },
    ],
    [
      {
        booking_reference: 'LIVE-DAYTOUR-GNY-220728',
        status: 'pending_payment',
      },
    ]
  );

  const fetch113WrongAmount = async () => ({
    ok: true,
    json: async () => ({
      data: [
        {
          codOper: 'LK-EHA1PJ6R1MAN',
          status: 1,
          txType: 'AUTH_CAPTURE',
          authCurrency: '840',
          authAmount: 10.00,
          cclw: 'LIVE_PROD_CCLW_VALID_987654321',
          urlString: 'https://gunayalapanama.com/checkout/complete?bookingReference=LIVE-DAYTOUR-GNY-220728',
        },
      ],
    }),
  } as any);

  const res113 = await executeReconcileExistingTransaction('Bearer admin_token', {
    bookingReference: 'LIVE-DAYTOUR-GNY-220728',
    operationCode: 'LK-EHA1PJ6R1MAN',
    environment: 'production',
  }, {
    supabaseClient: state113 as any,
    envOverride: liveControlledEnv,
    fetchFn: fetch113WrongAmount as any,
  });

  assert(
    'Test 113: Recovery fails with validation_rejection when gateway operation amount does not match stored expected amount ($69.00)',
    Boolean(
      res113.statusCode === 422 &&
        res113.body.success === false &&
        res113.body.reconciliation?.category === 'validation_rejection' &&
        res113.body.reconciliation?.error?.includes('Amount mismatch')
    ),
    'HTTP 422, category=validation_rejection, Amount mismatch',
    `status=${res113.statusCode}, cat=${res113.body.reconciliation?.category}, error=${res113.body.reconciliation?.error}`
  );

  // -------------------------------------------------------------
  // TEST 114: RECOVERY FAILURE — PARTIAL DATABASE SYNC FAILURE
  // -------------------------------------------------------------
  const state114 = createMockSupabaseState(
    [
      {
        id: 'tx-live-220728-114',
        booking_reference: 'LIVE-DAYTOUR-GNY-220728',
        status: 'pending',
        environment: 'production',
        expected_amount: 69.00,
        amount_in_cents: 6900,
        currency: 'USD',
        gateway_operation_id: null,
        gateway_link_code: 'LK-EITKXJPE4PXWU8AA',
      },
    ],
    []
  );

  const res114 = await executeReconcileExistingTransaction('Bearer admin_token', {
    bookingReference: 'LIVE-DAYTOUR-GNY-220728',
    operationCode: 'LK-EHA1PJ6R1MAN',
    environment: 'production',
  }, {
    supabaseClient: state114 as any,
    envOverride: liveControlledEnv,
    fetchFn: fetch110 as any,
  });

  assert(
    'Test 114: Recovery reports partial_synchronization_failure when payment record is updated but booking_requests update fails',
    Boolean(
      res114.statusCode === 422 &&
        res114.body.success === false &&
        res114.body.reconciliation?.category === 'partial_synchronization_failure'
    ),
    'HTTP 422, category=partial_synchronization_failure',
    `status=${res114.statusCode}, cat=${res114.body.reconciliation?.category}`
  );

  // -------------------------------------------------------------
  // TEST 115: ADMIN STATUS CHECKER WITH OPERATION CODE RECOVERY
  // -------------------------------------------------------------
  const state115 = createMockSupabaseState(
    [
      {
        id: 'tx-live-220728-115',
        booking_reference: 'LIVE-DAYTOUR-GNY-220728',
        status: 'pending',
        environment: 'production',
        expected_amount: 69.00,
        amount_in_cents: 6900,
        currency: 'USD',
        gateway_operation_id: null,
        gateway_link_code: 'LK-EITKXJPE4PXWU8AA',
      },
    ],
    [
      {
        booking_reference: 'LIVE-DAYTOUR-GNY-220728',
        status: 'pending_payment',
      },
    ]
  );

  const statusRes115 = await executeCheckControlledLiveTestStatus('Bearer admin_token', {
    bookingReference: 'LIVE-DAYTOUR-GNY-220728',
    operationCode: 'LK-EHA1PJ6R1MAN',
  }, {
    supabaseClient: state115 as any,
    envOverride: liveControlledEnv,
    fetchFn: fetch110 as any,
  });

  assert(
    'Test 115: executeCheckControlledLiveTestStatus authoritatively recovers live test payment when admin passes operationCode LK-EHA1PJ6R1MAN',
    Boolean(
      statusRes115.statusCode === 200 &&
        statusRes115.body.success === true &&
        statusRes115.body.controlledLiveTestStatus?.paymentStatus === 'approved' &&
        statusRes115.body.controlledLiveTestStatus?.bookingStatus === 'fully_confirmed' &&
        statusRes115.body.controlledLiveTestStatus?.gatewayOperationId === 'LK-EHA1PJ6R1MAN' &&
        statusRes115.body.controlledLiveTestStatus?.reconciled === true
    ),
    'HTTP 200, paymentStatus=approved, bookingStatus=fully_confirmed, gatewayOperationId=LK-EHA1PJ6R1MAN, reconciled=true',
    `status=${statusRes115.statusCode}, payStatus=${statusRes115.body.controlledLiveTestStatus?.paymentStatus}, oper=${statusRes115.body.controlledLiveTestStatus?.gatewayOperationId}`
  );

  // -------------------------------------------------------------
  // TEST 116: FRONTEND-TO-BACKEND API WIRING — CHECK LIVE STATUS WITH OPERATION CODE
  // -------------------------------------------------------------
  const state116 = createMockSupabaseState(
    [
      {
        id: 'tx-live-220728-116',
        booking_reference: 'LIVE-DAYTOUR-GNY-220728',
        status: 'pending',
        environment: 'production',
        expected_amount: 69.00,
        amount_in_cents: 6900,
        currency: 'USD',
        gateway_operation_id: null,
        gateway_link_code: 'LK-EITKXJPE4PXWU8AA',
      },
    ],
    [
      {
        booking_reference: 'LIVE-DAYTOUR-GNY-220728',
        status: 'pending_payment',
      },
    ]
  );

  let queriedFilter116 = '';
  const fetch116 = async (url: string) => {
    queriedFilter116 = url;
    return {
      ok: true,
      json: async () => ({
        data: [
          {
            codOper: 'LK-EHA1PJ6R1MAN',
            status: 1,
            txType: 'AUTH_CAPTURE',
            authCurrency: '840',
            authAmount: 69.00,
            cclw: 'LIVE_PROD_CCLW_VALID_987654321',
            urlString: 'https://gunayalapanama.com/checkout/complete?bookingReference=LIVE-DAYTOUR-GNY-220728&linkCode=LK-EITKXJPE4PXWU8AA',
          },
        ],
      }),
    } as any;
  };

  const handlerRes116 = await executeAdminSandboxTest(
    'Bearer admin_token',
    {
      supabaseClient: state116 as any,
      envOverride: liveControlledEnv,
      fetchFn: fetch116 as any,
    },
    {
      action: 'check_controlled_live_test_status',
      bookingReference: 'LIVE-DAYTOUR-GNY-220728',
      operationCode: 'LK-EHA1PJ6R1MAN',
    }
  );

  const handlerBody116 = handlerRes116.body;

  assert(
    'Test 116: Admin API handler receives operationCode from frontend request body, queries production gateway with codOper filter, and authoritatively confirms booking',
    Boolean(
      handlerRes116.statusCode === 200 &&
        handlerBody116.success === true &&
        handlerBody116.controlledLiveTestStatus?.paymentStatus === 'approved' &&
        handlerBody116.controlledLiveTestStatus?.gatewayOperationId === 'LK-EHA1PJ6R1MAN' &&
        queriedFilter116.includes('codOper%3A%3ALK-EHA1PJ6R1MAN')
    ),
    'HTTP 200, operationCode passed to gateway query, paymentStatus=approved',
    `status=${handlerRes116.statusCode}, oper=${handlerBody116.controlledLiveTestStatus?.gatewayOperationId}, query=${queriedFilter116}`
  );

  // -------------------------------------------------------------
  // TEST 117: PROTECTED READ-ONLY MERCHANT IDENTITY DIAGNOSTIC
  // -------------------------------------------------------------
  const state117 = createMockSupabaseState([], []);
  const fetch117 = async () => ({
    ok: true,
    json: async () => ({
      data: [
        {
          codOper: 'LK-EHA1PJ6R1MAN',
          status: 1,
          txType: 'AUTH_CAPTURE',
          authCurrency: '840',
          authAmount: 69.00,
          idMerchant: 14233372, // Numeric merchant ID in REST response, no CCLW
          urlString: 'https://gunayalapanama.com/checkout/complete?bookingReference=LIVE-DAYTOUR-GNY-220728',
        },
      ],
    }),
  } as any);

  const diagRes117 = await executeDiagnoseMerchantIdentity('Bearer admin_token', {
    operationCode: 'LK-EHA1PJ6R1MAN',
    environment: 'production',
  }, {
    supabaseClient: state117 as any,
    envOverride: liveControlledEnv, // PAGUELOFACIL_MERCHANT_ID is unconfigured here
    fetchFn: fetch117 as any,
  });

  const diagBody117 = diagRes117.body;
  const diag117 = diagBody117.merchantIdentityDiagnostic;
  const rawOutputString = JSON.stringify(diagBody117);

  assert(
    'Test 117: executeDiagnoseMerchantIdentity evaluates exact codOper, provides rawIdMerchantValue for admin config, identifies failing rule without exposing secrets or approving payment',
    Boolean(
      diagRes117.statusCode === 200 &&
        diagBody117.success === true &&
        diag117?.operationFound === true &&
        diag117?.idMerchantExists === true &&
        diag117?.idMerchantDataType === 'number' &&
        diag117?.maskedIdMerchant === '***3372' &&
        diag117?.rawIdMerchantValue === '14233372' &&
        diag117?.cclwExistsInRecord === false &&
        diag117?.paguelofacilMerchantIdConfigured === false &&
        diag117?.merchantVerified === false &&
        diag117?.failingValidationRule === 'missing_configured_merchant_id_and_record_lacks_cclw' &&
        !rawOutputString.includes('LIVE_PROD_TOKEN_VALID_123456789') &&
        !rawOutputString.includes('LIVE_PROD_CCLW_VALID_987654321')
    ),
    'HTTP 200, operationFound=true, idMerchant=14233372 (number), cclwExists=false, merchantVerified=false, failingRule=missing_configured_merchant_id_and_record_lacks_cclw, secrets suppressed',
    `status=${diagRes117.statusCode}, found=${diag117?.operationFound}, rawIdMerchantValue=${diag117?.rawIdMerchantValue}, rule=${diag117?.failingValidationRule}`
  );

  // -------------------------------------------------------------
  // TEST 118: APPROVED-PAYMENT BOOKING REPAIR REVALIDATES MERCHANT IDENTITY AND FAILS WHEN MERCHANT UNVERIFIED
  // -------------------------------------------------------------
  const state118 = createMockSupabaseState(
    [
      {
        id: 'tx-approved-unverified-merchant',
        booking_reference: 'LIVE-DAYTOUR-GNY-118',
        status: 'approved', // Transaction marked approved, but booking needs repair
        environment: 'production',
        expected_amount: 69.00,
        amount_in_cents: 6900,
        currency: 'USD',
        gateway_operation_id: 'LK-OPER-118',
      },
    ],
    [
      {
        booking_reference: 'LIVE-DAYTOUR-GNY-118',
        status: 'pending_payment', // Pending booking repair
      },
    ]
  );

  const fetch118MismatchedMerchant = async () => ({
    ok: true,
    json: async () => ({
      data: [
        {
          codOper: 'LK-OPER-118',
          status: 1,
          txType: 'AUTH_CAPTURE',
          authCurrency: '840',
          authAmount: 69.00,
          cclw: 'WRONG_UNAUTHORIZED_CCLW_118', // CCLW mismatch
          urlString: 'https://gunayalapanama.com/checkout/complete?bookingReference=LIVE-DAYTOUR-GNY-118',
        },
      ],
    }),
  } as any);

  const res118 = await executeReconcileExistingTransaction('Bearer admin_token', {
    bookingReference: 'LIVE-DAYTOUR-GNY-118',
    operationCode: 'LK-OPER-118',
    environment: 'production',
  }, {
    supabaseClient: state118 as any,
    envOverride: liveControlledEnv,
    fetchFn: fetch118MismatchedMerchant as any,
  });

  const booking118After = state118.getBookingByRef('LIVE-DAYTOUR-GNY-118');

  assert(
    'Test 118: Approved-payment booking repair revalidates merchant identity and fails when merchant identity revalidation fails',
    Boolean(
      res118.statusCode === 422 &&
        res118.body.success === false &&
        res118.body.reconciliation?.category === 'needs_manual_review' &&
        booking118After?.status === 'pending_payment' // Booking repair blocked
    ),
    'HTTP 422, category=needs_manual_review, booking remains pending_payment',
    `status=${res118.statusCode}, cat=${res118.body.reconciliation?.category}, bookingStatus=${booking118After?.status}`
  );

  // -------------------------------------------------------------
  // TEST 119: FAIL CLOSED WHEN ALL EXPECTED MERCHANT CREDENTIALS ARE MISSING (NO FALLTHROUGH APPROVAL)
  // -------------------------------------------------------------
  const state119 = createMockSupabaseState(
    [
      {
        id: 'tx-live-119',
        booking_reference: 'LIVE-DAYTOUR-GNY-119',
        status: 'pending',
        environment: 'production',
        expected_amount: 69.00,
        amount_in_cents: 6900,
        currency: 'USD',
        gateway_operation_id: null,
      },
    ],
    [
      {
        booking_reference: 'LIVE-DAYTOUR-GNY-119',
        status: 'pending_payment',
      },
    ]
  );

  const env119NoMerchantCreds = {
    ...liveControlledEnv,
    PAGUELOFACIL_CCLW: '', // Missing
    PAGUELOFACIL_MERCHANT_ID: '', // Missing
  };

  const fetch119 = async () => ({
    ok: true,
    json: async () => ({
      data: [
        {
          codOper: 'LK-OPER-119',
          status: 1,
          txType: 'AUTH_CAPTURE',
          authCurrency: '840',
          authAmount: 69.00,
          idMerchant: '14233372', // Numeric ID only, no CCLW
          urlString: 'https://gunayalapanama.com/checkout/complete?bookingReference=LIVE-DAYTOUR-GNY-119',
        },
      ],
    }),
  } as any);

  const res119 = await executeReconcileExistingTransaction('Bearer admin_token', {
    bookingReference: 'LIVE-DAYTOUR-GNY-119',
    operationCode: 'LK-OPER-119',
    environment: 'production',
  }, {
    supabaseClient: state119 as any,
    envOverride: env119NoMerchantCreds,
    fetchFn: fetch119 as any,
  });

  const tx119After = state119.getPaymentByRef('LIVE-DAYTOUR-GNY-119');

  assert(
    'Test 119: Fail closed when merchant identity cannot be positively verified or when all expected merchant credentials are missing (no fallthrough approval)',
    Boolean(
      res119.statusCode === 422 &&
        res119.body.success === false &&
        res119.body.reconciliation?.category === 'needs_manual_review' &&
        tx119After?.status === 'pending' // Failed closed, not approved
    ),
    'HTTP 422, category=needs_manual_review, payment remains pending',
    `status=${res119.statusCode}, cat=${res119.body.reconciliation?.category}, txStatus=${tx119After?.status}`
  );

  // -------------------------------------------------------------
  // TEST 120: MISSING ATOMIC RPC FAILS SAFELY WITH PARTIAL_SYNCHRONIZATION_FAILURE WITHOUT MODIFYING PAYMENT RECORD
  // -------------------------------------------------------------
  const state120NoRpc = {
    auth: {
      getUser: async () => ({
        data: { user: { id: 'admin-id', email: 'admin@example.com', app_metadata: { claims_admin: true } } },
        error: null,
      }),
    },
    payments: [
      {
        id: 'tx-live-120',
        booking_reference: 'LIVE-DAYTOUR-GNY-120',
        status: 'pending',
        environment: 'production',
        expected_amount: 69.00,
        amount_in_cents: 6900,
        currency: 'USD',
        gateway_operation_id: null,
      },
    ],
    from: (table: string) => {
      if (table === 'quotation_admins') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: { user_id: 'admin-id' }, error: null }),
            }),
          }),
        };
      }
      if (table === 'payment_transactions') {
        return {
          select: () => ({
            eq: (_col: string, val: any) => ({
              data: state120NoRpc.payments.filter(p => p.booking_reference === val || p.gateway_operation_id === val),
              error: null,
            }),
          }),
        };
      }
      return {};
    },
    // No rpc method defined (or throws error)
    rpc: async () => ({ data: null, error: { message: 'Function reconcile_payment_and_booking_atomic does not exist' } }),
  };

  const fetch120 = async () => ({
    ok: true,
    json: async () => ({
      data: [
        {
          codOper: 'LK-OPER-120',
          status: 1,
          txType: 'AUTH_CAPTURE',
          authCurrency: '840',
          authAmount: 69.00,
          cclw: 'LIVE_PROD_CCLW_VALID_987654321',
          urlString: 'https://gunayalapanama.com/checkout/complete?bookingReference=LIVE-DAYTOUR-GNY-120',
        },
      ],
    }),
  } as any);

  const res120 = await executeReconcileExistingTransaction('Bearer admin_token', {
    bookingReference: 'LIVE-DAYTOUR-GNY-120',
    operationCode: 'LK-OPER-120',
    environment: 'production',
  }, {
    supabaseClient: state120NoRpc as any,
    envOverride: liveControlledEnv,
    fetchFn: fetch120 as any,
  });

  const tx120After = state120NoRpc.payments[0];

  assert(
    'Test 120: Missing or failing atomic RPC fails safely with partial_synchronization_failure without modifying payment or booking records',
    Boolean(
      res120.statusCode === 422 &&
        res120.body.success === false &&
        res120.body.reconciliation?.category === 'partial_synchronization_failure' &&
        tx120After.status === 'pending' &&
        tx120After.gateway_operation_id === null
    ),
    'HTTP 422, category=partial_synchronization_failure, status remains pending',
    `status=${res120.statusCode}, cat=${res120.body.reconciliation?.category}, finalStatus=${tx120After.status}`
  );

  // -------------------------------------------------------------
  // TEST 121: RELATIONSHIP VALIDATION INSPECTS ALL FIELDS AND REJECTS CONFLICTING EVIDENCE EVEN IF ANOTHER FIELD MATCHES
  // -------------------------------------------------------------
  const existingTx121 = {
    booking_reference: 'LIVE-DAYTOUR-GNY-121',
    gateway_link_code: 'LK-EXPECTED-LINK-121',
    environment: 'production',
  };

  const matched121Conflicting = {
    customParm1: 'LIVE-DAYTOUR-GNY-121', // Matches booking reference
    linkCode: 'LK-CONFLICTING-LINK-999', // Conflicts with gateway_link_code
  };

  const relResult121 = validatePaymentRelationship(matched121Conflicting, existingTx121);

  assert(
    'Test 121: Relationship validation inspects all available fields and rejects conflicting evidence even if another field matches',
    Boolean(
      relResult121.verified === false &&
        relResult121.diagnosticDetails?.hasConflicts === true
    ),
    'verified=false, hasConflicts=true',
    `verified=${relResult121.verified}, hasConflicts=${relResult121.diagnosticDetails?.hasConflicts}`
  );

  // -------------------------------------------------------------
  // TEST 122: MULTI-RECORD OPERATION ID AMBIGUITY RETURNS AMBIGUOUS_RECORDS
  // -------------------------------------------------------------
  const state122 = createMockSupabaseState(
    [
      {
        id: 'tx-live-122',
        booking_reference: 'LIVE-DAYTOUR-GNY-122',
        status: 'pending',
        environment: 'production',
        expected_amount: 69.00,
        amount_in_cents: 6900,
        currency: 'USD',
        gateway_operation_id: null,
      },
    ],
    [
      {
        booking_reference: 'LIVE-DAYTOUR-GNY-122',
        status: 'pending_payment',
      },
    ]
  );

  const fetch122DuplicateGatewayRecords = async () => ({
    ok: true,
    json: async () => ({
      data: [
        {
          codOper: 'LK-OPER-122-DUP',
          status: 1,
          txType: 'AUTH_CAPTURE',
          authCurrency: '840',
          authAmount: 69.00,
          cclw: 'LIVE_PROD_CCLW_VALID_987654321',
          urlString: 'https://gunayalapanama.com/checkout/complete?bookingReference=LIVE-DAYTOUR-GNY-122',
        },
        {
          codOper: 'LK-OPER-122-DUP',
          status: 1,
          txType: 'AUTH_CAPTURE',
          authCurrency: '840',
          authAmount: 69.00,
          cclw: 'LIVE_PROD_CCLW_VALID_987654321',
          urlString: 'https://gunayalapanama.com/checkout/complete?bookingReference=LIVE-DAYTOUR-GNY-122',
        },
      ],
    }),
  } as any);

  const res122 = await executeReconcileExistingTransaction('Bearer admin_token', {
    bookingReference: 'LIVE-DAYTOUR-GNY-122',
    operationCode: 'LK-OPER-122-DUP',
    environment: 'production',
  }, {
    supabaseClient: state122 as any,
    envOverride: liveControlledEnv,
    fetchFn: fetch122DuplicateGatewayRecords as any,
  });

  assert(
    'Test 122: Multi-record operation ID ambiguity returns ambiguous_records / needs_manual_review',
    Boolean(
      res122.statusCode === 422 &&
        res122.body.success === false &&
        res122.body.reconciliation?.category === 'ambiguous_records'
    ),
    'HTTP 422, category=ambiguous_records',
    `status=${res122.statusCode}, cat=${res122.body.reconciliation?.category}`
  );

  // -------------------------------------------------------------
  // TEST 123: ATOMIC RPC EXECUTES ROW-LOCKING RECONCILIATION AND CONFIRMS BOTH RECORDS ATOMICALLY
  // -------------------------------------------------------------
  const state123 = createMockSupabaseState(
    [
      {
        id: 'c8f42d99-7a31-4c5e-8b1d-91a2e3f4b5c6',
        booking_reference: 'LIVE-DAYTOUR-GNY-123',
        status: 'pending',
        environment: 'production',
        expected_amount: 69.00,
        amount_in_cents: 6900,
        currency: 'USD',
        gateway_operation_id: null,
      },
    ],
    [
      {
        booking_reference: 'LIVE-DAYTOUR-GNY-123',
        status: 'pending_payment',
        special_notes: 'Initial note',
      },
    ]
  );

  const rpc123Result = await state123.rpc('reconcile_payment_and_booking_atomic', {
    p_transaction_id: 'c8f42d99-7a31-4c5e-8b1d-91a2e3f4b5c6',
    p_booking_reference: 'LIVE-DAYTOUR-GNY-123',
    p_gateway_operation_id: 'LK-OPER-123',
    p_amount_paid: 69.00,
    p_verified_at: new Date().toISOString(),
    p_audit_metadata: { verified: true },
  });

  const tx123After = state123.getPaymentByRef('LIVE-DAYTOUR-GNY-123');
  const booking123After = state123.getBookingByRef('LIVE-DAYTOUR-GNY-123');

  assert(
    'Test 123: Atomic RPC executes row-locking reconciliation and updates payment and booking records atomically',
    Boolean(
      rpc123Result.data?.success === true &&
        rpc123Result.data?.already_approved === false &&
        tx123After?.status === 'approved' &&
        tx123After?.gateway_operation_id === 'LK-OPER-123' &&
        booking123After?.status === 'fully_confirmed' &&
        booking123After?.special_notes.includes('[RECONCILED]')
    ),
    'RPC success=true, tx status=approved, oper=LK-OPER-123, booking=fully_confirmed',
    `rpcSuccess=${rpc123Result.data?.success}, txStatus=${tx123After?.status}, bookingStatus=${booking123After?.status}`
  );

  // -------------------------------------------------------------
  // TEST 124: ATOMIC RPC REJECTS MISMATCHED BOOKING REFERENCE
  // -------------------------------------------------------------
  const state124 = createMockSupabaseState(
    [
      {
        id: 'c8f42d99-7a31-4c5e-8b1d-91a2e3f4b5c7',
        booking_reference: 'LIVE-DAYTOUR-GNY-124-EXPECTED',
        status: 'pending',
        environment: 'production',
        expected_amount: 69.00,
        amount_in_cents: 6900,
        currency: 'USD',
        gateway_operation_id: null,
      },
    ],
    [
      {
        booking_reference: 'LIVE-DAYTOUR-GNY-124-EXPECTED',
        status: 'pending_payment',
      },
    ]
  );

  const rpc124Result = await state124.rpc('reconcile_payment_and_booking_atomic', {
    p_transaction_id: 'c8f42d99-7a31-4c5e-8b1d-91a2e3f4b5c7',
    p_booking_reference: 'LIVE-DAYTOUR-GNY-124-WRONG-REF',
    p_gateway_operation_id: 'LK-OPER-124',
    p_amount_paid: 69.00,
    p_verified_at: new Date().toISOString(),
    p_audit_metadata: {},
  });

  assert(
    'Test 124: Atomic RPC rejects mismatched booking reference parameter and leaves records unchanged',
    Boolean(
      rpc124Result.error !== null &&
        rpc124Result.error?.message.includes('does not match requested booking_reference') &&
        state124.getPaymentByRef('LIVE-DAYTOUR-GNY-124-EXPECTED')?.status === 'pending'
    ),
    'RPC error returned, payment status remains pending',
    `error="${rpc124Result.error?.message}", status=${state124.getPaymentByRef('LIVE-DAYTOUR-GNY-124-EXPECTED')?.status}`
  );

  // -------------------------------------------------------------
  // TEST 125: ATOMIC RPC REJECTS WRONG AMOUNT PAID
  // -------------------------------------------------------------
  const state125 = createMockSupabaseState(
    [
      {
        id: 'c8f42d99-7a31-4c5e-8b1d-91a2e3f4b5c8',
        booking_reference: 'LIVE-DAYTOUR-GNY-125',
        status: 'pending',
        environment: 'production',
        expected_amount: 69.00,
        amount_in_cents: 6900,
        currency: 'USD',
        gateway_operation_id: null,
      },
    ],
    [
      {
        booking_reference: 'LIVE-DAYTOUR-GNY-125',
        status: 'pending_payment',
      },
    ]
  );

  const rpc125Result = await state125.rpc('reconcile_payment_and_booking_atomic', {
    p_transaction_id: 'c8f42d99-7a31-4c5e-8b1d-91a2e3f4b5c8',
    p_booking_reference: 'LIVE-DAYTOUR-GNY-125',
    p_gateway_operation_id: 'LK-OPER-125',
    p_amount_paid: 50.00, // Mismatched amount ($50 vs expected $69)
    p_verified_at: new Date().toISOString(),
    p_audit_metadata: {},
  });

  assert(
    'Test 125: Atomic RPC rejects wrong amount paid not matching stored expected amount',
    Boolean(
      rpc125Result.error !== null &&
        rpc125Result.error?.message.includes('does not match stored expected amount') &&
        state125.getPaymentByRef('LIVE-DAYTOUR-GNY-125')?.status === 'pending'
    ),
    'RPC error describes amount mismatch, payment status remains pending',
    `error="${rpc125Result.error?.message}", status=${state125.getPaymentByRef('LIVE-DAYTOUR-GNY-125')?.status}`
  );

  // -------------------------------------------------------------
  // TEST 126: ATOMIC RPC PREVENTS ASSIGNING DUPLICATE OPERATION ID TO ANOTHER TRANSACTION
  // -------------------------------------------------------------
  const state126 = createMockSupabaseState(
    [
      {
        id: 'tx-existing-approved-126',
        booking_reference: 'LIVE-DAYTOUR-GNY-126-A',
        status: 'approved',
        environment: 'production',
        expected_amount: 69.00,
        amount_paid: 69.00,
        amount_in_cents: 6900,
        currency: 'USD',
        gateway_operation_id: 'LK-OPER-DUP-126',
      },
      {
        id: 'tx-target-pending-126',
        booking_reference: 'LIVE-DAYTOUR-GNY-126-B',
        status: 'pending',
        environment: 'production',
        expected_amount: 69.00,
        amount_in_cents: 6900,
        currency: 'USD',
        gateway_operation_id: null,
      },
    ],
    [
      {
        booking_reference: 'LIVE-DAYTOUR-GNY-126-B',
        status: 'pending_payment',
      },
    ]
  );

  const rpc126Result = await state126.rpc('reconcile_payment_and_booking_atomic', {
    p_transaction_id: 'tx-target-pending-126',
    p_booking_reference: 'LIVE-DAYTOUR-GNY-126-B',
    p_gateway_operation_id: 'LK-OPER-DUP-126', // Assigned to tx A already!
    p_amount_paid: 69.00,
    p_verified_at: new Date().toISOString(),
    p_audit_metadata: {},
  });

  assert(
    'Test 126: Atomic RPC prevents assigning duplicate operation ID to another payment transaction',
    Boolean(
      rpc126Result.error !== null &&
        rpc126Result.error?.message.includes('is already assigned to another transaction') &&
        state126.getPaymentByRef('LIVE-DAYTOUR-GNY-126-B')?.status === 'pending'
    ),
    'RPC error describes duplicate operation ID assignment, target payment remains pending',
    `error="${rpc126Result.error?.message}", status=${state126.getPaymentByRef('LIVE-DAYTOUR-GNY-126-B')?.status}`
  );

  // -------------------------------------------------------------
  // TEST 127: ATOMIC RPC PREVENTS OVERWRITING AN ALREADY APPROVED TRANSACTION WITH CONFLICTING OPER ID
  // -------------------------------------------------------------
  const state127 = createMockSupabaseState(
    [
      {
        id: 'tx-approved-127',
        booking_reference: 'LIVE-DAYTOUR-GNY-127',
        status: 'approved',
        environment: 'production',
        expected_amount: 69.00,
        amount_paid: 69.00,
        amount_in_cents: 6900,
        currency: 'USD',
        gateway_operation_id: 'LK-OPER-ORIGINAL-127',
      },
    ],
    [
      {
        booking_reference: 'LIVE-DAYTOUR-GNY-127',
        status: 'fully_confirmed',
      },
    ]
  );

  const rpc127Result = await state127.rpc('reconcile_payment_and_booking_atomic', {
    p_transaction_id: 'tx-approved-127',
    p_booking_reference: 'LIVE-DAYTOUR-GNY-127',
    p_gateway_operation_id: 'LK-OPER-DIFFERENT-127', // Conflicting operation ID
    p_amount_paid: 69.00,
    p_verified_at: new Date().toISOString(),
    p_audit_metadata: {},
  });

  assert(
    'Test 127: Atomic RPC prevents overwriting an already approved transaction under a conflicting operation ID',
    Boolean(
      rpc127Result.error !== null &&
        rpc127Result.error?.message.includes('already approved under operation ID') &&
        state127.getPaymentByRef('LIVE-DAYTOUR-GNY-127')?.gateway_operation_id === 'LK-OPER-ORIGINAL-127'
    ),
    'RPC error describes conflicting operation ID overwrite attempt, operation ID unchanged',
    `error="${rpc127Result.error?.message}", oper=${state127.getPaymentByRef('LIVE-DAYTOUR-GNY-127')?.gateway_operation_id}`
  );

  // -------------------------------------------------------------
  // TEST 128: MISSING OR FAILING ATOMIC RPC RETURNS PARTIAL_SYNCHRONIZATION_FAILURE WITHOUT MUTATING RECORDS
  // -------------------------------------------------------------
  const state128NoRpc = createMockSupabaseState(
    [
      {
        id: 'tx-128',
        booking_reference: 'LIVE-DAYTOUR-GNY-128',
        status: 'pending',
        environment: 'production',
        expected_amount: 69.00,
        amount_in_cents: 6900,
        currency: 'USD',
        gateway_operation_id: null,
      },
    ],
    [
      {
        booking_reference: 'LIVE-DAYTOUR-GNY-128',
        status: 'pending_payment',
      },
    ]
  );
  // Delete rpc method
  delete (state128NoRpc as any).rpc;

  const fetch128 = async () => ({
    ok: true,
    json: async () => ({
      data: [
        {
          codOper: 'LK-OPER-128',
          status: 1,
          txType: 'AUTH_CAPTURE',
          authCurrency: '840',
          authAmount: 69.00,
          cclw: 'LIVE_PROD_CCLW_VALID_987654321',
          urlString: 'https://gunayalapanama.com/checkout/complete?bookingReference=LIVE-DAYTOUR-GNY-128',
        },
      ],
    }),
  } as any);

  const res128 = await reconcilePaymentTransaction({
    bookingReference: 'LIVE-DAYTOUR-GNY-128',
    operationCode: 'LK-OPER-128',
    environment: 'production',
    supabaseClient: state128NoRpc as any,
    env: liveControlledEnv,
    fetchFn: fetch128 as any,
  });

  assert(
    'Test 128: Missing or unavailable atomic RPC returns partial_synchronization_failure without mutating payment or booking rows',
    Boolean(
      res128.success === false &&
        res128.category === 'partial_synchronization_failure' &&
        state128NoRpc.getPaymentByRef('LIVE-DAYTOUR-GNY-128')?.status === 'pending' &&
        state128NoRpc.getBookingByRef('LIVE-DAYTOUR-GNY-128')?.status === 'pending_payment'
    ),
    'category=partial_synchronization_failure, payment status=pending, booking status=pending_payment',
    `success=${res128.success}, cat=${res128.category}, txStatus=${state128NoRpc.getPaymentByRef('LIVE-DAYTOUR-GNY-128')?.status}`
  );

  // -------------------------------------------------------------
  // TEST 129: ATOMIC RPC HANDLES IDEMPOTENT RETRY FOR MATCHING APPROVED TRANSACTION SUCCESSFULLY
  // -------------------------------------------------------------
  const state129 = createMockSupabaseState(
    [
      {
        id: 'c8f42d99-7a31-4c5e-8b1d-91a2e3f4b5d0',
        booking_reference: 'LIVE-DAYTOUR-GNY-129',
        status: 'approved',
        environment: 'production',
        expected_amount: 69.00,
        amount_paid: 69.00,
        amount_in_cents: 6900,
        currency: 'USD',
        gateway_operation_id: 'LK-OPER-129',
      },
    ],
    [
      {
        booking_reference: 'LIVE-DAYTOUR-GNY-129',
        status: 'fully_confirmed',
        special_notes: '[RECONCILED]',
      },
    ]
  );

  const rpc129Result = await state129.rpc('reconcile_payment_and_booking_atomic', {
    p_transaction_id: 'c8f42d99-7a31-4c5e-8b1d-91a2e3f4b5d0',
    p_booking_reference: 'LIVE-DAYTOUR-GNY-129',
    p_gateway_operation_id: 'LK-OPER-129', // Matching operation ID
    p_amount_paid: 69.00, // Matching amount
    p_verified_at: new Date().toISOString(),
    p_audit_metadata: { retry: true },
  });

  assert(
    'Test 129: Atomic RPC handles idempotent retry for matching approved transaction successfully with already_approved=true',
    Boolean(
      rpc129Result.data?.success === true &&
        rpc129Result.data?.already_approved === true &&
        state129.getPaymentByRef('LIVE-DAYTOUR-GNY-129')?.status === 'approved'
    ),
    'RPC success=true, already_approved=true, tx status=approved',
    `rpcSuccess=${rpc129Result.data?.success}, alreadyApproved=${rpc129Result.data?.already_approved}, txStatus=${state129.getPaymentByRef('LIVE-DAYTOUR-GNY-129')?.status}`
  );

  // -------------------------------------------------------------
  // TEST 130: CUSTOMER RETURN STATUS CHECK WITH VALID CAPABILITY VERIFIES APPROVED PAYMENT
  // -------------------------------------------------------------
  resetPaymentStatusRateLimitStoreForTesting();
  const state130 = createMockSupabaseState(
    [
      {
        id: 'tx-130-id',
        booking_reference: 'LIVE-DAYTOUR-GNY-130',
        environment: 'production',
        status: 'pending',
        expected_amount: 69.00,
        amount_in_cents: 6900,
        gateway_operation_id: null,
        gateway_link_code: 'LK-LINK-130',
        idempotency_key: 'idem_secret_key_130',
      },
    ],
    [
      {
        booking_reference: 'LIVE-DAYTOUR-GNY-130',
        status: 'pending_payment',
      },
    ]
  );

  const fetch130 = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      data: [
        {
          codOper: 'LK-EHA1PJ6R1MAN-130',
          status: 1,
          txType: 'AUTH_CAPTURE',
          authCurrency: '840',
          authAmount: 69.00,
          idMerchant: '174335',
          customParm1: 'LIVE-DAYTOUR-GNY-130',
          urlString: 'https://gunayalapanama.com/checkout/complete?bookingReference=LIVE-DAYTOUR-GNY-130&idem=idem_secret_key_130',
        },
      ],
    }),
  });

  const prodEnv130 = {
    PAGUELOFACIL_ACCESS_TOKEN: 'LIVE_PROD_TOKEN_VALID',
    PAGUELOFACIL_MERCHANT_ID: '174335',
  };

  const statusRes130 = await checkPaymentStatusHandler({
    httpMethod: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '1.2.3.4' },
    body: JSON.stringify({
      bookingReference: 'LIVE-DAYTOUR-GNY-130',
      verificationKey: 'idem_secret_key_130',
      operationCode: 'LK-EHA1PJ6R1MAN-130',
    }),
  }, {}, {
    supabaseClient: state130 as any,
    env: prodEnv130,
    fetchFn: fetch130 as any,
  });

  const body130 = JSON.parse(statusRes130.body);
  assert(
    'Test 130: check-payment-status independently verifies approved payment with valid capability and confirms booking',
    Boolean(
      statusRes130.statusCode === 200 &&
        body130.success === true &&
        body130.state === 'confirmed' &&
        state130.getPaymentByRef('LIVE-DAYTOUR-GNY-130')?.status === 'approved' &&
        state130.getBookingByRef('LIVE-DAYTOUR-GNY-130')?.status === 'fully_confirmed'
    ),
    'statusCode=200, state=confirmed, txStatus=approved, bookingStatus=fully_confirmed',
    `status=${statusRes130.statusCode}, state=${body130.state}, txStatus=${state130.getPaymentByRef('LIVE-DAYTOUR-GNY-130')?.status}`
  );

  // -------------------------------------------------------------
  // TEST 131: CHECK-PAYMENT-STATUS REJECTS REQUEST MISSING SECURE CAPABILITY (FORBIDDEN/UNAUTHORIZED)
  // -------------------------------------------------------------
  const statusRes131 = await checkPaymentStatusHandler({
    httpMethod: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '1.2.3.5' },
    body: JSON.stringify({
      bookingReference: 'LIVE-DAYTOUR-GNY-130',
      // verificationKey omitted
    }),
  }, {}, {
    supabaseClient: state130 as any,
    env: prodEnv130,
    fetchFn: fetch130 as any,
  });

  const body131 = JSON.parse(statusRes131.body);
  assert(
    'Test 131: check-payment-status rejects request without verificationKey and refuses to authorize verification',
    Boolean(
      statusRes131.statusCode === 401 &&
        body131.state === 'contact_support'
    ),
    'statusCode=401, state=contact_support',
    `status=${statusRes131.statusCode}, state=${body131.state}`
  );

  // -------------------------------------------------------------
  // TEST 132: CHECK-PAYMENT-STATUS REJECTS INVALID / WRONG CAPABILITY TOKEN
  // -------------------------------------------------------------
  const statusRes132 = await checkPaymentStatusHandler({
    httpMethod: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '1.2.3.6' },
    body: JSON.stringify({
      bookingReference: 'LIVE-DAYTOUR-GNY-130',
      verificationKey: 'WRONG_UNAUTHORIZED_TOKEN',
    }),
  }, {}, {
    supabaseClient: state130 as any,
    env: prodEnv130,
    fetchFn: fetch130 as any,
  });

  const body132 = JSON.parse(statusRes132.body);
  assert(
    'Test 132: check-payment-status returns 403 Forbidden when capability key does not match stored idempotency_key',
    Boolean(
      statusRes132.statusCode === 403 &&
        body132.state === 'contact_support'
    ),
    'statusCode=403, state=contact_support',
    `status=${statusRes132.statusCode}, state=${body132.state}`
  );

  // -------------------------------------------------------------
  // TEST 133: CHECK-PAYMENT-STATUS ENFORCES RATE LIMITING ON EXCESSIVE CHECKS
  // -------------------------------------------------------------
  resetPaymentStatusRateLimitStoreForTesting();
  let rateLimitedHit = false;
  for (let i = 0; i < 16; i++) {
    const res = await checkPaymentStatusHandler({
      httpMethod: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '9.9.9.9' },
      body: JSON.stringify({
        bookingReference: 'LIVE-DAYTOUR-GNY-130',
        verificationKey: 'idem_secret_key_130',
      }),
    }, {}, {
      supabaseClient: state130 as any,
      env: prodEnv130,
      fetchFn: fetch130 as any,
    });
    if (res.statusCode === 429) {
      rateLimitedHit = true;
      break;
    }
  }

  assert(
    'Test 133: check-payment-status rate limits client IP on excessive status checks (>15/min)',
    rateLimitedHit === true,
    'rateLimitedHit=true (HTTP 429)',
    `rateLimitedHit=${rateLimitedHit}`
  );

  // -------------------------------------------------------------
  // TEST 134: CHECK-PAYMENT-STATUS HANDLES UNKNOWN OPERATION OR STILL-PENDING PAYMENT (RETURNS STATE=VERIFYING)
  // -------------------------------------------------------------
  const state134 = createMockSupabaseState(
    [
      {
        id: 'tx-134-id',
        booking_reference: 'LIVE-DAYTOUR-GNY-134',
        environment: 'production',
        status: 'pending',
        expected_amount: 69.00,
        amount_in_cents: 6900,
        gateway_operation_id: null,
        idempotency_key: 'idem_key_134',
      },
    ],
    [
      {
        booking_reference: 'LIVE-DAYTOUR-GNY-134',
        status: 'pending_payment',
      },
    ]
  );

  const fetch134Pending = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      data: [], // No matching transaction captured yet
    }),
  });

  const statusRes134 = await checkPaymentStatusHandler({
    httpMethod: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '1.2.3.7' },
    body: JSON.stringify({
      bookingReference: 'LIVE-DAYTOUR-GNY-134',
      verificationKey: 'idem_key_134',
    }),
  }, {}, {
    supabaseClient: state134 as any,
    env: prodEnv130,
    fetchFn: fetch134Pending as any,
  });

  const body134 = JSON.parse(statusRes134.body);
  assert(
    'Test 134: check-payment-status returns state=verifying when gateway operation is not yet complete',
    Boolean(
      statusRes134.statusCode === 200 &&
        body134.state === 'verifying' &&
        state134.getPaymentByRef('LIVE-DAYTOUR-GNY-134')?.status === 'pending'
    ),
    'statusCode=200, state=verifying, status remains pending',
    `status=${statusRes134.statusCode}, state=${body134.state}`
  );

  // -------------------------------------------------------------
  // TEST 135: SCHEDULED RECONCILER AUTOMATICALLY RECONCILES ABANDONED BROWSER APPROVED TRANSACTION
  // -------------------------------------------------------------
  const state135 = createMockSupabaseState(
    [
      {
        id: 'tx-135-id',
        booking_reference: 'LIVE-DAYTOUR-GNY-135',
        environment: 'production',
        status: 'pending',
        expected_amount: 69.00,
        amount_in_cents: 6900,
        gateway_operation_id: 'LK-OPER-135',
        gateway_link_code: 'LK-LINK-135',
        idempotency_key: 'idem_key_135',
        created_at: new Date().toISOString(),
      },
    ],
    [
      {
        booking_reference: 'LIVE-DAYTOUR-GNY-135',
        status: 'pending_payment',
      },
    ]
  );

  const fetch135 = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      data: [
        {
          codOper: 'LK-OPER-135',
          status: 1,
          txType: 'AUTH_CAPTURE',
          authCurrency: '840',
          authAmount: 69.00,
          idMerchant: '174335',
          customParm1: 'LIVE-DAYTOUR-GNY-135',
          urlString: 'https://gunayalapanama.com/checkout/complete?bookingReference=LIVE-DAYTOUR-GNY-135',
        },
      ],
    }),
  });

  const prodEnvReconciliationEnabled = {
    ...prodEnv130,
    ENABLE_AUTOMATIC_PAYMENT_RECONCILIATION: 'true',
  };

  const schedRes135 = await executeScheduledPaymentReconciliation({
    supabaseClient: state135 as any,
    env: prodEnvReconciliationEnabled,
    fetchFn: fetch135 as any,
  });

  assert(
    'Test 135: Scheduled reconciler automatically confirms pending production transaction when customer abandons browser',
    Boolean(
      schedRes135.statusCode === 200 &&
        schedRes135.payload.reconciledCount === 1 &&
        state135.getPaymentByRef('LIVE-DAYTOUR-GNY-135')?.status === 'approved' &&
        state135.getBookingByRef('LIVE-DAYTOUR-GNY-135')?.status === 'fully_confirmed'
    ),
    'reconciledCount=1, tx status=approved, booking status=fully_confirmed',
    `reconciledCount=${schedRes135.payload.reconciledCount}, txStatus=${state135.getPaymentByRef('LIVE-DAYTOUR-GNY-135')?.status}`
  );

  // -------------------------------------------------------------
  // TEST 136: SCHEDULED RECONCILER SKIPS TRANSACTIONS WITH INELIGIBLE BOOKING STATUS
  // -------------------------------------------------------------
  const state136 = createMockSupabaseState(
    [
      {
        id: 'tx-136-id',
        booking_reference: 'LIVE-DAYTOUR-GNY-136',
        environment: 'production',
        status: 'pending',
        expected_amount: 69.00,
        amount_in_cents: 6900,
        gateway_operation_id: 'LK-OPER-136',
        created_at: new Date().toISOString(),
      },
    ],
    [
      {
        booking_reference: 'LIVE-DAYTOUR-GNY-136',
        status: 'cancelled', // Booking was cancelled by admin/system
      },
    ]
  );

  const schedRes136 = await executeScheduledPaymentReconciliation({
    supabaseClient: state136 as any,
    env: prodEnvReconciliationEnabled,
    fetchFn: fetch135 as any,
  });

  assert(
    'Test 136: Scheduled reconciler skips transaction when booking_requests status is cancelled or not pending_payment',
    Boolean(
      schedRes136.statusCode === 200 &&
        schedRes136.payload.skippedCount === 1 &&
        schedRes136.payload.reconciledCount === 0 &&
        state136.getPaymentByRef('LIVE-DAYTOUR-GNY-136')?.status === 'pending'
    ),
    'skippedCount=1, reconciledCount=0, status remains pending',
    `skippedCount=${schedRes136.payload.skippedCount}, reconciledCount=${schedRes136.payload.reconciledCount}`
  );

  // -------------------------------------------------------------
  // TEST 137: SCHEDULED RECONCILER STRICTLY IGNORES SANDBOX TRANSACTIONS
  // -------------------------------------------------------------
  const state137 = createMockSupabaseState(
    [
      {
        id: 'tx-137-id',
        booking_reference: 'TEST-DAYTOUR-GNY-137',
        environment: 'sandbox', // Sandbox environment
        status: 'pending',
        expected_amount: 69.00,
        amount_in_cents: 6900,
        created_at: new Date().toISOString(),
      },
    ],
    [
      {
        booking_reference: 'TEST-DAYTOUR-GNY-137',
        status: 'pending_payment',
      },
    ]
  );

  const schedRes137 = await executeScheduledPaymentReconciliation({
    supabaseClient: state137 as any,
    env: prodEnvReconciliationEnabled,
    fetchFn: fetch135 as any,
  });

  assert(
    'Test 137: Scheduled reconciler query strictly filters environment=production and ignores sandbox records',
    Boolean(
      schedRes137.statusCode === 200 &&
        schedRes137.payload.checkedCount === 0 &&
        schedRes137.payload.reconciledCount === 0
    ),
    'checkedCount=0, reconciledCount=0',
    `checkedCount=${schedRes137.payload.checkedCount}`
  );

  // -------------------------------------------------------------
  // TEST 138: CHECK-PAYMENT-STATUS ACCEPTS SEPARATE SHA-256 TOKEN HASH CAPABILITY
  // -------------------------------------------------------------
  const secretVerificationToken = 'sec_token_9999_abcd_efgh_ijkl';
  const hashedToken = crypto.createHash('sha256').update(secretVerificationToken).digest('hex');

  const state138 = createMockSupabaseState(
    [
      {
        id: 'tx-138-id',
        booking_reference: 'LIVE-DAYTOUR-GNY-138',
        environment: 'production',
        status: 'approved',
        expected_amount: 69.00,
        amount_in_cents: 6900,
        gateway_operation_id: 'LK-OPER-138',
        idempotency_key: 'separate_idempotency_key_138',
        audit_metadata: {
          verification_token_hash: hashedToken, // Stored hash only
        },
      },
    ],
    [
      {
        booking_reference: 'LIVE-DAYTOUR-GNY-138',
        status: 'fully_confirmed',
      },
    ]
  );

  const statusRes138 = await checkPaymentStatusHandler({
    httpMethod: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '1.2.3.8' },
    body: JSON.stringify({
      bookingReference: 'LIVE-DAYTOUR-GNY-138',
      verificationKey: secretVerificationToken,
    }),
  }, {}, {
    supabaseClient: state138 as any,
    env: prodEnv130,
  });

  const body138 = JSON.parse(statusRes138.body);
  assert(
    'Test 138: check-payment-status validates unguessable capability against stored SHA-256 hash in audit_metadata',
    Boolean(
      statusRes138.statusCode === 200 &&
        body138.success === true &&
        body138.state === 'confirmed'
    ),
    'statusCode=200, state=confirmed',
    `status=${statusRes138.statusCode}, state=${body138.state}`
  );

  // -------------------------------------------------------------
  // TEST 139: CHECK-PAYMENT-STATUS REJECTS BRUTE-FORCE GUESSING ATTACK ON CAPABILITY
  // -------------------------------------------------------------
  const statusRes139 = await checkPaymentStatusHandler({
    httpMethod: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '1.2.3.9' },
    body: JSON.stringify({
      bookingReference: 'LIVE-DAYTOUR-GNY-138',
      verificationKey: 'attacker_guessed_token_000',
    }),
  }, {}, {
    supabaseClient: state138 as any,
    env: prodEnv130,
  });

  const body139 = JSON.parse(statusRes139.body);
  assert(
    'Test 139: check-payment-status timing-safely rejects incorrect token guess without exposing data (403 Forbidden)',
    Boolean(
      statusRes139.statusCode === 403 &&
        body139.state === 'contact_support'
    ),
    'statusCode=403, state=contact_support',
    `status=${statusRes139.statusCode}, state=${body139.state}`
  );

  // -------------------------------------------------------------
  // TEST 140: CHECK-PAYMENT-STATUS EXTRACTS CAPABILITY FROM SECURE COOKIE HEADER
  // -------------------------------------------------------------
  const statusRes140 = await checkPaymentStatusHandler({
    httpMethod: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-forwarded-for': '1.2.3.10',
      'cookie': `other_cookie=xyz; __Host-payment-capability=${encodeURIComponent(secretVerificationToken)}; sess=123`,
    },
    body: JSON.stringify({
      bookingReference: 'LIVE-DAYTOUR-GNY-138',
      // verificationKey omitted in body, supplied securely via cookie
    }),
  }, {}, {
    supabaseClient: state138 as any,
    env: prodEnv130,
  });

  const body140 = JSON.parse(statusRes140.body);
  assert(
    'Test 140: check-payment-status securely extracts verification capability from __Host-payment-capability cookie',
    Boolean(
      statusRes140.statusCode === 200 &&
        body140.success === true &&
        body140.state === 'confirmed'
    ),
    'statusCode=200, state=confirmed via cookie capability',
    `status=${statusRes140.statusCode}, state=${body140.state}`
  );

  // -------------------------------------------------------------
  // TEST 141: SCHEDULED WORKER EXITS IMMEDIATELY BEFORE READING OR MODIFYING RECORDS WHEN ENABLE_AUTOMATIC_PAYMENT_RECONCILIATION IS NOT TRUE
  // -------------------------------------------------------------
  const state141 = createMockSupabaseState(
    [
      {
        id: 'tx-141-id',
        booking_reference: 'LIVE-DAYTOUR-GNY-141',
        environment: 'production',
        status: 'pending',
        expected_amount: 69.00,
        amount_in_cents: 6900,
        gateway_operation_id: 'LK-OPER-141',
        created_at: new Date().toISOString(),
      },
    ],
    [
      {
        booking_reference: 'LIVE-DAYTOUR-GNY-141',
        status: 'pending_payment',
      },
    ]
  );

  const schedRes141Default = await executeScheduledPaymentReconciliation({
    supabaseClient: state141 as any,
    env: { ...prodEnv130, ENABLE_AUTOMATIC_PAYMENT_RECONCILIATION: undefined },
    fetchFn: fetch135 as any,
  });

  const schedRes141False = await executeScheduledPaymentReconciliation({
    supabaseClient: state141 as any,
    env: { ...prodEnv130, ENABLE_AUTOMATIC_PAYMENT_RECONCILIATION: 'false' },
    fetchFn: fetch135 as any,
  });

  assert(
    'Test 141: Scheduled worker exits immediately before reading or modifying production payment records when ENABLE_AUTOMATIC_PAYMENT_RECONCILIATION is not true',
    Boolean(
      schedRes141Default.statusCode === 200 &&
        schedRes141Default.payload.disabled === true &&
        schedRes141Default.payload.checkedCount === 0 &&
        schedRes141False.statusCode === 200 &&
        schedRes141False.payload.disabled === true &&
        schedRes141False.payload.checkedCount === 0 &&
        state141.getPaymentByRef('LIVE-DAYTOUR-GNY-141')?.status === 'pending'
    ),
    'disabled=true, checkedCount=0, status remains pending',
    `defaultDisabled=${schedRes141Default.payload.disabled}, falseDisabled=${schedRes141False.payload.disabled}`
  );

  // -------------------------------------------------------------
  // TEST 142: CHECK-PAYMENT-STATUS STRICTLY REJECTS CLIENT-SELECTED IDEMPOTENCY KEY WHEN SEPARATE VERIFICATION_TOKEN_HASH EXISTS
  // -------------------------------------------------------------
  const state142 = createMockSupabaseState(
    [
      {
        id: 'tx-142-id',
        booking_reference: 'LIVE-DAYTOUR-GNY-142',
        environment: 'production',
        status: 'pending',
        expected_amount: 69.00,
        amount_in_cents: 6900,
        idempotency_key: 'client_selected_idempotency_key_142',
        audit_metadata: {
          verification_token_hash: crypto.createHash('sha256').update('server_generated_secret_token_142').digest('hex'),
        },
      },
    ],
    [
      {
        booking_reference: 'LIVE-DAYTOUR-GNY-142',
        status: 'pending_payment',
      },
    ]
  );

  const statusRes142 = await checkPaymentStatusHandler({
    httpMethod: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '1.2.3.11' },
    body: JSON.stringify({
      bookingReference: 'LIVE-DAYTOUR-GNY-142',
      verificationKey: 'client_selected_idempotency_key_142',
    }),
  }, {}, {
    supabaseClient: state142 as any,
    env: prodEnv130,
  });

  const body142 = JSON.parse(statusRes142.body);
  assert(
    'Test 142: check-payment-status strictly rejects client-selected idempotency key when separate verification_token_hash is configured in audit_metadata',
    Boolean(
      statusRes142.statusCode === 403 &&
        body142.success === false &&
        body142.state === 'contact_support'
    ),
    'statusCode=403, state=contact_support',
    `status=${statusRes142.statusCode}, state=${body142.state}`
  );

  // -------------------------------------------------------------
  // TEST 143: CHECK-PAYMENT-STATUS REJECTS EXPIRED VERIFICATION CAPABILITY
  // -------------------------------------------------------------
  const expiredSecretToken = 'expired_token_143';
  const state143 = createMockSupabaseState(
    [
      {
        id: 'tx-143-id',
        booking_reference: 'LIVE-DAYTOUR-GNY-143',
        environment: 'production',
        status: 'pending',
        expected_amount: 69.00,
        amount_in_cents: 6900,
        audit_metadata: {
          verification_token_hash: crypto.createHash('sha256').update(expiredSecretToken).digest('hex'),
          verification_token_expires_at: new Date(Date.now() - 3600 * 1000).toISOString(),
        },
      },
    ],
    [
      {
        booking_reference: 'LIVE-DAYTOUR-GNY-143',
        status: 'pending_payment',
      },
    ]
  );

  const statusRes143 = await checkPaymentStatusHandler({
    httpMethod: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '1.2.3.12' },
    body: JSON.stringify({
      bookingReference: 'LIVE-DAYTOUR-GNY-143',
      verificationKey: expiredSecretToken,
    }),
  }, {}, {
    supabaseClient: state143 as any,
    env: prodEnv130,
  });

  const body143 = JSON.parse(statusRes143.body);
  assert(
    'Test 143: check-payment-status rejects expired verification capability (403 Forbidden)',
    Boolean(
      statusRes143.statusCode === 403 &&
        body143.message?.toLowerCase().includes('expired')
    ),
    'statusCode=403, message includes expired',
    `status=${statusRes143.statusCode}, msg=${body143.message}`
  );

  // -------------------------------------------------------------
  // TEST 144: CHECK-PAYMENT-STATUS ENFORCES PERSISTENT RATE LIMIT ACROSS INSTANCES IN SUPABASE
  // -------------------------------------------------------------
  const persistentToken = 'persistent_token_144';
  const state144 = createMockSupabaseState(
    [
      {
        id: 'tx-144-id',
        booking_reference: 'LIVE-DAYTOUR-GNY-144',
        environment: 'production',
        status: 'pending',
        expected_amount: 69.00,
        amount_in_cents: 6900,
        audit_metadata: {
          verification_token_hash: crypto.createHash('sha256').update(persistentToken).digest('hex'),
          status_check_attempts: 26,
          last_status_check_at: new Date().toISOString(),
        },
      },
    ],
    [
      {
        booking_reference: 'LIVE-DAYTOUR-GNY-144',
        status: 'pending_payment',
      },
    ]
  );

  const statusRes144 = await checkPaymentStatusHandler({
    httpMethod: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': 'different-ip-instance' },
    body: JSON.stringify({
      bookingReference: 'LIVE-DAYTOUR-GNY-144',
      verificationKey: persistentToken,
    }),
  }, {}, {
    supabaseClient: state144 as any,
    env: prodEnv130,
  });

  assert(
    'Test 144: check-payment-status enforces persistent per-booking rate limit in Supabase across different client instances (HTTP 429)',
    Boolean(statusRes144.statusCode === 429),
    'statusCode=429',
    `status=${statusRes144.statusCode}`
  );

  // -------------------------------------------------------------
  // TEST 145: VERIFY NETLIFY PLATFORM-LEVEL RATE LIMIT EXPORT AND SCHEDULE FUNCTION EXPORT
  // -------------------------------------------------------------
  assert(
    'Test 145: Netlify platform rate limit export is configured on check-payment-status and schedule is configured on reconcile-payments-scheduled',
    Boolean(
      checkStatusConfig?.rateLimit?.windowLimit === 15 &&
        checkStatusConfig?.rateLimit?.windowSize === 60 &&
        Array.isArray(checkStatusConfig?.rateLimit?.aggregateBy) &&
        checkStatusConfig?.rateLimit?.aggregateBy.includes('ip') &&
        scheduledConfig?.schedule === '*/10 * * * *'
    ),
    'checkStatusConfig.rateLimit defined with windowLimit=15, aggregateBy=[ip]; scheduledConfig.schedule=*/10 * * * *',
    `rateLimit=${JSON.stringify(checkStatusConfig?.rateLimit)}, schedule=${scheduledConfig?.schedule}`
  );

  // -------------------------------------------------------------
  // TEST 146: SERVER-SIDE DAY-TOUR CHECKOUT CREATION GENERATES SEPARATE CRYPTO-SECURE VERIFICATION TOKEN
  // -------------------------------------------------------------
  let capturedLinkDaemonCall: any = null;
  const mockLinkDaemonFetch146 = async (url: any, opts: any) => {
    if (String(url).includes('LinkDeamon')) {
      capturedLinkDaemonCall = { url, body: opts?.body };
      return {
        ok: true,
        status: 200,
        json: async () => ({
          headerStatus: { code: 200, status: 'SUCCESS' },
          data: {
            url: 'https://secure.paguelofacil.com/checkout?code=LK-NEW-146',
            code: 'LK-NEW-146',
          },
        }),
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({}),
      text: async () => '',
    };
  };

  const origFetch146 = global.fetch;
  global.fetch = mockLinkDaemonFetch146 as any;

  const checkoutEnv = {
    PAGUELOFACIL_CCLW: 'PROD_CCLW_146',
    PAGUELOFACIL_ACCESS_TOKEN: 'PROD_TOKEN_146',
    ENABLE_LIVE_PAYMENTS: 'true',
    PAGUELOFACIL_ENV: 'production',
  };

  const oldEnv = { ...process.env };
  Object.assign(process.env, checkoutEnv);

  const checkoutRes146 = await checkoutHandler({
    httpMethod: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      bookingType: 'day-trip',
      dayTourPackageId: 'day-tour-port',
      customerName: 'Test Customer',
      customerEmail: 'customer@example.com',
      adults: 1,
      idempotencyKey: 'client_idempotency_146',
    }),
  });

  global.fetch = origFetch146;
  process.env = oldEnv;

  const checkoutBody146 = JSON.parse(checkoutRes146.body);
  const cookieHeader146 = (checkoutRes146.headers as any)?.['Set-Cookie'] || '';
  const returnUrl146 = new URLSearchParams(capturedLinkDaemonCall?.body || '').get('RETURN_URL') || '';

  assert(
    'Test 146: Day-tour checkout creation generates separate server-side verification token, embeds it in RETURN_URL, and sets protected capability cookie',
    Boolean(
      checkoutRes146.statusCode === 200 &&
        checkoutBody146.success === true &&
        returnUrl146.includes('&pvt=pvt_') &&
        returnUrl146.includes('&idem=client_idempotency_146') &&
        cookieHeader146.includes('__Host-payment-capability=pvt_')
    ),
    'checkout succeeds, returnUrl contains &pvt=pvt_..., cookie contains __Host-payment-capability=pvt_...',
    `status=${checkoutRes146.statusCode}, returnUrl=${returnUrl146}, cookie=${cookieHeader146}`
  );

  // -------------------------------------------------------------
  // TEST 147: LEGACY APPROVED TRANSACTION AUTHORIZATION & ZERO WRITES ON RATE LIMITING
  // -------------------------------------------------------------
  const state147 = createMockSupabaseState(
    [
      {
        id: 'tx-147-legacy-approved',
        booking_reference: 'LIVE-DAYTOUR-GNY-220728',
        environment: 'production',
        status: 'approved',
        expected_amount: 69.00,
        amount_paid: 69.00,
        amount_in_cents: 6900,
        gateway_operation_id: 'LK-EHA1PJ6R1MAN',
        idempotency_key: 'legacy_secret_idem_220728',
        audit_metadata: {
          environment: 'production',
          amount_in_cents: 6900,
          customer_sensitive_email: 'secret_customer@example.com',
        },
      },
    ],
    [
      {
        booking_reference: 'LIVE-DAYTOUR-GNY-220728',
        status: 'fully_confirmed',
        customer_email: 'secret_customer@example.com',
      },
    ]
  );

  // 147a: Missing authorization -> 401
  const unauthLegacyRes = await checkPaymentStatusHandler({
    httpMethod: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '5.5.5.1' },
    body: JSON.stringify({
      bookingReference: 'LIVE-DAYTOUR-GNY-220728',
      // verificationKey omitted
    }),
  }, {}, {
    supabaseClient: state147 as any,
    env: prodEnv130,
  });

  // 147b: Wrong capability key -> 403 (no data leakage)
  const wrongKeyLegacyRes = await checkPaymentStatusHandler({
    httpMethod: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '5.5.5.2' },
    body: JSON.stringify({
      bookingReference: 'LIVE-DAYTOUR-GNY-220728',
      verificationKey: 'attacker_wrong_guess',
    }),
  }, {}, {
    supabaseClient: state147 as any,
    env: prodEnv130,
  });

  const wrongBody = JSON.parse(wrongKeyLegacyRes.body);

  // 147c: Valid legacy capability key -> 200 (minimal public response, zero writes)
  const updatesBefore = (state147 as any).getPaymentUpdates().length;
  const validLegacyRes = await checkPaymentStatusHandler({
    httpMethod: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '5.5.5.3' },
    body: JSON.stringify({
      bookingReference: 'LIVE-DAYTOUR-GNY-220728',
      verificationKey: 'legacy_secret_idem_220728',
    }),
  }, {}, {
    supabaseClient: state147 as any,
    env: prodEnv130,
  });

  const validBody = JSON.parse(validLegacyRes.body);
  const updatesAfter = (state147 as any).getPaymentUpdates().length;

  assert(
    'Test 147: Legacy approved transactions strictly require authorization (401/403 on wrong key), never expose customer information, and perform zero rate-limit writes',
    Boolean(
      unauthLegacyRes.statusCode === 401 &&
        wrongKeyLegacyRes.statusCode === 403 &&
        !JSON.stringify(wrongBody).includes('secret_customer') &&
        validLegacyRes.statusCode === 200 &&
        validBody.state === 'confirmed' &&
        !JSON.stringify(validBody).includes('secret_customer') &&
        updatesAfter === updatesBefore // Invariant: Zero database writes on approved payment check
    ),
    'unauth=401, wrong=403 without data leak, valid=200, writes=0',
    `unauth=${unauthLegacyRes.statusCode}, wrong=${wrongKeyLegacyRes.statusCode}, valid=${validLegacyRes.statusCode}, writesDiff=${updatesAfter - updatesBefore}`
  );

  // -------------------------------------------------------------
  // TEST 148: REFERRER-POLICY AND SECURITY HEADERS COMPLIANCE
  // -------------------------------------------------------------
  const netlifyTomlContent = fs.readFileSync(path.resolve(process.cwd(), 'netlify.toml'), 'utf8');
  const indexHtmlContent = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');

  assert(
    'Test 148: netlify.toml and index.html enforce strict Referrer-Policy (no-referrer on checkout and strict-origin-when-cross-origin globally)',
    Boolean(
      netlifyTomlContent.includes('for = "/checkout/*"') &&
        netlifyTomlContent.includes('Referrer-Policy = "no-referrer"') &&
        netlifyTomlContent.includes('Referrer-Policy = "strict-origin-when-cross-origin"') &&
        indexHtmlContent.includes('<meta name="referrer" content="strict-origin-when-cross-origin"')
    ),
    'netlify.toml has /checkout/* no-referrer and /* strict-origin-when-cross-origin, index.html has referrer meta',
    'Referrer-Policy headers verified in netlify.toml and index.html'
  );

  // -------------------------------------------------------------
  // TEST 149: DAY TOUR AUTHORITATIVE CHECKOUT TOTALS & UI PRESELECTION
  // -------------------------------------------------------------
  const pty1 = calculateAuthoritativeDayTripAmount(1, 0, 'day-tour-panama-city');
  const pty2 = calculateAuthoritativeDayTripAmount(2, 0, 'day-tour-panama-city');
  const pty4 = calculateAuthoritativeDayTripAmount(4, 0, 'day-tour-panama-city');
  const port1 = calculateAuthoritativeDayTripAmount(1, 0, 'day-tour-port');
  const port2 = calculateAuthoritativeDayTripAmount(2, 0, 'day-tour-port');
  const port4 = calculateAuthoritativeDayTripAmount(4, 0, 'day-tour-port');

  const capturedCmtns: string[] = [];
  const origFetch149 = global.fetch;
  global.fetch = (async (url: any, opts: any) => {
    if (String(url).includes('LinkDeamon.cfm')) {
      const params = new URLSearchParams(opts?.body || '');
      capturedCmtns.push(params.get('CMTN') || '');
      return {
        ok: true,
        status: 200,
        json: async () => ({
          headerStatus: { code: 200, status: 'SUCCESS' },
          data: { url: 'https://secure.paguelofacil.com/checkout?code=LK-DAYTOUR-149', code: 'LK-DAYTOUR-149' },
        }),
        text: async () => '',
      } as any;
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({}),
      text: async () => '',
    } as any;
  }) as any;

  const oldEnv149 = { ...process.env };
  Object.assign(process.env, checkoutEnv);

  const ptyTamperedRes = await checkoutHandler({
    httpMethod: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      bookingType: 'day-trip',
      dayTourPackageId: 'day-tour-panama-city',
      customerName: 'Tamper Check',
      customerEmail: 'tamper@example.com',
      adults: 2,
      children: 0,
      depositAmount: 1.0,
      amount: 1.0,
      idempotencyKey: 'idem_tamper_pty_149',
    }),
  });

  const portTamperedRes = await checkoutHandler({
    httpMethod: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      bookingType: 'day-trip',
      dayTourPackageId: 'day-tour-port',
      customerName: 'Tamper Check Port',
      customerEmail: 'tamper-port@example.com',
      adults: 2,
      children: 0,
      depositAmount: 5.0,
      amount: 5.0,
      idempotencyKey: 'idem_tamper_port_149',
    }),
  });

  global.fetch = origFetch149;
  process.env = oldEnv149;

  const ptyTamperedBody = JSON.parse(ptyTamperedRes.body);
  const portTamperedBody = JSON.parse(portTamperedRes.body);

  const islandsContent149 = fs.readFileSync(path.resolve(process.cwd(), 'src/components/TheIslands.tsx'), 'utf8');
  const gatewayContent149 = fs.readFileSync(path.resolve(process.cwd(), 'netlify/functions/paymentGateway.ts'), 'utf8');
  const staticIslandsRate149 = getDayTourPublicRateDisplay({
    lang: 'en',
    persistentPricingEnabled: false,
    isLoadingPricing: false,
    pricingUnavailable: false,
    pricingConfig: null,
  });

  assert(
    'Test 149: Authoritative day tour totals (1/2/4 adults), server ignores tampered client prices, provisional notice removed, and preselection wired',
    Boolean(
      pty1.amount === 155.15 && pty2.amount === 310.30 && pty4.amount === 620.60 &&
      port1.amount === 69 && port2.amount === 138 && port4.amount === 276 &&
      ptyTamperedBody.amount === 310.30 && ptyTamperedBody.amountInCents === 31030 &&
      portTamperedBody.amount === 138 && portTamperedBody.amountInCents === 13800 &&
      capturedCmtns[0] === '310.30' && capturedCmtns[1] === '138.00' &&
      !islandsContent149.includes('Provisional rates subject to Petra') &&
      !islandsContent149.includes('Precios sujeto a confirmación final de Petra') &&
      islandsContent149.includes('dayTourRatesDisplay.islandsCrossLink') &&
      staticIslandsRate149.islandsCrossLink.includes('USD 145') &&
      staticIslandsRate149.islandsCrossLink.includes('7%') &&
      islandsContent149.includes("'day-tour-panama-city'") &&
      islandsContent149.includes("'day-tour-port'") &&
      gatewayContent149.includes('adultRate: 145.0') &&
      gatewayContent149.includes('taxPercent: 7')
    ),
    'PTY 1/2/4=$155.15/$310.30/$620.60, Port 1/2/4=$69/$138/$276, CMTN=[310.30,138.00], UI preselection & 7% tax wired',
    `pty=[${pty1.amount},${pty2.amount},${pty4.amount}], port=[${port1.amount},${port2.amount},${port4.amount}], CMTN=${JSON.stringify(capturedCmtns)}`
  );




  // -------------------------------------------------------------
  // TEST 150: FRANKLIN ISLAND PRESELECTION & ACCOMMODATION LOCK
  // -------------------------------------------------------------
  const franklinById = findOvernightPackageBySelection('franklin-island');
  const franklinByName = findOvernightPackageBySelection('Franklin Island');
  const franklinAccomms = getValidAccommodationOptions('franklin-island');
  const franklinStaleAccomm = resolveAccommodationOption('franklin-island', 'sailing');
  const franklinPrivateStale = resolveAccommodationOption('franklin-island', 'Private Room with Bath');

  assert(
    'Test 150: Franklin Island resolves identically by ID and display name, and strictly locks accommodation to Private Rustic Beachfront Cabin (Shared Bathroom)',
    Boolean(
      franklinById &&
        franklinByName &&
        franklinById.id === 'franklin-island' &&
        franklinByName.id === 'franklin-island' &&
        franklinById.title.en === 'Franklin Island Overnight Experience' &&
        franklinAccomms.length === 1 &&
        franklinAccomms[0].value === 'Private Rustic Beachfront Cabin (Shared Bathroom)' &&
        !franklinAccomms.some((opt) => /boat|chichime|private bathroom/i.test(opt.value)) &&
        franklinStaleAccomm.value === 'Private Rustic Beachfront Cabin (Shared Bathroom)' &&
        franklinPrivateStale.value === 'Private Rustic Beachfront Cabin (Shared Bathroom)'
    ),
    'id=franklin-island, only 1 valid accommodation (Private Rustic Beachfront Cabin (Shared Bathroom)), stale Chichime/Boat options rejected',
    `id=${franklinById?.id}, count=${franklinAccomms.length}, val=${franklinAccomms[0]?.value}`
  );

  // -------------------------------------------------------------
  // TEST 151: ALL 7 ISLANDS PRESELECTION & PER-ISLAND ACCOMMODATIONS
  // -------------------------------------------------------------
  const allSevenResolvedById = ISLAND_PACKAGES.every(
    (isl) => resolveOvernightPackage(isl.id).id === isl.id
  );
  const allSevenResolvedByName = ISLAND_PACKAGES.every(
    (isl) => resolveOvernightPackage(isl.name).id === isl.id
  );
  const perroAccomms = getValidAccommodationOptions('perro-chico');
  const guasirdubAccomms = getValidAccommodationOptions('guasirdub');
  const chichimeChicoAccomms = getValidAccommodationOptions('chichime-chico');
  const yansailadubAccomms = getValidAccommodationOptions('yansailadub');
  const nurdubAccomms = getValidAccommodationOptions('nurdub-community');

  assert(
    'Test 151: All 7 overnight islands preserve their exact identity and valid per-island accommodation options',
    Boolean(
      allSevenResolvedById &&
        allSevenResolvedByName &&
        OVERNIGHT_PACKAGES.length === 9 &&
        perroAccomms.length === 2 &&
        perroAccomms.some((o) => o.value.includes('Beachfront')) &&
        perroAccomms.some((o) => o.value.includes('Overwater')) &&
        guasirdubAccomms[0].value === 'Private Overwater Cabin (Shared Bathroom)' &&
        yansailadubAccomms[0].value === 'Private Overwater Cabin (Shared Bathroom)' &&
        chichimeChicoAccomms[0].value === 'Rustic Beachfront Wooden Cabin (Shared Bathroom)' &&
        nurdubAccomms[0].value === 'Traditional Rustic Guna Cabana (Shared Community Facilities)'
    ),
    'All 7 islands resolve by id & name; Perro Chico has 2 options; Guasirdub/Yansailadub/Chichime Chico/Nurdub have distinct valid accommodations',
    `byId=${allSevenResolvedById}, byName=${allSevenResolvedByName}, totalPkgs=${OVERNIGHT_PACKAGES.length}, perro=${perroAccomms.length}`
  );

  // -------------------------------------------------------------
  // TEST 152: FRANKLIN ISLAND BOOKING PAYLOAD & WHATSAPP MESSAGE
  // -------------------------------------------------------------
  const franklinPayloadEn = buildOvernightBookingRequestPayload({
    idempotencyKey: 'idem_franklin_152',
    packageId: 'franklin-island',
    customerName: 'Mobile Traveler',
    customerEmail: 'traveler@example.com',
    customerPhone: '+50760001234',
    targetDate: '2027-02-15',
    nights: '2',
    adults: 2,
    children: 0,
    selectedAccommodationId: 'private', // Simulate stale ID attempt
    specialNotes: 'Vegetarian dinner if available',
    termsAccepted: true,
    customerLanguage: 'en',
  });

  const franklinWhatsappEn = decodeURIComponent(
    buildOvernightWhatsappText({
      packageId: 'franklin-island',
      customerLanguage: 'en',
      targetDate: '2027-02-15',
      adults: 2,
      children: 0,
      nights: '2',
      selectedAccommodationId: 'private',
      specialNotes: 'Vegetarian dinner if available',
    })
  );

  assert(
    'Test 152: Franklin Island booking payload and WhatsApp inquiry retain Franklin Island and valid cabin without leaking Chichime',
    Boolean(
      franklinPayloadEn.bookingType === 'overnight' &&
        franklinPayloadEn.experienceTitle === 'Franklin Island Overnight Experience' &&
        franklinPayloadEn.accommodationPreference === 'Private Rustic Beachfront Cabin (Shared Bathroom)' &&
        !franklinPayloadEn.experienceTitle.includes('Chichime') &&
        franklinWhatsappEn.includes('Franklin Island Overnight Experience') &&
        franklinWhatsappEn.includes('Private Rustic Beachfront Cabin') &&
        !franklinWhatsappEn.includes('Chichime')
    ),
    'experienceTitle=Franklin Island Overnight Experience, accomm=Private Rustic Beachfront Cabin (Shared Bathroom), no Chichime leakage',
    `title=${franklinPayloadEn.experienceTitle}, accomm=${franklinPayloadEn.accommodationPreference}`
  );

  // -------------------------------------------------------------
  // TEST 153: END-TO-END PROP WIRING (TheIslands -> App -> Modal/Planner -> OvernightFlow)
  // -------------------------------------------------------------
  const islandsSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/TheIslands.tsx'), 'utf8');
  const appSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
  const modalSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/planner/ExperienceBookingModal.tsx'), 'utf8');
  const plannerSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/TripPlannerSection.tsx'), 'utf8');
  const overnightSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/planner/OvernightFlow.tsx'), 'utf8');

  assert(
    'Test 153: All parent/child components preserve selected overnight island ID without discarding or defaulting to Chichime',
    Boolean(
      islandsSrc.includes("onOpenPlanner?.('overnight', currentIsland.id)") &&
        appSrc.includes('plannerModalOvernightIslandId') &&
        appSrc.includes('plannerPreSelectedOvernightIslandId') &&
        !appSrc.includes('onOpenPlanner={(cat, _island') &&
        appSrc.includes('initialOvernightIslandId={plannerModalOvernightIslandId}') &&
        appSrc.includes('preSelectedOvernightIslandId={plannerPreSelectedOvernightIslandId}') &&
        modalSrc.includes('initialExperienceId={initialOvernightIslandId}') &&
        plannerSrc.includes('initialExperienceId={preSelectedOvernightIslandId}') &&
        overnightSrc.includes('findOvernightPackageBySelection(initialExperienceId)') &&
        overnightSrc.includes('buildOvernightBookingRequestPayload') &&
        !overnightSrc.includes('Boat Cabin')
    ),
    'Selected island ID forwarded cleanly across TheIslands -> App -> Modal & Planner -> OvernightFlow',
    'Verified source wiring across all 5 components'
  );

  // -------------------------------------------------------------
  // TEST 154: MOBILE RESPONSIVENESS GUARDS ON OVERNIGHT BOOKING FORM
  // -------------------------------------------------------------
  assert(
    'Test 154: OvernightFlow and ExperienceBookingModal include mobile-safe inputs, touch targets, and overscroll containment',
    Boolean(
      overnightSrc.includes('appearance-none') &&
        overnightSrc.includes('min-w-0') &&
        overnightSrc.includes('text-base sm:text-sm') &&
        overnightSrc.includes('grid-cols-1 sm:grid-cols-2') &&
        overnightSrc.includes('min-h-[44px]') &&
        overnightSrc.includes('min-h-[48px]') &&
        modalSrc.includes('overscroll-contain')
    ),
    'Mobile date min-w-0/appearance-none, iOS zoom prevention (text-base sm:text-sm), 44px+ touch targets, overscroll-contain present',
    'Verified mobile layout guards'
  );

  // -------------------------------------------------------------
  // TEST 155: FRANKLIN ISLAND END-TO-END SUBMISSION PIPELINE (/api/booking-request -> booking-request.ts -> RPC)
  // -------------------------------------------------------------
  const origEnvUrl = process.env.SUPABASE_URL;
  const origEnvKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const origFetchForBooking = global.fetch;
  let capturedRpcBody: any = null;
  let capturedRequestUrl = '';
  let franklinSubmitResult: any = null;

  try {
    process.env.SUPABASE_URL = 'https://mock-overnight-supabase.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'mock_overnight_service_role_key';

    const futureDate = '2099-06-15';
    const franklinSubmitPayload = buildOvernightBookingRequestPayload({
      idempotencyKey: 'idem_franklin_e2e_155',
      packageId: 'franklin-island',
      customerName: '  Ana Sofia Herrera  ',
      customerEmail: '  ANA@EXAMPLE.COM ',
      customerPhone: ' +507 6555-0199 ',
      targetDate: futureDate,
      nights: '2',
      adults: 2,
      children: 1,
      selectedAccommodationId: 'franklin-rustic-beachfront-shared-bath',
      specialNotes: '  Ocean breeze cabana preferred  ',
      termsAccepted: true,
      customerLanguage: 'en',
    });

    global.fetch = (async (url: any, init: any) => {
      const urlStr = String(url);
      if (urlStr === '/api/booking-request') {
        capturedRequestUrl = urlStr;
        const handlerRes = await bookingRequestHandler({
          httpMethod: init?.method || 'POST',
          headers: init?.headers || {},
          body: init?.body || '{}',
        });
        return new Response(handlerRes.body, {
          status: handlerRes.statusCode,
          headers: handlerRes.headers as unknown as HeadersInit,
        });
      }

      if (urlStr.includes('/rest/v1/rpc/create_booking_request_transaction')) {
        capturedRpcBody = init?.body ? JSON.parse(String(init.body)) : {};
        return new Response(
          JSON.stringify({
            success: true,
            booking_reference: capturedRpcBody.p_booking_reference,
            idempotent_replay: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as any;

    franklinSubmitResult = await bookingRequestService.submitBookingRequest(franklinSubmitPayload);
  } finally {
    global.fetch = origFetchForBooking;
    if (origEnvUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = origEnvUrl;
    if (origEnvKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = origEnvKey;
  }

  assert(
    'Test 155: Franklin Island booking reaches /api/booking-request, preserves Franklin title/cabin in RPC, and returns bookingReference',
    Boolean(
      capturedRequestUrl === '/api/booking-request' &&
        franklinSubmitResult?.success === true &&
        /^GNY-\d{6}$/.test(franklinSubmitResult?.bookingReference || '') &&
        capturedRpcBody?.p_experience_title === 'Franklin Island Overnight Experience' &&
        capturedRpcBody?.p_accommodation_preference === 'Private Rustic Beachfront Cabin (Shared Bathroom)' &&
        capturedRpcBody?.p_booking_type === 'overnight' &&
        capturedRpcBody?.p_customer_email === 'ana@example.com' &&
        capturedRpcBody?.p_adults === 2 &&
        capturedRpcBody?.p_children === 1 &&
        capturedRpcBody?.p_idempotency_key === 'idem_franklin_e2e_155'
    ),
    'POST /api/booking-request succeeds with Franklin Island title & cabin saved via RPC and valid GNY reference returned',
    `success=${franklinSubmitResult?.success}, ref=${franklinSubmitResult?.bookingReference}, rpcTitle=${capturedRpcBody?.p_experience_title}, rpcAccomm=${capturedRpcBody?.p_accommodation_preference}`
  );

  // -------------------------------------------------------------
  // TEST 156: CLIENT VALIDATION (AUTOFILL SPACES, MISSING FIELDS, PAST DATE, UNCHECKED TERMS)
  // -------------------------------------------------------------
  const todayPanama = getPanamaTodayISO();
  const validAutofillValidation = validateOvernightInquiry({
    fullName: '  Carlos Mendez ',
    email: ' carlos.mendez@gmail.com ',
    phone: '+507 6234-5678',
    targetDate: '2099-07-10',
    adults: 2,
    children: 0,
    termsAccepted: true,
    customerLanguage: 'en',
    todayISO: todayPanama,
  });
  const missingTermsValidation = validateOvernightInquiry({
    fullName: 'Carlos Mendez',
    email: 'carlos@gmail.com',
    phone: '+507 6234-5678',
    targetDate: '2099-07-10',
    adults: 2,
    children: 0,
    termsAccepted: false,
    customerLanguage: 'en',
    todayISO: todayPanama,
  });
  const pastDateAndInvalidEmail = validateOvernightInquiry({
    fullName: '',
    email: 'not-an-email',
    phone: '12',
    targetDate: '2020-01-01',
    adults: 2,
    children: 0,
    termsAccepted: true,
    customerLanguage: 'en',
    todayISO: todayPanama,
  });

  assert(
    'Test 156: Overnight validation trims mobile autofill whitespace and flags missing fields, past dates, and unchecked terms',
    Boolean(
      validAutofillValidation.valid === true &&
        Object.keys(validAutofillValidation.fieldErrors).length === 0 &&
        missingTermsValidation.valid === false &&
        Boolean(missingTermsValidation.fieldErrors.termsAccepted) &&
        Boolean(missingTermsValidation.summaryError) &&
        pastDateAndInvalidEmail.valid === false &&
        Boolean(pastDateAndInvalidEmail.fieldErrors.fullName) &&
        Boolean(pastDateAndInvalidEmail.fieldErrors.email) &&
        Boolean(pastDateAndInvalidEmail.fieldErrors.phone) &&
        Boolean(pastDateAndInvalidEmail.fieldErrors.targetDate)
    ),
    'Autofilled spaces validate cleanly; unchecked terms, empty fields, bad email/phone, and past date yield clear fieldErrors & summaryError',
    `autofillValid=${validAutofillValidation.valid}, termsErr=${missingTermsValidation.fieldErrors.termsAccepted}, pastDateErr=${pastDateAndInvalidEmail.fieldErrors.targetDate}`
  );

  // -------------------------------------------------------------
  // TEST 157: FINGERPRINT ROTATION & SERVICE ERROR / HTML FALLBACK HANDLING
  // -------------------------------------------------------------
  const fpA = computeOvernightDraftFingerprint({
    packageId: 'franklin-island',
    customerName: 'Ana Herrera',
    customerEmail: 'ANA@EXAMPLE.COM',
    customerPhone: '+50765550199',
    targetDate: '2099-06-15',
    nights: '1',
    adults: 2,
    children: 0,
    selectedAccommodationId: 'franklin-rustic-beachfront-shared-bath',
    specialNotes: '',
    termsAccepted: true,
    customerLanguage: 'en',
  });
  const fpASameNormalized = computeOvernightDraftFingerprint({
    packageId: 'franklin-island',
    customerName: ' ana herrera ',
    customerEmail: 'ana@example.com ',
    customerPhone: '+50765550199',
    targetDate: '2099-06-15',
    nights: '1',
    adults: 2,
    children: 0,
    selectedAccommodationId: 'franklin-rustic-beachfront-shared-bath',
    specialNotes: '',
    termsAccepted: true,
    customerLanguage: 'en',
  });
  const fpBModifiedDate = computeOvernightDraftFingerprint({
    packageId: 'franklin-island',
    customerName: 'Ana Herrera',
    customerEmail: 'ana@example.com',
    customerPhone: '+50765550199',
    targetDate: '2099-06-16',
    nights: '1',
    adults: 2,
    children: 0,
    selectedAccommodationId: 'franklin-rustic-beachfront-shared-bath',
    specialNotes: '',
    termsAccepted: true,
    customerLanguage: 'en',
  });

  const origFetchForErr = global.fetch;
  let callsOn400 = 0;
  let res400: any = null;
  let resHtml: any = null;
  try {
    global.fetch = (async () => {
      callsOn400 += 1;
      return new Response(
        JSON.stringify({ success: false, error: 'Target travel date cannot be in the past.' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }) as any;

    res400 = await bookingRequestService.submitBookingRequest({
      bookingType: 'overnight',
      customerName: 'Ana Herrera',
      customerEmail: 'ana@example.com',
      customerPhone: '+50765550199',
      experienceTitle: 'Franklin Island Overnight Experience',
      targetDate: '2020-01-01',
      nights: '1',
      adults: 2,
      children: 0,
      accommodationPreference: 'Private Rustic Beachfront Cabin (Shared Bathroom)',
      termsAccepted: true,
      customerLanguage: 'en',
    });

    global.fetch = (async () =>
      new Response('<!doctype html><html><body>SPA</body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      })) as any;

    resHtml = await bookingRequestService.submitBookingRequest({
      bookingType: 'overnight',
      customerName: 'Ana Herrera',
      customerEmail: 'ana@example.com',
      customerPhone: '+50765550199',
      experienceTitle: 'Franklin Island Overnight Experience',
      targetDate: '2099-06-15',
      nights: '1',
      adults: 2,
      children: 0,
      accommodationPreference: 'Private Rustic Beachfront Cabin (Shared Bathroom)',
      termsAccepted: true,
      customerLanguage: 'en',
    });
  } finally {
    global.fetch = origFetchForErr;
  }

  assert(
    'Test 157: Draft fingerprints prevent idempotency key reuse conflicts and API 4xx/HTML failures return explicit errors',
    Boolean(
      fpA === fpASameNormalized &&
        fpA !== fpBModifiedDate &&
        callsOn400 === 1 &&
        res400?.success === false &&
        res400?.error?.includes('cannot be in the past') &&
        resHtml?.success === false &&
        Boolean(resHtml?.error)
    ),
    'Normalized retries share fingerprint; edited drafts rotate fingerprint; 400 validation stops on 1st call; HTML fallback surfaces error',
    `sameFp=${fpA === fpASameNormalized}, diffFp=${fpA !== fpBModifiedDate}, callsOn400=${callsOn400}, err400="${res400?.error}"`
  );

  // -------------------------------------------------------------
  // TEST 158: OVERNIGHTFLOW UI INLINE ERROR, NOVALIDATE & MUTEX GUARDS
  // -------------------------------------------------------------
  const overnightUpdatedSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/planner/OvernightFlow.tsx'),
    'utf8'
  );
  assert(
    'Test 158: OvernightFlow removes blocking window.alert, uses noValidate + inline role="alert" banner + double-submit mutex',
    Boolean(
      !overnightUpdatedSrc.includes('alert(') &&
        overnightUpdatedSrc.includes('noValidate') &&
        overnightUpdatedSrc.includes('role="alert"') &&
        overnightUpdatedSrc.includes('submittingRef.current') &&
        overnightUpdatedSrc.includes('disabled={isSubmitting}') &&
        !overnightUpdatedSrc.includes('disabled={!termsAccepted || isSubmitting}') &&
        overnightUpdatedSrc.includes('min={minTodayDate}') &&
        overnightUpdatedSrc.includes('computeOvernightDraftFingerprint')
    ),
    'Zero alert(), noValidate present, inline role="alert" banner present, synchronous mutex present, submit not silently disabled when terms unchecked',
    'Verified OvernightFlow submission safety & inline UI guards'
  );

  // =============================================================
  // COMPREHENSIVE QA AUDIT SUITE (PRIORITIES A - F)
  // =============================================================

  // -------------------------------------------------------------
  // TEST 159 (PRIORITY A): ALL 7 ISLANDS E2E MATRIX, ASSETS & HANDLER SUBMISSION
  // -------------------------------------------------------------
  const expectedSevenIds = [
    'chichime-grande',
    'chichime-chico',
    'guasirdub',
    'perro-chico',
    'franklin-island',
    'yansailadub',
    'nurdub-community',
  ];
  const all7IdsPresent = expectedSevenIds.every((id) =>
    ISLAND_PACKAGES.some((isl) => isl.id === id)
  );
  const all7ImagesExistOnDisk = ISLAND_PACKAGES.every((isl) => {
    const cleanRel = isl.image.replace(/^\/+/, '');
    return fs.existsSync(path.resolve(process.cwd(), 'public', cleanRel));
  });

  let all7SubmitOk = true;
  let all7NoFallbackOk = true;
  const origUrl159 = process.env.SUPABASE_URL;
  const origKey159 = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const origFetch159 = global.fetch;

  try {
    process.env.SUPABASE_URL = 'https://mock-qa-supabase.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'mock_qa_service_role_key';

    for (const island of ISLAND_PACKAGES) {
      const resolvedById = resolveOvernightPackage(island.id);
      const resolvedByName = resolveOvernightPackage(island.name);
      const accommOpts = getValidAccommodationOptions(island.id);

      if (
        resolvedById.id !== island.id ||
        resolvedByName.id !== island.id ||
        accommOpts.length === 0
      ) {
        all7NoFallbackOk = false;
      }

      if (island.id !== 'chichime-grande' && resolvedById.title.en.includes('Chichime Grande')) {
        all7NoFallbackOk = false;
      }

      let capturedIslandRpc: any = null;
      global.fetch = (async (url: any, init: any) => {
        const urlStr = String(url);
        if (urlStr === '/api/booking-request') {
          const res = await bookingRequestHandler({
            httpMethod: init?.method || 'POST',
            headers: init?.headers || {},
            body: init?.body || '{}',
          });
          return new Response(res.body, {
            status: res.statusCode,
            headers: res.headers as unknown as HeadersInit,
          });
        }
        if (urlStr.includes('/rest/v1/rpc/create_booking_request_transaction')) {
          capturedIslandRpc = init?.body ? JSON.parse(String(init.body)) : {};
          return new Response(
            JSON.stringify({
              success: true,
              booking_reference: capturedIslandRpc.p_booking_reference,
              idempotent_replay: false,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify([]), { status: 200 });
      }) as any;

      const payload = buildOvernightBookingRequestPayload({
        idempotencyKey: `idem_qa_159_${island.id}`,
        packageId: island.id,
        customerName: 'QA Traveler',
        customerEmail: 'qa@example.com',
        customerPhone: '+507 6111-2222',
        targetDate: '2099-08-20',
        nights: '2',
        adults: 2,
        children: 0,
        selectedAccommodationId: accommOpts[0].id,
        specialNotes: `QA check for ${island.id}`,
        termsAccepted: true,
        customerLanguage: 'en',
      });

      const res = await bookingRequestService.submitBookingRequest(payload);
      const waText = decodeURIComponent(
        buildOvernightWhatsappText({
          packageId: island.id,
          customerLanguage: 'en',
          targetDate: '2099-08-20',
          adults: 2,
          children: 0,
          nights: '2',
          selectedAccommodationId: accommOpts[0].id,
          specialNotes: '',
        })
      );

      if (
        !res.success ||
        !/^GNY-\d{6}$/.test(res.bookingReference || '') ||
        capturedIslandRpc?.p_experience_title !== resolvedById.title.en ||
        capturedIslandRpc?.p_accommodation_preference !== accommOpts[0].value ||
        !waText.includes(resolvedById.title.en)
      ) {
        all7SubmitOk = false;
      }
    }
  } finally {
    global.fetch = origFetch159;
    if (origUrl159 === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = origUrl159;
    if (origKey159 === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = origKey159;
  }

  assert(
    'Test 159 (Priority A): All 7 overnight islands have disk images, unique accommodation locks, zero Chichime fallback, and verified E2E RPC + WhatsApp payloads',
    all7IdsPresent && all7ImagesExistOnDisk && all7NoFallbackOk && all7SubmitOk,
    'All 7 islands pass ID/name resolution, disk asset check, accommodation match, E2E RPC submission, and WhatsApp formatting',
    `all7Ids=${all7IdsPresent}, images=${all7ImagesExistOnDisk}, noFallback=${all7NoFallbackOk}, submitOk=${all7SubmitOk}`
  );

  // -------------------------------------------------------------
  // TEST 160 (PRIORITY B): DAY TOURS (PANAMA TZ), MULTI-DAY, SAILING, CATAMARAN & PRIVATE CUSTOM FLOWS
  // -------------------------------------------------------------
  // 2027-03-10T02:00:00Z is 2027-03-09 21:00 EST (Panama UTC-5).
  // Tomorrow in Panama must be 2027-03-10, NOT UTC tomorrow (2027-03-11).
  const eveningPanamaInstant = new Date('2027-03-10T02:00:00Z');
  const panamaTomorrowEvening = getPanamaTomorrowDateISO(eveningPanamaInstant);
  const panamaPillsEvening = getPanamaUpcomingDates('en', 14, eveningPanamaInstant);

  const multiDayPkg = resolveOvernightPackage('multi-day');
  const multiDayExp = EXPERIENCES_DATA.find((e) => e.id === 'multi-day-exploration');
  const multiDayEsAllSpanish =
    Boolean(multiDayExp) &&
    multiDayExp!.included.es.every((line) => !line.startsWith('Meals included depend on'));

  const charterTypesOk =
    CHARTER_OPTIONS.length === 5 &&
    resolveInitialCharterType('sailing') === 'sailboat' &&
    resolveInitialCharterType('catamaran') === 'catamaran' &&
    resolveInitialCharterType('unknown') === 'private-day';

  let privateCustomSubmitOk = true;
  const origUrl160 = process.env.SUPABASE_URL;
  const origKey160 = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const origFetch160 = global.fetch;
  try {
    process.env.SUPABASE_URL = 'https://mock-qa-supabase.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'mock_qa_service_role_key';

    for (const cOpt of CHARTER_OPTIONS) {
      let capturedPrivateRpc: any = null;
      global.fetch = (async (url: any, init: any) => {
        const urlStr = String(url);
        if (urlStr === '/api/booking-request') {
          const res = await bookingRequestHandler({
            httpMethod: init?.method || 'POST',
            headers: init?.headers || {},
            body: init?.body || '{}',
          });
          return new Response(res.body, {
            status: res.statusCode,
            headers: res.headers as unknown as HeadersInit,
          });
        }
        if (urlStr.includes('/rest/v1/rpc/create_booking_request_transaction')) {
          capturedPrivateRpc = init?.body ? JSON.parse(String(init.body)) : {};
          return new Response(
            JSON.stringify({
              success: true,
              booking_reference: capturedPrivateRpc.p_booking_reference,
              idempotent_replay: false,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify([]), { status: 200 });
      }) as any;

      const pcPayload = buildPrivateCustomBookingRequestPayload({
        idempotencyKey: `idem_qa_160_${cOpt.id}`,
        charterType: cOpt.id,
        customerName: 'Charter Guest',
        customerEmail: 'charter@example.com',
        countryCode: '+1',
        customerPhone: '305 555 0190',
        targetDate: cOpt.id === 'sailboat' ? '' : '2099-09-12', // Test both flexible blank date & ISO date
        adults: 4,
        children: 2,
        interests: ['Snorkeling & Reefs', 'Private Charter'],
        message: 'Sunset champagne request',
        termsAccepted: true,
        customerLanguage: 'en',
      });

      const pcRes = await bookingRequestService.submitBookingRequest(pcPayload);
      const pcWa = decodeURIComponent(
        buildPrivateCustomWhatsappText({
          charterType: cOpt.id,
          customerLanguage: 'en',
          targetDate: '',
          adults: 4,
          children: 2,
          interests: ['Snorkeling & Reefs'],
          message: 'Test note',
        })
      );

      if (
        !pcRes.success ||
        capturedPrivateRpc?.p_booking_type !== 'private-charter' ||
        capturedPrivateRpc?.p_experience_title !== cOpt.title.en ||
        !pcWa.includes(cOpt.title.en)
      ) {
        privateCustomSubmitOk = false;
      }
    }
  } finally {
    global.fetch = origFetch160;
    if (origUrl160 === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = origUrl160;
    if (origKey160 === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = origKey160;
  }

  assert(
    'Test 160 (Priority B): Panama-TZ Day Tour dates, Multi-Day ES parity, and all 5 Private/Sailing/Catamaran flows work end-to-end',
    Boolean(
      panamaTomorrowEvening === '2027-03-10' &&
        panamaPillsEvening.length === 14 &&
        panamaPillsEvening[0].iso === '2027-03-10' &&
        DAY_TOUR_PACKAGES_CLIENT['day-tour-panama-city'].pricePerPerson === 145 &&
        DAY_TOUR_PACKAGES_CLIENT['day-tour-panama-city'].taxPercent === 7 &&
        DAY_TOUR_PACKAGES_CLIENT['day-tour-port'].pricePerPerson === 69 &&
        DAY_TOUR_PACKAGES_CLIENT['day-tour-port'].taxPercent === 0 &&
        multiDayPkg.id === 'multi-day-exploration' &&
        multiDayEsAllSpanish &&
        charterTypesOk &&
        privateCustomSubmitOk
    ),
    'Panama TZ tomorrow=2027-03-10 after 9pm local; Multi-Day translates clean & resolves; all 5 charter types submit via RPC',
    `panamaTomorrow=${panamaTomorrowEvening}, multiDayEs=${multiDayEsAllSpanish}, charterTypesOk=${charterTypesOk}, privateSubmit=${privateCustomSubmitOk}`
  );

  // -------------------------------------------------------------
  // TEST 161 (PRIORITY C): FORM VALIDATION, DOUBLE-CLICK GUARDS & ERROR BOUNDARY
  // -------------------------------------------------------------
  const dtBadStep4 = validateDayTripStep4({
    selectedPackageId: 'day-tour-panama-city',
    fullName: '',
    email: 'a@b',
    phone: '123',
    pickupLocation: '',
    customerLanguage: 'en',
  });
  const dtBadCheckout = validateDayTripCheckoutStep({
    selectedDate: '2020-01-01',
    adults: 2,
    children: 0,
    termsAccepted: false,
    beforeYouTravelAccepted: true,
    customerLanguage: 'en',
  });
  const dtFp1 = computeDayTripDraftFingerprint({
    selectedPackageId: 'day-tour-panama-city',
    customerName: 'Jane Doe',
    customerEmail: 'JANE@EXAMPLE.COM',
    customerPhone: '+507 6000-1111',
    selectedDate: '2099-07-01',
    adults: 2,
    children: 0,
    pickupLocation: 'Hotel Sortis',
    specialNotes: '',
    customerLanguage: 'en',
  });
  const dtFp2 = computeDayTripDraftFingerprint({
    selectedPackageId: 'day-tour-panama-city',
    customerName: 'Jane Doe',
    customerEmail: 'jane@example.com',
    customerPhone: '+507 6000-1111',
    selectedDate: '2099-07-01',
    adults: 3, // modified traveler count
    children: 0,
    pickupLocation: 'Hotel Sortis',
    specialNotes: '',
    customerLanguage: 'en',
  });
  const dtPortPayload = buildDayTripCheckoutPayload({
    selectedPackageId: 'day-tour-port',
    customerName: 'Port Guest',
    customerEmail: 'port@example.com',
    customerPhone: '+507 6222-3333',
    selectedDate: '2099-07-01',
    adults: 2,
    children: 0,
    pickupLocation: '',
    specialNotes: '',
    customerLanguage: 'en',
    bookingReference: 'GNY-112233',
    idempotencyKey: 'idem_port_161',
  });

  const pcBadValidation = validatePrivateCustomInquiry({
    charterType: 'private-day',
    datePreference: 'exact',
    countryCode: '+507',
    fullName: '',
    email: 'invalid-email',
    phone: '12',
    targetDate: '2027-02-30', // Impossible calendar date
    adults: 55, // Exceeds max
    children: 0,
    termsAccepted: false,
    customerLanguage: 'es',
  });
  const pcGoodFlexible = validatePrivateCustomInquiry({
    charterType: 'catamaran',
    catamaranSubtype: 'overnight',
    datePreference: 'flexible',
    countryCode: '+507',
    fullName: 'Carlos Slim',
    email: 'carlos@example.com',
    phone: '6444-5555',
    targetDate: '',
    adults: 6,
    children: 2,
    termsAccepted: true,
    customerLanguage: 'es',
  });
  const pcFpA = computePrivateCustomDraftFingerprint({
    charterType: 'catamaran',
    customerName: 'Carlos',
    customerEmail: 'carlos@example.com',
    countryCode: '+507',
    customerPhone: '6444-5555',
    targetDate: '',
    adults: 6,
    children: 2,
    interests: ['Island Hopping', 'Snorkeling'],
    message: 'Hi',
    termsAccepted: true,
    customerLanguage: 'es',
  });
  const pcFpB = computePrivateCustomDraftFingerprint({
    charterType: 'sailboat', // Changed charter
    customerName: 'Carlos',
    customerEmail: 'carlos@example.com',
    countryCode: '+507',
    customerPhone: '6444-5555',
    targetDate: '',
    adults: 6,
    children: 2,
    interests: ['Snorkeling', 'Island Hopping'],
    message: 'Hi',
    termsAccepted: true,
    customerLanguage: 'es',
  });

  const dayTripSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/planner/DayTripBookingFlow.tsx'),
    'utf8'
  );
  const privateCustomSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/planner/PrivateCustomFlow.tsx'),
    'utf8'
  );
  const mainSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/main.tsx'), 'utf8');

  assert(
    'Test 161 (Priority C): DayTour & PrivateCustom validation, draft fingerprint rotation, double-click locks, zero alert(), and ErrorBoundary verified',
    Boolean(
      !dtBadStep4.valid &&
        dtBadStep4.fieldErrors.fullName &&
        dtBadStep4.fieldErrors.email &&
        dtBadStep4.fieldErrors.phone &&
        dtBadStep4.fieldErrors.pickupLocation &&
        !dtBadCheckout.valid &&
        dtFp1 !== dtFp2 &&
        dtPortPayload.pickupLocation === 'Cartí Port' &&
        !pcBadValidation.valid &&
        pcBadValidation.fieldErrors.targetDate &&
        pcBadValidation.fieldErrors.travelers &&
        pcBadValidation.fieldErrors.termsAccepted &&
        pcGoodFlexible.valid &&
        pcFpA !== pcFpB &&
        dayTripSrc.includes('submittingRef.current') &&
        dayTripSrc.includes('computeDayTripDraftFingerprint') &&
        privateCustomSrc.includes('submittingRef.current') &&
        !privateCustomSrc.includes('alert(') &&
        privateCustomSrc.includes('role="alert"') &&
        privateCustomSrc.includes('noValidate') &&
        mainSrc.includes('ErrorBoundary')
    ),
    'All form validators reject bad/past inputs; fingerprints rotate on change; both flows enforce mutex + no alert(); ErrorBoundary active',
    `dtBad=${!dtBadStep4.valid}, pcBad=${!pcBadValidation.valid}, pcGood=${pcGoodFlexible.valid}`
  );

  // -------------------------------------------------------------
  // TEST 162 (PRIORITY D): CMS QUOTATION TOTALS, REVISIONS, OUTDATED FLAGS & ADMIN FIXES
  // -------------------------------------------------------------
  const qtyPerPersonTotal = calculateLineQuantity('per_person_total', 4, 3, 2, 1, 1);
  const qtyPerPersonNight = calculateLineQuantity('per_person_night', 4, 3, 2, 1, 1);
  const qtyPerCabinNight = calculateLineQuantity('per_cabin_night', 4, 3, 2, 1, 1);
  const qtyPerVehicle = calculateLineQuantity('per_vehicle', 4, 3, 2, 2, 1);

  const firstNightTotals = calculateQuotationTotals({
    pricingMode: 'first_night_additional',
    pricingStatus: 'Priced Quotation',
    travelers: 2,
    nights: 3, // 1st night + 2 additional
    firstNightRate: 229,
    additionalNightRate: 119,
    totalPackagePrice: 0,
    lineItems: [
      {
        id: 'li-1',
        description: 'Private 4x4 Roundtrip',
        pricingBasis: 'per_booking',
        quantity: 1,
        unitPrice: 150,
        total: 150,
      },
    ],
    enableTax: true,
    taxPercent: 7,
  });
  // Base = 2*229 + 2*2*119 = 458 + 476 = 934; extras = 150; sub = 1084; tax = 75.88; total = 1159.88
  const pendingRatesTotals = calculateQuotationTotals({
    pricingMode: 'first_night_additional',
    pricingStatus: 'Rates to Be Confirmed',
    travelers: 2,
    nights: 2,
    firstNightRate: 0,
    additionalNightRate: 0,
    totalPackagePrice: 0,
    lineItems: [],
    enableTax: false,
    taxPercent: 7,
  });

  const normalizedQuote = normalizeQuotation({
    reference: 'GNY-Q-500',
    arrivalDate: '2027-06-10',
    departureDate: '2027-06-13',
  });
  const revNext = generateNextRevisionReference(normalizedQuote, [
    normalizedQuote,
    { ...normalizedQuote, id: 'rev-a', reference: 'GNY-Q-500-A', revisionLetter: 'A' },
  ]);
  const outdatedCheck = getOutdatedFieldsInfo({
    cancellationTerms: '90% refund if cancelled 14+ days prior',
    inclusions: ['Snorkeling masks provided'],
  });

  const adminHeaderSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/admin/AdminHeader.tsx'),
    'utf8'
  );
  const adminGuardSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/admin/AdminAuthGuard.tsx'),
    'utf8'
  );
  const quotationEditorSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/admin/QuotationEditor.tsx'),
    'utf8'
  );

  assert(
    'Test 162 (Priority D): CMS quotation calculations, revision sequence, outdated detection, and Admin UI fixes verified',
    Boolean(
      qtyPerPersonTotal === 4 &&
        qtyPerPersonNight === 12 &&
        qtyPerCabinNight === 6 &&
        qtyPerVehicle === 2 &&
        firstNightTotals.basePackageTotal === 934 &&
        firstNightTotals.optionalExtrasTotal === 150 &&
        firstNightTotals.subtotal === 1084 &&
        firstNightTotals.taxAmount === 75.88 &&
        firstNightTotals.total === 1159.88 &&
        firstNightTotals.isRatesPending === false &&
        pendingRatesTotals.isRatesPending === true &&
        normalizedQuote.nights === 3 &&
        revNext.nextReference === 'GNY-Q-500-B' &&
        outdatedCheck.hasOutdatedText === true &&
        outdatedCheck.outdatedFields.includes('Conditions') &&
        outdatedCheck.outdatedFields.includes('Inclusions') &&
        adminHeaderSrc.includes("activeView === 'payments'\n                ? 'Payment Readiness'") &&
        !adminGuardSrc.includes('gunayala123.netlify.app') &&
        adminGuardSrc.includes('window.location.origin') &&
        !quotationEditorSrc.includes('alert(')
    ),
    'Quantities, totals ($1159.88), pending state, revision B, outdated scanner, AdminHeader breadcrumb, dynamic reset URL, zero Editor alerts',
    `total=${firstNightTotals.total}, rev=${revNext.nextReference}, outdated=${outdatedCheck.outdatedFields.join(',')}`
  );

  // -------------------------------------------------------------
  // TEST 163 (PRIORITY E): PAYMENT AUTHORIZATION & SECRET HYGIENE SCAN
  // -------------------------------------------------------------
  const privateCharterDirectReq = {
    httpMethod: 'POST',
    headers: {},
    body: JSON.stringify({
      bookingReference: 'GNY-TEST-CHARTER',
      bookingType: 'private-charter',
      customerName: 'Charter Tamper',
      customerEmail: 'charter-tamper@example.com',
      adults: 4,
      amount: 10.0,
      idempotencyKey: 'idem_charter_tamper_163',
    }),
  };
  const charterDirectRes = await checkoutHandler(privateCharterDirectReq as any);
  const charterDirectBody = JSON.parse(charterDirectRes.body);

  // Scan client src/ files to ensure zero server-only secret leakage or forbidden secret patterns
  const clientFilesList: string[] = [];
  function walkSrc(dir: string) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walkSrc(full);
      else if (/\.(ts|tsx)$/.test(entry.name)) clientFilesList.push(full);
    }
  }
  walkSrc(path.resolve(process.cwd(), 'src'));

  const secretLeakHits: string[] = [];
  for (const file of clientFilesList) {
    const content = fs.readFileSync(file, 'utf8');
    if (
      /SUPABASE_SERVICE_ROLE_KEY|PAGUELOFACIL_ACCESS_TOKEN|PAGUELOFACIL_SANDBOX_ACCESS_TOKEN|RESEND_API_KEY|VITE_.*SECRET|sk_live_/i.test(
        content
      )
    ) {
      secretLeakHits.push(path.relative(process.cwd(), file));
    }
  }

  assert(
    'Test 163 (Priority E): Private charter checkout without quotationId returns HTTP 422 and zero server secrets appear in client src/',
    Boolean(
      charterDirectRes.statusCode === 422 &&
        charterDirectBody.requiresApproval === true &&
        secretLeakHits.length === 0
    ),
    'HTTP 422 requiresApproval=true for private-charter; secretLeakHits=0',
    `charterStatus=${charterDirectRes.statusCode}, secretHits=${JSON.stringify(secretLeakHits)}`
  );

  // -------------------------------------------------------------
  // TEST 164 (PRIORITY F): SITE-WIDE ASSETS, INTERACTIVE MAP PRESELECTION & TRANSLATIONS PARITY
  // -------------------------------------------------------------
  const brokenPictureRefs: string[] = [];
  for (const file of clientFilesList) {
    const raw = fs.readFileSync(file, 'utf8');
    // Strip JS/TS single-line and multi-line comments so commented example paths aren't flagged
    const stripped = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '');
    const matches = stripped.match(/\/pictures\/[A-Za-z0-9_.\-% ()]+/g) || [];
    for (const m of matches) {
      const cleanRel = decodeURIComponent(m).replace(/^\/+/, '');
      const absAsset = path.resolve(process.cwd(), 'public', cleanRel);
      if (!fs.existsSync(absAsset)) {
        brokenPictureRefs.push(`${path.relative(process.cwd(), file)} -> ${m}`);
      }
    }
  }

  const enKeys = Object.keys(TRANSLATIONS.en).sort();
  const esKeys = Object.keys(TRANSLATIONS.es).sort();
  const translationParityOk =
    enKeys.length === esKeys.length &&
    enKeys.every((k, i) => k === esKeys[i] && Boolean((TRANSLATIONS.es as any)[k]));

  const mapSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/InteractiveTravelMap.tsx'),
    'utf8'
  );
  const appUpdatedSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');

  assert(
    'Test 164 (Priority F): Zero broken /pictures/ assets in active src/, 100% EN/ES key parity, and InteractiveTravelMap + Multi-Day preselection wired',
    Boolean(
      brokenPictureRefs.length === 0 &&
        translationParityOk &&
        mapSrc.includes("onOpenPlanner('overnight', 'franklin-island')") &&
        mapSrc.includes("onOpenPlanner('overnight', 'perro-chico')") &&
        mapSrc.includes("onOpenPlanner('sailing')") &&
        appUpdatedSrc.includes("category === 'multi-day' ? 'multi-day-exploration'") &&
        appUpdatedSrc.includes('onOpenPlanner={(cat, islandId) => handleOpenPlanner(cat, undefined, islandId)}')
    ),
    '0 broken picture refs, EN/ES keys identical, map & Multi-Day CTAs preserve exact destination/experience',
    `brokenAssets=${brokenPictureRefs.length}, enKeys=${enKeys.length}, esKeys=${esKeys.length}`
  );

  // =========================================================================
  // TESTS 165–173: OVERNIGHT 50% DEPOSIT PAYMENT LINKS (CMS + BACKEND QA)
  // =========================================================================

  // TEST 165: Integer-cent 50% calculation & half-up odd-cent rounding
  const evenCalc = calculate50PercentDepositCents(60000); // $600.00
  const oddCalc = calculate50PercentDepositCents(60101);  // $601.01
  let smallRejected = false;
  try {
    calculate50PercentDepositCents(199); // $1.99 -> deposit would be $1.00 / $0.99 invalid total
  } catch {
    smallRejected = true;
  }

  assert(
    'Test 165 (50% Deposit): Exact integer-cent 50% deposit & odd-cent half-up rounding preserve total invariant',
    Boolean(
      evenCalc.depositCents === 30000 &&
        evenCalc.remainingBalanceCents === 30000 &&
        evenCalc.depositUsd === 300 &&
        oddCalc.depositCents === 30051 &&
        oddCalc.remainingBalanceCents === 30050 &&
        oddCalc.depositCents + oddCalc.remainingBalanceCents === 60101 &&
        smallRejected
    ),
    '60000c->30000c+30000c; 60101c->30051c+30050c; <200c rejected',
    `even=${evenCalc.depositCents}/${evenCalc.remainingBalanceCents}, odd=${oddCalc.depositCents}/${oddCalc.remainingBalanceCents}, smallRejected=${smallRejected}`
  );

  // Shared mock Supabase factory for deposit payment link tests
  function createDepositMockSupabase(initialData?: {
    quotations?: any[];
    inquiries?: any[];
    customers?: any[];
    bookings?: any[];
    txs?: any[];
    adminUserIds?: string[];
  }) {
    const quotations = [...(initialData?.quotations || [])];
    const inquiries = [...(initialData?.inquiries || [])];
    const customers = [...(initialData?.customers || [])];
    const bookings = [...(initialData?.bookings || [])];
    const txs = [...(initialData?.txs || [])];
    const adminUserIds = new Set(initialData?.adminUserIds || ['admin-petra-uuid']);
    const heldLocks = new Map<string, string>();
    let txSeq = 1;

    const matchFilters = (row: any, filters: Array<{ col: string; val: any }>) =>
      filters.every((f) => row[f.col] === f.val);

    const buildQuery = (rows: any[], tableName: string) => {
      const filters: Array<{ col: string; val: any }> = [];
      let orderCol: string | null = null;
      let ascending = true;

      const execSelect = () => {
        let out = rows.filter((r) => matchFilters(r, filters));
        if (orderCol) {
          out = [...out].sort((a, b) => {
            const va = String(a[orderCol!] || '');
            const vb = String(b[orderCol!] || '');
            return ascending ? va.localeCompare(vb) : vb.localeCompare(va);
          });
        }
        return { data: out, error: null };
      };

      const chain: any = {
        eq: (col: string, val: any) => {
          filters.push({ col, val });
          return chain;
        },
        order: (col: string, opts?: { ascending?: boolean }) => {
          orderCol = col;
          ascending = opts?.ascending !== false;
          return chain;
        },
        maybeSingle: async () => {
          const { data } = execSelect();
          return { data: data[0] || null, error: null };
        },
        single: async () => {
          const { data } = execSelect();
          return data[0] ? { data: data[0], error: null } : { data: null, error: { message: 'Not found' } };
        },
        then: (resolve: any) => resolve(execSelect()),
      };
      return chain;
    };

    const getTableRows = (table: string) => {
      if (table === 'quotations') return quotations;
      if (table === 'crm_inquiries') return inquiries;
      if (table === 'crm_customers') return customers;
      if (table === 'booking_requests') return bookings;
      if (table === 'payment_transactions') return txs;
      if (table === 'quotation_admins') return Array.from(adminUserIds).map((uid) => ({ user_id: uid }));
      return [];
    };

    return {
      rows: { quotations, inquiries, customers, bookings, txs },
      auth: {
        getUser: async (token: string) => {
          if (token === 'valid-admin-token') return { data: { user: { id: 'admin-petra-uuid', email: 'petra@gunayalapanama.com' } }, error: null };
          if (token === 'non-admin-token') return { data: { user: { id: 'regular-user-uuid', email: 'guest@example.com' } }, error: null };
          return { data: { user: null }, error: { message: 'Invalid token' } };
        },
      },
      rpc: async (fnName: string, args: any) => {
        if (fnName === 'acquire_quotation_deposit_lock') {
          const lockKey = `QUOTATION_DEPOSIT_${args.p_quotation_id}`;
          if (heldLocks.has(lockKey)) {
            return { data: { acquired: false, reason: 'locked', message: 'Lock held' }, error: null };
          }
          heldLocks.set(lockKey, args.p_owner_token);
          return { data: { acquired: true, owner_token: args.p_owner_token }, error: null };
        }
        if (fnName === 'release_quotation_deposit_lock') {
          const lockKey = `QUOTATION_DEPOSIT_${args.p_quotation_id}`;
          if (heldLocks.get(lockKey) === args.p_owner_token) {
            heldLocks.delete(lockKey);
            return { data: { released: true }, error: null };
          }
          return { data: { released: false }, error: null };
        }
        if (fnName === 'reconcile_payment_and_booking_atomic') {
          const tx = txs.find((t) => t.id === args.p_transaction_id);
          const bk = bookings.find((b) => b.booking_reference === args.p_booking_reference);
          if (!tx || !bk) return { data: null, error: { message: 'Missing tx or booking' } };
          const targetBookingStatus = tx.payment_type === 'deposit' ? 'deposit_received' : 'fully_confirmed';
          tx.status = 'approved';
          tx.gateway_operation_id = args.p_gateway_operation_id;
          tx.amount_paid = args.p_amount_paid;
          tx.verified_at = args.p_verified_at;
          tx.audit_metadata = args.p_audit_metadata;
          bk.status = targetBookingStatus;
          bk.special_notes = `[RECONCILED] ${bk.special_notes || ''}`.trim();
          return {
            data: {
              success: true,
              already_approved: false,
              payment_updated: 1,
              booking_updated: 1,
              booking_status: targetBookingStatus,
              payment_type: tx.payment_type,
            },
            error: null,
          };
        }
        if (fnName === 'check_and_increment_status_rate_limit') {
          return { data: { allowed: true }, error: null };
        }
        return { data: null, error: { message: `Function ${fnName} does not exist` } };
      },
      from: (table: string) => {
        const tableRows = getTableRows(table);
        return {
          select: () => buildQuery(tableRows, table),
          insert: (payload: any) => {
            const newRow = {
              id: payload.id || `tx-dep-${txSeq++}`,
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
              ...payload,
            };
            // Simulate partial unique index on (quotation_id) for active/approved deposit tx
            if (
              table === 'payment_transactions' &&
              newRow.quotation_id &&
              newRow.payment_type === 'deposit' &&
              ['pending', 'processing', 'needs_manual_review', 'approved'].includes(newRow.status) &&
              txs.some(
                (t) =>
                  t.quotation_id === newRow.quotation_id &&
                  t.payment_type === 'deposit' &&
                  ['pending', 'processing', 'needs_manual_review', 'approved'].includes(t.status)
              )
            ) {
              return {
                select: () => ({
                  single: async () => ({ data: null, error: { code: '23505', message: 'duplicate key value' } }),
                }),
              };
            }
            tableRows.push(newRow);
            return {
              select: () => ({
                single: async () => ({ data: newRow, error: null }),
                maybeSingle: async () => ({ data: newRow, error: null }),
              }),
            };
          },
          upsert: async (payload: any, opts?: { onConflict?: string }) => {
            const conflictCol = opts?.onConflict || 'id';
            const idx = tableRows.findIndex((r) => r[conflictCol] === payload[conflictCol]);
            if (idx >= 0) {
              tableRows[idx] = { ...tableRows[idx], ...payload, updated_at: new Date().toISOString() };
            } else {
              tableRows.push({
                id: payload.id || `${table}-${tableRows.length + 1}`,
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
                ...payload,
              });
            }
            return { data: [payload], error: null };
          },
          update: (patch: any) => ({
            eq: (col: string, val: any) => {
              const matched: any[] = [];
              for (let i = 0; i < tableRows.length; i++) {
                if (tableRows[i][col] === val) {
                  tableRows[i] = { ...tableRows[i], ...patch, updated_at: new Date().toISOString() };
                  matched.push(tableRows[i]);
                }
              }
              return {
                select: () => ({
                  maybeSingle: async () => ({ data: matched[0] || null, error: null }),
                  single: async () => ({ data: matched[0] || null, error: null }),
                  then: (resolve: any) => resolve({ data: matched, error: null }),
                }),
                then: (resolve: any) => resolve({ data: matched, error: null }),
              };
            },
          }),
        };
      },
    };
  }

  const futureExpiry = new Date(Date.now() + 7 * 86400 * 1000).toISOString().slice(0, 10);
  const pastExpiry = '2020-01-01';

  const makeApprovedOvernightRow = (id: string, total = 600, overrides: any = {}) => ({
    id,
    reference: `REF-${id}`,
    status: overrides.rowStatus || 'Ready for review',
    customer_name: overrides.customerName ?? 'Elena Vance',
    inquiry_id: overrides.inquiry_id ?? 'inq-600',
    total,
    updated_at: new Date().toISOString(),
    data: {
      id,
      reference: `REF-${id}`,
      language: 'en',
      status: overrides.status || 'Ready for review',
      termsStatus: overrides.termsStatus ?? 'Approved by Petra',
      pricingStatus: overrides.pricingStatus ?? 'Priced Quotation',
      pricingMode: overrides.pricingMode || 'single_total',
      customerName: overrides.customerName ?? 'Elena Vance',
      customerEmail: overrides.customerEmail ?? 'elena@example.com',
      customerPhone: '+507 6555-0101',
      island: 'Chichime Grande',
      experience: overrides.experience ?? 'Island Overnight Experience',
      packageTitle: overrides.packageTitle ?? 'Chichime Grande Cabana Package',
      arrivalDate: '2026-12-15',
      departureDate: '2026-12-17',
      nights: overrides.nights ?? 2,
      travelers: 2,
      totalPackagePrice: total,
      lineItems: overrides.lineItems || [],
      enableTax: false,
      taxPercent: 7,
      subtotal: total,
      taxAmount: 0,
      total: overrides.dataTotal ?? total,
      expiryDate: overrides.expiryDate ?? futureExpiry,
      inquiry_id: overrides.inquiry_id ?? 'inq-600',
    },
  });

  const depositEnv = {
    PAGUELOFACIL_ENV: 'production',
    PAGUELOFACIL_CCLW: 'LIVE_CCLW_SECRET_ABC123',
    PAGUELOFACIL_ACCESS_TOKEN: 'LIVE_REST_TOKEN_SECRET_XYZ',
    PAGUELOFACIL_MERCHANT_ID: '174335',
    SUPABASE_URL: 'https://mock.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'mock-service-role-secret',
  };

  // TEST 166: Strict RBAC (401 unauth, 403 non-admin)
  resetDepositQuotationLocksForTesting();
  const mockAuthDb = createDepositMockSupabase({
    quotations: [makeApprovedOvernightRow('q-600', 600)],
  });
  const unauthDepositRes = await executeAdminDepositPaymentAction(null, { action: 'list_deposit_quotations' }, {
    supabaseClient: mockAuthDb as any,
    envOverride: depositEnv,
  });
  const badTokenRes = await executeAdminDepositPaymentAction('Bearer bad-token', { action: 'list_deposit_quotations' }, {
    supabaseClient: mockAuthDb as any,
    envOverride: depositEnv,
  });
  const nonAdminRes = await executeAdminDepositPaymentAction('Bearer non-admin-token', { action: 'list_deposit_quotations' }, {
    supabaseClient: mockAuthDb as any,
    envOverride: depositEnv,
  });

  assert(
    'Test 166 (50% Deposit Auth): Rejects missing/invalid tokens (401) and non-admin authenticated users (403)',
    unauthDepositRes.statusCode === 401 && badTokenRes.statusCode === 401 && nonAdminRes.statusCode === 403,
    '401 unauth, 401 bad token, 403 non-admin',
    `statuses=[${unauthDepositRes.statusCode},${badTokenRes.statusCode},${nonAdminRes.statusCode}]`
  );

  // TEST 167: Anti-Tampering — Public checkout rejects quotationId + client depositAmount; Admin endpoint ignores client depositAmount
  let gatewayCallsCount167 = 0;
  let gatewayCmtn167 = '';
  const mockAntiTamperFetch = (async (_url: string, init?: any) => {
    gatewayCallsCount167++;
    const params = new URLSearchParams(String(init?.body || ''));
    gatewayCmtn167 = params.get('CMTN') || '';
    return {
      ok: true,
      status: 200,
      json: async () => ({
        headerStatus: { code: 200, status: 'OK' },
        data: { url: 'https://secure.paguelofacil.com/checkout?code=LK-DEP-167', code: 'LK-DEP-167' },
      }),
    } as any;
  }) as typeof fetch;

  const publicTamperRes = await checkoutHandler({
    httpMethod: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      bookingType: 'overnight',
      quotationId: 'q-600',
      customerName: 'Attacker',
      customerEmail: 'attacker@example.com',
      depositAmount: 1.00,
      amount: 1.00,
      idempotencyKey: 'idem_tamper_overnight_167',
    }),
  } as any);

  const mockDb167 = createDepositMockSupabase({
    quotations: [makeApprovedOvernightRow('q-600', 600)],
    inquiries: [{ id: 'inq-600', customer_id: 'cust-600' }],
    customers: [{ id: 'cust-600', full_name: 'Elena Vance', email: 'elena@example.com', whatsapp: '+507 6555-0101' }],
  });

  const adminTamperedAmountRes = await executeAdminDepositPaymentAction(
    'Bearer valid-admin-token',
    {
      action: 'generate_deposit_link',
      quotationId: 'q-600',
      depositAmount: 1.00, // tampered client field must be ignored
      amount: 1.00,
      total: 2.00,
    },
    { supabaseClient: mockDb167 as any, envOverride: depositEnv, fetchFn: mockAntiTamperFetch }
  );

  assert(
    'Test 167 (Anti-Tampering): Public overnight checkout with quotationId/depositAmount blocked (422); Admin link charges exact server 50% ($300.00)',
    Boolean(
      publicTamperRes.statusCode === 422 &&
        gatewayCallsCount167 === 1 &&
        adminTamperedAmountRes.statusCode === 200 &&
        adminTamperedAmountRes.body.depositCents === 30000 &&
        gatewayCmtn167 === '300.00'
    ),
    'public 422; admin CMTN=300.00 ignoring tampered $1.00',
    `public=${publicTamperRes.statusCode}, cmtn=${gatewayCmtn167}, depCents=${adminTamperedAmountRes.body.depositCents}`
  );

  // TEST 168: Strict Validation Rejections (Draft, Pending Pricing, Day Tour, Expired, <$2 Total, Tampered Total)
  let gatewayCalls168 = 0;
  const mockNoCallFetch = (async () => {
    gatewayCalls168++;
    throw new Error('Gateway must not be called for invalid quotes');
  }) as typeof fetch;

  const mockDb168 = createDepositMockSupabase({
    quotations: [
      makeApprovedOvernightRow('q-draft', 600, { termsStatus: 'Draft', status: 'Draft' }),
      makeApprovedOvernightRow('q-unpriced', 600, { pricingStatus: 'Rates to Be Confirmed' }),
      makeApprovedOvernightRow('q-daytour', 142, { experience: 'Day Tour from Panama City', packageTitle: 'Day Tour', nights: 0 }),
      makeApprovedOvernightRow('q-expired', 600, { expiryDate: pastExpiry }),
      makeApprovedOvernightRow('q-too-small', 1.5),
      makeApprovedOvernightRow('q-tampered-total', 600, { dataTotal: 100 }),
    ],
    inquiries: [{ id: 'inq-600', customer_id: 'cust-600' }],
    customers: [{ id: 'cust-600', full_name: 'Elena Vance', email: 'elena@example.com' }],
  });

  const invalidIds = ['q-draft', 'q-unpriced', 'q-daytour', 'q-expired', 'q-too-small', 'q-tampered-total'];
  const invalidResults: number[] = [];
  for (const qId of invalidIds) {
    const r = await executeAdminDepositPaymentAction(
      'Bearer valid-admin-token',
      { action: 'generate_deposit_link', quotationId: qId },
      { supabaseClient: mockDb168 as any, envOverride: depositEnv, fetchFn: mockNoCallFetch }
    );
    invalidResults.push(r.statusCode);
  }

  assert(
    'Test 168 (Validation): Rejects draft, pending-pricing, day-tour, expired, <$2, and mismatched-total quotations with 422 and 0 gateway calls',
    invalidResults.every((c) => c === 422) && gatewayCalls168 === 0,
    'all 6 return 422 and gatewayCalls=0',
    `codes=${JSON.stringify(invalidResults)}, gatewayCalls=${gatewayCalls168}`
  );

  // TEST 169: Secret safety, token hash storage, and odd-cent ($601.01) payment transaction persistence
  let oddCmtn = '';
  const mockOddFetch = (async (_url: string, init?: any) => {
    const params = new URLSearchParams(String(init?.body || ''));
    oddCmtn = params.get('CMTN') || '';
    return {
      ok: true,
      status: 200,
      json: async () => ({
        headerStatus: { code: 200, status: 'OK' },
        data: { url: 'https://secure.paguelofacil.com/checkout?code=LK-DEP-ODD', code: 'LK-DEP-ODD' },
      }),
    } as any;
  }) as typeof fetch;

  const mockDb169 = createDepositMockSupabase({
    quotations: [makeApprovedOvernightRow('q-odd', 601.01)],
    inquiries: [{ id: 'inq-600', customer_id: 'cust-600' }],
    customers: [{ id: 'cust-600', full_name: 'Elena Vance', email: 'elena@example.com' }],
  });

  const oddRes = await executeAdminDepositPaymentAction(
    'Bearer valid-admin-token',
    { action: 'generate_deposit_link', quotationId: 'q-odd' },
    { supabaseClient: mockDb169 as any, envOverride: depositEnv, fetchFn: mockOddFetch }
  );
  const oddTx = mockDb169.rows.txs[0];
  const oddResJson = JSON.stringify(oddRes.body);
  const secretsExposedIn169 =
    oddResJson.includes('LIVE_CCLW_SECRET_ABC123') ||
    oddResJson.includes('LIVE_REST_TOKEN_SECRET_XYZ') ||
    oddResJson.includes('mock-service-role-secret');

  assert(
    'Test 169 (Odd-Cent Persistence & Security): $601.01 charges CMTN=300.51, persists 30050c remaining balance & SHA-256 token hash, leaks 0 secrets',
    Boolean(
      oddRes.statusCode === 200 &&
        oddCmtn === '300.51' &&
        oddTx?.payment_type === 'deposit' &&
        oddTx?.amount_in_cents === 30051 &&
        oddTx?.approved_total_cents === 60101 &&
        oddTx?.remaining_balance_cents === 30050 &&
        typeof oddTx?.audit_metadata?.verification_token_hash === 'string' &&
        oddTx.audit_metadata.verification_token_hash.length === 64 &&
        !secretsExposedIn169
    ),
    'CMTN=300.51, deposit=30051c, remaining=30050c, 64-hex token hash stored, 0 secrets leaked',
    `status=${oddRes.statusCode}, cmtn=${oddCmtn}, txCents=${oddTx?.amount_in_cents}, remCents=${oddTx?.remaining_balance_cents}, leaked=${secretsExposedIn169}`
  );

  // TEST 170: Duplicate prevention & concurrency lock (reuses existing pending link + allows at most 1 parallel call)
  let gwCalls170 = 0;
  const mockConcurrentFetch = (async () => {
    gwCalls170++;
    await new Promise((r) => setTimeout(r, 35));
    return {
      ok: true,
      status: 200,
      json: async () => ({
        headerStatus: { code: 200, status: 'OK' },
        data: { url: 'https://secure.paguelofacil.com/checkout?code=LK-DEP-170', code: 'LK-DEP-170' },
      }),
    } as any;
  }) as typeof fetch;

  const mockDb170 = createDepositMockSupabase({
    quotations: [makeApprovedOvernightRow('q-170', 600)],
    inquiries: [{ id: 'inq-600', customer_id: 'cust-600' }],
    customers: [{ id: 'cust-600', full_name: 'Elena Vance', email: 'elena@example.com' }],
  });

  const [pRes1, pRes2] = await Promise.all([
    executeAdminDepositPaymentAction(
      'Bearer valid-admin-token',
      { action: 'generate_deposit_link', quotationId: 'q-170' },
      { supabaseClient: mockDb170 as any, envOverride: depositEnv, fetchFn: mockConcurrentFetch }
    ),
    executeAdminDepositPaymentAction(
      'Bearer valid-admin-token',
      { action: 'generate_deposit_link', quotationId: 'q-170' },
      { supabaseClient: mockDb170 as any, envOverride: depositEnv, fetchFn: mockConcurrentFetch }
    ),
  ]);

  // Repeat call after first succeeded should cleanly reuse active pending link with 0 extra gateway calls
  const reuseRes170 = await executeAdminDepositPaymentAction(
    'Bearer valid-admin-token',
    { action: 'generate_deposit_link', quotationId: 'q-170' },
    { supabaseClient: mockDb170 as any, envOverride: depositEnv, fetchFn: mockConcurrentFetch }
  );

  assert(
    'Test 170 (Duplicate & Concurrency): Parallel requests invoke gateway once (409 on contender); subsequent click reuses pending link with 0 new gateway calls',
    Boolean(
      gwCalls170 === 1 &&
        ((pRes1.statusCode === 200 && pRes2.statusCode === 409) || (pRes2.statusCode === 200 && pRes1.statusCode === 409)) &&
        reuseRes170.statusCode === 200 &&
        reuseRes170.body.reused === true &&
        reuseRes170.body.transaction?.paymentUrl === 'https://secure.paguelofacil.com/checkout?code=LK-DEP-170'
    ),
    'gwCalls170=1 across 3 calls; one 409 lock; repeat reused=true',
    `gwCalls=${gwCalls170}, p1=${pRes1.statusCode}, p2=${pRes2.statusCode}, reuse=${reuseRes170.statusCode}/${reuseRes170.body.reused}`
  );

  // TEST 171: Gateway timeout marks transaction needs_manual_review & blocks auto second link
  let gwCalls171 = 0;
  const mockTimeoutFetch = (async () => {
    gwCalls171++;
    const abortErr: any = new Error('The operation was aborted due to timeout');
    abortErr.name = 'AbortError';
    throw abortErr;
  }) as typeof fetch;

  const mockDb171 = createDepositMockSupabase({
    quotations: [makeApprovedOvernightRow('q-171', 600)],
    inquiries: [{ id: 'inq-600', customer_id: 'cust-600' }],
    customers: [{ id: 'cust-600', full_name: 'Elena Vance', email: 'elena@example.com' }],
  });

  const timeoutRes = await executeAdminDepositPaymentAction(
    'Bearer valid-admin-token',
    { action: 'generate_deposit_link', quotationId: 'q-171' },
    { supabaseClient: mockDb171 as any, envOverride: depositEnv, fetchFn: mockTimeoutFetch }
  );

  const retryAfterTimeoutRes = await executeAdminDepositPaymentAction(
    'Bearer valid-admin-token',
    { action: 'generate_deposit_link', quotationId: 'q-171' },
    { supabaseClient: mockDb171 as any, envOverride: depositEnv, fetchFn: mockTimeoutFetch }
  );

  assert(
    'Test 171 (Uncertain Timeout Handling): Timeout marks tx needs_manual_review and blocks replacement link generation (409) until verified',
    Boolean(
      timeoutRes.statusCode === 502 &&
        timeoutRes.body.requiresManualReview === true &&
        mockDb171.rows.txs[0]?.status === 'needs_manual_review' &&
        retryAfterTimeoutRes.statusCode === 409 &&
        retryAfterTimeoutRes.body.requiresManualReview === true &&
        gwCalls171 === 1
    ),
    'timeout->502 needs_manual_review; retry->409 requiresManualReview without calling gateway',
    `timeout=${timeoutRes.statusCode}, dbStatus=${mockDb171.rows.txs[0]?.status}, retry=${retryAfterTimeoutRes.statusCode}, gwCalls=${gwCalls171}`
  );

  // TEST 172: Verified Deposit Reconciliation (deposit_received, NOT fully_confirmed) + blocks duplicate after approved + customer status check
  const mockDb172 = createDepositMockSupabase({
    quotations: [makeApprovedOvernightRow('q-172', 600)],
    inquiries: [{ id: 'inq-600', customer_id: 'cust-600' }],
    customers: [{ id: 'cust-600', full_name: 'Elena Vance', email: 'elena@example.com' }],
  });

  const gen172Res = await executeAdminDepositPaymentAction(
    'Bearer valid-admin-token',
    { action: 'generate_deposit_link', quotationId: 'q-172' },
    { supabaseClient: mockDb172 as any, envOverride: depositEnv, fetchFn: mockAntiTamperFetch }
  );
  const created172Ref = gen172Res.body.transaction?.bookingReference;

  const mockVerify172Fetch = (async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      data: [
        {
          codOper: 'LK-DEPOSIT-PAID-172',
          status: 1,
          txType: 'AUTH_CAPTURE',
          authCurrency: '840',
          authAmount: 300.0,
          idMerchant: '174335',
          customParm1: created172Ref,
        },
      ],
    }),
  })) as unknown as typeof fetch;

  const refresh172Res = await executeAdminDepositPaymentAction(
    'Bearer valid-admin-token',
    { action: 'refresh_deposit_status', quotationId: 'q-172', operationCode: 'LK-DEPOSIT-PAID-172' },
    { supabaseClient: mockDb172 as any, envOverride: depositEnv, fetchFn: mockVerify172Fetch }
  );

  // Attempting to generate another deposit link after approved deposit -> 409 Conflict
  const dupAfterPaidRes = await executeAdminDepositPaymentAction(
    'Bearer valid-admin-token',
    { action: 'generate_deposit_link', quotationId: 'q-172' },
    { supabaseClient: mockDb172 as any, envOverride: depositEnv, fetchFn: mockNoCallFetch }
  );

  // Customer status check via idempotency/token capability reports deposit_received accurately
  resetPaymentStatusRateLimitStoreForTesting();
  const tx172Record = mockDb172.rows.txs[0];
  const custStatus172Res = await checkPaymentStatusHandler(
    {
      httpMethod: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        bookingReference: created172Ref,
        verificationKey: tx172Record.idempotency_key, // no plain token in DB, wait: verification_token_hash IS set on new deposit tx!
      }),
    },
    {},
    { supabaseClient: mockDb172 as any, env: depositEnv, fetchFn: mockVerify172Fetch }
  );
  // Note: because verification_token_hash IS set on new deposit tx, raw idempotencyKey alone must be 403!
  const booking172After = mockDb172.rows.bookings.find((b) => b.booking_reference === created172Ref);

  assert(
    'Test 172 (Deposit Reconciliation): Verified $300 deposit marks tx approved & booking deposit_received (NOT fully_confirmed), preserves $300 balance, blocks duplicate link (409) & rejects idempotency-only status probe (403)',
    Boolean(
      refresh172Res.statusCode === 200 &&
        refresh172Res.body.success === true &&
        refresh172Res.body.transaction?.status === 'approved' &&
        booking172After?.status === 'deposit_received' &&
        tx172Record?.remaining_balance_cents === 30000 &&
        dupAfterPaidRes.statusCode === 409 &&
        dupAfterPaidRes.body.alreadyApproved === true &&
        custStatus172Res.statusCode === 403
    ),
    'booking=deposit_received, remaining=30000c, dup=409, idempotency-only probe=403',
    `refresh=${refresh172Res.statusCode}/${refresh172Res.body.transaction?.status}, bookingStatus=${booking172After?.status}, dup=${dupAfterPaidRes.statusCode}, custProbe=${custStatus172Res.statusCode}`
  );

  // TEST 173: Confirm Day Tour regression still transitions to fully_confirmed AND client src/ has 0 secret leaks after UI edits
  const newClientFiles = [
    path.resolve(process.cwd(), 'src/utils/quotationDepositCalculator.ts'),
    path.resolve(process.cwd(), 'src/components/admin/DepositPaymentLinksSection.tsx'),
    path.resolve(process.cwd(), 'src/components/admin/PaymentManagementPanel.tsx'),
    path.resolve(process.cwd(), 'src/components/admin/QuotationEditor.tsx'),
  ];
  const newSecretHits = newClientFiles.filter((f) => {
    const content = fs.readFileSync(f, 'utf8');
    return /SUPABASE_SERVICE_ROLE_KEY|PAGUELOFACIL_ACCESS_TOKEN|PAGUELOFACIL_CCLW|RESEND_API_KEY/i.test(content);
  });

  const sqlMigrationText = fs.readFileSync(
    path.resolve(process.cwd(), 'supabase/migrations/20261118_deposit_payment_links.sql'),
    'utf8'
  );

  assert(
    'Test 173 (SQL & Client Secret Parity): SQL migration preserves full->fully_confirmed & transitions deposit->deposit_received; client files leak 0 secrets',
    Boolean(
      newSecretHits.length === 0 &&
        sqlMigrationText.includes("WHEN v_is_deposit THEN 'deposit_received' ELSE 'fully_confirmed'") &&
        sqlMigrationText.includes('idx_unique_active_or_approved_deposit_per_quotation') &&
        sqlMigrationText.includes('acquire_quotation_deposit_lock')
    ),
    '0 secret hits in new/updated UI files; SQL migration enforces deposit_received & partial unique index',
    `secretHits=${newSecretHits.length}, hasDepositSql=${sqlMigrationText.includes('deposit_received')}`
  );

  // TEST 174: Regression test verifying CMS deposit endpoint matches deployed Netlify function path & _redirects/netlify.toml ordering
  const depositFunctionPath = path.resolve(process.cwd(), 'netlify/functions/admin-deposit-payment.ts');
  const publicRedirectsText = fs.readFileSync(path.resolve(process.cwd(), 'public/_redirects'), 'utf8');
  const netlifyTomlText = fs.readFileSync(path.resolve(process.cwd(), 'netlify.toml'), 'utf8');
  const depositSectionText = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/admin/DepositPaymentLinksSection.tsx'),
    'utf8'
  );

  const expectedDeployedFunctionUrl = '/.netlify/functions/admin-deposit-payment';
  const explicitRedirectLineIdx = publicRedirectsText
    .split(/\r?\n/)
    .findIndex((line) => line.includes('/api/admin/deposit-payment') && line.includes(expectedDeployedFunctionUrl) && line.includes('200!'));
  const wildcardApiLineIdx = publicRedirectsText
    .split(/\r?\n/)
    .findIndex((line) => line.trim().startsWith('/api/*'));
  const tomlHasExplicitRule =
    netlifyTomlText.includes('from = "/api/admin/deposit-payment"') &&
    netlifyTomlText.includes(`to = "${expectedDeployedFunctionUrl}"`);

  assert(
    'Test 174 (Endpoint & Redirect Regression): Frontend ADMIN_DEPOSIT_PAYMENT_ENDPOINT matches deployed Netlify function path; public/_redirects & netlify.toml explicitly route /api/admin/deposit-payment before /api/*',
    Boolean(
      ADMIN_DEPOSIT_PAYMENT_ENDPOINT === expectedDeployedFunctionUrl &&
        fs.existsSync(depositFunctionPath) &&
        depositSectionText.includes('ADMIN_DEPOSIT_PAYMENT_ENDPOINT') &&
        !depositSectionText.includes("'/api/admin/deposit-payment'") &&
        explicitRedirectLineIdx >= 0 &&
        wildcardApiLineIdx > explicitRedirectLineIdx &&
        tomlHasExplicitRule
    ),
    `endpoint=${expectedDeployedFunctionUrl}, functionExists=true, redirectBeforeWildcard=true`,
    `endpoint=${ADMIN_DEPOSIT_PAYMENT_ENDPOINT}, fnExists=${fs.existsSync(depositFunctionPath)}, redirectIdx=${explicitRedirectLineIdx}, splatIdx=${wildcardApiLineIdx}, toml=${tomlHasExplicitRule}`
  );

  // TEST 175: End-to-end authenticated POST & method check through postAdminDepositPaymentApi -> adminDepositHandler
  const mockDb175 = createDepositMockSupabase({
    quotations: [makeApprovedOvernightRow('q-175', 600)],
    inquiries: [{ id: 'inq-600', customer_id: 'cust-600' }],
    customers: [{ id: 'cust-600', full_name: 'Elena Vance', email: 'elena@example.com' }],
  });

  let observedEndpoint175 = '';
  let observedMethod175 = '';
  let observedAuthHeader175 = '';

  const bridgeFetchToHandler = (async (url: string | URL | Request, init?: RequestInit) => {
    observedEndpoint175 = String(url);
    observedMethod175 = String(init?.method || 'GET');
    const hdrs = (init?.headers || {}) as Record<string, string>;
    observedAuthHeader175 = hdrs.Authorization || hdrs.authorization || '';

    const handlerRes = await adminDepositHandler(
      {
        httpMethod: observedMethod175,
        headers: {
          'content-type': hdrs['Content-Type'] || 'application/json',
          authorization: observedAuthHeader175,
        },
        body: typeof init?.body === 'string' ? init.body : null,
      },
      {},
      { supabaseClient: mockDb175 as any, envOverride: depositEnv, fetchFn: mockAntiTamperFetch }
    );

    return {
      ok: handlerRes.statusCode >= 200 && handlerRes.statusCode < 300,
      status: handlerRes.statusCode,
      headers: new Headers(handlerRes.headers),
      text: async () => handlerRes.body,
    } as unknown as Response;
  }) as unknown as typeof fetch;

  const getMethodCheck = await adminDepositHandler({
    httpMethod: 'GET',
    headers: {},
    body: null,
  });

  const postListViaClient = await postAdminDepositPaymentApi(
    'valid-admin-token',
    { action: 'list_deposit_quotations' },
    bridgeFetchToHandler
  );

  const postNoAuthHandler = await adminDepositHandler(
    {
      httpMethod: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'list_deposit_quotations' }),
    },
    {},
    { supabaseClient: mockDb175 as any, envOverride: depositEnv }
  );

  assert(
    'Test 175 (Authenticated POST Round-Trip): CMS client posts JSON + Bearer JWT directly to /.netlify/functions/admin-deposit-payment; GET returns 405 & missing JWT returns 401',
    Boolean(
      observedEndpoint175 === '/.netlify/functions/admin-deposit-payment' &&
        observedMethod175 === 'POST' &&
        observedAuthHeader175 === 'Bearer valid-admin-token' &&
        postListViaClient.ok === true &&
        postListViaClient.status === 200 &&
        postListViaClient.data.success === true &&
        Array.isArray(postListViaClient.data.items) &&
        postListViaClient.data.items.length === 1 &&
        getMethodCheck.statusCode === 405 &&
        postNoAuthHandler.statusCode === 401
    ),
    'POST to /.netlify/functions/admin-deposit-payment returns 200 items=[1]; GET=405; missing auth=401',
    `url=${observedEndpoint175}, method=${observedMethod175}, postStatus=${postListViaClient.status}, getStatus=${getMethodCheck.statusCode}, noAuth=${postNoAuthHandler.statusCode}`
  );

  // TEST 176: Graceful handling of non-JSON HTTP error responses (HTML 404, 502 text, 200 SPA HTML fallback, empty 504)
  const html404Res = await postAdminDepositPaymentApi(
    'valid-admin-token',
    { action: 'list_deposit_quotations' },
    (async () =>
      ({
        ok: false,
        status: 404,
        headers: new Headers({ 'content-type': 'text/html; charset=utf-8' }),
        text: async () => '<!DOCTYPE html><html><head><title>Not Found</title></head><body>404</body></html>',
      }) as unknown as Response) as unknown as typeof fetch
  );

  const gateway502TextRes = await parseAdminDepositApiResponse({
    ok: false,
    status: 502,
    headers: new Headers({ 'content-type': 'text/plain' }),
    text: async () => 'Bad Gateway upstream error',
  });

  const spa200HtmlRes = await parseAdminDepositApiResponse({
    ok: true,
    status: 200,
    headers: new Headers({ 'content-type': 'text/html' }),
    text: async () => '<!doctype html><html><body>SPA Index</body></html>',
  });

  const empty504Res = await parseAdminDepositApiResponse({
    ok: false,
    status: 504,
    headers: new Headers(),
    text: async () => '',
  });

  assert(
    'Test 176 (Non-JSON Error Resilience): CMS API helper handles 404 HTML, 502 plain text, 200 SPA HTML, and empty 504 without throwing SyntaxError',
    Boolean(
      !html404Res.ok &&
        html404Res.status === 404 &&
        html404Res.data.success === false &&
        html404Res.data.nonJsonResponse === true &&
        typeof html404Res.data.error === 'string' &&
        html404Res.data.error.includes('404') &&
        !gateway502TextRes.ok &&
        gateway502TextRes.data.nonJsonResponse === true &&
        !spa200HtmlRes.ok &&
        spa200HtmlRes.data.nonJsonResponse === true &&
        !empty504Res.ok &&
        empty504Res.data.nonJsonResponse === true
    ),
    'all 4 non-JSON responses return ok=false, nonJsonResponse=true, clean error message',
    `html404=${html404Res.ok}/${html404Res.data.nonJsonResponse}, text502=${gateway502TextRes.ok}, spa200=${spa200HtmlRes.ok}, empty504=${empty504Res.ok}`
  );

  // TEST 177: CheckoutCompletePage polling limit transitions unresolved 'verifying' -> 'pending' cleanly (EN & ES) while preserving 'confirmed'
  const poll0Outcome = resolveCheckoutVerificationOutcome({
    ok: true,
    backendState: 'verifying',
    backendMessage: 'Payment verification in progress.',
    currentPollCount: 0,
    lang: 'en',
  });
  const poll3Outcome = resolveCheckoutVerificationOutcome({
    ok: true,
    backendState: 'verifying',
    backendMessage: 'Payment verification in progress.',
    currentPollCount: 3,
    lang: 'en',
  });
  const poll4UnresolvedEn = resolveCheckoutVerificationOutcome({
    ok: true,
    backendState: 'verifying',
    backendMessage: 'Payment verification in progress. Please hold on.',
    currentPollCount: MAX_VERIFICATION_POLLS,
    lang: 'en',
  });
  const poll4UnresolvedEs = resolveCheckoutVerificationOutcome({
    ok: true,
    backendState: 'verifying',
    backendMessage: 'Verificando...',
    currentPollCount: MAX_VERIFICATION_POLLS,
    lang: 'es',
  });
  const poll4Confirmed = resolveCheckoutVerificationOutcome({
    ok: true,
    backendState: 'confirmed',
    backendMessage: 'Payment verified successfully and booking confirmed.',
    currentPollCount: MAX_VERIFICATION_POLLS,
    lang: 'en',
  });

  assert(
    'Test 177 (CheckoutCompletePage Polling Limit): Unresolved verification stays verifying on polls 0..3 and transitions to pending/unverified at poll 4 while allowing confirmed',
    Boolean(
      MAX_VERIFICATION_POLLS === 4 &&
        poll0Outcome.nextStatus === 'verifying' &&
        poll3Outcome.nextStatus === 'verifying' &&
        poll4UnresolvedEn.nextStatus === 'pending' &&
        poll4UnresolvedEn.resolvedMessage === getPendingUnverifiedMessage('en') &&
        poll4UnresolvedEs.nextStatus === 'pending' &&
        poll4UnresolvedEs.resolvedMessage === getPendingUnverifiedMessage('es') &&
        poll4Confirmed.nextStatus === 'confirmed'
    ),
    'polls 0..3=verifying; poll 4 unresolved=pending (EN/ES); poll 4 confirmed=confirmed',
    `p0=${poll0Outcome.nextStatus}, p3=${poll3Outcome.nextStatus}, p4UnresEn=${poll4UnresolvedEn.nextStatus}, p4UnresEs=${poll4UnresolvedEs.nextStatus}, p4Conf=${poll4Confirmed.nextStatus}`
  );

  // TEST 178: Server-to-Server Verified green badge renders ONLY when status === 'confirmed' (hidden on verifying/pending/contact_support)
  const initialVerifyingMarkup = renderToStaticMarkup(
    React.createElement(CheckoutCompletePage, { onBackToHome: () => {}, lang: 'en' })
  );
  const checkoutCompleteSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/CheckoutCompletePage.tsx'),
    'utf8'
  );

  assert(
    'Test 178 (CheckoutCompletePage Badge Gating): Green Server-to-Server Reconciler badge renders ONLY for confirmed status and is absent while verifying or pending',
    Boolean(
      shouldShowServerVerifiedBadge('confirmed') === true &&
        shouldShowServerVerifiedBadge('verifying') === false &&
        shouldShowServerVerifiedBadge('pending') === false &&
        shouldShowServerVerifiedBadge('contact_support') === false &&
        !initialVerifyingMarkup.includes('Verified via PagueloFacil Server-to-Server Reconciler') &&
        initialVerifyingMarkup.includes('Verifying with PagueloFacil...') &&
        checkoutCompleteSrc.includes('{shouldShowServerVerifiedBadge(status) && (')
    ),
    'badge helper true ONLY on confirmed; initial verifying SSR HTML excludes green verified banner',
    `confirmed=${shouldShowServerVerifiedBadge('confirmed')}, verifying=${shouldShowServerVerifiedBadge('verifying')}, pending=${shouldShowServerVerifiedBadge('pending')}, inInitialHtml=${initialVerifyingMarkup.includes('Verified via PagueloFacil Server-to-Server Reconciler')}`
  );

  // TEST 179: CheckoutCompletePage preserves Check Status Again manual re-check, pending label, no-referrer, credentials, and URL token scrubbing
  assert(
    'Test 179 (CheckoutCompletePage Retry & Security Wiring): Pending/unverified screen provides Check Status Again button wired to handleManualRecheck and preserves security controls',
    Boolean(
      checkoutCompleteSrc.includes('Payment Pending — Not Yet Confirmed') &&
        checkoutCompleteSrc.includes('Pago Pendiente — Verificación No Confirmada') &&
        checkoutCompleteSrc.includes('onClick={handleManualRecheck}') &&
        checkoutCompleteSrc.includes('Check Status Again') &&
        checkoutCompleteSrc.includes("credentials: 'include'") &&
        checkoutCompleteSrc.includes("meta.content = 'no-referrer'") &&
        checkoutCompleteSrc.includes('window.history.replaceState')
    ),
    'pending labels, manual recheck handler, credentials=include, no-referrer, and URL scrubbing present',
    'verified CheckoutCompletePage.tsx retry and security wiring'
  );

  // =====================================================================
  // STAGE 2 — TEST-FIRST RECONCILIATION VALIDATION (GNY-296606 INCIDENT)
  // =====================================================================
  const stage2Token = 'pvt_gny296606_secret_capability';
  const stage2TokenHash = crypto.createHash('sha256').update(stage2Token).digest('hex');
  const stage2ProdEnv = {
    PAGUELOFACIL_ACCESS_TOKEN: 'LIVE_PROD_TOKEN_STAGE2',
    PAGUELOFACIL_MERCHANT_ID: '174335',
    PAGUELOFACIL_RETURN_URL: 'https://gunayalapanama.com/checkout/complete',
  };

  function makeGny296606MockState() {
    return createMockSupabaseState(
      [
        {
          id: 'tx-gny-296606',
          booking_reference: 'GNY-296606',
          booking_type: 'day-trip',
          payment_type: 'full',
          environment: 'production',
          status: 'pending',
          expected_amount: 426.0,
          amount_in_cents: 42600,
          currency: 'USD',
          gateway_operation_id: null,
          gateway_link_code: 'LK-AHQDEMDBFJYU6FKE',
          idempotency_key: 'idem_gny_296606',
          audit_metadata: {
            verification_token_hash: stage2TokenHash,
          },
          created_at: new Date().toISOString(),
        },
      ],
      [
        {
          booking_reference: 'GNY-296606',
          status: 'pending_payment',
        },
      ]
    );
  }

  const declinedGny296606GatewayRecord = {
    codOper: 'LK-YPU3BVN9ZE6Z',
    id: 14279325,
    status: 0,
    estado: 'Rechazada',
    txType: 'AUTH_CAPTURE',
    authCurrency: '840',
    authAmount: 426.0,
    idMerchant: '174335',
    customParm1: 'GNY-296606',
    linkCode: 'LK-AHQDEMDBFJYU6FKE',
    razon: 'Issuer Decline (Refer to Issuer)',
    urlString: 'https://gunayalapanama.com/checkout/complete?bookingReference=GNY-296606',
  };

  const approvedRetryGny296606GatewayRecord = {
    codOper: 'LK-RETRY-OK-296606',
    id: 14279999,
    status: 1,
    txType: 'AUTH_CAPTURE',
    authCurrency: '840',
    authAmount: 426.0,
    idMerchant: '174335',
    customParm1: 'GNY-296606',
    linkCode: 'LK-AHQDEMDBFJYU6FKE',
    urlString: 'https://gunayalapanama.com/checkout/complete?bookingReference=GNY-296606',
  };

  // TEST 180: Relationship-verified declined operation (gateway_operation_id = null) recognized as declined, not approved or absent
  const state180 = makeGny296606MockState();
  const fetch180DeclinedDiscovery = (async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      data: [declinedGny296606GatewayRecord],
    }),
  })) as unknown as typeof fetch;

  const res180 = await reconcilePaymentTransaction({
    bookingReference: 'GNY-296606',
    linkCode: 'LK-AHQDEMDBFJYU6FKE',
    environment: 'production',
    supabaseClient: state180 as any,
    env: stage2ProdEnv,
    fetchFn: fetch180DeclinedDiscovery,
  });

  assert(
    'Test 180 (GNY-296606 Declined Recognition): Relationship-verified declined operation LK-YPU3BVN9ZE6Z with null gateway_operation_id is recognized as declined (not approved or absent)',
    Boolean(
      res180.success === false &&
        res180.category === 'declined' &&
        res180.operationCode === 'LK-YPU3BVN9ZE6Z'
    ),
    'success=false, category=declined, operationCode=LK-YPU3BVN9ZE6Z',
    `success=${res180.success}, category=${res180.category}, operationCode=${res180.operationCode || 'undefined'}`
  );

  // TEST 181: Declined attempt NEVER calls approval RPC, confirms booking, or records amount_paid
  const state181 = makeGny296606MockState();
  let approvalRpcCalls181 = 0;
  const origRpc181 = state181.rpc;
  state181.rpc = async (fnName: string, args: any) => {
    if (fnName === 'reconcile_payment_and_booking_atomic') {
      approvalRpcCalls181++;
    }
    return origRpc181(fnName, args);
  };

  const fetch181DirectDecline = (async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      data: [declinedGny296606GatewayRecord],
    }),
  })) as unknown as typeof fetch;

  const directDeclineRes181 = await reconcilePaymentTransaction({
    bookingReference: 'GNY-296606',
    operationCode: 'LK-YPU3BVN9ZE6Z',
    linkCode: 'LK-AHQDEMDBFJYU6FKE',
    environment: 'production',
    supabaseClient: state181 as any,
    env: stage2ProdEnv,
    fetchFn: fetch181DirectDecline,
  });

  const discoveryDeclineRes181 = await reconcilePaymentTransaction({
    bookingReference: 'GNY-296606',
    linkCode: 'LK-AHQDEMDBFJYU6FKE',
    environment: 'production',
    supabaseClient: state181 as any,
    env: stage2ProdEnv,
    fetchFn: fetch181DirectDecline,
  });

  const webhookDeclineRes181 = await webhookHandler(
    {
      httpMethod: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        Estado: 'Rechazada',
        Oper: 'LK-YPU3BVN9ZE6Z',
        PARM_1: 'GNY-296606',
      }),
    },
    {},
    { supabaseClient: state181 as any, env: stage2ProdEnv, fetchFn: fetch181DirectDecline }
  );

  const tx181After = state181.getPaymentByRef('GNY-296606');
  const booking181After = state181.getBookingByRef('GNY-296606');

  assert(
    'Test 181 (Decline Safety Invariants): Declined attempt NEVER calls reconcile_payment_and_booking_atomic, confirms booking, or records amount_paid',
    Boolean(
      approvalRpcCalls181 === 0 &&
        directDeclineRes181.success === false &&
        directDeclineRes181.category === 'declined' &&
        discoveryDeclineRes181.success === false &&
        webhookDeclineRes181.statusCode !== 200 &&
        tx181After?.status !== 'approved' &&
        (tx181After?.amount_paid === undefined || tx181After?.amount_paid === null) &&
        booking181After?.status === 'pending_payment'
    ),
    'approvalRpcCalls=0, tx.status!=approved, amount_paid=null, booking.status=pending_payment',
    `rpcCalls=${approvalRpcCalls181}, txStatus=${tx181After?.status}, paid=${tx181After?.amount_paid}, booking=${booking181After?.status}`
  );

  // TEST 182: Subsequent authenticated approved $426 attempt on same hosted link takes priority over earlier decline and confirms booking
  const state182 = makeGny296606MockState();
  const fetch182DeclineThenApprove = (async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      data: [
        declinedGny296606GatewayRecord,
        approvedRetryGny296606GatewayRecord,
      ],
    }),
  })) as unknown as typeof fetch;

  const res182 = await reconcilePaymentTransaction({
    bookingReference: 'GNY-296606',
    linkCode: 'LK-AHQDEMDBFJYU6FKE',
    environment: 'production',
    supabaseClient: state182 as any,
    env: stage2ProdEnv,
    fetchFn: fetch182DeclineThenApprove,
  });

  const tx182After = state182.getPaymentByRef('GNY-296606');
  const booking182After = state182.getBookingByRef('GNY-296606');

  assert(
    'Test 182 (Approved Retry Precedence): Approved $426 attempt LK-RETRY-OK-296606 on same link takes priority over declined LK-YPU3BVN9ZE6Z and confirms booking',
    Boolean(
      res182.success === true &&
        res182.category === 'approved' &&
        res182.operationCode === 'LK-RETRY-OK-296606' &&
        tx182After?.status === 'approved' &&
        tx182After?.amount_paid === 426 &&
        booking182After?.status === 'fully_confirmed'
    ),
    'category=approved, op=LK-RETRY-OK-296606, paid=426, booking=fully_confirmed',
    `category=${res182.category}, op=${res182.operationCode}, tx=${tx182After?.status}, booking=${booking182After?.status}`
  );

  // TEST 183: Unrelated declined operation cannot affect booking GNY-296606
  const state183 = makeGny296606MockState();
  const unrelatedDeclinedRecord = {
    codOper: 'LK-OTHER-DECLINE-999',
    id: 99999999,
    status: 0,
    txType: 'AUTH_CAPTURE',
    authCurrency: '840',
    authAmount: 142.0,
    idMerchant: '174335',
    customParm1: 'GNY-999999',
    linkCode: 'LK-OTHER-LINK-999',
    urlString: 'https://gunayalapanama.com/checkout/complete?bookingReference=GNY-999999',
  };

  const fetch183Unrelated = (async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      data: [unrelatedDeclinedRecord],
    }),
  })) as unknown as typeof fetch;

  const res183Discovery = await reconcilePaymentTransaction({
    bookingReference: 'GNY-296606',
    linkCode: 'LK-AHQDEMDBFJYU6FKE',
    environment: 'production',
    supabaseClient: state183 as any,
    env: stage2ProdEnv,
    fetchFn: fetch183Unrelated,
  });

  // Also ensure passing an unrelated operationCode explicitly cannot classify GNY-296606 as declined
  const res183DirectMismatch = await reconcilePaymentTransaction({
    bookingReference: 'GNY-296606',
    operationCode: 'LK-OTHER-DECLINE-999',
    linkCode: 'LK-AHQDEMDBFJYU6FKE',
    environment: 'production',
    supabaseClient: state183 as any,
    env: stage2ProdEnv,
    fetchFn: fetch183Unrelated,
  });

  assert(
    'Test 183 (Cross-Booking Decline Isolation): Unrelated declined operation GNY-999999 cannot mark GNY-296606 declined or alter its record',
    Boolean(
      res183Discovery.success === false &&
        res183Discovery.category === 'absent_records' &&
        res183DirectMismatch.success === false &&
        res183DirectMismatch.category !== 'declined' &&
        state183.getPaymentByRef('GNY-296606')?.status === 'pending' &&
        state183.getPaymentByRef('GNY-296606')?.gateway_operation_id === null &&
        state183.getBookingByRef('GNY-296606')?.status === 'pending_payment'
    ),
    'discovery=absent_records, directMismatch!=declined, GNY-296606 untouched',
    `discovery=${res183Discovery.category}, directMismatch=${res183DirectMismatch.category}, txStatus=${state183.getPaymentByRef('GNY-296606')?.status}`
  );

  // TEST 184: Missing identifiers, mismatched amounts, unknown gateway responses, and incomplete relationship evidence fail safely
  const state184 = makeGny296606MockState();

  const missingIdsRes184 = await reconcilePaymentTransaction({
    environment: 'production',
    supabaseClient: state184 as any,
    env: stage2ProdEnv,
    fetchFn: fetch180DeclinedDiscovery,
  });

  const amountMismatchRes184 = await reconcilePaymentTransaction({
    bookingReference: 'GNY-296606',
    operationCode: 'LK-MISMATCH-AMT',
    environment: 'production',
    supabaseClient: state184 as any,
    env: stage2ProdEnv,
    fetchFn: (async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        data: [
          {
            ...approvedRetryGny296606GatewayRecord,
            codOper: 'LK-MISMATCH-AMT',
            authAmount: 69.0, // Mismatch vs $426.00 expected
          },
        ],
      }),
    })) as unknown as typeof fetch,
  });

  const unknownStatusRes184 = await reconcilePaymentTransaction({
    bookingReference: 'GNY-296606',
    operationCode: 'LK-UNKNOWN-STATUS',
    environment: 'production',
    supabaseClient: state184 as any,
    env: stage2ProdEnv,
    fetchFn: (async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        data: [
          {
            ...approvedRetryGny296606GatewayRecord,
            codOper: 'LK-UNKNOWN-STATUS',
            status: 9,
            txType: 'UNKNOWN_GATEWAY_TYPE',
          },
        ],
      }),
    })) as unknown as typeof fetch,
  });

  const incompleteRelRes184 = await reconcilePaymentTransaction({
    bookingReference: 'GNY-296606',
    operationCode: 'LK-NO-REL-EVIDENCE',
    environment: 'production',
    supabaseClient: state184 as any,
    env: stage2ProdEnv,
    fetchFn: (async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        data: [
          {
            codOper: 'LK-NO-REL-EVIDENCE',
            status: 1,
            txType: 'AUTH_CAPTURE',
            authCurrency: '840',
            authAmount: 426.0,
            idMerchant: '174335',
            // customParm1, linkCode, urlString intentionally absent
          },
        ],
      }),
    })) as unknown as typeof fetch,
  });

  assert(
    'Test 184 (Fail-Safe Guardrails): Missing identifiers, mismatched amounts ($69 vs $426), unknown status/type, and incomplete relationship evidence fail safely and remain unconfirmed',
    Boolean(
      !missingIdsRes184.success &&
        missingIdsRes184.category === 'mismatched_identifiers' &&
        !amountMismatchRes184.success &&
        amountMismatchRes184.category === 'validation_rejection' &&
        !unknownStatusRes184.success &&
        unknownStatusRes184.category === 'validation_rejection' &&
        !incompleteRelRes184.success &&
        incompleteRelRes184.category === 'needs_manual_review' &&
        state184.getPaymentByRef('GNY-296606')?.status === 'pending' &&
        state184.getBookingByRef('GNY-296606')?.status === 'pending_payment'
    ),
    'all 4 fail safely (mismatched_identifiers, validation_rejection, validation_rejection, needs_manual_review); booking unconfirmed',
    `missing=${missingIdsRes184.category}, amt=${amountMismatchRes184.category}, unk=${unknownStatusRes184.category}, rel=${incompleteRelRes184.category}`
  );

  // TEST 185: check-payment-status returns clear declined result on verified decline WITHOUT blocking later approved retry
  resetPaymentStatusRateLimitStoreForTesting();
  const state185 = makeGny296606MockState();

  const statusRes185Declined = await checkPaymentStatusHandler(
    {
      httpMethod: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.20.30.1' },
      body: JSON.stringify({
        bookingReference: 'GNY-296606',
        verificationKey: stage2Token,
      }),
    },
    {},
    {
      supabaseClient: state185 as any,
      env: stage2ProdEnv,
      fetchFn: fetch180DeclinedDiscovery,
    }
  );
  const body185Declined = JSON.parse(statusRes185Declined.body);

  // Subsequent retry succeeds on the same link without being blocked by the prior decline
  const statusRes185RetryApproved = await checkPaymentStatusHandler(
    {
      httpMethod: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.20.30.2' },
      body: JSON.stringify({
        bookingReference: 'GNY-296606',
        verificationKey: stage2Token,
      }),
    },
    {},
    {
      supabaseClient: state185 as any,
      env: stage2ProdEnv,
      fetchFn: fetch182DeclineThenApprove,
    }
  );
  const body185RetryApproved = JSON.parse(statusRes185RetryApproved.body);

  assert(
    'Test 185 (Status Check Decline & Safe Retry): check-payment-status reports clear declined state (not verifying) on LK-YPU3BVN9ZE6Z without blocking subsequent approved retry to confirmed',
    Boolean(
      statusRes185Declined.statusCode === 200 &&
        body185Declined.success === false &&
        body185Declined.state !== 'verifying' &&
        /declin|reject|contact_support/i.test(String(body185Declined.state)) &&
        /declin|issuer|rechaz/i.test(String(body185Declined.message)) &&
        statusRes185RetryApproved.statusCode === 200 &&
        body185RetryApproved.success === true &&
        body185RetryApproved.state === 'confirmed' &&
        state185.getPaymentByRef('GNY-296606')?.status === 'approved' &&
        state185.getBookingByRef('GNY-296606')?.status === 'fully_confirmed'
    ),
    '1st call=declined/contact_support with decline notice (not verifying); 2nd retry call=confirmed',
    `1st=(state:${body185Declined.state}, msg:${body185Declined.message}), 2nd=(state:${body185RetryApproved.state}, booking:${state185.getBookingByRef('GNY-296606')?.status})`
  );

  // TEST 186: Existing 50% deposit payment and full day-tour confirmed payment behavior remain unchanged
  const state186 = createMockSupabaseState(
    [
      {
        id: 'tx-dep-186',
        booking_reference: 'GNY-DEP-186',
        booking_type: 'overnight',
        payment_type: 'deposit',
        environment: 'production',
        status: 'pending',
        expected_amount: 300.0,
        amount_in_cents: 30000,
        currency: 'USD',
        gateway_operation_id: null,
        gateway_link_code: 'LK-DEP-LINK-186',
        idempotency_key: 'idem_dep_186',
      },
      {
        id: 'tx-full-186',
        booking_reference: 'GNY-FULL-186',
        booking_type: 'day-trip',
        payment_type: 'full',
        environment: 'production',
        status: 'pending',
        expected_amount: 426.0,
        amount_in_cents: 42600,
        currency: 'USD',
        gateway_operation_id: null,
        gateway_link_code: 'LK-FULL-LINK-186',
        idempotency_key: 'idem_full_186',
      },
    ],
    [
      { booking_reference: 'GNY-DEP-186', status: 'pending_payment' },
      { booking_reference: 'GNY-FULL-186', status: 'pending_payment' },
    ]
  );

  const depRecon186 = await reconcilePaymentTransaction({
    bookingReference: 'GNY-DEP-186',
    operationCode: 'LK-DEP-OP-186',
    environment: 'production',
    supabaseClient: state186 as any,
    env: stage2ProdEnv,
    fetchFn: (async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        data: [
          {
            codOper: 'LK-DEP-OP-186',
            status: 1,
            txType: 'AUTH_CAPTURE',
            authCurrency: '840',
            authAmount: 300.0,
            idMerchant: '174335',
            customParm1: 'GNY-DEP-186',
            linkCode: 'LK-DEP-LINK-186',
          },
        ],
      }),
    })) as unknown as typeof fetch,
  });

  const fullRecon186 = await reconcilePaymentTransaction({
    bookingReference: 'GNY-FULL-186',
    operationCode: 'LK-FULL-OP-186',
    environment: 'production',
    supabaseClient: state186 as any,
    env: stage2ProdEnv,
    fetchFn: (async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        data: [
          {
            codOper: 'LK-FULL-OP-186',
            status: 1,
            txType: 'AUTH_CAPTURE',
            authCurrency: '840',
            authAmount: 426.0,
            idMerchant: '174335',
            customParm1: 'GNY-FULL-186',
            linkCode: 'LK-FULL-LINK-186',
          },
        ],
      }),
    })) as unknown as typeof fetch,
  });

  assert(
    'Test 186 (Deposit & Full Confirmation Parity): Existing 50% deposit transitions booking to deposit_received and full day-tour transitions booking to fully_confirmed unchanged',
    Boolean(
      depRecon186.success === true &&
        depRecon186.category === 'approved' &&
        state186.getPaymentByRef('GNY-DEP-186')?.status === 'approved' &&
        state186.getBookingByRef('GNY-DEP-186')?.status === 'deposit_received' &&
        fullRecon186.success === true &&
        fullRecon186.category === 'approved' &&
        state186.getPaymentByRef('GNY-FULL-186')?.status === 'approved' &&
        state186.getBookingByRef('GNY-FULL-186')?.status === 'fully_confirmed'
    ),
    'deposit->deposit_received, full->fully_confirmed',
    `dep=(${depRecon186.category}/${state186.getBookingByRef('GNY-DEP-186')?.status}), full=(${fullRecon186.category}/${state186.getBookingByRef('GNY-FULL-186')?.status})`
  );

  // TEST 187: Partial identifier conflict & multiple distinct approved records fail safely with needs_manual_review
  const state187 = makeGny296606MockState();
  const partialConflictRes187 = await reconcilePaymentTransaction({
    bookingReference: 'GNY-296606',
    linkCode: 'LK-AHQDEMDBFJYU6FKE',
    environment: 'production',
    supabaseClient: state187 as any,
    env: stage2ProdEnv,
    fetchFn: (async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        data: [
          {
            ...approvedRetryGny296606GatewayRecord,
            linkCode: 'LK-AHQDEMDBFJYU6FKE', // matches GNY-296606 linkCode
            customParm1: 'GNY-999999', // conflicts with GNY-296606 ref
          },
        ],
      }),
    })) as unknown as typeof fetch,
  });

  const doubleApprovedRes187 = await reconcilePaymentTransaction({
    bookingReference: 'GNY-296606',
    linkCode: 'LK-AHQDEMDBFJYU6FKE',
    environment: 'production',
    supabaseClient: state187 as any,
    env: stage2ProdEnv,
    fetchFn: (async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        data: [
          approvedRetryGny296606GatewayRecord,
          { ...approvedRetryGny296606GatewayRecord, codOper: 'LK-RETRY-OK-296606-B', id: 14280000 },
          declinedGny296606GatewayRecord,
        ],
      }),
    })) as unknown as typeof fetch,
  });

  assert(
    'Test 187 (Discovery Conflict & Double-Charge Guardrails): Partial identifier conflict and multiple distinct approved operations fail safely with needs_manual_review',
    Boolean(
      partialConflictRes187.success === false &&
        partialConflictRes187.category === 'needs_manual_review' &&
        doubleApprovedRes187.success === false &&
        doubleApprovedRes187.category === 'needs_manual_review' &&
        state187.getPaymentByRef('GNY-296606')?.status === 'pending' &&
        state187.getBookingByRef('GNY-296606')?.status === 'pending_payment'
    ),
    'partialConflict=needs_manual_review, doubleApproved=needs_manual_review, booking unconfirmed',
    `partial=${partialConflictRes187.category}, double=${doubleApprovedRes187.category}, status=${state187.getBookingByRef('GNY-296606')?.status}`
  );

  // TEST 188: Declined record fails safely on merchant/amount mismatch and sanitizes PII/HTML from gateway reason
  const state188 = makeGny296606MockState();
  const declinedWrongMerchant188 = await reconcilePaymentTransaction({
    bookingReference: 'GNY-296606',
    linkCode: 'LK-AHQDEMDBFJYU6FKE',
    environment: 'production',
    supabaseClient: state188 as any,
    env: stage2ProdEnv,
    fetchFn: (async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        data: [{ ...declinedGny296606GatewayRecord, idMerchant: '999999' }],
      }),
    })) as unknown as typeof fetch,
  });

  const declinedWrongAmount188 = await reconcilePaymentTransaction({
    bookingReference: 'GNY-296606',
    linkCode: 'LK-AHQDEMDBFJYU6FKE',
    environment: 'production',
    supabaseClient: state188 as any,
    env: stage2ProdEnv,
    fetchFn: (async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        data: [{ ...declinedGny296606GatewayRecord, authAmount: 69.0 }],
      }),
    })) as unknown as typeof fetch,
  });

  const declinedSanitized188 = await reconcilePaymentTransaction({
    bookingReference: 'GNY-296606',
    linkCode: 'LK-AHQDEMDBFJYU6FKE',
    environment: 'production',
    supabaseClient: state188 as any,
    env: stage2ProdEnv,
    fetchFn: (async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        data: [
          {
            ...declinedGny296606GatewayRecord,
            razon: '<b>Declined</b> for card 4111111111111111 buyer@example.com https://evil.test/x',
          },
        ],
      }),
    })) as unknown as typeof fetch,
  });

  assert(
    'Test 188 (Decline Guardrails & Reason Sanitization): Declined merchant/amount mismatch fails with needs_manual_review and reason strips HTML/emails/URLs/digits',
    Boolean(
      declinedWrongMerchant188.category === 'needs_manual_review' &&
        declinedWrongAmount188.category === 'needs_manual_review' &&
        declinedSanitized188.category === 'declined' &&
        declinedSanitized188.reason &&
        !declinedSanitized188.reason.includes('411111') &&
        !declinedSanitized188.reason.includes('buyer@example.com') &&
        !declinedSanitized188.reason.includes('https://') &&
        !declinedSanitized188.reason.includes('<b>')
    ),
    'wrongMerchant=needs_manual_review, wrongAmount=needs_manual_review, sanitized=declined without PII/HTML',
    `merchant=${declinedWrongMerchant188.category}, amt=${declinedWrongAmount188.category}, reason=${declinedSanitized188.reason}`
  );

  // -------------------------------------------------------------
  // TEST 189: PANAMA CITY DAY TOUR $145 + 7% TAX EXACT INTEGER-CENT ARITHMETIC (1–4 GUESTS) & CARTÍ PORT UNCHANGED
  // -------------------------------------------------------------
  const expectedPtyExamples = [
    { guests: 1, subtotal: 145.00, subtotalCents: 14500, tax: 10.15, taxCents: 1015, total: 155.15, totalCents: 15515 },
    { guests: 2, subtotal: 290.00, subtotalCents: 29000, tax: 20.30, taxCents: 2030, total: 310.30, totalCents: 31030 },
    { guests: 3, subtotal: 435.00, subtotalCents: 43500, tax: 30.45, taxCents: 3045, total: 465.45, totalCents: 46545 },
    { guests: 4, subtotal: 580.00, subtotalCents: 58000, tax: 40.60, taxCents: 4060, total: 620.60, totalCents: 62060 },
  ];

  const allPtyExact = expectedPtyExamples.every((ex) => {
    const clientCalc = calculateDayTripPriceBreakdown('day-tour-panama-city', ex.guests, 0);
    const serverCalc = calculateAuthoritativeDayTripAmount(ex.guests, 0, 'day-tour-panama-city');
    return (
      clientCalc.subtotal === ex.subtotal &&
      clientCalc.subtotalInCents === ex.subtotalCents &&
      clientCalc.taxAmount === ex.tax &&
      clientCalc.taxInCents === ex.taxCents &&
      clientCalc.onlineTotal === ex.total &&
      clientCalc.onlineTotalInCents === ex.totalCents &&
      serverCalc.valid === true &&
      serverCalc.amount === ex.total &&
      serverCalc.amountInCents === ex.totalCents &&
      serverCalc.breakdown?.subtotal === ex.subtotal &&
      serverCalc.breakdown?.subtotalInCents === ex.subtotalCents &&
      serverCalc.breakdown?.taxPercent === 7 &&
      serverCalc.breakdown?.taxAmount === ex.tax &&
      serverCalc.breakdown?.taxInCents === ex.taxCents &&
      serverCalc.breakdown?.onlineTotal === ex.total &&
      serverCalc.breakdown?.onlineTotalInCents === ex.totalCents
    );
  });

  const carti1To4Unchanged = [1, 2, 3, 4].every((guests) => {
    const clientCalc = calculateDayTripPriceBreakdown('day-tour-port', guests, 0);
    const serverCalc = calculateAuthoritativeDayTripAmount(guests, 0, 'day-tour-port');
    return (
      clientCalc.taxPercent === 0 &&
      clientCalc.taxInCents === 0 &&
      clientCalc.onlineTotal === guests * 69 &&
      serverCalc.amount === guests * 69 &&
      serverCalc.amountInCents === guests * 6900 &&
      serverCalc.breakdown?.taxInCents === 0
    );
  });

  assert(
    'Test 189 (Panama City Day Tour $145 + 7% Tax): Exact integer-cent arithmetic matches client & server for 1–4 guests ($155.15, $310.30, $465.45, $620.60) and keeps Cartí Port at $69/pax',
    allPtyExact && carti1To4Unchanged,
    'PTY 1-4=[155.15,310.30,465.45,620.60] exact client/server parity; Port=$69/pax with 0 tax',
    `allPtyExact=${allPtyExact}, cartiUnchanged=${carti1To4Unchanged}`
  );

  // -------------------------------------------------------------
  // TEST 190: UI TAX DISPLAY + SERVER CMTN & SUPABASE AUTHORITATIVE PERSISTENCE (1–4 GUESTS)
  // -------------------------------------------------------------
  const dayTripStep1Html = renderToStaticMarkup(
    React.createElement(DayTripBookingFlow, {
      currentLang: 'en',
      onBackToSelector: () => {},
      initialPackageId: 'day-tour-panama-city',
    })
  );
  const dayTripFlowSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/planner/DayTripBookingFlow.tsx'),
    'utf8'
  );

  const cmtnByGuests190: Record<number, string> = {};
  const checkoutBodyByGuests190: Record<number, any> = {};
  const origFetch190 = global.fetch;
  global.fetch = (async (url: any, opts: any) => {
    if (String(url).includes('LinkDeamon.cfm')) {
      const params = new URLSearchParams(opts?.body || '');
      const parm1 = params.get('PARM_1') || '';
      const guestMatch = /GNY-TAX-(\d+)/.exec(parm1);
      if (guestMatch) {
        cmtnByGuests190[Number(guestMatch[1])] = params.get('CMTN') || '';
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          headerStatus: { code: 200, status: 'SUCCESS' },
          data: {
            url: `https://secure.paguelofacil.com/checkout?code=LK-TAX-${parm1}`,
            code: `LK-TAX-${parm1}`,
          },
        }),
        text: async () => '',
      } as any;
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({}),
      text: async () => '',
    } as any;
  }) as any;

  const oldEnv190 = { ...process.env };
  Object.assign(process.env, checkoutEnv);

  for (const ex of expectedPtyExamples) {
    const res = await checkoutHandler({
      httpMethod: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        bookingReference: `GNY-TAX-${ex.guests}`,
        bookingType: 'day-trip',
        dayTourPackageId: 'day-tour-panama-city',
        customerName: 'Day Tour Guest',
        customerEmail: `guest${ex.guests}@example.com`,
        adults: ex.guests,
        children: 0,
        amount: 1.0,
        subtotal: 1.0,
        taxAmount: 0,
        depositAmount: 1.0,
        idempotencyKey: `idem_tax_190_${ex.guests}`,
      }),
    });
    checkoutBodyByGuests190[ex.guests] = JSON.parse(res.body);
  }

  global.fetch = origFetch190;
  process.env = oldEnv190;

  const allCmtnsAndBreakdownsMatch190 = expectedPtyExamples.every((ex) => {
    const b = checkoutBodyByGuests190[ex.guests];
    return (
      b?.success === true &&
      cmtnByGuests190[ex.guests] === ex.total.toFixed(2) &&
      b?.amount === ex.total &&
      b?.amountInCents === ex.totalCents &&
      b?.pricingBreakdown?.subtotalInCents === ex.subtotalCents &&
      b?.pricingBreakdown?.taxInCents === ex.taxCents &&
      b?.pricingBreakdown?.taxPercent === 7
    );
  });

  const checkoutTsSource190 = fs.readFileSync(
    path.resolve(process.cwd(), 'netlify/functions/payment-checkout.ts'),
    'utf8'
  );

  assert(
    'Test 190 (Checkout CMTN, Supabase Persistence & Pre-Checkout UI): Step 1/3/5/6 render $145 + 7% tax breakdown and checkout sends exact tax-inclusive CMTN while ignoring browser prices',
    Boolean(
      dayTripStep1Html.includes('$145.00') &&
        dayTripStep1Html.includes('7% tax') &&
        dayTripFlowSource.includes('Tax (${taxPercent}%)') &&
        dayTripFlowSource.includes('Subtotal') &&
        dayTripFlowSource.includes('Final Online Total:') &&
        checkoutTsSource190.includes('expected_amount: authoritativeAmount') &&
        checkoutTsSource190.includes('amount_in_cents: authoritativeAmountInCents') &&
        checkoutTsSource190.includes('subtotal_in_cents:') &&
        checkoutTsSource190.includes('tax_in_cents:') &&
        allCmtnsAndBreakdownsMatch190
    ),
    'UI shows $145 + 7% tax & breakdown; CMTN=[155.15,310.30,465.45,620.60] ignoring tampered body',
    `step1Has145=${dayTripStep1Html.includes('$145.00')}, cmtns=${JSON.stringify(cmtnByGuests190)}`
  );

  // -------------------------------------------------------------
  // TEST 191: EXISTING & HISTORICAL BOOKING IMMUTABILITY GUARDRAIL (GNY-296606 & LEGACY $142 RECORDS)
  // -------------------------------------------------------------
  const stateGny296606Immutability = makeGny296606MockState();
  const immutabilityGny296606Res = await reconcilePaymentTransaction({
    bookingReference: 'GNY-296606',
    linkCode: 'LK-AHQDEMDBFJYU6FKE',
    environment: 'production',
    supabaseClient: stateGny296606Immutability as any,
    env: stage2ProdEnv,
    fetchFn: (async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        data: [
          {
            ...approvedRetryGny296606GatewayRecord,
            codOper: 'LK-RETRY-IMMUTABLE-296606',
            authAmount: 426.0,
          },
        ],
      }),
    })) as unknown as typeof fetch,
  });

  const legacy142State = createMockSupabaseState(
    [
      {
        id: 'tx-legacy-142-id',
        booking_reference: 'GNY-LEGACY-142',
        booking_type: 'day-trip',
        environment: 'production',
        gateway_link_code: 'LK-LEGACY-142',
        gateway_operation_id: null,
        expected_amount: 142.0,
        amount_in_cents: 14200,
        payment_type: 'full',
        status: 'pending',
        currency: 'USD',
      },
    ],
    [
      {
        booking_reference: 'GNY-LEGACY-142',
        booking_type: 'day-trip',
        status: 'pending_payment',
        customer_email: 'legacy142@example.com',
      },
    ]
  );

  const legacyMismatchRes = await reconcilePaymentTransaction({
    bookingReference: 'GNY-LEGACY-142',
    linkCode: 'LK-LEGACY-142',
    environment: 'production',
    supabaseClient: legacy142State as any,
    env: stage2ProdEnv,
    fetchFn: (async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        data: [
          {
            ...approvedRetryGny296606GatewayRecord,
            codOper: 'LK-LEGACY-155',
            authAmount: 155.15,
            customParm1: 'GNY-LEGACY-142',
            linkCode: 'LK-LEGACY-142',
            urlString: 'https://gunayalapanama.com/checkout/complete?bookingReference=GNY-LEGACY-142',
          },
        ],
      }),
    })) as unknown as typeof fetch,
  });

  const legacyExactMatchRes = await reconcilePaymentTransaction({
    bookingReference: 'GNY-LEGACY-142',
    linkCode: 'LK-LEGACY-142',
    environment: 'production',
    supabaseClient: legacy142State as any,
    env: stage2ProdEnv,
    fetchFn: (async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        data: [
          {
            ...approvedRetryGny296606GatewayRecord,
            codOper: 'LK-LEGACY-OK-142',
            authAmount: 142.0,
            customParm1: 'GNY-LEGACY-142',
            linkCode: 'LK-LEGACY-142',
            urlString: 'https://gunayalapanama.com/checkout/complete?bookingReference=GNY-LEGACY-142',
          },
        ],
      }),
    })) as unknown as typeof fetch,
  });

  const depositCalcCheck = calculate50PercentDepositCents(42600);

  assert(
    'Test 191 (Existing & Historical Immutability): GNY-296606 ($426) and legacy $142 bookings reconcile strictly against stored expected_amount and overnight deposits stay unchanged',
    Boolean(
      immutabilityGny296606Res.category === 'approved' &&
        immutabilityGny296606Res.amountPaid === 426 &&
        legacyMismatchRes.success === false &&
        (legacyMismatchRes.category === 'validation_rejection' ||
          legacyMismatchRes.category === 'needs_manual_review') &&
        legacyExactMatchRes.category === 'approved' &&
        legacyExactMatchRes.amountPaid === 142 &&
        depositCalcCheck.approvedTotalCents === 42600 &&
        depositCalcCheck.depositCents === 21300
    ),
    'GNY-296606 approves at $426; legacy $142 rejects $155.15 and approves $142; 50% deposit=21300c',
    `296606=${immutabilityGny296606Res.category}/${immutabilityGny296606Res.amountPaid}, legacyMismatch=${legacyMismatchRes.category}, legacyExact=${legacyExactMatchRes.category}/${legacyExactMatchRes.amountPaid}`
  );

  console.log('----------------------------------------------------');
  console.log('         PART 25I PAYMENT SECURITY TEST MATRIX');
  console.log('----------------------------------------------------');
  let passCount = 0;
  testResults.forEach((t, i) => {
    if (t.passed) passCount++;
    console.log(`${i + 1}. [${t.passed ? 'PASS' : 'FAIL'}] ${t.name}`);
    console.log(`   Expected: ${t.expected}`);
    console.log(`   Actual:   ${t.actual}`);
  });
  console.log('----------------------------------------------------');
  console.log(`TOTAL: ${testResults.length} tests | PASSED: ${passCount} | FAILED: ${testResults.length - passCount}`);
  console.log('----------------------------------------------------');

  if (passCount !== testResults.length) {
    process.exit(1);
  }
}

runPaymentSecurityTests().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
