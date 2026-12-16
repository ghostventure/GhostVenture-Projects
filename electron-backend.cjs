const AdmZip = require('adm-zip')
const bcrypt = require('bcryptjs')
const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const cron = require('node-cron')
const nodemailer = require('nodemailer')
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib')
const { z } = require('zod')
const { PublicClientApplication } = require('@azure/msal-node')
const { paymentStatusFor, connectionReadiness, billingErrorMessage } = require('./stripe-connector.cjs')
let stripeSync = { status: 'Not checked', last_synced_at: '', message: '' }
let stripeSyncPending = null

const profileSchema = z.object({
  ownerName: z.string().trim().optional().default(''),
  businessName: z.string().trim().optional().default(''),
  email: z.string().trim().email().or(z.literal('')),
  desktopPassword: z.string().optional().default(''),
  role: z.enum(['Owner', 'Front Desk', 'Bookkeeper', 'Support']).default('Owner'),
  acceptedTerms: z.boolean().optional().default(false),
  recoveryPhrase: z.string().trim().optional().default(''),
})

const registrationSchema = profileSchema.extend({
  email: z.string().trim().email(),
  desktopPassword: z.string().min(12),
  acceptedTerms: z.literal(true),
  selectedTier: z.enum(['silver', 'gold', 'black', 'cylinder']).default('silver'),
})

const passwordResetSchema = z.object({
  email: z.string().trim().email(),
  recoveryPhrase: z.string().trim().min(1),
  newPassword: z.string().min(12),
})

const passwordResetEmailSchema = z.object({ email: z.string().trim().email() })

const signInCredentialsSchema = z.object({
  currentPassword: z.string().min(1),
  newEmail: z.string().trim().email(),
  newPassword: z.string().min(12),
})

const userProfileUpdateSchema = z.object({
  email: z.string().trim().email(),
  ownerName: z.string().trim().optional().default(''),
  businessName: z.string().trim().optional().default(''),
  role: z.enum(['Owner', 'Front Desk', 'Bookkeeper', 'Support']).default('Owner'),
  status: z.enum(['Active', 'Suspended']).default('Active'),
})

const staffInviteSchema = z.object({
  ownerName: z.string().trim().min(1),
  businessName: z.string().trim().optional().default(''),
  email: z.string().trim().email(),
  role: z.enum(['Front Desk', 'Bookkeeper', 'Support']).default('Front Desk'),
  temporaryPassword: z.string().min(12),
})

const emailVerificationSchema = z.object({
  email: z.string().trim().email(),
  code: z.string().trim().min(6),
  desktopPassword: z.string().optional().default(''),
})

const approvalRequestSchema = z.object({
  actionType: z.enum(['quote_send', 'data_export', 'billing_change', 'customer_edit', 'restore', 'staff_access', 'policy_change']),
  title: z.string().trim().min(1),
  details: z.string().trim().optional().default(''),
  customerId: z.string().trim().optional().default(''),
  amount: z.coerce.number().finite().min(0).max(1000000000).optional(),
})

const approvalDecisionSchema = z.object({
  approvalId: z.string().trim().min(1),
  decision: z.enum(['Approved', 'Rejected']),
  notes: z.string().trim().optional().default(''),
})

const pdfRequestSchema = z.object({
  customerId: z.string().optional().default(''),
  packetType: z.enum(['customer-intake', 'quote-review', 'support-request']).default('customer-intake'),
})

const dataRequestSchema = z.object({
  requestType: z.enum(['export', 'delete', 'retention_review']),
  subjectEmail: z.string().trim().email().or(z.literal('')),
  notes: z.string().trim().optional().default(''),
})

const developerWorkspaceSchema = z.object({
  workspacePath: z.string().trim().min(1).max(500),
})

const developerEditorSchema = z.object({
  preferredEditor: z.enum(['auto', 'vscode', 'oss']),
})

const taskStatusSchema = z.object({
  taskId: z.string().min(1),
  status: z.enum(['Open', 'Queued', 'Complete', 'Blocked']),
})

const featureCollectionSchema = z.enum([
  'dashboard', 'tasks', 'projects', 'customers', 'sales', 'finance', 'people', 'scheduling',
  'documents', 'communications', 'reporting', 'automation', 'integrations', 'search', 'security',
  'account', 'accessibility', 'mobile', 'support', 'ai_knowledge', 'inventory',
])
const featureRecordSchema = z.object({
  collection: featureCollectionSchema,
  record: z.record(z.string(), z.unknown()).refine((record) => Object.keys(record).length <= 100, 'A feature record can contain up to 100 fields.'),
})
const featureBulkStatusSchema = z.object({
  collection: featureCollectionSchema,
  recordIds: z.array(z.string().trim().min(1).max(160)).min(1).max(100),
  status: z.string().trim().min(1).max(60),
}).refine(({ recordIds }) => new Set(recordIds).size === recordIds.length, 'Selected record IDs must be unique.')
const featureDeleteSchema = z.object({ collection: featureCollectionSchema, recordId: z.string().trim().min(1).max(160) })
const configurableIdPrefixes = new Set(['cust', 'task', 'quote', 'invoice', 'expense', 'appointment', 'document'])
const securityNoticeEvents = new Set(['fraud.signal', 'access.denied', 'integrity.attention', 'auth.failed', 'user.suspended', 'data.exported', 'restore.completed', 'session.revoked', 'project.status_request.created', 'project.status_request.decided'])
const featureCollectionRoles = {
  dashboard: ['Owner', 'Front Desk', 'Bookkeeper', 'Support'],
  tasks: ['Owner', 'Front Desk', 'Bookkeeper', 'Support'],
  projects: ['Owner', 'Front Desk', 'Bookkeeper'],
  customers: ['Owner', 'Front Desk', 'Bookkeeper'],
  sales: ['Owner', 'Front Desk', 'Bookkeeper'],
  inventory: ['Owner', 'Front Desk', 'Bookkeeper'],
  finance: ['Owner', 'Bookkeeper'],
  people: ['Owner'],
  scheduling: ['Owner', 'Front Desk', 'Bookkeeper', 'Support'],
  documents: ['Owner', 'Front Desk', 'Bookkeeper', 'Support'],
  communications: ['Owner', 'Front Desk', 'Bookkeeper', 'Support'],
  reporting: ['Owner', 'Bookkeeper'],
  automation: ['Owner', 'Front Desk', 'Bookkeeper'],
  integrations: ['Owner'],
  search: ['Owner', 'Front Desk', 'Bookkeeper', 'Support'],
  security: ['Owner'],
  account: ['Owner'],
  accessibility: ['Owner', 'Front Desk', 'Bookkeeper', 'Support'],
  mobile: ['Owner', 'Front Desk', 'Bookkeeper', 'Support'],
  support: ['Owner', 'Support'],
  ai_knowledge: ['Owner', 'Front Desk', 'Bookkeeper', 'Support'],
}

const customerSchema = z.object({
  businessName: z.string().trim().min(1),
  ownerName: z.string().trim().optional().default(''),
  email: z.string().trim().email().or(z.literal('')),
  industry: z.string().trim().optional().default('General services'),
  serviceArea: z.string().trim().optional().default('Local'),
  preferredContact: z.string().trim().optional().default('Email'),
})

const customerMergeSchema = z.object({
  sourceCustomerId: z.string().trim().min(1).max(160),
  targetCustomerId: z.string().trim().min(1).max(160),
})

const customerPlaybookSchema = z.object({
  customerId: z.string().trim().min(1),
  template: z.enum(['intake-control', 'quote-approval', 'payment-followup']),
})

const jobSchema = z.object({
  type: z.string().trim().min(1),
  title: z.string().trim().min(1),
  payload: z.record(z.string(), z.unknown()).optional().default({}),
  runAt: z.string().optional().default(''),
})

const retryJobSchema = z.object({
  jobId: z.string().trim().min(1),
})

const restoreSchema = z.object({
  filePath: z.string().trim().min(1),
  confirmation: z.literal('RESTORE'),
})

const dataDeletionSchema = z.object({
  requestId: z.string().trim().min(1),
  confirmation: z.literal('DELETE'),
})

const legalAckSchema = z.object({
  email: z.string().trim().email().or(z.literal('')),
  title: z.string().trim().min(1),
})

const stripeConfigSchema = z.object({
  mode: z.literal('test').default('test'),
  clientId: z.string().trim().regex(/^(ca_[a-zA-Z0-9]+)?$/, 'Use a Stripe client ID beginning ca_.').optional().default(''),
  accountId: z.string().trim().regex(/^(acct_[a-zA-Z0-9]+)?$/, 'Use a Stripe account ID beginning acct_.').optional().default(''),
  publishableKey: z.string().trim().regex(/^(pk_test_[a-zA-Z0-9]+)?$/, 'Only a test publishable key is accepted. Never enter a secret key.').optional().default(''),
})

const stripeImportSchema = z.object({
  accountId: z.string().trim().optional().default(''),
  businessName: z.string().trim().optional().default(''),
  managerEmail: z.string().trim().email().or(z.literal('')).optional().default(''),
  purchasedTier: z.enum(['silver', 'gold', 'black', 'cylinder']).optional().default('silver'),
  paymentStatus: z.enum(['paid', 'trial', 'past_due', 'canceled']).optional().default('paid'),
  externalCustomerId: z.string().trim().optional().default(''),
  externalSubscriptionId: z.string().trim().optional().default(''),
  customerCount: z.coerce.number().nonnegative().optional().default(0),
  subscriptionCount: z.coerce.number().nonnegative().optional().default(0),
  invoiceCount: z.coerce.number().nonnegative().optional().default(0),
  paymentCount: z.coerce.number().nonnegative().optional().default(0),
})

const squareConfigSchema = z.object({
  environment: z.enum(['sandbox', 'production']).default('sandbox'),
  applicationId: z.string().trim().optional().default(''),
  merchantId: z.string().trim().optional().default(''),
  locationId: z.string().trim().optional().default(''),
  accessToken: z.string().trim().optional().default(''),
  refreshToken: z.string().trim().optional().default(''),
})

const squareImportSchema = z.object({
  businessName: z.string().trim().optional().default(''),
  merchantId: z.string().trim().optional().default(''),
  locationName: z.string().trim().optional().default(''),
  locationId: z.string().trim().optional().default(''),
  customerCount: z.coerce.number().nonnegative().optional().default(0),
  catalogItemCount: z.coerce.number().nonnegative().optional().default(0),
  orderCount: z.coerce.number().nonnegative().optional().default(0),
  paymentCount: z.coerce.number().nonnegative().optional().default(0),
})

const microsoftConnectSchema = z.object({
  provider: z.enum(['graph', 'business_central']),
  clientId: z.string().trim().min(10),
  tenantId: z.string().trim().min(1).default('organizations'),
  environment: z.string().trim().min(1).default('Production'),
})

const microsoftPreviewSchema = z.object({
  connectionId: z.string().trim().min(1),
  companyId: z.string().trim().optional().default(''),
})

const microsoftImportSchema = z.object({
  previewId: z.string().trim().min(1),
  selectedIds: z.array(z.string().trim().min(1)).min(1).max(50),
})

const paymentRecordSchema = z.object({
  provider: z.enum(['stripe', 'square']),
  managerEmail: z.string().trim().email().or(z.literal('')).optional().default(''),
  tier: z.enum(['silver', 'gold', 'black', 'cylinder']),
  paymentStatus: z.enum(['paid', 'trial', 'past_due', 'canceled']).default('paid'),
  externalCustomerId: z.string().trim().optional().default(''),
  externalSubscriptionId: z.string().trim().optional().default(''),
  amount: z.coerce.number().optional().default(0),
  currency: z.string().trim().optional().default('usd'),
})

const subscriptionSchema = z.object({
  managerEmail: z.string().trim().email().or(z.literal('')),
  tier: z.enum(['silver', 'gold', 'black', 'cylinder']),
  paymentProvider: z.enum(['stripe', 'manual']).default('manual'),
  paymentStatus: z.enum(['trial', 'paid', 'past_due', 'canceled']).default('paid'),
  externalCustomerId: z.string().trim().optional().default(''),
  externalSubscriptionId: z.string().trim().optional().default(''),
  trialEndsAt: z.string().trim().optional().default(''),
})

const employeeLicenseSchema = z.object({
  employeeName: z.string().trim().min(1),
  email: z.string().trim().email(),
  jobTitle: z.string().trim().optional().default('OverHead team member'),
  accessLevel: z.enum(['Support', 'Operations', 'Management', 'Administrator']).default('Support'),
  expiresAt: z.string().trim().optional().default(''),
})

const employeeLicenseUpdateSchema = z.object({
  employeeLicenseId: z.string().trim().min(1),
  status: z.enum(['Active', 'Suspended', 'Inactive']),
  accessLevel: z.enum(['Support', 'Operations', 'Management', 'Administrator']).optional(),
  expiresAt: z.string().trim().optional().default(''),
})

const billingProfileSchema = z.object({
  managerEmail: z.string().trim().email().or(z.literal('')),
  legalName: z.string().trim().min(1),
  billingEmail: z.string().trim().email(),
  phone: z.string().trim().optional().default(''),
  addressLine1: z.string().trim().min(1),
  addressLine2: z.string().trim().optional().default(''),
  city: z.string().trim().min(1),
  region: z.string().trim().min(1),
  postalCode: z.string().trim().min(1),
  country: z.string().trim().min(2).default('US'),
  taxIdType: z.string().trim().optional().default(''),
  taxIdLast4: z.string().trim().optional().default(''),
  invoiceTerms: z.string().trim().optional().default('Due on receipt'),
  invoiceFooter: z.string().trim().optional().default('Thank you for using OverHead.'),
  consentToRecurringBilling: z.boolean().default(false),
  cancellationPathAcknowledged: z.boolean().default(false),
  billingPolicyAcknowledged: z.boolean().default(false),
})

const planDefinitions = {
  silver: {
    name: 'Silver',
    level: 'Basic',
    maxUsers: 1,
    maxCustomers: 250,
    features: ['customers', 'tasks', 'backups', 'support_bundle'],
  },
  gold: {
    name: 'Gold',
    level: 'Advanced',
    maxUsers: 3,
    maxCustomers: 1500,
    features: ['customers', 'tasks', 'backups', 'support_bundle', 'workflow_jobs', 'legal_acknowledgements', 'roles'],
  },
  black: {
    name: 'Black',
    level: 'Premium',
    maxUsers: 10,
    maxCustomers: 10000,
    features: ['customers', 'tasks', 'backups', 'support_bundle', 'workflow_jobs', 'legal_acknowledgements', 'roles', 'data_export', 'restore_validation', 'fraud_detection', 'stripe'],
  },
  cylinder: {
    name: 'Cylinder',
    level: 'Windows Server',
    maxUsers: 50,
    maxCustomers: 100000,
    features: ['customers', 'tasks', 'backups', 'support_bundle', 'workflow_jobs', 'legal_acknowledgements', 'roles', 'data_export', 'restore_validation', 'fraud_detection', 'stripe', 'server_deployment'],
  },
}

const isCylinderDeployment = () => process.env.OVERHEAD_DEPLOYMENT_MODE === 'cylinder'
const CYLINDER_EVALUATION_DAYS = 30
const OVERHEAD_TEAM_EMAIL_DOMAINS = ['@overheadteam.com', '@overheadteam.biz']

function isOfficialOverheadTeamEmail(email) {
  const normalized = String(email || '').trim().toLowerCase()
  return OVERHEAD_TEAM_EMAIL_DOMAINS.some((domain) => normalized.endsWith(domain) && normalized.length > domain.length)
}

function requireOfficialOverheadTeamEmail(email) {
  if (!isOfficialOverheadTeamEmail(email)) {
    throw new Error('OverHead Team accounts must use an authorized @overheadteam.com or @overheadteam.biz email address.')
  }
}

function cylinderEvaluationEndsAt() {
  const endsAt = new Date()
  endsAt.setDate(endsAt.getDate() + CYLINDER_EVALUATION_DAYS)
  return endsAt.toISOString()
}

function ensureCylinderEvaluation(managerEmail) {
  if (state.subscriptions.some((item) => item.manager_email === managerEmail)) return
  applySubscription({
    managerEmail,
    tier: 'cylinder',
    paymentProvider: 'manual',
    paymentStatus: 'trial',
    trialEndsAt: cylinderEvaluationEndsAt(),
  }, { skipRoleCheck: true })
}

const customerPlaybookTemplates = {
  'intake-control': {
    name: 'Intake Control',
    bookingRules: 'Capture the service request, address, timing window, contact preference, and any deposit requirement before booking.',
    answerTone: 'Friendly, direct, and short. Confirm details before promising price or availability.',
    quoteRules: 'Do not quote outside approved services. Send exceptions to the owner for review.',
    invoiceRules: 'Create the invoice only after the service details are confirmed.',
    followupRules: 'Send a service confirmation after the request is reviewed.',
    tasks: ['Review intake details before booking', 'Confirm the service scope and timing window'],
  },
  'quote-approval': {
    name: 'Quote Approval',
    bookingRules: 'Capture the request before offering an appointment or price.',
    answerTone: 'Clear and helpful. Do not promise discounts, exceptions, or unavailable service.',
    quoteRules: 'Owner approval is required before any quote outside the standard package is sent.',
    invoiceRules: 'Invoice after the approved quote is accepted or the service is completed.',
    followupRules: 'Follow up on unapproved or unanswered quotes before the expiration date.',
    tasks: ['Owner review required before quote is sent', 'Check quote exceptions and customer notes'],
  },
  'payment-followup': {
    name: 'Payment Follow-up',
    bookingRules: 'Confirm service details and payment expectations before booking.',
    answerTone: 'Polite, professional, and factual. Never discuss account details with an unverified contact.',
    quoteRules: 'Use approved service and payment terms in every quote.',
    invoiceRules: 'Send after service completion. Review unpaid invoices at day 3 and day 7 before escalating.',
    followupRules: 'Request a review after payment. Create an owner task before any final escalation.',
    tasks: ['Review unpaid invoice at day 3', 'Owner review before final payment escalation'],
  },
}

let dataRoot = ''
let dbPath = ''
let legacyDbPath = ''
let state = null
let schedulerStarted = false
let secureStore = null
let requireEncryptedStorage = false
let activeSession = null
let startupLicenseVerification = { status: 'unverified', reason: 'No verified license was loaded for this session.', remote: null }
let cylinderHeartbeatTimer = null
let persistenceBatchDepth = 0
let persistencePending = false
const passwordResetCooldowns = new Map()

const firebaseConfig = {
  apiKey: 'AIzaSyA2bxXMdNsXVgPaYv3jbWJXGlosVYtBd8U',
  projectId: 'overhead-office',
  billingApiUrl: 'https://us-central1-overhead-office.cloudfunctions.net/billingApi',
  cylinderApiUrl: 'https://us-central1-overhead-office.cloudfunctions.net/cylinderApi',
}

function firebaseError(body, fallback) {
  return new Error(body?.error?.message || fallback)
}

async function firebaseRequest(url, options = {}) {
  const response = await fetch(url, { ...options, signal: options.signal || AbortSignal.timeout(20000) })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw firebaseError(body, `Firebase request failed (${response.status}).`)
  return body
}

async function billingApiRequest(action, payload = {}) {
  if (isCylinderDeployment()) throw new Error('Cylinder subscriptions are managed through your deployment agreement. Standard desktop billing is unavailable in Cylinder.')
  requireRole(['Owner'], 'billing')
  if (!activeSession?.firebaseIdToken) {
    throw new Error('Sign out and sign back in with your shared OverHead account before opening billing.')
  }
  const endpoint = ['start_free_gold_trial', 'entitlements', 'billing_activity'].includes(action) ? firebaseConfig.billingApiUrl.replace(/billingApi$/, 'trialApi') : firebaseConfig.billingApiUrl
  const response = await fetch(endpoint, {
    signal: AbortSignal.timeout(20000),
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${activeSession.firebaseIdToken}` },
    body: JSON.stringify({ action, ...payload }),
  })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error([401, 403, 404].includes(response.status) ? billingErrorMessage(response.status) : body.error || billingErrorMessage(response.status))
  return body
}

async function cylinderApiRequest(action, payload = {}, idToken = activeSession?.firebaseIdToken, refreshToken = activeSession?.firebaseRefreshToken) {
  if (!isCylinderDeployment()) throw new Error('Central Cylinder management is available only in Cylinder.')
  if (!idToken) throw new Error('Sign out and sign back in with your shared verified account.')
  const request = (token) => fetch(firebaseConfig.cylinderApiUrl, {
    signal: AbortSignal.timeout(20000), method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ action, ...payload }),
  })
  let response = await request(idToken)
  if (response.status === 401 && refreshToken) {
    const refreshed = await firebaseRequest(`https://securetoken.googleapis.com/v1/token?key=${firebaseConfig.apiKey}`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken }).toString(),
    })
    idToken = refreshed.id_token
    refreshToken = refreshed.refresh_token || refreshToken
    if (activeSession && activeSession.firebaseRefreshToken) {
      activeSession.firebaseIdToken = idToken
      activeSession.firebaseRefreshToken = refreshToken
    }
    response = await request(idToken)
  }
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.error || `Cylinder control request failed (${response.status}).`)
  return body
}

async function createEmbeddedCheckout(payload = {}) {
  const tier = String(payload.tier || '').toLowerCase()
  if (!['silver', 'gold', 'black'].includes(tier)) throw new Error('Choose Silver, Gold, or Black before continuing to checkout.')
  return billingApiRequest('checkout', { tier, acceptBillingPolicy: payload.acceptBillingPolicy === true })
}

async function startFreeGoldTrial(payload = {}) {
  return billingApiRequest('start_free_gold_trial', { acceptTrialPolicy: payload.acceptTrialPolicy === true })
}

async function cancelSubscriptionWithUnusedTimeRefund() {
  return billingApiRequest('cancel_with_unused_time_refund')
}

async function getRemoteEntitlements() {
  requireSession('shared billing sync')
  if (activeSession.role === 'Customer' || isCylinderDeployment()) throw new Error('Standard desktop billing sync is available to staff in a standard workspace.')
  if (startupLicenseVerification.status === 'demo') return startupLicenseVerification.remote || { entitlement: {}, license: null, verification: { status: 'demo', reason: startupLicenseVerification.reason, tier: '', planName: '' } }
  if (!activeSession.firebaseIdToken || !activeSession.firebaseUid) throw new Error('Sign in with your shared OverHead account to synchronize billing.')
  const sessionId = activeSession.id
  const workspaceId = activeWorkspaceId()
  if (!workspaceId) throw new Error('Your shared workspace could not be found.')
  const token = activeSession.firebaseIdToken
  const read = async (suffix) => {
    const response = await fetch(`https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/(default)/documents/workspaces/${encodeURIComponent(workspaceId)}/${suffix}`, {
      headers: firebaseHeaders(token), signal: AbortSignal.timeout(15000),
    })
    if (response.status === 404) return null
    if (!response.ok) throw new Error(billingErrorMessage(response.status))
    return firestoreDocument(await response.json())
  }
  const [sharedEntitlement, license] = await Promise.all([read('billing/current'), read(`licenses/${encodeURIComponent(activeSession.firebaseUid)}`)])
  if (activeSession?.id !== sessionId) throw new Error('The account changed during billing sync. Retry from the current account.')
  const remote = { entitlement: sharedEntitlement || {}, license }
  const entitlement = remote.entitlement || {}
  const entitlementStatus = String(entitlement.status || '').toLowerCase()
  const licenseStatus = String(license?.status || '').toLowerCase()
  const tier = String(entitlement.tier || '').toLowerCase()
  const identityMatches = Boolean(license && license.workspace_id === workspaceId && license.user_uid === activeSession.firebaseUid && String(license.tier || '').toLowerCase() === tier)
  const trialValid = entitlementStatus === 'trialing' && licenseStatus === 'trial' && Number.isFinite(Date.parse(entitlement.trial_ends_at)) && Date.parse(entitlement.trial_ends_at) > Date.now()
  const paidValid = entitlementStatus === 'active' && licenseStatus === 'active'
  const verified = ['silver', 'gold', 'black'].includes(tier) && identityMatches && (paidValid || trialValid)
  const verificationReason = verified ? '' : !license ? 'No active license was supplied by Billing.' : !identityMatches ? 'The supplied license does not match this account, workspace, or plan.' : entitlementStatus === 'past_due' ? 'The workspace billing account is past due.' : licenseStatus === 'suspended' ? 'The supplied license is suspended.' : 'No active, verified plan license was found.'
  remote.verification = { status: verified ? 'active' : 'demo', reason: verificationReason, tier: verified ? tier : '', planName: verified ? planDefinitions[tier]?.name || tier : '' }
  startupLicenseVerification = { status: verified ? 'active' : 'demo', reason: verificationReason, remote }
  activeSession.licenseVerification = remote.verification
  stripeSync = {
    sessionId,
    status: verified ? 'Synced' : 'Needs attention',
    last_synced_at: now(),
    message: verified ? 'Billing supplied an active workspace license for this account.' : verificationReason,
  }
  if (!verified) {
    const user = state.userProfiles.find((item) => item.email === activeSession.email)
    const managerEmail = user?.manager_email || activeSession.email
    const existing = state.subscriptions.find((item) => item.manager_email === managerEmail || item.manager_email === activeSession.email)
    if (existing) { existing.payment_status = 'canceled'; syncEntitlements(existing); syncUserLicenses(activeSession.email); persist() }
  }
  if (verified) {
    const paymentStatus = paymentStatusFor(entitlement)
    applySubscription({
      managerEmail: activeSession.email,
      tier: entitlement.tier,
      paymentProvider: 'stripe',
      paymentStatus,
      externalCustomerId: entitlement.stripe_customer_id || '',
      externalSubscriptionId: entitlement.stripe_subscription_id || '',
      trialEndsAt: entitlement.trial_ends_at || '',
    }, { skipRoleCheck: true })
  }
  if (remote.license) {
    const user = state.userProfiles.find((item) => item.email === activeSession.email)
    const local = state.licenses.find((item) => item.email === activeSession.email)
    if (user && local) {
      local.license_number = remote.license.license_number || local.license_number
      local.tier = remote.license.tier || local.tier
      local.status = verified ? remote.license.status || local.status : 'Unverified'
      local.updated_at = now()
      user.license_number = local.license_number
      state.savedFormMemory.license = { number: local.license_number, tier: local.tier, status: local.status }
      persist()
    }
  } else if (!verified) {
    const local = state.licenses.find((item) => item.email === activeSession.email)
    if (local) {
      local.status = 'Unverified'
      local.updated_at = now()
      state.savedFormMemory.license = { number: local.license_number, tier: local.tier, status: local.status }
      persist()
    }
  }
  return remote
}

async function syncStripeBilling() {
  requireSession('Stripe billing sync')
  if (stripeSyncPending) return stripeSyncPending
  const sessionId = activeSession.id
  stripeSyncPending = (async () => {
    try {
      const remote = await getRemoteEntitlements()
      const verified = remote.verification?.status === 'active'
      stripeSync = {
        sessionId,
        status: verified ? 'Synced' : 'Needs attention',
        last_synced_at: now(),
        message: verified ? 'Billing supplied an active workspace license for this account.' : startupLicenseVerification.reason || remote.verification?.reason || 'No active verified license was supplied by Billing.',
        tier: verified ? remote.entitlement.tier || '' : '',
        billing_status: remote.entitlement.status || 'No verified plan',
      }
    } catch (error) {
      if (activeSession?.id === sessionId) stripeSync = { ...stripeSync, sessionId, status: 'Needs attention', message: error.name === 'TimeoutError' ? 'Billing sync timed out. Check your connection and retry.' : error.message }
      throw error
    } finally { stripeSyncPending = null }
    return getStripeConnectorStatus()
  })()
  return stripeSyncPending
}

function getStripeConnectorStatus() {
  requireSession('Stripe connection status')
  const sync = stripeSync.sessionId === activeSession.id ? stripeSync : { status: 'Not checked', last_synced_at: '', message: '' }
  return { ...sync, sharedSignIn: Boolean(activeSession.firebaseIdToken), connections: state.stripeConnections.map((item) => ({ id: item.id, ...connectionReadiness(item) })) }
}

async function getRemoteBillingActivity() {
  return billingApiRequest('billing_activity')
}

function firestoreFields(value) {
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, typeof item === 'boolean'
    ? { booleanValue: item }
    : { stringValue: String(item ?? '') }]))
}

function firestoreValue(field) {
  if (!field) return undefined
  if ('stringValue' in field) return field.stringValue
  if ('booleanValue' in field) return field.booleanValue
  if ('integerValue' in field) return Number(field.integerValue)
  if ('doubleValue' in field) return field.doubleValue
  if ('timestampValue' in field) return field.timestampValue
  return undefined
}

function firestoreDocument(data) {
  return Object.fromEntries(Object.entries(data?.fields || {}).map(([key, field]) => [key, firestoreValue(field)]))
}

function firebaseHeaders(idToken) {
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` }
}

async function writeFirestoreDocument(pathName, fields, idToken) {
  return firebaseRequest(`https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/(default)/documents/${pathName}`, {
    method: 'PATCH', headers: firebaseHeaders(idToken), body: JSON.stringify({ fields: firestoreFields(fields) }),
  })
}

async function updateFirestoreDocument(pathName, fields, idToken) {
  const updateMask = Object.keys(fields).map((field) => `updateMask.fieldPaths=${encodeURIComponent(field)}`).join('&')
  return firebaseRequest(`https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/(default)/documents/${pathName}?${updateMask}`, {
    method: 'PATCH', headers: firebaseHeaders(idToken), body: JSON.stringify({ fields: firestoreFields(fields) }),
  })
}

async function readFirestoreDocument(pathName, idToken) {
  const data = await firebaseRequest(`https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/(default)/documents/${pathName}`, {
    headers: firebaseHeaders(idToken),
  })
  return firestoreDocument(data)
}

async function listFirestoreDocuments(pathName, idToken) {
  const documents = [], seenTokens = new Set()
  let pageToken = ''
  do {
    const query = new URLSearchParams({ pageSize: '100', ...(pageToken ? { pageToken } : {}) })
    const data = await firebaseRequest(`https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/(default)/documents/${pathName}?${query}`, { headers: firebaseHeaders(idToken) })
    documents.push(...(data.documents || []).map(document => ({ ...firestoreDocument(document), id: String(document.name || '').split('/').pop() })))
    pageToken = data.nextPageToken || ''
    if (pageToken && seenTokens.has(pageToken)) throw new Error('Cloud listing repeated a page. Retry synchronization.')
    seenTokens.add(pageToken)
  } while (pageToken)
  return documents
}

function localRoleFor(sharedRole) {
  return sharedRole === 'Administrator' ? 'Owner' : sharedRole === 'Manager' ? 'Front Desk' : sharedRole === 'Customer' ? 'Customer' : 'Support'
}

function normalizeDesktopRole(role) {
  return ['Owner', 'Front Desk', 'Bookkeeper', 'Support'].includes(role) ? role : 'Owner'
}

function syncSharedProfile(profile, uid, emailVerified = false) {
  const email = String(profile.email || '').toLowerCase()
  let user = state.userProfiles.find((item) => item.firebase_uid === uid)
  // A legacy local-only row may be adopted on its first Firebase sign-in. A
  // row already bound to another UID is a different identity, even if email
  // addresses were later reused; never silently merge those histories.
  if (!user) user = state.userProfiles.find((item) => item.email === email && !item.firebase_uid)
  if (!user) {
    user = { id: createId('user'), created_at: now(), recovery_phrase_hash: '', recovery_hint: 'Managed by Firebase', password_hash: '' }
    state.userProfiles.push(user)
  }
  Object.assign(user, {
    firebase_uid: uid,
    owner_name: profile.owner_name || email,
    business_name: profile.business_name || 'OverHead workspace',
    email,
    manager_email: email,
    role: localRoleFor(profile.role),
    shared_role: profile.role,
    workspace_id: profile.workspace_id,
    status: profile.status,
    email_verified: Boolean(emailVerified),
    email_verified_at: emailVerified ? (user.email_verified_at || now()) : '',
    terms_accepted_at: user.terms_accepted_at || now(),
    last_sign_in: now(),
    updated_at: now(),
  })
  if (user.role !== 'Customer') {
    ensureManagerProfile(user)
    ensureUserLicense(user)
  }
  state.rememberedSignIn = {
    ownerName: user.owner_name,
    businessName: user.business_name,
    email: user.email,
    role: user.shared_role || user.role,
    lastSuccessfulSignIn: now(),
  }
  state.savedFormMemory.profile = { ...state.rememberedSignIn }
  persist()
  return user
}

function syncCylinderAccessToLocalProfile(uid, access) {
  if (!isCylinderDeployment() || !uid || !access?.allowed) return false
  const user = state.userProfiles.find((item) => item.firebase_uid === uid)
  if (!user) return false
  const nextRole = cylinderWorkRole(access)
  const nextDepartments = Array.isArray(access.departmentIds) ? [...access.departmentIds] : []
  const changed = user.cylinder_rank !== access.rank || user.cylinder_rank_name !== access.rankName ||
    user.cylinder_job_function !== access.jobFunction || user.role !== nextRole ||
    JSON.stringify(user.cylinder_department_ids || []) !== JSON.stringify(nextDepartments)
  if (!changed) return false
  Object.assign(user, {
    cylinder_rank: access.rank,
    cylinder_rank_name: access.rankName,
    cylinder_department_ids: nextDepartments,
    cylinder_job_function: access.jobFunction,
    role: nextRole,
    updated_at: now(),
  })
  persist()
  return true
}

function cylinderWorkRole(access) {
  if (Number(access?.rank) === 4) return 'Owner'
  return ({ Support: 'Support', 'Front Desk': 'Front Desk', Bookkeeper: 'Bookkeeper' })[access?.jobFunction] || 'Support'
}

function getRememberedSignIn() {
  const remembered = state?.rememberedSignIn || {}
  return {
    ownerName: String(remembered.ownerName || ''),
    businessName: String(remembered.businessName || ''),
    email: String(remembered.email || ''),
    role: String(remembered.role || ''),
    lastSuccessfulSignIn: String(remembered.lastSuccessfulSignIn || ''),
  }
}

function checkSignInUsername(payload = {}) {
  const input = z.object({ email: z.string().trim().email() }).parse(payload || {})
  const email = input.email.toLowerCase()
  const user = state.userProfiles.find((item) => item.email?.toLowerCase() === email)
  return {
    email,
    knownOnDevice: Boolean(user),
    accountType: user ? user.firebase_uid ? 'shared' : 'local' : '',
    status: user?.status || '',
  }
}

function rememberPasswordResetCooldown(email, expiresAt, currentTime) {
  passwordResetCooldowns.set(email, expiresAt)
  if (passwordResetCooldowns.size > 1000) {
    for (const [key, savedExpiry] of passwordResetCooldowns) if (savedExpiry <= currentTime) passwordResetCooldowns.delete(key)
    if (passwordResetCooldowns.size > 1000) passwordResetCooldowns.delete(passwordResetCooldowns.keys().next().value)
  }
}

async function requestPasswordResetEmail(payload = {}) {
  const input = passwordResetEmailSchema.parse(payload || {})
  const email = input.email.toLowerCase()
  const time = Date.now()
  const cooldownUntil = passwordResetCooldowns.get(email) || 0
  if (cooldownUntil > time) {
    return { requested: true, retryAfterSeconds: Math.ceil((cooldownUntil - time) / 1000), throttled: true }
  }
  try {
    await firebaseRequest(`https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=${firebaseConfig.apiKey}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestType: 'PASSWORD_RESET', email }),
    })
  } catch (error) {
    const code = String(error?.message || '')
    // Keep account existence private, and avoid exposing Firebase internals.
    if (/EMAIL_NOT_FOUND|USER_NOT_FOUND/i.test(code)) {
      rememberPasswordResetCooldown(email, time + 60000, time)
      return { requested: true, retryAfterSeconds: 60 }
    }
    if (/TOO_MANY_ATTEMPTS|RESET_PASSWORD_EXCEED_LIMIT/i.test(code)) {
      rememberPasswordResetCooldown(email, time + 60000, time)
      return { requested: true, retryAfterSeconds: 60, throttled: true }
    }
    if (/INVALID_EMAIL/i.test(code)) throw new Error('Enter a valid account email address.')
    throw new Error('We could not contact the password recovery service. Check your connection and try again.')
  }
  rememberPasswordResetCooldown(email, time + 60000, time)
  return { requested: true, retryAfterSeconds: 60 }
}

async function signInSharedProfile(payload) {
  // The sign-in form can contain a role remembered from the shared workspace
  // (for example, "Administrator"). That workspace role is authoritative only
  // after Firebase signs the user in, so it must not fail desktop-form validation.
  const profile = profileSchema.parse({ ...(payload || {}), role: normalizeDesktopRole(payload?.role) })
  const email = profile.email.toLowerCase()
  const session = await firebaseRequest(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${firebaseConfig.apiKey}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: profile.desktopPassword, returnSecureToken: true }),
  })
  const account = await firebaseRequest(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${firebaseConfig.apiKey}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken: session.idToken }),
  })
  const emailVerified = Boolean(account.users?.[0]?.emailVerified)
  let sharedProfile = null
  if (isCylinderDeployment()) {
    sharedProfile = await readFirestoreDocument(`profiles/${session.localId}`, session.idToken)
    if (sharedProfile.role === 'Customer') throw new Error('Cylinder is for department employees. Use the OverHead desktop app for Customer Access.')
  }
  if (!emailVerified) {
    if (isCylinderDeployment()) {
      if (!sharedProfile.uid || !['Active', 'Pending'].includes(sharedProfile.status)) throw new Error('This account is not provisioned for Cylinder.')
      await firebaseRequest(`https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=${firebaseConfig.apiKey}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestType: 'VERIFY_EMAIL', idToken: session.idToken }),
      })
    }
    return { verificationRequired: true, email, delivery: { channel: 'firebase-link' } }
  }
  if (!sharedProfile) sharedProfile = await readFirestoreDocument(`profiles/${session.localId}`, session.idToken)
  if (isCylinderDeployment() && sharedProfile.role !== 'Customer') {
    const invitation = await cylinderApiRequest('activateInvitation', {}, session.idToken)
    if (invitation.activated) {
    sharedProfile = await readFirestoreDocument(`profiles/${session.localId}`, session.idToken)
    }
  }
  if (!sharedProfile.uid || sharedProfile.status !== 'Active') throw new Error('This shared account is not active for an OverHead workspace.')
  const accessLane = String(payload?.accessLane || '')
  const sharedRole = String(sharedProfile.role || '')
  if (accessLane === 'team' && !['Administrator', 'Manager', 'Staff'].includes(sharedRole)) {
    recordAudit('auth.access_lane_denied', 'Customer account attempted team access', { email, sharedRole, accessLane }, email)
    throw new Error('This is a customer account. Use Customer Access to sign in.')
  }
  if (accessLane === 'customer' && sharedRole !== 'Customer') {
    recordAudit('auth.access_lane_denied', 'Team account attempted customer access', { email, sharedRole, accessLane }, email)
    throw new Error('This is a staff or manager account. Use Team Access to sign in.')
  }
  let cylinderAccess = null
  if (isCylinderDeployment() && sharedRole !== 'Customer') {
    if (!state.cylinderDeviceId) state.cylinderDeviceId = crypto.randomUUID()
    if (!state.cylinderDeviceSecret) state.cylinderDeviceSecret = crypto.randomBytes(48).toString('base64url')
    persist()
    cylinderAccess = await cylinderApiRequest('heartbeat', {
      deviceId: state.cylinderDeviceId, deviceSecret: state.cylinderDeviceSecret, deviceName: os.hostname(), hostname: os.hostname(),
      platform: `${os.platform()} ${os.release()}`, appVersion: require('./package.json').version,
    }, session.idToken, session.refreshToken)
    if (!cylinderAccess.allowed) throw new Error(cylinderAccess.reason || 'This Cylinder account or device is not allowed by current workspace policy.')
  }
  const user = syncSharedProfile(sharedProfile, session.localId, emailVerified)
  if (cylinderAccess) syncCylinderAccessToLocalProfile(session.localId, cylinderAccess)
  recordAudit('auth.shared_sign_in', 'Shared Firebase desktop sign-in completed', { email, workspaceId: user.workspace_id, accessLane: accessLane || 'standard' }, email)
  return synchronizeCustomersAfterSignIn(startSession(user, { firebaseIdToken: session.idToken, firebaseRefreshToken: session.refreshToken, firebaseUid: session.localId, cylinderAccess }))
}

async function registerSharedProfile(payload) {
  const profile = registrationSchema.parse({ ...(payload || {}), role: normalizeDesktopRole(payload?.role) })
  const email = profile.email.toLowerCase()
  const session = await firebaseRequest(`https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${firebaseConfig.apiKey}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: profile.desktopPassword, returnSecureToken: true }),
  })
  const createdAt = now()
  try {
    const sharedProfile = {
      uid: session.localId, owner_name: profile.ownerName, business_name: profile.businessName, email,
      workspace_id: session.localId, role: 'Administrator', status: 'Active', email_verified: false,
      terms_accepted_at: createdAt, last_sign_in: createdAt, created_at: createdAt, updated_at: createdAt,
    }
    const documentsRoot = `projects/${firebaseConfig.projectId}/databases/(default)/documents`
    await firebaseRequest(`https://firestore.googleapis.com/v1/${documentsRoot}:commit`, {
      method: 'POST', headers: firebaseHeaders(session.idToken),
      body: JSON.stringify({ writes: [
        { update: { name: `${documentsRoot}/workspaces/${session.localId}`, fields: firestoreFields({ owner_uid: session.localId, business_name: profile.businessName, created_at: createdAt, updated_at: createdAt }) }, currentDocument: { exists: false } },
        { update: { name: `${documentsRoot}/profiles/${session.localId}`, fields: firestoreFields(sharedProfile) }, currentDocument: { exists: false } },
      ] }),
    })
    await firebaseRequest(`https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=${firebaseConfig.apiKey}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestType: 'VERIFY_EMAIL', idToken: session.idToken }),
    }).catch(() => undefined)
    if (isCylinderDeployment()) ensureCylinderEvaluation(email)
    recordAudit('profile.shared_created', 'Shared Firebase workspace created from desktop', { email, workspaceId: session.localId }, email)
    return { verificationRequired: true, email, delivery: { channel: 'firebase-link' } }
  } catch (error) {
    throw new Error(`Workspace account was created but setup was incomplete: ${error.message}`)
  }
}

async function createCustomerPortalInvite(payload = {}) {
  requireRole(['Owner'], 'customer portal invitation')
  if (!activeSession?.firebaseIdToken || !activeSession?.firebaseUid) throw new Error('Sign out and sign back in with the shared Administrator account first.')
  const customerId = String(payload.customerId || ''); const customer = state.customers.find((item) => item.id === customerId && !item.merged_into)
  const email = String(payload.email || customer?.email || '').trim().toLowerCase()
  if (!customer || !email) throw new Error('Select a customer with an email address before creating portal access.')
  const workspaceId = activeSession.firebaseUid
  const createdAt = now()
  await writeFirestoreDocument(`workspaces/${workspaceId}/invites/${encodeURIComponent(email)}`, {
    email, role: 'Customer', workspace_id: workspaceId, customer_id: customer.id, business_name: customer.business_name || customer.owner_name || 'Customer', created_at: createdAt, updated_at: createdAt,
  }, activeSession.firebaseIdToken)
  const delivery = deliverOutboundEmail({ to: email, subject: 'Your OverHead Customer Access invitation', text: `You have been invited to OverHead Customer Access. Open the desktop app, choose Customer Access, then Create customer account. Enter this workspace code: ${workspaceId}`, tag: 'customer-invite' })
  recordAudit('customer.portal_invited', 'Customer portal invitation created', { customerId, email, workspaceId })
  return { workspaceId, email, delivery }
}

async function registerCustomerAccess(payload = {}) {
  const email = String(payload.email || '').trim().toLowerCase(); const password = String(payload.desktopPassword || ''); const workspaceId = String(payload.workspaceId || '').trim()
  if (!email || password.length < 12 || !workspaceId) throw new Error('Enter your invitation email, workspace code, and a password of at least 12 characters.')
  const session = await firebaseRequest(`https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${firebaseConfig.apiKey}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true }) })
  try {
    const invite = await readFirestoreDocument(`workspaces/${workspaceId}/invites/${encodeURIComponent(email)}`, session.idToken)
    if (invite.email !== email || invite.role !== 'Customer') throw new Error('This invitation is not valid for customer access.')
    const profile = { uid: session.localId, owner_name: invite.business_name || email, business_name: invite.business_name || 'Customer account', email, workspace_id: workspaceId, role: 'Customer', status: 'Active', email_verified: false, terms_accepted_at: now(), last_sign_in: now(), created_at: now(), updated_at: now() }
    await writeFirestoreDocument(`profiles/${session.localId}`, profile, session.idToken)
    await firebaseRequest(`https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=${firebaseConfig.apiKey}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ requestType: 'VERIFY_EMAIL', idToken: session.idToken }),
    }).catch(() => undefined)
    recordAudit('customer.portal_registered', 'Customer portal account registered', { email, workspaceId, customerId: invite.customer_id || '' }, email)
    return { verificationRequired: true, email, delivery: { channel: 'firebase-link' } }
  } catch (error) {
    throw new Error(`Customer account was created but portal setup was incomplete: ${error.message}`)
  }
}

function now() {
  return new Date().toISOString()
}

function createId(prefix) {
  if (state && configurableIdPrefixes.has(prefix)) {
    const policy = (state.featureRecords?.security || []).find((item) => item?.id === 'record-id-policy')
    const rule = (Array.isArray(policy?.rules) ? policy.rules : []).find((item) => item?.entity_prefix === prefix)
    if (rule && /^[A-Z][A-Z0-9-]{1,7}$/.test(rule.prefix) && Number.isSafeInteger(rule.next_number) && rule.next_number > 0) {
      let next = Math.max(rule.next_number, state.recordIdCounters?.[prefix] || 1)
      let candidate = `${rule.prefix}-${String(next).padStart(5, '0')}`
      while (stateContainsId(candidate)) candidate = `${rule.prefix}-${String(++next).padStart(5, '0')}`
      if (!state.recordIdCounters) state.recordIdCounters = {}
      state.recordIdCounters[prefix] = next + 1
      rule.next_number = next + 1
      return candidate
    }
  }
  return `${prefix}_${crypto.randomUUID()}`
}

function stateContainsId(id) {
  const seen = new WeakSet()
  const visit = (value) => {
    if (!value || typeof value !== 'object' || seen.has(value)) return false
    seen.add(value)
    if (value.id === id) return true
    return Object.values(value).some(visit)
  }
  return visit(state)
}

function hashValue(value) {
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

function defaultState() {
  return {
    schema: 'overhead-local-store-v2',
    createdAt: now(),
    updatedAt: now(),
    userProfiles: [],
    emailVerifications: [],
    rememberedSignIn: {
      ownerName: '',
      businessName: '',
      email: '',
      role: '',
      lastSuccessfulSignIn: '',
    },
    approvalRequests: [],
    pendingSeatRequests: {},
    recordIdCounters: {},
    savedFormMemory: {
      profile: {},
      billing: {},
      customer: {},
    },
    managerProfiles: [],
    subscriptions: [],
    licenses: [],
    employeeLicenses: [],
    billingProfiles: [],
    entitlements: [],
    sessions: [],
    appToggles: {
      privacyModeDefault: true,
      requireLegalAck: true,
      fraudDetection: true,
      allowDataExport: true,
      desktopNotifications: true,
      autoProcessDueJobs: true,
      autoSyncCustomers: true,
      stripeLiveMode: false,
      supportBundleIncludesStore: true,
      fillablePdfTools: true,
    },
    customers: [],
    customerSync: { status: 'Not synchronized', last_synced_at: '', message: 'Automatic customer sync will begin after a shared sign-in.' },
    appointments: [],
    quotes: [],
    invoices: [],
    expenses: [],
    expenseBudgets: [],
    workflowPreferences: [],
    guidedLaunchRuns: [],
    adminTasks: [],
    supportTickets: [],
    documents: [],
    legalDocuments: [],
    legalAcknowledgements: [],
    workflowJobs: [],
    fraudSignals: [],
    stripeConnections: [],
    stripeImports: [],
    squareConnections: [],
    squareImports: [],
    microsoftConnections: [],
    paymentRecords: [],
    dataRequests: [],
    featureRecords: {},
    settings: {},
    auditEvents: [],
    integritySnapshots: [],
  }
}

const microsoftImportPreviews = new Map()
const MICROSOFT_PREVIEW_TTL_MS = 15 * 60 * 1000

function clearExpiredMicrosoftPreviews() {
  const cutoff = Date.now() - MICROSOFT_PREVIEW_TTL_MS
  for (const [previewId, preview] of microsoftImportPreviews) {
    if (Date.parse(preview.created_at) < cutoff) microsoftImportPreviews.delete(previewId)
  }
}

function initBackend(app, options = {}) {
  dataRoot = path.join(app.getPath('userData'), 'data')
  dbPath = path.join(dataRoot, 'overhead-store.secure')
  legacyDbPath = path.join(dataRoot, 'overhead-store.json')
  secureStore = options.secureStore || null
  requireEncryptedStorage = options.requireEncryptedStorage === true
  if (requireEncryptedStorage && (!secureStore?.available || !secureStore.encryptString || !secureStore.decryptString)) {
    throw new Error('Windows account-protected storage is unavailable. OverHead stopped before opening or changing workspace data.')
  }
  fs.mkdirSync(dataRoot, { recursive: true })
  state = readState()
  if (isCylinderDeployment()) {
    if (!state.cylinderDeviceId) state.cylinderDeviceId = crypto.randomUUID()
    if (!state.cylinderDeviceSecret) state.cylinderDeviceSecret = crypto.randomBytes(48).toString('base64url')
  }
  seed()
  persist()
  startScheduler()
  return getHealth()
}

function readState() {
  if (fs.existsSync(dbPath)) {
    try {
      const encrypted = fs.readFileSync(dbPath, 'utf8')
      const parsed = JSON.parse(decryptStore(encrypted))
      if (!validRestoreState(parsed)) throw new Error('The saved data structure is invalid.')
      return upgradeState(parsed)
    } catch (error) {
      throw new Error(`Your saved OverHead information could not be opened. The original file has been preserved at ${dbPath}. Restore a backup or contact support. ${error.message}`)
    }
  }
  if (!fs.existsSync(legacyDbPath)) return defaultState()
  try {
    const parsed = JSON.parse(fs.readFileSync(legacyDbPath, 'utf8'))
    if (!validRestoreState(parsed)) throw new Error('The saved data structure is invalid.')
    const migrated = upgradeState(parsed)
    // Keep the source until the secure store is successfully written.
    return migrated
  } catch (error) {
    throw new Error(`Your saved OverHead information could not be migrated. The original file has been preserved at ${legacyDbPath}. ${error.message}`)
  }
}

function upgradeState(snapshot = {}) {
  const upgraded = { ...defaultState(), ...(snapshot && typeof snapshot === 'object' ? snapshot : {}) }
  upgraded.expenses = Array.isArray(upgraded.expenses) ? upgraded.expenses : []
  upgraded.expenseBudgets = Array.isArray(upgraded.expenseBudgets) ? upgraded.expenseBudgets : []
  upgraded.featureRecords = upgraded.featureRecords && typeof upgraded.featureRecords === 'object' && !Array.isArray(upgraded.featureRecords) ? upgraded.featureRecords : {}
  return upgraded
}

function persist() {
  if (persistenceBatchDepth > 0) {
    persistencePending = true
    return
  }
  persistNow()
}

function withPersistenceBatch(operation) {
  persistenceBatchDepth += 1
  try {
    return operation()
  } finally {
    persistenceBatchDepth -= 1
    if (persistenceBatchDepth === 0 && persistencePending) {
      persistencePending = false
      persistNow()
    }
  }
}

function persistNow() {
  state.updatedAt = now()
  const tmpPath = `${dbPath}.${process.pid}.${crypto.randomUUID()}.tmp`
  try {
    fs.writeFileSync(tmpPath, encryptStore(JSON.stringify(state)), { encoding: 'utf8', flag: 'wx', flush: true })
    if (fs.existsSync(dbPath)) fs.copyFileSync(dbPath, `${dbPath}.bak`)
    fs.renameSync(tmpPath, dbPath)
    if (fs.existsSync(legacyDbPath)) fs.renameSync(legacyDbPath, `${legacyDbPath}.migrated-${Date.now()}`)
  } finally {
    try { fs.unlinkSync(tmpPath) } catch {}
  }
}

function encryptStore(plainText) {
  if (secureStore?.available && secureStore.encryptString) {
    return `safeStorage:v1:${secureStore.encryptString(plainText)}`
  }
  if (requireEncryptedStorage) throw new Error('Windows account-protected storage is unavailable. The workspace was not written in plaintext.')
  return `plain:v1:${Buffer.from(plainText, 'utf8').toString('base64')}`
}

function decryptStore(payload) {
  if (payload.startsWith('safeStorage:v1:')) {
    if (!secureStore?.decryptString) throw new Error('Encrypted store is unavailable on this device.')
    return secureStore.decryptString(payload.slice('safeStorage:v1:'.length))
  }
  if (payload.startsWith('plain:v1:')) {
    return Buffer.from(payload.slice('plain:v1:'.length), 'base64').toString('utf8')
  }
  return payload
}

function isUntouchedBuiltInSampleCustomer(customer) {
  if (!customer?.created_at || customer.updated_at !== customer.created_at) return false
  const expected = {
    id: 'oh-cust-001',
    business_name: 'Oak City Detail',
    owner_name: 'Jordan Miles',
    email: 'owner@oakcity.example',
    industry: 'Auto detailing',
    service_area: 'Raleigh, Cary, Knightdale',
    preferred_contact: 'Email',
    status: 'Active setup',
    created_at: customer.created_at,
    updated_at: customer.created_at,
  }
  return Object.keys(customer).length === Object.keys(expected).length
    && Object.entries(expected).every(([key, value]) => customer[key] === value)
}

function migrateBuiltInSampleData() {
  const customerId = 'oh-cust-001'
  const customer = state.customers.find((item) => item.id === customerId)
  const hasExactFields = (record, expected) => record
    && Object.keys(record).length === Object.keys(expected).length
    && Object.entries(expected).every(([key, value]) => record[key] === value)
  if (!isUntouchedBuiltInSampleCustomer(customer)) return

  const expectedPreferences = {
    customer_id: customerId,
    booking_rules: 'Require service type, vehicle size, address, date window, and deposit status.',
    answer_tone: 'Direct, polite, short. Escalate pricing exceptions to owner.',
    quote_rules: 'Use base package, add pet hair, heavy soil, mobile travel, and ceramic add-ons.',
    invoice_rules: 'Send invoice after service completion. Remind at day 3 and day 7 if unpaid.',
    followup_rules: 'Send review request after paid invoice. Send maintenance reminder after 30 days.',
    human_review_required: 1,
  }
  const preferenceRows = state.workflowPreferences.filter((item) => item.customer_id === customerId)
  if (preferenceRows.length > 1) return
  const untouchedPreferences = preferenceRows.filter((item) => hasExactFields(item, expectedPreferences))
  const sampleTaskFields = [
    ['Approve quote policy', 'Workflows', 'Open', 'High', 1],
    ['Review customer policy record', 'Customers', 'Open', 'High', 1],
    ['Prepare support export', 'Support', 'Queued', 'Normal', 0],
    ['Run integrity snapshot', 'Evidence', 'Open', 'High', 0],
  ]
  const untouchedTasks = []
  for (const [title, area, status, priority, isProtected] of sampleTaskFields) {
    const matching = state.adminTasks.filter((task) => task.customer_id === customerId && task.title === title)
    const untouched = matching.find((task) => /^task_[0-9a-f-]{36}$/i.test(task.id || '')
      && task.created_at === customer.created_at
      && hasExactFields(task, {
        id: task.id,
        customer_id: customerId,
        title,
        area,
        status,
        priority,
        due_at: customer.created_at,
        protected: isProtected,
        created_at: customer.created_at,
        updated_at: customer.created_at,
      }))
    if (untouched) untouchedTasks.push(untouched)
  }

  // Do not detach data from this customer. Ignore only the exact seed rows that
  // are eligible for removal; any other reference makes the migration preserve
  // the customer and all its candidate seed rows.
  const removableRows = new Set([customer, ...untouchedPreferences, ...untouchedTasks])
  const removableIds = new Set([customerId, ...untouchedTasks.map((task) => task.id)])
  const visited = new WeakSet()
  const hasReference = (value) => {
    if (!value || typeof value !== 'object' || visited.has(value)) return false
    visited.add(value)
    if (removableRows.has(value)) return false
    if (Array.isArray(value)) return value.some((entry) => removableIds.has(entry) || hasReference(entry))
    return Object.values(value).some((entry) => removableIds.has(entry) || hasReference(entry))
  }
  if (hasReference(state)) return
  if (preferenceRows.length !== untouchedPreferences.length) return
  if (state.adminTasks.some((task) => task.customer_id === customerId && !untouchedTasks.includes(task))) return

  state.customers = state.customers.filter((item) => item !== customer)
  state.workflowPreferences = state.workflowPreferences.filter((item) => !untouchedPreferences.includes(item))
  state.adminTasks = state.adminTasks.filter((item) => !untouchedTasks.includes(item))
}

function seed() {
  migrateBuiltInSampleData()
  const originalLegalDrafts = new Map([
    ['Terms of Use', ['Draft included', 'OverHead local desktop terms placeholder for customer review before production release.']],
    ['Privacy Notice', ['Draft included', 'OverHead stores local records on this device unless export or provider sync is enabled.']],
    ['Acceptable Use Policy', ['Draft included', 'Users may not use OverHead for fraud, credential sharing, deceptive billing, or unauthorized data access.']],
    ['AI Use Disclosure', ['Draft included', 'AI-assisted drafts are suggestions and require owner review before customer-facing use.']],
    ['Data Retention Policy', ['Draft included', 'Customer records should be retained only as long as needed for service, support, and business records.']],
    ['Data Responsibility Disclaimer', ['Draft included', 'OverHead is responsible for the functionality of the program. The customer is responsible for backups, user-entered records, data decisions, data loss, and data manipulation performed by authorized users or outside parties.']],
    ['Support Policy', ['Draft included', 'Support exports can include diagnostics, app version, profile status, and recent audit entries.']],
    ['Subscription Billing & Authorization Policy', ['Draft - legal review required', 'Paid plans renew on the billing interval shown at checkout until canceled. Owners must review plan, price, billing interval, and recurring authorization before checkout. Stripe is the authoritative payment record.']],
    ['Free Trial Policy', ['Draft - legal review required', 'One 90-day, no-card Gold-equivalent trial is available per workspace. It ends automatically, is not transferable or extendable, and may not be recreated through additional accounts or workspaces.']],
    ['Cancellation & Prorated Refund Policy', ['Draft - legal review required', 'Eligible unused time in the current paid period is refunded proportionally to the original payment method after immediate cancellation. Trials, fully used periods, unpaid amounts, and ineligible requests are not refundable.']],
    ['Workspace License & Access Policy', ['Draft - legal review required', 'Licenses are automatically assigned to active workspace members, are not transferable, and may be suspended for trial expiry, cancellation, nonpayment, or misuse.']],
  ])
  for (const document of state.legalDocuments) {
    const original = originalLegalDrafts.get(document.title)
    if (original && document.version === '0.1' && document.effective_at === '' && document.status === original[0] && document.body === original[1]) {
      document.status = original[0] === 'Draft included' ? 'Template - draft, not approved' : 'Template - draft, legal review required'
      document.body = `${document.body} Template only; not approved or effective.`
      document.updated_at = now()
    }
  }
  ;[
    ['Terms of Use', 'Template - draft, not approved', 'OverHead local desktop terms placeholder for customer review before production release. Template only; not approved or effective.'],
    ['Privacy Notice', 'Template - draft, not approved', 'OverHead stores local records on this device unless export or provider sync is enabled. Template only; confirm actual product behavior and obtain legal review before approval.'],
    ['Acceptable Use Policy', 'Template - draft, not approved', 'Users may not use OverHead for fraud, credential sharing, deceptive billing, or unauthorized data access. Template only; not approved or effective.'],
    ['AI Use Disclosure', 'Template - draft, not approved', 'AI-assisted drafts are suggestions and require owner review before customer-facing use. Template only; not approved or effective.'],
    ['Data Retention Policy', 'Template - draft, not approved', 'Customer records should be retained only as long as needed for service, support, and business records. Template only; confirm actual retention behavior and obtain legal review before approval.'],
    ['Data Responsibility Disclaimer', 'Template - draft, not approved', 'OverHead is responsible for the functionality of the program. The customer is responsible for backups, user-entered records, data decisions, data loss, and data manipulation performed by authorized users or outside parties. Template only; not approved or effective.'],
    ['Support Policy', 'Template - draft, not approved', 'Support exports can include diagnostics, app version, profile status, and recent audit entries. Template only; confirm actual support behavior and obtain legal review before approval.'],
    ['Subscription Billing & Authorization Policy', 'Template - draft, legal review required', 'Paid plans renew on the billing interval shown at checkout until canceled. Owners must review plan, price, billing interval, and recurring authorization before checkout. Stripe is the authoritative payment record. Template only; not approved or effective.'],
    ['Free Trial Policy', 'Template - draft, legal review required', 'One 90-day, no-card Gold-equivalent trial is available per workspace. It ends automatically, is not transferable or extendable, and may not be recreated through additional accounts or workspaces. Template only; verify current terms and obtain legal review before approval.'],
    ['Cancellation & Prorated Refund Policy', 'Template - draft, legal review required', 'Eligible unused time in the current paid period is refunded proportionally to the original payment method after immediate cancellation. Trials, fully used periods, unpaid amounts, and ineligible requests are not refundable. Template only; verify current terms and obtain legal review before approval.'],
    ['Workspace License & Access Policy', 'Template - draft, legal review required', 'Licenses are automatically assigned to active workspace members, are not transferable, and may be suspended for trial expiry, cancellation, nonpayment, or misuse. Template only; verify current terms and obtain legal review before approval.'],
  ].forEach(([title, status, body]) => {
    if (!state.legalDocuments.some((document) => document.title === title)) {
      state.legalDocuments.push({
        id: createId('legal'),
        title,
        version: '0.1',
        status,
        body,
        effective_at: '',
        updated_at: now(),
      })
    }
  })

  if (!Array.isArray(state.legalAcknowledgements)) state.legalAcknowledgements = []
  if (!Array.isArray(state.workflowJobs)) state.workflowJobs = []
  if (!Array.isArray(state.guidedLaunchRuns)) state.guidedLaunchRuns = []
  if (!Array.isArray(state.fraudSignals)) state.fraudSignals = []
  if (!Array.isArray(state.stripeConnections)) state.stripeConnections = []
  state.stripeConnections = state.stripeConnections.map((connection) => {
    delete connection.restricted_key_hash
    delete connection.webhook_secret_hash
    return connection
  })
  if (!Array.isArray(state.stripeImports)) state.stripeImports = []
  if (!Array.isArray(state.squareConnections)) state.squareConnections = []
  if (!Array.isArray(state.squareImports)) state.squareImports = []
  if (!Array.isArray(state.paymentRecords)) state.paymentRecords = []
  if (!Array.isArray(state.dataRequests)) state.dataRequests = []
  if (!Array.isArray(state.managerProfiles)) state.managerProfiles = []
  if (!Array.isArray(state.emailVerifications)) state.emailVerifications = []
  state.rememberedSignIn = { ...defaultState().rememberedSignIn, ...(state.rememberedSignIn || {}) }
  if (!Array.isArray(state.approvalRequests)) state.approvalRequests = []
  state.pendingSeatRequests = state.pendingSeatRequests && typeof state.pendingSeatRequests === 'object' && !Array.isArray(state.pendingSeatRequests) ? state.pendingSeatRequests : {}
  state.recordIdCounters = state.recordIdCounters && typeof state.recordIdCounters === 'object' && !Array.isArray(state.recordIdCounters) ? state.recordIdCounters : {}
  state.savedFormMemory = { ...defaultState().savedFormMemory, ...(state.savedFormMemory || {}) }
  if (!Array.isArray(state.subscriptions)) state.subscriptions = []
  if (!Array.isArray(state.licenses)) state.licenses = []
  if (!Array.isArray(state.employeeLicenses)) state.employeeLicenses = []
  if (!Array.isArray(state.billingProfiles)) state.billingProfiles = []
  if (!Array.isArray(state.entitlements)) state.entitlements = []
  state.appToggles = { ...defaultState().appToggles, ...(state.appToggles || {}) }
  state.customerSync = { ...defaultState().customerSync, ...(state.customerSync || {}) }
}

function startScheduler() {
  if (schedulerStarted) return
  schedulerStarted = true
  cron.schedule('*/5 * * * *', () => {
    try {
      if (!activeSession) return
      if (!isCylinderDeployment() && startupLicenseVerification.status !== 'active') return
      processDueJobs()
      if (activeSession.firebaseIdToken && activeSession.role !== 'Customer' && !isCylinderDeployment()) syncStripeBilling().catch(() => {})
      if (state.appToggles.autoSyncCustomers && activeSession.firebaseIdToken && activeSession.role !== 'Customer') {
        syncCustomersWithWorkspace().catch((error) => {
          recordAudit('customer.sync_failed', 'Automatic customer sync failed', { message: error.message || String(error) })
        })
      }
    } catch (error) {
      recordAudit('scheduler.failed', 'Workflow scheduler failed', error.message || String(error))
    }
  })
}

function recordAudit(eventType, title, details, actor = 'local') {
  const event = {
    id: createId('audit'),
    actor,
    event_type: eventType,
    title,
    details: typeof details === 'string' ? details : JSON.stringify(details),
    created_at: now(),
  }
  state.auditEvents.unshift({ ...event, checksum: hashValue(event) })
  state.auditEvents = state.auditEvents.slice(0, 500)
  const defaultNotifyEvents = new Set(['fraud.signal', 'access.denied', 'integrity.attention', 'auth.failed', 'user.suspended'])
  const rules = (state.featureRecords?.security || []).find((item) => item?.id === 'notification-routing-policy')?.rules || []
  const routes = new Set(defaultNotifyEvents.has(eventType) ? ['Owner'] : [])
  for (const rule of Array.isArray(rules) ? rules : []) {
    if (rule?.event_type === eventType && Array.isArray(rule.recipient_roles)) for (const role of rule.recipient_roles) if (['Owner', 'Front Desk', 'Bookkeeper', 'Support'].includes(role)) routes.add(role)
  }
  for (const role of routes) {
    const noticeExists = state.adminTasks.some((task) => task.notice_source_event_id === event.id && task.notice_role === role)
    if (!noticeExists) state.adminTasks.unshift({ id: createId('task'), title: `Security alert: ${String(title).slice(0, 120)}`, area: 'Notifications', status: 'Open', priority: 'High', due_at: event.created_at, protected: 0, notice_role: role, notice_source_event_id: event.id, details: String(typeof details === 'string' ? details : JSON.stringify(details)).slice(0, 500), created_at: event.created_at, updated_at: event.created_at })
  }
  persist()
  return event
}

function recordFraudSignal(type, severity, details, actor = activeSession?.email || 'local') {
  const signal = {
    id: createId('risk'),
    type,
    severity,
    actor,
    device_name: os.hostname(),
    details: typeof details === 'string' ? details : JSON.stringify(details),
    status: 'Open',
    checksum: hashValue({ type, severity, details, actor }),
    created_at: now(),
  }
  state.fraudSignals.unshift(signal)
  state.fraudSignals = state.fraudSignals.slice(0, 500)
  persist()
  recordAudit('fraud.signal', 'Fraud signal recorded', { type, severity, id: signal.id }, actor)
  return signal
}

function signIn(payload) {
  if (isCylinderDeployment()) throw new Error('Cylinder requires a verified shared workspace account. Use Team Access to sign in.')
  const profile = profileSchema.parse(payload || {})
  const email = (profile.email || 'owner@overhead.local').toLowerCase()
  const user = state.userProfiles.find((item) => item.email === email)

  if (!user) {
    throw new Error('USERNAME_NOT_FOUND: No local account exists for that email. Use Register first.')
  }
  if (user.status === 'Suspended') throw new Error('This local account is suspended. Ask an active Owner to review access.')
  if (user.email_verified === false) {
    sendVerificationEmail(user, 'sign-in-verification-required')
    throw new Error('Email verification is required. A new code was sent or queued.')
  }
  if (!profile.desktopPassword || !bcrypt.compareSync(profile.desktopPassword, user.password_hash)) {
    recordAudit('auth.failed', 'Desktop sign-in failed', { email }, email)
    const recentFailures = state.auditEvents.filter((event) => event.event_type === 'auth.failed' && event.actor === email).slice(0, 5)
    if (recentFailures.length >= 3) {
      recordFraudSignal('repeated_failed_sign_in', 'High', { email, failures: recentFailures.length }, email)
    }
    throw new Error('PASSWORD_INCORRECT: Invalid desktop password.')
  }
  user.last_sign_in = now()
  user.updated_at = now()
  ensureManagerProfile(user)
  ensureUserLicense(user)
  persist()
  recordAudit('auth.sign_in', 'Desktop sign-in completed', { email }, email)

  return startSession(user)
}

function registerProfile(payload) {
  const profile = registrationSchema.parse(payload || {})
  const email = profile.email.toLowerCase()
  if (state.userProfiles.find((item) => item.email.toLowerCase() === email)) {
    throw new Error('That username is already registered on this computer.')
  }
  const createdAt = now()
  const user = {
    id: createId('user'),
    owner_name: profile.ownerName || 'Local Owner',
    business_name: profile.businessName || 'Business workspace',
    email,
    manager_email: email,
    role: profile.role,
    status: 'Pending verification',
    email_verified: false,
    email_verified_at: '',
    password_hash: bcrypt.hashSync(profile.desktopPassword, 10),
    recovery_phrase_hash: profile.recoveryPhrase ? bcrypt.hashSync(profile.recoveryPhrase, 10) : '',
    recovery_hint: profile.recoveryPhrase ? `Set ${createdAt.slice(0, 10)}` : 'Not set',
    terms_accepted_at: createdAt,
    last_sign_in: createdAt,
    created_at: createdAt,
    updated_at: createdAt,
  }
  state.userProfiles.push(user)
  state.savedFormMemory.profile = {
    ownerName: user.owner_name,
    businessName: user.business_name,
    email: user.email,
    role: user.shared_role || user.role,
  }
  ensureManagerProfile(user)
  if (isCylinderDeployment()) ensureCylinderEvaluation(user.email)
  else applySubscription({
    managerEmail: user.email,
    tier: profile.selectedTier,
    paymentProvider: 'manual',
    paymentStatus: 'trial',
  }, { skipRoleCheck: true })
  ensureUserLicense(user)
  persist()
  recordAudit('profile.created', 'Local profile created', { email: user.email, role: user.role }, user.email)
  return {
    registered: true,
    verificationRequired: true,
    email: user.email,
    delivery: sendVerificationEmail(user, 'owner-registration'),
  }
}

async function createStaffAccount(payload = {}) {
  if (isCylinderDeployment()) throw new Error('Cylinder employee accounts must be created in Cylinder Management so membership, Rank, and audit records stay central.')
  requireRole(['Owner'], 'staff account creation')
  requireFeature('roles')
  const input = staffInviteSchema.parse(payload)
  const email = input.email.toLowerCase()
  if (state.userProfiles.find((item) => item.email.toLowerCase() === email)) {
    throw new Error('That username is already registered on this computer.')
  }
  const previousSavedProfile = state.savedFormMemory.profile
  // Local desktop accounts remain usable offline. When this owner is signed in
  // through the shared workspace, reserve the seat centrally before creating
  // the local account so devices cannot silently exceed the plan.
  let reservedSharedSeat = false
  if (!activeSession?.firebaseIdToken || !activeSession?.firebaseUid) {
    throw new Error('Connect to the internet and sign in with your shared OverHead account before adding a billable staff seat. Existing desktop accounts remain available offline.')
  }
  state.pendingSeatRequests ||= {}
  const seatRequestId = state.pendingSeatRequests[email] || (state.pendingSeatRequests[email] = crypto.randomUUID())
  persist()
  if (activeSession?.firebaseIdToken && activeSession?.firebaseUid) {
    const sharedRole = input.role === 'Front Desk' ? 'Manager' : 'Staff'
    const reservation = await billingApiRequest('reserve_local_seat', {
      email, name: input.ownerName, role: sharedRole, requestId: seatRequestId,
    })
    reservedSharedSeat = reservation.localSeatReserved === true || reservation.complete === true
  }
  const createdAt = now()
  const user = {
    id: createId('user'),
    owner_name: input.ownerName,
    business_name: input.businessName || activeSession?.email || 'Staff workspace',
    email,
    manager_email: activeSession.email,
    role: input.role,
    status: 'Pending verification',
    email_verified: false,
    email_verified_at: '',
    password_hash: bcrypt.hashSync(input.temporaryPassword, 10),
    recovery_phrase_hash: '',
    recovery_hint: 'Not set',
    terms_accepted_at: '',
    shared_seat_reserved: reservedSharedSeat,
    last_sign_in: '',
    created_at: createdAt,
    updated_at: createdAt,
  }
  try {
    state.userProfiles.push(user)
    state.savedFormMemory.profile = {
      ownerName: user.owner_name,
      businessName: user.business_name,
      email: user.email,
      role: user.role,
    }
    ensureUserLicense(user)
    persist()
    delete state.pendingSeatRequests[email]
    const delivery = sendVerificationEmail(user, 'staff-invite')
    recordAudit('staff.invited', 'Staff account created pending email verification', { email, role: input.role, sharedSeatReserved: reservedSharedSeat }, activeSession.email)
    return { users: listUserProfiles(), delivery, sharedSeatReserved: reservedSharedSeat }
  } catch (error) {
    state.userProfiles = state.userProfiles.filter((item) => item.id !== user.id)
    state.savedFormMemory.profile = previousSavedProfile
    persist()
    try {
      if (reservedSharedSeat && activeSession?.firebaseIdToken) await billingApiRequest('update_local_seat', { email, status: 'released', requestId: crypto.randomUUID() })
    } catch { /* Keep the original local creation error; the server reservation remains auditable. */ }
    if (reservedSharedSeat) {
      delete state.pendingSeatRequests[email]
      persist()
    }
    throw error
  }
}

function sendVerificationEmail(user, purpose) {
  const code = String(crypto.randomInt(100000, 999999))
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString()
  const verification = {
    id: createId('verify'),
    email: user.email,
    purpose,
    code_hash: hashValue(code),
    attempts: 0,
    status: 'Pending',
    expires_at: expiresAt,
    created_at: now(),
  }
  state.emailVerifications = state.emailVerifications.filter((item) => item.email !== user.email || item.status !== 'Pending')
  state.emailVerifications.unshift(verification)
  persist()

  const subject = 'Confirm your OverHead email'
  const body = [
    `Your OverHead verification code is ${code}.`,
    `It expires at ${expiresAt}.`,
    'If you did not request this, do not share the code.',
  ].join('\n')

  return deliverOutboundEmail({ to: user.email, subject, text: body, tag: 'verify', metadata: { purpose, expiresAt } })
}

function deliverOutboundEmail({ to, subject, text, tag = 'message', metadata = {} }) {
  const smtpHost = process.env.OVERHEAD_SMTP_HOST
  if (smtpHost && process.env.OVERHEAD_SMTP_USER && process.env.OVERHEAD_SMTP_PASS) {
    const transporter = nodemailer.createTransport({
      host: smtpHost,
      port: Number(process.env.OVERHEAD_SMTP_PORT || 587),
      secure: process.env.OVERHEAD_SMTP_SECURE === 'true',
      auth: {
        user: process.env.OVERHEAD_SMTP_USER,
        pass: process.env.OVERHEAD_SMTP_PASS,
      },
    })
    transporter.sendMail({
      from: process.env.OVERHEAD_SMTP_FROM || process.env.OVERHEAD_SMTP_USER,
      to,
      subject,
      text: body,
    }).catch((error) => {
      recordAudit('email.send_failed', 'Outbound email send failed', { email: to, tag, error: error.message || String(error) })
    })
    recordAudit('email.sent', 'Outbound email handed to SMTP', { email: to, tag, ...metadata })
    return { status: 'sent', channel: 'smtp', ...metadata }
  }

  const outboxDir = path.join(dataRoot, 'email-outbox')
  fs.mkdirSync(outboxDir, { recursive: true })
  const outboxPath = path.join(outboxDir, `${tag}-${String(to).replace(/[^a-z0-9_.-]/gi, '_')}-${Date.now()}.txt`)
  fs.writeFileSync(outboxPath, `To: ${to}\nSubject: ${subject}\n\n${text}\n`, 'utf8')
  recordAudit('email.queued', 'Outbound email queued to local outbox', { email: to, tag, outboxPath, ...metadata })
  return { status: 'queued', channel: 'local-outbox', outboxPath, ...metadata }
}

function verifyEmail(payload = {}) {
  const input = emailVerificationSchema.parse(payload)
  const email = input.email.toLowerCase()
  const user = state.userProfiles.find((item) => item.email.toLowerCase() === email)
  if (!user) throw new Error('Account not found.')
  const verification = state.emailVerifications.find((item) => item.email === email && item.status === 'Pending')
  if (!verification) throw new Error('No pending verification code was found.')
  if (verification.expires_at < now()) {
    verification.status = 'Expired'
    persist()
    throw new Error('Verification code expired.')
  }
  verification.attempts += 1
  if (verification.code_hash !== hashValue(input.code)) {
    persist()
    if (verification.attempts >= 3) recordFraudSignal('email_verification_failed', 'High', { email, attempts: verification.attempts }, email)
    throw new Error('Verification code did not match.')
  }
  verification.status = 'Verified'
  user.email_verified = true
  user.email_verified_at = now()
  user.status = 'Active'
  user.terms_accepted_at = user.terms_accepted_at || now()
  user.updated_at = now()
  persist()
  recordAudit('email.verified', 'Email address verified', { email }, email)
  return input.desktopPassword ? signIn({ email, desktopPassword: input.desktopPassword }) : { verified: true, email }
}

function startSession(user, sharedIdentity = {}) {
  const session = {
    id: createId('session'),
    user_profile_id: user.id,
    device_name: os.hostname(),
    lock_state: 'unlocked',
    started_at: now(),
    last_seen_at: now(),
    ended_at: '',
  }
  state.sessions.unshift(session)
  activeSession = {
    id: session.id, email: user.email, role: user.role,
    firebaseIdToken: sharedIdentity.firebaseIdToken || '', firebaseRefreshToken: sharedIdentity.firebaseRefreshToken || '', firebaseUid: sharedIdentity.firebaseUid || user.firebase_uid || '',
    cylinderAccess: sharedIdentity.cylinderAccess || null,
  }
  if (isCylinderDeployment()) {
    const allowed = Boolean(sharedIdentity.cylinderAccess?.allowed)
    startupLicenseVerification = { status: allowed ? 'active' : 'demo', reason: allowed ? '' : sharedIdentity.cylinderAccess?.reason || 'Cylinder access is not active.', remote: null }
  } else if (startupLicenseVerification.status !== 'demo') {
    startupLicenseVerification = sharedIdentity.firebaseIdToken
      ? { status: 'unverified', reason: 'Checking the active license with Billing.', remote: null }
      : { status: 'demo', reason: 'No verified shared Billing license is available for this local session.', remote: null }
  }
  activeSession.licenseVerification = { status: startupLicenseVerification.status, reason: startupLicenseVerification.reason, tier: '', planName: '' }
  if (cylinderHeartbeatTimer) clearInterval(cylinderHeartbeatTimer)
  if (isCylinderDeployment() && activeSession.firebaseIdToken && activeSession.cylinderAccess) {
    const sessionId = activeSession.id
    cylinderHeartbeatTimer = setInterval(async () => {
      if (activeSession?.id !== sessionId || !state.cylinderDeviceId) return
      try {
        const access = await cylinderApiRequest('heartbeat', {
          deviceId: state.cylinderDeviceId, deviceSecret: state.cylinderDeviceSecret, deviceName: os.hostname(), hostname: os.hostname(),
          platform: `${os.platform()} ${os.release()}`, appVersion: require('./package.json').version,
        })
        if (!access.allowed) activeSession.cylinderAccess = { ...activeSession.cylinderAccess, allowed: false, reason: access.reason, expiresAt: Date.now() }
        else {
          activeSession.cylinderAccess = access
          activeSession.role = cylinderWorkRole(access)
          syncCylinderAccessToLocalProfile(activeSession.firebaseUid, access)
        }
      } catch (error) {
        if (Date.now() > Number(activeSession.cylinderAccess?.expiresAt || 0)) {
          activeSession.cylinderAccess = { ...activeSession.cylinderAccess, allowed: false, reason: 'Cylinder policy could not be refreshed before the offline access window expired.' }
        }
        recordAudit('cylinder.policy_refresh_failed', 'Cylinder central policy refresh failed', { message: error.message || String(error) }, activeSession.email)
      }
    }, 2 * 60 * 1000)
    cylinderHeartbeatTimer.unref?.()
  }
  persist()

  return {
    signedIn: true,
    ownerName: user.owner_name,
    businessName: user.business_name,
    email: user.email,
    role: user.role,
    acceptedTerms: Boolean(user.terms_accepted_at),
    sessionId: session.id,
    licenseVerification: activeSession.licenseVerification,
  }
}

function resumeRememberedSession() {
  // Re-authentication is required after restart so standard Desktop can obtain
  // fresh Firebase credentials before making its one startup license check.
  return null
}

function ensureManagerProfile(user) {
  if (!state.managerProfiles.find((manager) => manager.email === user.email)) {
    state.managerProfiles.push({
      id: createId('manager'),
      user_profile_id: user.id,
      name: user.owner_name,
      email: user.email,
      role: 'Billing Manager',
      status: 'Active',
      created_at: now(),
      updated_at: now(),
    })
  }
  if (!state.subscriptions.find((subscription) => subscription.manager_email === user.email)) {
    applySubscription({
      managerEmail: user.email,
      tier: 'silver',
      paymentProvider: 'manual',
      paymentStatus: 'trial',
    }, { skipRoleCheck: true })
  }
}

function numberedRecord(prefix) {
  return `OH-${prefix}-${new Date().getFullYear()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`
}

function sharedLicenseNumber(user) {
  if (!user?.workspace_id || !user?.firebase_uid) return ''
  return `OH-LIC-${crypto.createHash('sha256').update(`${user.workspace_id}:${user.firebase_uid}`).digest('hex').slice(0, 12).toUpperCase()}`
}

function sharedSubscriptionNumber(user, subscription) {
  if (!user?.workspace_id || !user?.firebase_uid) return ''
  const source = subscription?.external_subscription_id || subscription?.tier || 'silver'
  return `OH-SUB-${crypto.createHash('sha256').update(`${user.workspace_id}:${source}`).digest('hex').slice(0, 12).toUpperCase()}`
}

function subscriptionForUser(user) {
  const managerEmail = user.manager_email || user.email
  return state.subscriptions.find((item) => item.manager_email === managerEmail)
    || state.subscriptions.find((item) => item.manager_email === user.email)
    || null
}

function userLicenseStatus(user, subscription) {
  if (user.status === 'Suspended' || ['past_due', 'canceled'].includes(subscription?.payment_status)) return 'Suspended'
  return subscription?.payment_status === 'trial' ? 'Trial' : 'Active'
}

function ensureUserLicense(user) {
  const subscription = subscriptionForUser(user)
  const existing = state.licenses.find((item) => item.user_profile_id === user.id || item.email === user.email)
  const issuedAt = existing?.issued_at || now()
  const license = {
    id: existing?.id || createId('license'),
    license_number: existing?.license_number || sharedLicenseNumber(user) || numberedRecord('LIC'),
    subscription_number: subscription?.subscription_number || existing?.subscription_number || sharedSubscriptionNumber(user, subscription) || numberedRecord('SUB'),
    user_profile_id: user.id,
    manager_email: user.manager_email || user.email,
    email: user.email,
    holder_name: user.owner_name || user.email,
    business_name: user.business_name || '',
    tier: subscription?.tier || existing?.tier || 'silver',
    status: userLicenseStatus(user, subscription),
    issued_at: issuedAt,
    renewed_at: existing?.renewed_at || issuedAt,
    updated_at: now(),
  }
  if (existing) Object.assign(existing, license)
  else state.licenses.unshift(license)
  user.license_number = license.license_number
  user.subscription_number = license.subscription_number
  return license
}

function syncUserLicenses(managerEmail) {
  state.userProfiles
    .filter((user) => (user.manager_email || user.email) === managerEmail || user.email === managerEmail)
    .forEach((user) => ensureUserLicense(user))
}

function currentSubscription() {
  const email = activeSession?.email
  const user = state.userProfiles.find((item) => item.email === email)
  const managerEmail = user?.manager_email || email
  const usable = (item) => ['paid', 'trial'].includes(item.payment_status)
    && (item.payment_status !== 'trial' || (Number.isFinite(Date.parse(item.trial_ends_at)) && Date.parse(item.trial_ends_at) > Date.now()))
  return state.subscriptions.find((item) => item.manager_email === email && usable(item))
    || state.subscriptions.find((item) => item.manager_email === managerEmail && usable(item))
    || null
}

function currentPlan() {
  return planDefinitions[currentSubscription()?.tier] || planDefinitions.silver
}

function requireFeature(feature) {
  if (!isCylinderDeployment() && startupLicenseVerification.status !== 'active') {
    recordFraudSignal('license_verification_required', 'Low', { feature, verificationStatus: startupLicenseVerification.status })
    throw new Error('Demo Mode is read-only until Billing supplies an active verified license. Obtain a license in Billing, then restart OverHead to retry verification.')
  }
  const plan = currentPlan()
  if (!plan?.features.includes(feature)) {
    recordFraudSignal('plan_feature_denied', 'Medium', { feature, plan: plan.name })
    throw new Error(`${feature} requires a higher plan than ${plan.name}.`)
  }
}

function enforceCustomerLimit() {
  const plan = currentPlan()
  if (state.customers.filter((customer) => !customer.merged_into).length >= plan.maxCustomers) {
    throw new Error(`${plan.name} allows up to ${plan.maxCustomers} customer records.`)
  }
}

function lockSession(sessionId) {
  requireSession('session lock')
  const currentSessionId = activeSession.id
  const requestedSessionId = typeof sessionId === 'string' ? sessionId.trim() : ''
  if (!requestedSessionId || requestedSessionId !== currentSessionId) {
    recordAudit('access.denied', 'Session lock rejected', {
      action: 'session lock',
      requestedSessionId: requestedSessionId.slice(0, 120),
    }, activeSession.email)
    throw new Error('Only the active session can be locked.')
  }

  const session = state.sessions.find((item) => item.id === currentSessionId)
  if (!session || session.ended_at || session.revoked_at) {
    throw new Error('The active session is no longer available to lock.')
  }
  const actor = activeSession.email
  session.lock_state = 'locked'
  session.ended_at = now()
  session.last_seen_at = session.ended_at
  persist()
  if (cylinderHeartbeatTimer) { clearInterval(cylinderHeartbeatTimer); cylinderHeartbeatTimer = null }
  recordAudit('session.locked', 'Desktop session locked', { sessionId: currentSessionId }, actor)
  activeSession = null
  return { locked: true }
}

function listDeviceSessions() {
  requireRole(['Owner'], 'device session list')
  return state.sessions.map((item) => ({
      id: item.id,
      device_name: item.device_name,
      started_at: item.started_at,
      last_seen_at: item.last_seen_at,
      ended_at: item.ended_at || '',
      revoked_at: item.revoked_at || '',
      lock_state: item.lock_state,
      current: item.id === activeSession?.id,
      email: state.userProfiles.find((user) => user.id === item.user_profile_id)?.email || '',
    }))
}

function revokeDeviceSession(payload = {}) {
  requireRole(['Owner'], 'device session revocation')
  const id = String(payload.id || '')
  const session = state.sessions.find((item) => item.id === id)
  if (!session) throw new Error('That saved session was not found in this local installation.')
  if (session.id === activeSession?.id) throw new Error('The current session cannot revoke itself. Sign out to end it.')
  if (session.ended_at || session.revoked_at) return { revoked: false, alreadyEnded: true }
  session.lock_state = 'locked'
  session.ended_at = now()
  session.revoked_at = now()
  session.last_seen_at = session.ended_at
  persist()
  recordAudit('session.revoked', 'Saved OverHead session revoked on this device', { sessionId: id, deviceName: session.device_name, email: state.userProfiles.find((user) => user.id === session.user_profile_id)?.email || '' })
  return { revoked: true }
}

function requireRole(allowedRoles, action) {
  requireSession(action)
  if (!activeSession) throw new Error('Sign in is required.')
  if (!allowedRoles.includes(activeSession.role)) {
    recordAudit('access.denied', 'Role action denied', { role: activeSession.role, action }, activeSession.email)
    recordFraudSignal('role_denied_action', 'Medium', { role: activeSession.role, action }, activeSession.email)
    throw new Error(`${activeSession.role} cannot perform ${action}.`)
  }
}

function listFeatureRecords(collection) {
  const parsedCollection = featureCollectionSchema.parse(collection)
  requireRole(featureCollectionRoles[parsedCollection], `${parsedCollection} feature data access`)
  const records = Array.isArray(state.featureRecords[parsedCollection]) ? state.featureRecords[parsedCollection] : []
  return structuredClone(records)
}

function upsertFeatureRecord(payload = {}) {
  return withPersistenceBatch(() => {
  const input = featureRecordSchema.parse(payload)
  const { collection } = input
  requireRole(featureCollectionRoles[collection], `${collection} feature data update`)
  if (collection === 'security' && input.record.id === 'notification-routing-policy') {
    const rules = input.record.rules
    if (!Array.isArray(rules) || rules.length > securityNoticeEvents.size) throw new Error('Notification routing policy needs a valid list of local event routes.')
    const events = new Set()
    for (const rule of rules) {
      if (!rule || !securityNoticeEvents.has(rule.event_type) || events.has(rule.event_type) || !Array.isArray(rule.recipient_roles) || !rule.recipient_roles.length || rule.recipient_roles.some((role) => !['Owner', 'Front Desk', 'Bookkeeper', 'Support'].includes(role))) throw new Error('Each notification route needs one supported event and one or more valid staff roles.')
      events.add(rule.event_type)
    }
  }
  let projectStatusAction = ''
  if (collection === 'security' && input.record.id === 'record-id-policy') {
    const rules = input.record.rules
    if (!Array.isArray(rules) || rules.length > configurableIdPrefixes.size) throw new Error('Record ID policy must contain a valid list of entity rules.')
    const entities = new Set()
    const prefixes = new Set()
    for (const rule of rules) {
      if (!rule || !configurableIdPrefixes.has(rule.entity_prefix) || !/^[A-Z][A-Z0-9-]{1,7}$/.test(rule.prefix) || !Number.isSafeInteger(rule.next_number) || rule.next_number < 1 || rule.next_number > 999999999) throw new Error('Record ID rules need a supported entity, a 2–8 character uppercase prefix, and a next number from 1 to 999,999,999.')
      if (entities.has(rule.entity_prefix) || prefixes.has(rule.prefix)) throw new Error('Each entity and custom prefix can appear only once in the record ID policy.')
      entities.add(rule.entity_prefix)
      prefixes.add(rule.prefix)
    }
  }
  let serialized
  try { serialized = JSON.stringify(input.record) } catch { throw new Error('Feature data must be a plain JSON record.') }
  if (Buffer.byteLength(serialized, 'utf8') > 65536) throw new Error('A feature record cannot exceed 64 KB.')
  if (Object.keys(input.record).some((key) => ['__proto__', 'prototype', 'constructor'].includes(key))) throw new Error('Feature data contains a reserved field name.')
  const rows = Array.isArray(state.featureRecords[collection]) ? state.featureRecords[collection] : []
  if (collection === 'projects' && (input.record.kind === 'project_status_request' || rows.some((item) => item?.id === input.record.id && item.kind === 'project_status_request'))) {
    const existingRequest = rows.find((item) => item?.id === input.record.id && item.kind === 'project_status_request')
    if (!existingRequest) {
      requireRole(['Owner', 'Front Desk', 'Bookkeeper'], 'project status request creation')
      if (input.record.status !== 'Pending' || !['Planning', 'Open', 'In progress', 'At risk', 'On hold', 'Complete', 'Completed', 'Archived'].includes(input.record.requestedStatus)) throw new Error('Choose a supported requested status and create the request as Pending.')
      const project = rows.find((item) => item?.id === input.record.projectId && !item.kind)
      if (!project) throw new Error('The project for this status request no longer exists.')
      input.record = { id: input.record.id || createId('project-status-request'), kind: 'project_status_request', projectId: project.id, project: project.title, requestedStatus: input.record.requestedStatus, reason: String(input.record.reason || '').trim().slice(0, 500), status: 'Pending', requestedBy: activeSession.email, requestedAt: now() }
      projectStatusAction = 'created'
    } else {
      requireRole(['Owner'], 'project status request decision')
      if (existingRequest.status !== 'Pending' || !['Approved', 'Rejected'].includes(input.record.status)) throw new Error('Only a pending project status request can be approved or rejected.')
      const project = rows.find((item) => item?.id === existingRequest.projectId && !item.kind)
      if (!project) throw new Error('The requested project no longer exists.')
      if (input.record.status === 'Approved') { project.status = existingRequest.requestedStatus; project.updated_at = now() }
      input.record = { ...existingRequest, status: input.record.status, decidedBy: activeSession.email, decidedAt: now() }
      projectStatusAction = input.record.status.toLowerCase()
    }
  }
  if (rows.length >= 1000 && !rows.some((item) => item?.id === input.record.id)) throw new Error('This feature collection has reached its 1,000 record limit.')
  const id = typeof input.record.id === 'string' && input.record.id.trim() ? input.record.id.trim() : createId(collection)
  if (id.length > 160) throw new Error('Feature record IDs must be 160 characters or fewer.')
  const previousIndex = rows.findIndex((item) => item?.id === id)
  const previous = previousIndex >= 0 ? rows[previousIndex] : null
  const record = {
    ...input.record,
    id,
    created_at: previous?.created_at || now(),
    updated_at: now(),
  }
  if (previousIndex >= 0) rows[previousIndex] = record
  else rows.unshift(record)
  state.featureRecords[collection] = rows
  persist()
  if (projectStatusAction) recordAudit(`project.status_request.${projectStatusAction}`, `Project status request ${projectStatusAction}`, { projectId: record.projectId, requestedStatus: record.requestedStatus, requestId: record.id }, activeSession.email)
  recordAudit(`feature.${collection}.saved`, `${collection} feature record saved`, { recordId: id }, activeSession.email)
  return structuredClone(record)
  })
}

function updateFeatureRecordStatuses(payload = {}) {
  const input = featureBulkStatusSchema.parse(payload)
  requireSession('feature record bulk status update')
  const { collection } = input
  requireRole(featureCollectionRoles[collection], `${collection} feature data update`)
  const rows = Array.isArray(state.featureRecords[collection]) ? state.featureRecords[collection] : []
  const recordsById = new Map(rows.map((record) => [record?.id, record]))
  const matches = input.recordIds.map((recordId) => {
    const record = recordsById.get(recordId)
    if (!record) throw new Error('One or more selected records no longer exist. Refresh the list and review your changes.')
    return record
  })
  if (collection === 'projects' && matches.some((record) => record.kind === 'project_status_request')) {
    throw new Error('Project status requests must be approved or rejected from their review screen.')
  }

  const changed = []
  const timestamp = now()
  for (const record of matches) {
    if (record.status === input.status) continue
    record.revisionHistory = [...(Array.isArray(record.revisionHistory) ? record.revisionHistory : []), {
      at: timestamp,
      by: activeSession.email || 'Workspace user',
      changes: [{ field: 'status', before: record.status ?? '', after: input.status }],
    }].slice(-20)
    record.status = input.status
    record.updated_at = timestamp
    changed.push(record)
  }
  if (!changed.length) return { collection, updatedCount: 0, records: [] }
  return withPersistenceBatch(() => {
    recordAudit(`feature.${collection}.bulk_status_updated`, `${collection} records updated in bulk`, {
      recordIds: changed.map((record) => record.id),
      status: input.status,
      updatedCount: changed.length,
    }, activeSession.email)
    return { collection, updatedCount: changed.length, records: structuredClone(changed) }
  })
}

function deleteFeatureRecord(payload = {}) {
  return withPersistenceBatch(() => {
  const input = featureDeleteSchema.parse(payload)
  requireRole(featureCollectionRoles[input.collection], `${input.collection} feature data deletion`)
  const rows = Array.isArray(state.featureRecords[input.collection]) ? state.featureRecords[input.collection] : []
  const index = rows.findIndex((item) => item?.id === input.recordId)
  if (index < 0) return { deleted: false }
  if (input.collection === 'projects' && rows[index]?.kind === 'project_status_request') {
    requireRole(['Owner'], 'project status request deletion')
    if (rows[index].status === 'Pending') throw new Error('Resolve the project status request before deleting it.')
  }
  rows.splice(index, 1)
  state.featureRecords[input.collection] = rows
  persist()
  recordAudit(`feature.${input.collection}.deleted`, `${input.collection} feature record deleted`, { recordId: input.recordId }, activeSession.email)
  return { deleted: true }
  })
}

function requireSession(action = 'workspace access') {
  if (!activeSession) throw new Error(`Sign in is required for ${action}.`)
  const demoAllowedActions = new Set(['billing', 'billing profile management', 'user license management', 'OverHead employee license viewing', 'OverHead employee license creation', 'OverHead employee license management', 'shared billing sync', 'Stripe billing sync', 'Stripe connection status', 'session lock'])
  const readOnlyAction = /(?:viewing|data access|reporting|\blist\b|search|preview|verification|inventory|validation|bootstrap)$/i.test(action)
  if (!isCylinderDeployment() && startupLicenseVerification.status !== 'active' && !demoAllowedActions.has(action) && !readOnlyAction) {
    throw new Error('Demo Mode is read-only until Billing supplies an active verified license. Obtain a license in Billing, then restart OverHead to retry verification.')
  }
  if (isCylinderDeployment() && activeSession.firebaseUid) {
    const access = activeSession.cylinderAccess
    if (!access?.allowed || Date.now() > Number(access.expiresAt || 0)) {
      throw new Error(access?.reason || `Cylinder central access must be refreshed before ${action}.`)
    }
  }
}

async function cylinderManagement(payload = {}) {
  requireSession('Cylinder management')
  if (!isCylinderDeployment() || !activeSession?.firebaseIdToken) throw new Error('Sign in to Cylinder with a shared Firebase account to manage your workspace.')
  const action = String(payload.action || 'bootstrap')
  const result = await cylinderApiRequest(action, { ...payload, action, currentDeviceId: state.cylinderDeviceId })
  if (action === 'bootstrap') return result
  return { ...result, management: await cylinderApiRequest('bootstrap', {}) }
}

function requireDeveloperHotfixCredentials(action) {
  requireRole(['Owner'], action)
  if (!activeSession?.firebaseIdToken) {
    throw new Error('Sign out and sign back in with your verified OverHead staff account before using developer hot-fix tools.')
  }
  const email = String(activeSession.email || '').trim().toLowerCase()
  requireOfficialOverheadTeamEmail(email)
  const currentTime = new Date()
  const credential = state.employeeLicenses.find((license) => {
    if (String(license.email || '').trim().toLowerCase() !== email) return false
    if (license.status !== 'Active' || !['Management', 'Administrator'].includes(license.access_level)) return false
    if (!license.expires_at) return true
    const expiresAt = new Date(`${license.expires_at}T23:59:59.999`)
    return !Number.isNaN(expiresAt.getTime()) && expiresAt >= currentTime
  })
  if (!credential) {
    recordAudit('developer.credentials_denied', 'Developer hot-fix access denied because an active staff credential was not found.', { email }, email)
    throw new Error('An active OverHead staff credential with Management or Administrator access is required before developer hot-fix tools can be used.')
  }
  return credential
}

function validateDeveloperWorkspace(workspacePath) {
  const resolvedPath = fs.realpathSync(workspacePath)
  const requiredPaths = ['package.json', 'electron-main.cjs', 'electron-backend.cjs', 'src']
  if (!requiredPaths.every((entry) => fs.existsSync(path.join(resolvedPath, entry)))) {
    throw new Error('Choose the OverHead source folder containing package.json, electron-main.cjs, electron-backend.cjs, and src.')
  }
  const relativeToData = path.relative(dataRoot, resolvedPath)
  if (!relativeToData.startsWith('..') && !path.isAbsolute(relativeToData)) {
    throw new Error('The local OverHead data folder cannot be opened in a code editor.')
  }
  return resolvedPath
}

function getDeveloperWorkspace() {
  requireDeveloperHotfixCredentials('developer editor access')
  const workspacePath = String(state.settings.developerWorkspacePath?.value || '')
  const preferredEditor = String(state.settings.developerPreferredEditor?.value || 'auto')
  if (!workspacePath) return { configured: false, workspacePath: '', preferredEditor }
  try {
    return { configured: true, workspacePath: validateDeveloperWorkspace(workspacePath), preferredEditor }
  } catch (error) {
    return { configured: false, workspacePath: '', preferredEditor, message: `Saved developer folder is unavailable: ${error.message}` }
  }
}

function setDeveloperWorkspace(payload) {
  requireDeveloperHotfixCredentials('developer editor configuration')
  const input = developerWorkspaceSchema.parse(payload || {})
  const workspacePath = validateDeveloperWorkspace(input.workspacePath)
  state.settings.developerWorkspacePath = { value: workspacePath, updated_at: now() }
  persist()
  recordAudit('developer.workspace_configured', 'Developer source workspace configured', { workspacePath }, activeSession.email)
  return getDeveloperWorkspace()
}

function setDeveloperEditor(payload) {
  requireDeveloperHotfixCredentials('developer editor configuration')
  const input = developerEditorSchema.parse(payload || {})
  state.settings.developerPreferredEditor = { value: input.preferredEditor, updated_at: now() }
  persist()
  recordAudit('developer.editor_preference_updated', 'Developer editor preference updated', { preferredEditor: input.preferredEditor }, activeSession.email)
  return getDeveloperWorkspace()
}

function recordDeveloperEditorLaunch(editor, workspacePath) {
  requireDeveloperHotfixCredentials('developer editor launch')
  const resolvedPath = validateDeveloperWorkspace(workspacePath)
  recordAudit('developer.editor_opened', 'Developer source workspace opened in code editor', { editor, workspacePath: resolvedPath }, activeSession.email)
  return { workspacePath: resolvedPath }
}

function getBootstrap() {
  requireSession('workspace bootstrap')
  return {
    dataRoot,
    health: getHealth(),
    customers: listCustomers(),
    appointments: listAppointments(),
    quotes: listQuotes(),
    invoices: listInvoices(),
    expenses: ['Owner', 'Bookkeeper'].includes(activeSession.role) ? listExpenses() : [],
    tasks: listTasks(),
    supportTickets: [...state.supportTickets].sort((a, b) => b.updated_at.localeCompare(a.updated_at)),
    documents: listDocuments(),
    legalDocuments: [...state.legalDocuments].sort((a, b) => a.title.localeCompare(b.title)),
    legalAcknowledgements: [...state.legalAcknowledgements],
    managerProfiles: [...state.managerProfiles],
    subscriptions: [...state.subscriptions],
    licenses: listLicenses(),
    employeeLicenses: activeSession.role === 'Owner' ? listEmployeeLicenses() : [],
    billingProfiles: listBillingProfiles(),
    entitlements: getEntitlementState(),
    officeChecklist: buildOfficeChecklist(),
    userProfiles: listUserProfiles(),
    approvalRequests: listApprovalRequests(),
    savedFormMemory: state.savedFormMemory,
    appToggles: state.appToggles,
    customerSync: state.customerSync,
    stripeConnector: getStripeConnectorStatus(),
    complianceSummary: getComplianceSummary(),
    dataRequests: listDataRequests(),
    workflowJobs: listWorkflowJobs(),
    guidedLaunchRuns: [...state.guidedLaunchRuns],
    fraudSignals: listFraudSignals(),
    stripeConnections: listStripeConnections(),
    stripeImports: listStripeImports(),
    squareConnections: listSquareConnections(),
    squareImports: listSquareImports(),
    microsoftConnections: listMicrosoftConnections(),
    paymentRecords: listPaymentRecords(),
    auditEvents: listAuditEvents(),
    settings: state.settings,
  }
}

const documentExtensions = new Set(['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.csv', '.txt', '.png', '.jpg', '.jpeg'])
const MAX_DOCUMENT_BYTES = 25 * 1024 * 1024

function listDocuments(customerId = '') {
  requireSession('document viewing')
  const records = customerId ? state.documents.filter((item) => item.customer_id === customerId) : state.documents
  return [...records].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
}

function attachCustomerDocument(payload = {}) {
  requireRole(['Owner', 'Front Desk', 'Support'], 'customer document upload')
  const customerId = String(payload.customerId || ''); const sourcePath = String(payload.sourcePath || '')
  const customer = state.customers.find((item) => item.id === customerId && !item.merged_into)
  if (!customer || !sourcePath || !fs.existsSync(sourcePath)) throw new Error('Choose an existing file and a saved customer record.')
  const source = path.resolve(sourcePath); const extension = path.extname(source).toLowerCase(); const details = fs.statSync(source)
  if (!documentExtensions.has(extension)) throw new Error('Use a PDF, Office document, spreadsheet, image, text, or CSV file.')
  if (!details.isFile() || details.size > MAX_DOCUMENT_BYTES) throw new Error('Documents must be files smaller than 25 MB.')
  const documentId = createId('document'); const outputDir = path.join(dataRoot, 'documents', customerId); fs.mkdirSync(outputDir, { recursive: true })
  const safeName = path.basename(source, extension).replace(/[^a-z0-9_-]/gi, '_').slice(0, 80) || 'document'
  const storedPath = path.join(outputDir, `${documentId}-${safeName}${extension}`)
  fs.copyFileSync(source, storedPath)
  const document = { id: documentId, customer_id: customerId, label: String(payload.label || path.basename(source)).trim().slice(0, 120), file_name: path.basename(source), stored_path: storedPath, extension, byte_size: details.size, checksum: crypto.createHash('sha256').update(fs.readFileSync(storedPath)).digest('hex'), uploaded_by: activeSession.email, created_at: now(), updated_at: now() }
  state.documents.unshift(document); persist(); recordAudit('document.attached', 'Customer document attached', { id: document.id, customerId, fileName: document.file_name, byteSize: document.byte_size }); return document
}

function getStoredDocumentPath(documentId = '') {
  return getSecureStoredDocument(documentId, 'customer document opening').filePath
}

function getSecureStoredDocument(documentId, action) {
  requireRole(['Owner', 'Front Desk', 'Support'], action)
  const document = state.documents.find((item) => item.id === String(documentId || ''))
  if (!document) throw new Error('That document is no longer available on this device.')
  const documentRoot = path.resolve(path.join(dataRoot, 'documents'))
  const storedPath = path.resolve(String(document.stored_path || ''))
  if (!storedPath.startsWith(`${documentRoot}${path.sep}`)) throw new Error('The stored document path is outside the secure document folder.')
  let realRoot, filePath
  try { realRoot = fs.realpathSync(documentRoot); filePath = fs.realpathSync(storedPath) } catch { throw new Error('That document is no longer available on this device.') }
  if (!filePath.startsWith(`${realRoot}${path.sep}`)) throw new Error('The stored document path is outside the secure document folder.')
  const details = fs.statSync(filePath)
  if (!details.isFile() || details.size > MAX_DOCUMENT_BYTES) throw new Error('The stored document is not a supported file.')
  return { document, filePath, details }
}

async function exportDocumentBundle(payload = {}) {
  requireRole(['Owner', 'Front Desk', 'Support'], 'bulk customer document export')
  const input = z.object({ documentIds: z.array(z.string().trim().min(1).max(160)).min(1).max(100), destinationPath: z.string().trim().min(1).max(1000) }).parse(payload)
  const documentIds = [...new Set(input.documentIds)]
  if (documentIds.length !== input.documentIds.length) throw new Error('The selection contains duplicate document IDs.')
  const selected = documentIds.map((id) => getSecureStoredDocument(id, 'bulk customer document export'))
  const totalBytes = selected.reduce((sum, item) => sum + item.details.size, 0)
  if (totalBytes > 250 * 1024 * 1024) throw new Error('A document bundle cannot exceed 250 MB.')
  const destinationPath = path.resolve(input.destinationPath)
  if (path.extname(destinationPath).toLowerCase() !== '.zip') throw new Error('Choose a ZIP file destination for the document bundle.')
  const documentRoot = path.resolve(path.join(dataRoot, 'documents'))
  if (destinationPath.startsWith(`${documentRoot}${path.sep}`)) throw new Error('Save the ZIP outside the protected document vault.')
  const zip = new AdmZip()
  selected.forEach(({ document, filePath }) => {
    const extension = path.extname(filePath).toLowerCase()
    const safeName = path.basename(document.file_name || filePath, extension).replace(/[^a-z0-9_-]/gi, '_').slice(0, 80) || 'document'
    zip.addLocalFile(filePath, 'documents', `${document.id}-${safeName}${extension}`)
  })
  await zip.writeZipPromise(destinationPath, { overwrite: true })
  recordAudit('documents.bundle_exported', 'Secure local document bundle exported', { documentCount: selected.length, totalBytes })
  return { fileName: path.basename(destinationPath), documentCount: selected.length, totalBytes }
}

async function annotateStoredPdf(payload = {}) {
  requireRole(['Owner', 'Front Desk', 'Support'], 'PDF annotation')
  const input = z.object({ documentId: z.string().trim().min(1).max(160), page: z.number().int().min(1).max(10000), annotation: z.string().trim().min(1).max(1200) }).parse(payload)
  const { document, filePath, details } = getSecureStoredDocument(input.documentId, 'PDF annotation')
  if (path.extname(filePath).toLowerCase() !== '.pdf') throw new Error('Choose a PDF attachment for annotation.')
  let pdf
  try { pdf = await PDFDocument.load(fs.readFileSync(filePath), { updateMetadata: false }) } catch { throw new Error('The selected PDF could not be opened or is password-protected.') }
  const pages = pdf.getPages()
  if (input.page > pages.length) throw new Error(`Choose a page from 1 to ${pages.length}.`)
  const page = pages[input.page - 1]
  const [width, height] = page.getSize()
  if (width < 120 || height < 80) throw new Error('The selected page is too small to annotate.')
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold)
  const normalizedText = input.annotation.replace(/[^\x20-\x7E]/g, '?').replace(/\s+/g, ' ').trim()
  const maxChars = Math.max(20, Math.floor((width - 56) / 6))
  const lines = []
  for (let offset = 0; offset < normalizedText.length; offset += maxChars) lines.push(normalizedText.slice(offset, offset + maxChars))
  const lineHeight = 13
  const boxHeight = Math.min(height - 32, lines.length * lineHeight + 30)
  const stampLines = lines.slice(0, Math.max(1, Math.floor((boxHeight - 24) / lineHeight)))
  const x = 16, y = height - boxHeight - 16
  page.drawRectangle({ x, y, width: Math.max(1, width - 32), height: boxHeight, color: rgb(1, 0.96, 0.78), opacity: 0.92, borderColor: rgb(0.65, 0.3, 0.05), borderWidth: 1 })
  page.drawText(`OverHead annotation ? ${now().slice(0, 10)} ? page ${input.page}`, { x: x + 10, y: y + boxHeight - 17, size: 9, font: bold, color: rgb(0.38, 0.16, 0.02) })
  stampLines.forEach((line, index) => page.drawText(line, { x: x + 10, y: y + boxHeight - 34 - index * lineHeight, size: 9, font, color: rgb(0.18, 0.12, 0.05) }))
  const outputDir = path.dirname(filePath)
  const outputId = createId('document')
  const baseName = path.basename(document.file_name || filePath, '.pdf').replace(/[^a-z0-9_-]/gi, '_').slice(0, 72) || 'document'
  const outputPath = path.join(outputDir, `${outputId}-${baseName}-annotated.pdf`)
  const pdfBytes = await pdf.save()
  if (pdfBytes.byteLength > MAX_DOCUMENT_BYTES) throw new Error('The annotated copy exceeds the 25 MB attachment limit.')
  fs.writeFileSync(outputPath, pdfBytes, { flag: 'wx' })
  const outputDetails = fs.statSync(outputPath)
  const annotated = { id: outputId, customer_id: document.customer_id, label: `${String(document.label || document.file_name).slice(0, 96)} (annotated copy)`, file_name: path.basename(outputPath), stored_path: outputPath, extension: '.pdf', byte_size: outputDetails.size, checksum: crypto.createHash('sha256').update(fs.readFileSync(outputPath)).digest('hex'), uploaded_by: activeSession.email, created_at: now(), updated_at: now(), source_document_id: document.id, annotation_page: input.page }
  state.documents.unshift(annotated)
  persist()
  recordAudit('documents.pdf_annotated', 'PDF annotation copy created', { sourceDocumentId: document.id, documentId: outputId, page: input.page, annotationLength: normalizedText.length, sourceBytes: details.size })
  return { documentId: outputId, fileName: annotated.file_name, pageCount: pages.length, page: input.page }
}

function decodeXmlText(value) {
  return String(value || '').replace(/<[^>]*>/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ')
}

function extractSearchableDocumentText(filePath) {
  const extension = path.extname(filePath).toLowerCase()
  if (extension === '.txt' || extension === '.csv') return fs.readFileSync(filePath, 'utf8').split(String.fromCharCode(0)).join('')
  if (extension === '.docx') {
    const archive = new AdmZip(filePath)
    const entry = archive.getEntry('word/document.xml')
    if (!entry) throw new Error('The DOCX document body is missing.')
    if (Number(entry.header?.size || 0) > 16 * 1024 * 1024) throw new Error('The DOCX document body exceeds the content-search limit.')
    return decodeXmlText(entry.getData().toString('utf8'))
  }
  return null
}

function searchStoredDocumentContents(payload = {}) {
  requireRole(['Owner', 'Front Desk', 'Support'], 'document content search')
  const input = z.object({ query: z.string().trim().min(2).max(100) }).parse(payload)
  const needle = input.query.toLocaleLowerCase()
  const results = []
  let scanned = 0, skipped = 0, totalBytes = 0
  for (const document of state.documents) {
    if (scanned + skipped >= 200 || results.length >= 100 || totalBytes >= 50 * 1024 * 1024) break
    if (!['.txt', '.csv', '.docx'].includes(path.extname(String(document.stored_path || '')).toLowerCase())) { skipped += 1; continue }
    let stored
    try { stored = getSecureStoredDocument(document.id, 'document content search') } catch { skipped += 1; continue }
    if (stored.details.size > 4 * 1024 * 1024 || totalBytes + stored.details.size > 50 * 1024 * 1024) { skipped += 1; continue }
    totalBytes += stored.details.size
    let text
    try { text = extractSearchableDocumentText(stored.filePath) } catch { skipped += 1; continue }
    scanned += 1
    const lower = String(text || '').toLocaleLowerCase()
    let position = lower.indexOf(needle), matchCount = 0
    if (position < 0) continue
    const snippet = String(text).slice(Math.max(0, position - 80), Math.min(String(text).length, position + input.query.length + 120)).replace(/\s+/g, ' ').trim()
    while (position >= 0 && matchCount < 100) { matchCount += 1; position = lower.indexOf(needle, position + needle.length) }
    results.push({ documentId: document.id, fileName: document.file_name || path.basename(stored.filePath), label: document.label, customerId: document.customer_id, matchCount, snippet })
  }
  recordAudit('documents.content_searched', 'Stored text documents searched locally', { resultCount: results.length, scannedCount: scanned, skippedCount: skipped, queryLength: input.query.length })
  return { results, scannedCount: scanned, skippedCount: skipped, supportedTypes: ['.txt', '.csv', '.docx'], limited: scanned + skipped >= 200 || totalBytes >= 50 * 1024 * 1024 }
}

function listAppointments() { requireSession('appointment viewing'); return [...state.appointments].sort((a, b) => String(a.scheduled_for).localeCompare(String(b.scheduled_for))) }
function listQuotes() { requireSession('quote viewing'); return [...state.quotes].sort((a, b) => b.updated_at.localeCompare(a.updated_at)) }
function listInvoices() { requireSession('invoice viewing'); return [...state.invoices].sort((a, b) => b.updated_at.localeCompare(a.updated_at)) }
const expenseCategories = ['Advertising', 'Insurance', 'Meals', 'Office supplies', 'Payroll', 'Rent', 'Software', 'Travel', 'Utilities', 'Other']
function listExpenses() { requireRole(['Owner', 'Bookkeeper'], 'expense viewing'); return [...state.expenses].sort((a, b) => b.expense_date.localeCompare(a.expense_date) || b.created_at.localeCompare(a.created_at)) }
function createExpense(payload = {}) {
  requireRole(['Owner', 'Bookkeeper'], 'expense creation')
  const title = String(payload.title || '').trim(); const vendor = String(payload.vendor || '').trim(); const category = String(payload.category || 'Other'); const amount = Number(payload.amount); const expenseDate = String(payload.expenseDate || '').trim()
  if (!title || !vendor || !Number.isFinite(amount) || amount <= 0 || amount > 10000000) throw new Error('Add a description, vendor, and valid amount greater than zero.')
  if (!expenseCategories.includes(category)) throw new Error('Choose a valid expense category.')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expenseDate) || Number.isNaN(Date.parse(`${expenseDate}T00:00:00Z`))) throw new Error('Choose a valid expense date.')
  const expense = { id: createId('expense'), title, vendor, category, amount: Math.round(amount * 100) / 100, expense_date: expenseDate, status: 'Pending', notes: String(payload.notes || '').trim().slice(0, 1000), created_by: activeSession.email, created_at: now(), updated_at: now() }
  state.expenses.unshift(expense); persist(); recordAudit('expense.created', 'Expense submitted for approval', { id: expense.id, category, amount: expense.amount }); return listExpenses()
}
function updateExpenseStatus(payload = {}) {
  requireRole(['Owner', 'Bookkeeper'], 'expense approval')
  const expense = state.expenses.find((item) => item.id === String(payload.expenseId || '')); const status = String(payload.status || '')
  if (!expense) throw new Error('That expense no longer exists.')
  if (!['Pending', 'Approved', 'Rejected', 'Paid'].includes(status)) throw new Error('Choose a valid expense status.')
  if (status === 'Paid' && expense.status !== 'Approved') throw new Error('Approve the expense before marking it paid.')
  if (expense.status === 'Rejected' && status !== 'Pending') throw new Error('Rejected expenses must be resubmitted before approval.')
  expense.status = status; expense.updated_at = now(); persist(); recordAudit('expense.status_updated', 'Expense status updated', { id: expense.id, status }); return listExpenses()
}
function setExpenseBudget(payload = {}) {
  requireRole(['Owner', 'Bookkeeper'], 'expense budget update')
  const month = String(payload.month || ''); const category = String(payload.category || ''); const amount = Number(payload.amount)
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || !expenseCategories.includes(category) || !Number.isFinite(amount) || amount < 0 || amount > 10000000) throw new Error('Choose a month, category, and valid budget amount.')
  let budget = state.expenseBudgets.find((item) => item.month === month && item.category === category)
  if (!budget) { budget = { id: createId('budget'), month, category }; state.expenseBudgets.push(budget) }
  budget.amount = Math.round(amount * 100) / 100; budget.updated_at = now(); persist(); recordAudit('expense.budget_updated', 'Monthly expense budget updated', { month, category, amount: budget.amount }); return getExpenseSummary(month)
}
function getExpenseSummary(month = new Date().toISOString().slice(0, 7)) {
  requireRole(['Owner', 'Bookkeeper'], 'expense reporting')
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(month))) throw new Error('Choose a valid reporting month.')
  const categories = expenseCategories.map((category) => {
    const actual = state.expenses.filter((item) => item.expense_date.startsWith(month) && item.category === category && item.status !== 'Rejected').reduce((sum, item) => sum + Number(item.amount || 0), 0)
    const budget = Number(state.expenseBudgets.find((item) => item.month === month && item.category === category)?.amount || 0)
    return { category, budget, actual: Math.round(actual * 100) / 100, variance: Math.round((budget - actual) * 100) / 100 }
  }).filter((item) => item.budget || item.actual)
  return { month, budget: Math.round(categories.reduce((sum, item) => sum + item.budget, 0) * 100) / 100, actual: Math.round(categories.reduce((sum, item) => sum + item.actual, 0) * 100) / 100, categories }
}
function createAppointment(payload = {}) {
  requireRole(['Owner', 'Front Desk', 'Support'], 'appointment creation')
  const title = String(payload.title || '').trim(); const scheduledFor = String(payload.scheduledFor || '').trim()
  if (!title || !scheduledFor) throw new Error('Add an appointment title and scheduled date/time.')
  const customerId = String(payload.customerId || '')
  if (customerId && !state.customers.some((customer) => customer.id === customerId && !customer.merged_into)) throw new Error('Choose an active customer from this workspace.')
  const appointment = { id: createId('appointment'), title, customer_id: customerId, scheduled_for: scheduledFor, status: 'Scheduled', notes: String(payload.notes || '').trim(), created_at: now(), updated_at: now() }
  state.appointments.unshift(appointment); state.adminTasks.unshift({ id: createId('task'), title: `Appointment: ${title}`, area: 'Scheduling', status: 'Open', due_at: scheduledFor, created_at: now(), updated_at: now() }); persist(); recordAudit('appointment.created', 'Appointment scheduled', { id: appointment.id, title }); return listAppointments()
}
function createQuote(payload = {}) {
  requireRole(['Owner', 'Front Desk'], 'quote creation')
  const title = String(payload.title || '').trim(); const amount = Number(payload.amount || 0)
  if (!title || amount <= 0) throw new Error('Add a quote title and amount greater than zero.')
  const customerId = String(payload.customerId || '')
  if (customerId && !state.customers.some((customer) => customer.id === customerId && !customer.merged_into)) throw new Error('Choose an active customer from this workspace.')
  const quote = { id: createId('quote'), title, customer_id: customerId, amount, status: 'Draft', notes: String(payload.notes || '').trim(), created_at: now(), updated_at: now() }
  state.quotes.unshift(quote); persist(); recordAudit('quote.created', 'Quote created', { id: quote.id, title, amount }); return listQuotes()
}
function createInvoice(payload = {}) {
  requireRole(['Owner', 'Front Desk', 'Bookkeeper'], 'invoice creation')
  const title = String(payload.title || '').trim(); const amount = Number(payload.amount || 0)
  if (!title || amount <= 0) throw new Error('Add an invoice title and amount greater than zero.')
  const customerId = String(payload.customerId || '')
  if (customerId && !state.customers.some((customer) => customer.id === customerId && !customer.merged_into)) throw new Error('Choose an active customer from this workspace.')
  const invoice = { id: createId('invoice'), title, customer_id: customerId, amount, status: 'Open', due_date: String(payload.dueDate || ''), created_at: now(), updated_at: now() }
  state.invoices.unshift(invoice); persist(); recordAudit('invoice.created', 'Invoice created', { id: invoice.id, title, amount }); return listInvoices()
}
function updateOperationalStatus(payload = {}) {
  const type = String(payload.type || ''); const id = String(payload.id || ''); const status = String(payload.status || '')
  const definitions = { appointment: { rows: state.appointments, statuses: ['Scheduled', 'Confirmed', 'Complete', 'Canceled'], roles: ['Owner', 'Front Desk', 'Support'] }, quote: { rows: state.quotes, statuses: ['Draft', 'Sent', 'Accepted', 'Declined'], roles: ['Owner', 'Front Desk'] }, invoice: { rows: state.invoices, statuses: ['Open', 'Sent', 'Paid', 'Void'], roles: ['Owner', 'Front Desk', 'Bookkeeper'] } }
  const definition = definitions[type]; if (!definition || !id || !definition.statuses.includes(status)) throw new Error('Choose a valid operational record and status.')
  requireRole(definition.roles, `${type} status update`)
  const record = definition.rows.find((item) => item.id === id); if (!record) throw new Error('That operational record no longer exists.')
  record.status = status; record.updated_at = now(); persist(); recordAudit(`${type}.status_updated`, `${type} status updated`, { id, status }); return type === 'appointment' ? listAppointments() : type === 'quote' ? listQuotes() : listInvoices()
}
function assignOperationalCustomer(payload = {}) {
  const type = String(payload.type || ''); const id = String(payload.id || ''); const customerId = String(payload.customerId || '')
  const definitions = { appointment: { rows: state.appointments, roles: ['Owner', 'Front Desk', 'Support'] }, quote: { rows: state.quotes, roles: ['Owner', 'Front Desk'] }, invoice: { rows: state.invoices, roles: ['Owner', 'Front Desk', 'Bookkeeper'] } }
  const definition = definitions[type]; if (!definition || !id) throw new Error('Choose a valid operational record.')
  requireRole(definition.roles, `${type} customer assignment`)
  const record = definition.rows.find((item) => item.id === id); if (!record) throw new Error('That operational record no longer exists.')
  if (customerId && !state.customers.some((item) => item.id === customerId && !item.merged_into)) throw new Error('Choose an active customer from this workspace.')
  record.customer_id = customerId; record.updated_at = now(); persist(); recordAudit(`${type}.customer_assigned`, `${type} customer assigned`, { id, customerId: customerId || null })
  return type === 'appointment' ? listAppointments() : type === 'quote' ? listQuotes() : listInvoices()
}

function listUserProfiles() {
  requireSession('user profile viewing')
  return state.userProfiles.map((user) => ({
    id: user.id,
    owner_name: user.owner_name,
    business_name: user.business_name,
    email: user.email,
    role: user.role,
    shared_role: user.shared_role || '',
    workspace_id: user.workspace_id || '',
    shared_sync_status: user.shared_sync_status || (user.firebase_uid ? 'Pending shared sign-in' : 'Local only'),
    shared_synced_at: user.shared_synced_at || '',
    manager_email: user.manager_email || user.email,
    license_number: user.license_number || state.licenses.find((license) => license.user_profile_id === user.id)?.license_number || '',
    subscription_number: user.subscription_number || state.licenses.find((license) => license.user_profile_id === user.id)?.subscription_number || '',
    status: user.status || 'Active',
    email_verified: user.email_verified !== false,
    email_verified_at: user.email_verified_at || '',
    recovery_hint: user.recovery_hint,
    last_sign_in: user.last_sign_in,
    created_at: user.created_at,
    updated_at: user.updated_at,
    profile_completion: profileCompletionFor(user),
  }))
}

function profileCompletionFor(user) {
  const checks = [
    Boolean(user.owner_name),
    Boolean(user.business_name),
    Boolean(user.email),
    user.email_verified !== false,
    Boolean(user.recovery_hint || user.recovery_phrase),
  ]
  const complete = checks.filter(Boolean).length
  return {
    complete,
    total: checks.length,
    percent: Math.round((complete / checks.length) * 100),
    next_step: !user.owner_name || !user.business_name ? 'Complete the identity and business fields.'
      : user.email_verified === false ? 'Verify the profile email.'
        : !(user.recovery_hint || user.recovery_phrase) ? 'Add a recovery phrase.' : 'Profile is ready.',
  }
}

function listLicenses() {
  requireSession('license viewing')
  const licenses = activeSession.role === 'Owner'
    ? state.licenses
    : state.licenses.filter((license) => license.email === activeSession.email)
  return [...licenses].sort((a, b) => b.updated_at.localeCompare(a.updated_at))
}

function refreshUserLicense(payload = {}) {
  requireRole(['Owner'], 'user license management')
  const email = z.string().trim().email().parse(payload.email)
  const user = state.userProfiles.find((item) => item.email === email)
  if (!user) throw new Error('User profile not found.')
  const license = ensureUserLicense(user)
  license.renewed_at = now()
  license.updated_at = now()
  persist()
  recordAudit('license.user_refreshed', 'User license refreshed', { email, licenseNumber: license.license_number }, activeSession.email)
  return listLicenses()
}

function listEmployeeLicenses() {
  requireRole(['Owner'], 'OverHead employee license viewing')
  return [...state.employeeLicenses].sort((a, b) => b.updated_at.localeCompare(a.updated_at))
}

function createEmployeeLicense(payload = {}) {
  requireRole(['Owner'], 'OverHead employee license creation')
  const input = employeeLicenseSchema.parse(payload)
  const email = input.email.toLowerCase()
  requireOfficialOverheadTeamEmail(email)
  if (state.employeeLicenses.find((item) => item.email === email)) throw new Error('That employee already has an OverHead employee license.')
  const createdAt = now()
  const license = {
    id: createId('employee-license'),
    employee_number: numberedRecord('EMP'),
    employee_license_number: numberedRecord('TEAM'),
    employee_name: input.employeeName,
    email,
    job_title: input.jobTitle,
    access_level: input.accessLevel,
    status: 'Active',
    authorized_by: activeSession?.email || '',
    authorized_role: activeSession?.role || 'Owner',
    authorization_recorded_at: createdAt,
    issued_at: createdAt,
    expires_at: input.expiresAt,
    updated_at: createdAt,
  }
  state.employeeLicenses.unshift(license)
  persist()
  recordAudit('license.employee_created', 'OverHead employee license issued by authorized administrator', { email, employeeNumber: license.employee_number, licenseNumber: license.employee_license_number, authorizedBy: license.authorized_by, authorizedRole: license.authorized_role }, activeSession.email)
  return listEmployeeLicenses()
}

function updateEmployeeLicense(payload = {}) {
  requireRole(['Owner'], 'OverHead employee license management')
  const input = employeeLicenseUpdateSchema.parse(payload)
  const license = state.employeeLicenses.find((item) => item.id === input.employeeLicenseId)
  if (!license) throw new Error('Employee license not found.')
  license.status = input.status
  license.access_level = input.accessLevel || license.access_level
  license.expires_at = input.expiresAt
  license.updated_at = now()
  persist()
  recordAudit('license.employee_updated', 'OverHead employee license updated', { email: license.email, status: license.status, accessLevel: license.access_level }, activeSession.email)
  return listEmployeeLicenses()
}

function createApprovalRequest(payload = {}) {
  requireRole(['Front Desk', 'Bookkeeper', 'Support', 'Owner'], 'approval request creation')
  const input = approvalRequestSchema.parse(payload)
  const policyRecord = (state.featureRecords?.security || []).find((item) => item?.id === 'approval-routing-policy')
  const configured = (Array.isArray(policyRecord?.rules) ? policyRecord.rules : []).find((item) => item?.action_type === input.actionType)
  const threshold = Number(configured?.threshold)
  const selectedRole = ['Owner', 'Front Desk', 'Bookkeeper', 'Support'].includes(configured?.approver_role) ? configured.approver_role : 'Owner'
  const approverRole = configured && Number.isFinite(threshold) && input.amount !== undefined && input.amount <= threshold ? selectedRole : 'Owner'
  const eligibleApprovers = state.userProfiles.filter((user) => user.status === 'Active' && user.role === approverRole && user.email !== activeSession.email)
  if (approverRole !== 'Owner' && !eligibleApprovers.length) throw new Error(`No active ${approverRole} reviewer other than the requester is available. Update the approval route or staff accounts.`)
  const assignedApprover = (approverRole === 'Owner' ? state.userProfiles.find((user) => user.status === 'Active' && user.role === 'Owner') : eligibleApprovers[0])
  const createdAt = now()
  const request = {
    id: createId('approval'),
    action_type: input.actionType,
    title: input.title,
    details: input.details,
    customer_id: input.customerId,
    requested_by: activeSession.email,
    manager_email: managerForActiveSession(),
    amount: input.amount,
    approver_role: approverRole,
    approver_email: assignedApprover?.email || '',
    status: 'Pending',
    decision_notes: '',
    decided_by: '',
    decided_at: '',
    created_at: createdAt,
    updated_at: createdAt,
  }
  state.approvalRequests.unshift(request)
  persist()
  recordAudit('approval.requested', 'Management approval requested', request, activeSession.email)
  return listApprovalRequests()
}

function decideApprovalRequest(payload = {}) {
  const input = approvalDecisionSchema.parse(payload)
  const request = state.approvalRequests.find((item) => item.id === input.approvalId)
  if (!request) throw new Error('Approval request not found.')
  requireRole(['Owner', request.approver_role || 'Owner'], 'management approval')
  if (request.status !== 'Pending') throw new Error('This approval request has already been decided.')
  if (activeSession.role !== 'Owner' && (request.approver_email !== activeSession.email || request.approver_role !== activeSession.role || request.requested_by === activeSession.email)) throw new Error('Only the assigned reviewer can decide this request, and requesters cannot approve their own requests.')
  request.status = input.decision
  request.decision_notes = input.notes
  request.decided_by = activeSession.email
  request.decided_at = now()
  request.updated_at = now()
  persist()
  recordAudit('approval.decided', 'Management approval decided', { id: request.id, decision: input.decision, approverRole: activeSession.role }, activeSession.email)
  return listApprovalRequests()
}

function listApprovalRequests() {
  requireSession('approval request viewing')
  if (activeSession.role === 'Owner') {
    return [...state.approvalRequests].sort((a, b) => b.updated_at.localeCompare(a.updated_at))
  }
  return state.approvalRequests
    .filter((item) => item.requested_by === activeSession.email || item.approver_email === activeSession.email)
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
}

function managerForActiveSession() {
  const user = state.userProfiles.find((item) => item.email === activeSession.email)
  return user?.manager_email || activeSession.email
}

async function updateUserProfile(payload) {
  if (isCylinderDeployment()) throw new Error('Cylinder employee access must be changed in Cylinder Management.')
  requireRole(['Owner'], 'user profile management')
  requireFeature('roles')
  const input = userProfileUpdateSchema.parse(payload || {})
  const user = state.userProfiles.find((item) => item.email === input.email)
  if (!user) throw new Error('User profile not found.')
  if (input.status !== user.status && (user.shared_seat_reserved || user.firebase_uid) && (!activeSession?.firebaseIdToken || !activeSession?.firebaseUid)) {
    throw new Error('Connect and sign in with your shared OverHead account before changing this billed seat.')
  }
  const activeUser = state.userProfiles.find((item) => item.email === activeSession.email)
  if (user.email === activeSession.email && input.status !== 'Active') throw new Error('You cannot suspend the account currently managing OverHead.')
  if (user.email === activeSession.email && input.role !== 'Owner') throw new Error('You cannot remove your own owner access while signed in.')
  const activeOwners = state.userProfiles.filter((item) => item.role === 'Owner' && item.status === 'Active')
  if (user.role === 'Owner' && user.status === 'Active' && (input.role !== 'Owner' || input.status !== 'Active') && activeOwners.length <= 1) {
    throw new Error('Keep at least one active Owner profile before changing this account.')
  }
  const sharedRole = input.role === 'Owner' ? 'Administrator' : input.role === 'Front Desk' ? 'Manager' : 'Staff'
  let sharedSync = 'Local only'
  // Shared Firebase identities are updated in place by the trusted endpoint;
  // that recalculates their existing seat and never creates a duplicate one.
  // Legacy local-only staff rows use the separate local-seat ledger.
  let sharedSeatUpdated = false
  if (input.status !== user.status && activeSession?.firebaseIdToken && activeSession?.firebaseUid) {
    const result = await billingApiRequest('update_local_seat', {
      email: user.email,
      status: input.status === 'Active' ? 'active' : 'suspended',
      ...(user.firebase_uid ? { uid: user.firebase_uid, role: sharedRole, ownerName: input.ownerName || user.owner_name, businessName: input.businessName || user.business_name } : {}),
      requestId: crypto.randomUUID(),
    })
    sharedSeatUpdated = Boolean(user.firebase_uid && result.updated)
  }
  if (user.firebase_uid && activeSession.firebaseIdToken && !sharedSeatUpdated) {
    await updateFirestoreDocument(`profiles/${user.firebase_uid}`, {
      owner_name: input.ownerName || user.owner_name,
      business_name: input.businessName || user.business_name,
      role: sharedRole,
      status: input.status,
      updated_at: now(),
    }, activeSession.firebaseIdToken)
    sharedSync = 'Synchronized'
  } else if (user.firebase_uid) {
    sharedSync = 'Pending shared sign-in'
  }
  user.owner_name = input.ownerName || user.owner_name
  user.business_name = input.businessName || user.business_name
  user.role = input.role
  user.status = input.status
  user.shared_role = sharedRole
  user.shared_sync_status = sharedSync
  user.shared_synced_at = sharedSync === 'Synchronized' ? now() : user.shared_synced_at || ''
  user.updated_at = now()
  ensureUserLicense(user)
  persist()
  recordAudit('user.updated', 'User profile updated', { email: input.email, role: input.role, status: input.status, sharedSync, updatedBy: activeUser?.email || activeSession.email })
  return listUserProfiles()
}

function updateToggle(payload = {}) {
  requireRole(['Owner'], 'settings toggle changes')
  const key = String(payload.key || '')
  if (!Object.prototype.hasOwnProperty.call(state.appToggles, key)) throw new Error('Unknown toggle.')
  state.appToggles[key] = Boolean(payload.value)
  persist()
  recordAudit('toggle.updated', 'Application toggle updated', { key, value: state.appToggles[key] })
  return state.appToggles
}

function resetPassword(payload) {
  const input = passwordResetSchema.parse(payload || {})
  const user = state.userProfiles.find((item) => item.email === input.email)
  if (!user) throw new Error('User profile not found.')
  if (!user.recovery_phrase_hash || !bcrypt.compareSync(input.recoveryPhrase, user.recovery_phrase_hash)) {
    recordFraudSignal('password_recovery_failed', 'High', { email: input.email }, input.email)
    throw new Error('Recovery phrase did not match.')
  }
  user.password_hash = bcrypt.hashSync(input.newPassword, 10)
  user.updated_at = now()
  persist()
  recordAudit('auth.password_reset', 'Desktop password reset by recovery phrase', { email: input.email }, input.email)
  return { reset: true }
}

function updateLocalEmailReferences(user, oldEmail, newEmail) {
  const replaceOwnedEmail = (record, key) => {
    if (record?.[key] === oldEmail) record[key] = newEmail
  }
  for (const profile of state.userProfiles) if (profile.id !== user.id) replaceOwnedEmail(profile, 'manager_email')
  for (const manager of state.managerProfiles) replaceOwnedEmail(manager, 'email')
  for (const subscription of state.subscriptions) replaceOwnedEmail(subscription, 'manager_email')
  for (const billing of state.billingProfiles) replaceOwnedEmail(billing, 'manager_email')
  for (const license of state.licenses) replaceOwnedEmail(license, 'email')
  if (state.rememberedSignIn?.email === oldEmail) state.rememberedSignIn.email = newEmail
  if (state.savedFormMemory?.profile?.email === oldEmail) state.savedFormMemory.profile.email = newEmail
}

async function changeSignInCredentials(payload = {}) {
  requireSession('sign-in credential changes')
  const input = signInCredentialsSchema.parse(payload)
  const user = state.userProfiles.find((item) => item.firebase_uid && item.firebase_uid === activeSession.firebaseUid)
    || state.userProfiles.find((item) => item.email?.toLowerCase() === activeSession.email?.toLowerCase())
  if (!user || user.status === 'Suspended') throw new Error('The active OverHead account could not be changed.')

  const oldEmail = String(user.email || '').toLowerCase()
  const newEmail = input.newEmail.toLowerCase()
  if (state.userProfiles.some((item) => item.id !== user.id && item.email?.toLowerCase() === newEmail)) {
    throw new Error('That email is already attached to another account on this device.')
  }

  if (user.firebase_uid) {
    const authenticated = await firebaseRequest(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${firebaseConfig.apiKey}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: oldEmail, password: input.currentPassword, returnSecureToken: true }),
    })
    if (authenticated.localId !== user.firebase_uid) throw new Error('The password did not authenticate the active OverHead account.')
    const updated = await firebaseRequest(`https://identitytoolkit.googleapis.com/v1/accounts:update?key=${firebaseConfig.apiKey}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: authenticated.idToken, email: newEmail, password: input.newPassword, returnSecureToken: true }),
    })
    const emailChanged = newEmail !== oldEmail
    if (emailChanged) {
      await updateFirestoreDocument(`profiles/${user.firebase_uid}`, { email: newEmail, email_verified: false, updated_at: now() }, updated.idToken)
    }
    activeSession.firebaseIdToken = updated.idToken
    activeSession.firebaseRefreshToken = updated.refreshToken
    activeSession.firebaseUid = updated.localId
    user.password_hash = ''
    if (emailChanged) {
      user.email = newEmail
      user.manager_email = user.manager_email === oldEmail ? newEmail : user.manager_email
      user.email_verified = false
      user.email_verified_at = ''
      updateLocalEmailReferences(user, oldEmail, newEmail)
    }
    activeSession.email = newEmail
    state.rememberedSignIn = {
      ownerName: user.owner_name,
      businessName: user.business_name,
      email: newEmail,
      role: user.shared_role || user.role,
      lastSuccessfulSignIn: now(),
    }
    state.savedFormMemory.profile = { ...state.rememberedSignIn }
    user.last_sign_in = now()
    user.updated_at = now()
    persist()
    const verificationSent = emailChanged ? await firebaseRequest(`https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=${firebaseConfig.apiKey}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestType: 'VERIFY_EMAIL', idToken: updated.idToken }),
    }).then(() => true).catch(() => false) : false
    recordAudit('auth.credentials_changed', 'Shared account sign-in credentials changed', { emailChanged, email: newEmail }, newEmail)
    return { email: newEmail, emailChanged, verificationRequired: emailChanged, verificationSent, verificationMethod: emailChanged ? 'link' : '' }
  }

  if (!user.password_hash || !bcrypt.compareSync(input.currentPassword, user.password_hash)) {
    recordAudit('auth.credentials_change_failed', 'Local sign-in credential change failed reauthentication', { email: oldEmail }, oldEmail)
    throw new Error('The current password did not match this OverHead account.')
  }
  const emailChanged = newEmail !== oldEmail
  user.password_hash = bcrypt.hashSync(input.newPassword, 10)
  if (emailChanged) {
    user.email = newEmail
    user.manager_email = user.manager_email === oldEmail ? newEmail : user.manager_email
    user.email_verified = false
    user.email_verified_at = ''
    updateLocalEmailReferences(user, oldEmail, newEmail)
  }
  activeSession.email = newEmail
  state.rememberedSignIn = {
    ownerName: user.owner_name,
    businessName: user.business_name,
    email: newEmail,
    role: user.shared_role || user.role,
    lastSuccessfulSignIn: now(),
  }
  state.savedFormMemory.profile = { ...state.rememberedSignIn }
  user.updated_at = now()
  persist()
  const delivery = emailChanged ? sendVerificationEmail(user, 'account-email-change') : null
  recordAudit('auth.credentials_changed', 'Local account sign-in credentials changed', { emailChanged, email: newEmail }, newEmail)
  return {
    email: newEmail,
    emailChanged,
    verificationRequired: emailChanged,
    verificationSent: delivery?.status === 'sent',
    verificationQueued: delivery?.status === 'queued',
    verificationMethod: emailChanged ? 'code' : '',
  }
}

function microsoftScopes(provider) {
  return provider === 'graph'
    ? ['User.Read', 'Contacts.Read', 'offline_access']
    : ['https://api.businesscentral.dynamics.com/user_impersonation', 'offline_access']
}

function microsoftCachePlugin(connection) {
  return {
    beforeCacheAccess: async (context) => {
      if (connection.token_cache) context.tokenCache.deserialize(connection.token_cache)
    },
    afterCacheAccess: async (context) => {
      if (!context.cacheHasChanged) return
      connection.token_cache = context.tokenCache.serialize()
      connection.updated_at = now()
      persist()
    },
  }
}

function microsoftClient(connection) {
  return new PublicClientApplication({
    auth: {
      clientId: connection.client_id,
      authority: `https://login.microsoftonline.com/${connection.tenant_id}`,
    },
    cache: { cachePlugin: microsoftCachePlugin(connection) },
  })
}

function listMicrosoftConnections() {
  requireSession('Microsoft connection viewing')
  return (state.microsoftConnections || []).map(({ token_cache, ...connection }) => ({
    ...connection,
    connected: Boolean(connection.account_home_id && token_cache),
  }))
}

async function connectMicrosoft(payload, onDeviceCode = () => {}) {
  requireRole(['Owner'], 'Microsoft connection setup')
  requireFeature('customers')
  const input = microsoftConnectSchema.parse(payload || {})
  const createdAt = now()
  const existing = state.microsoftConnections.find((item) => item.provider === input.provider && item.client_id === input.clientId && item.tenant_id === input.tenantId)
  const connection = existing || {
    id: createId('ms'),
    provider: input.provider,
    client_id: input.clientId,
    tenant_id: input.tenantId,
    environment: input.environment,
    account_home_id: '',
    account_username: '',
    token_cache: '',
    created_at: createdAt,
    updated_at: createdAt,
  }
  connection.environment = input.environment
  if (!existing) state.microsoftConnections.push(connection)
  const client = microsoftClient(connection)
  try {
    const token = await client.acquireTokenByDeviceCode({
      scopes: microsoftScopes(input.provider),
      deviceCodeCallback: (response) => onDeviceCode({
        provider: input.provider,
        verificationUri: response.verificationUri,
        userCode: response.userCode,
        message: response.message,
        expiresIn: response.expiresIn,
      }),
    })
    connection.account_home_id = token.account?.homeAccountId || ''
    connection.account_username = token.account?.username || ''
    connection.connected_at = now()
    connection.updated_at = now()
    persist()
    recordAudit('microsoft.connected', 'Microsoft connection authorized', { provider: input.provider, account: connection.account_username })
    return { connection: listMicrosoftConnections().find((item) => item.id === connection.id), provider: input.provider }
  } catch (error) {
    if (!existing) state.microsoftConnections = state.microsoftConnections.filter((item) => item.id !== connection.id)
    persist()
    recordAudit('microsoft.connection_failed', 'Microsoft connection was not authorized', { provider: input.provider, reason: String(error.message || error) })
    throw new Error(`Microsoft sign-in was not completed: ${String(error.message || error)}`)
  }
}

async function microsoftAccessToken(connection) {
  const client = microsoftClient(connection)
  const accounts = await client.getTokenCache().getAllAccounts()
  const account = accounts.find((item) => item.homeAccountId === connection.account_home_id) || accounts[0]
  if (!account) throw new Error('Microsoft connection needs attention. Connect it again to continue.')
  try {
    const result = await client.acquireTokenSilent({ account, scopes: microsoftScopes(connection.provider) })
    return result.accessToken
  } catch {
    throw new Error('Microsoft connection needs attention. Reconnect it to refresh access.')
  }
}

async function microsoftGet(url, accessToken) {
  const response = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' } })
  const body = await response.text()
  let data = {}
  try { data = body ? JSON.parse(body) : {} } catch { data = { message: body } }
  if (!response.ok) throw new Error(data.error?.message || data.error_description || data.message || `Microsoft returned ${response.status}.`)
  return data
}

function normalizeMicrosoftRecord(provider, record) {
  if (provider === 'graph') {
    const email = record.emailAddresses?.[0]?.address || ''
    const address = record.businessAddress || {}
    return {
      id: record.id,
      businessName: record.companyName || record.displayName || `${record.givenName || ''} ${record.surname || ''}`.trim() || 'Microsoft 365 contact',
      ownerName: record.displayName || '',
      email,
      serviceArea: [address.city, address.state, address.countryOrRegion].filter(Boolean).join(', '),
      sourceLabel: 'Microsoft 365 contact',
    }
  }
  return {
    id: record.id,
    businessName: record.displayName || record.number || 'Business Central customer',
    ownerName: record.contact || '',
    email: record.email || '',
    serviceArea: [record.address, record.city, record.state].filter(Boolean).join(', '),
    sourceLabel: `Business Central customer ${record.number || ''}`.trim(),
  }
}

async function previewMicrosoftImport(payload) {
  requireRole(['Owner'], 'Microsoft import preview')
  clearExpiredMicrosoftPreviews()
  const input = microsoftPreviewSchema.parse(payload || {})
  const connection = state.microsoftConnections.find((item) => item.id === input.connectionId)
  if (!connection) throw new Error('Microsoft connection not found.')
  const token = await microsoftAccessToken(connection)
  let records = []
  let companies = []
  if (connection.provider === 'graph') {
    const data = await microsoftGet('https://graph.microsoft.com/v1.0/me/contacts?$top=50&$select=id,displayName,givenName,surname,companyName,emailAddresses,businessAddress', token)
    records = (data.value || []).map((item) => normalizeMicrosoftRecord('graph', item))
  } else {
    const base = `https://api.businesscentral.dynamics.com/v2.0/${encodeURIComponent(connection.environment)}/api/v2.0`
    const companyData = await microsoftGet(`${base}/companies?$top=100`, token)
    companies = (companyData.value || []).map((item) => ({ id: item.id, name: item.name }))
    if (input.companyId) {
      const data = await microsoftGet(`${base}/companies(${encodeURIComponent(input.companyId)})/customers?$top=50`, token)
      records = (data.value || []).map((item) => normalizeMicrosoftRecord('business_central', item))
    }
  }
  const previewId = createId('ms_preview')
  microsoftImportPreviews.set(previewId, { id: previewId, connection_id: connection.id, provider: connection.provider, company_id: input.companyId, records, created_by: activeSession.email, created_at: now() })
  return { previewId, provider: connection.provider, records, companies, companyRequired: connection.provider === 'business_central' && !input.companyId }
}

function importMicrosoftPreview(payload) {
  requireRole(['Owner'], 'Microsoft customer import')
  requireFeature('customers')
  clearExpiredMicrosoftPreviews()
  const input = microsoftImportSchema.parse(payload || {})
  const preview = microsoftImportPreviews.get(input.previewId)
  if (!preview || preview.created_by !== activeSession.email) throw new Error('That import preview expired. Preview the Microsoft records again.')
  const selected = preview.records.filter((item) => input.selectedIds.includes(item.id))
  let imported = 0
  let skipped = 0
  const createdAt = now()
  const importBatchId = createId('ms_import')
  const importedIds = []
  for (const record of selected) {
    const duplicate = state.customers.some((customer) => customer.external_source?.provider === preview.provider && customer.external_source?.connection_id === preview.connection_id && customer.external_source?.id === record.id)
      || Boolean(record.email) && state.customers.some((customer) => customer.email.toLowerCase() === record.email.toLowerCase())
    if (duplicate || state.customers.filter((customer) => !customer.merged_into).length >= currentPlan().maxCustomers) { skipped += 1; continue }
    state.customers.push({
      id: createId('cust'),
      business_name: record.businessName,
      owner_name: record.ownerName || 'Owner pending',
      email: record.email || '',
      industry: record.sourceLabel,
      service_area: record.serviceArea || 'Imported from Microsoft',
      preferred_contact: 'Email',
      status: 'Imported - review before outreach',
      external_source: { provider: preview.provider, connection_id: preview.connection_id, id: record.id, imported_at: createdAt, import_batch_id: importBatchId },
      created_at: createdAt,
      updated_at: createdAt,
    })
    importedIds.push(state.customers.at(-1).id)
    imported += 1
  }
  microsoftImportPreviews.delete(input.previewId)
  persist()
  recordAudit('microsoft.customers_imported', 'Microsoft customer records imported', { provider: preview.provider, imported, skipped, importBatchId })
  return { imported, skipped, importBatchId, importedIds, customers: listCustomers() }
}

function undoMicrosoftImport(payload = {}) {
  requireRole(['Owner'], 'Microsoft import undo')
  requireFeature('customers')
  const importBatchId = String(payload.importBatchId || '').trim()
  if (!/^ms_import_[a-zA-Z0-9_-]{8,}$/.test(importBatchId)) throw new Error('Choose a valid Microsoft import batch to undo.')
  const batch = state.customers.filter((customer) => customer.external_source?.import_batch_id === importBatchId)
  if (!batch.length) throw new Error('No records from that import batch remain in this workspace.')
  const linkedCollections = ['appointments', 'quotes', 'invoices', 'tasks', 'expenses']
  const batchIds = new Set(batch.map((customer) => customer.id))
  const changedOrLinked = batch.filter((customer) => customer.updated_at !== customer.created_at
    || linkedCollections.some((key) => (state[key] || []).some((row) => row.customer_id === customer.id || row.customerId === customer.id))
    || state.workflowPreferences.some((row) => row.customer_id === customer.id))
  if (changedOrLinked.length) throw new Error(`${changedOrLinked.length} imported record(s) have changed or linked work. Review those records manually; no records were removed.`)
  state.customers = state.customers.filter((customer) => !batchIds.has(customer.id))
  persist()
  recordAudit('microsoft.customers_import_undone', 'Microsoft customer import batch was undone', { importBatchId, removed: batch.length })
  return { removed: batch.length, customers: listCustomers() }
}

function listCustomers() {
  requireSession('customer record viewing')
  return state.customers
    .filter((customer) => !customer.merged_into)
    .map((customer) => ({
      ...customer,
      ...(state.workflowPreferences.find((item) => item.customer_id === customer.id) || {}),
    }))
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
}

function rewriteMergedCustomerReferences(source, target) {
  const sourceIds = new Set([source.id])
  const sourceNames = new Set([source.business_name, source.owner_name].filter(Boolean).map((value) => String(value).trim().toLocaleLowerCase()))
  const targetName = target.business_name || target.owner_name || target.email || 'Customer'
  const seen = new Set()
  let rewritten = 0
  const visit = (value) => {
    if (!value || typeof value !== 'object' || seen.has(value)) return
    seen.add(value)
    if (Array.isArray(value)) { value.forEach(visit); return }
    for (const [key, current] of Object.entries(value)) {
      if (/(?:^|_)(?:related_)?customer_id$|customerId$|relatedCustomerId$/i.test(key) && sourceIds.has(current)) {
        value[key] = target.id
        rewritten += 1
      } else if (['customer_name', 'customerName'].includes(key) && typeof current === 'string' && sourceNames.has(current.trim().toLocaleLowerCase())) {
        value[key] = targetName
      } else visit(current)
    }
  }
  for (const [key, value] of Object.entries(state)) {
    // Audit records and integrity snapshots are historical evidence. Customer rows
    // retain the duplicate itself as an archived record rather than rewriting its id.
    if (!['customers', 'auditEvents', 'integritySnapshots'].includes(key)) visit(value)
  }
  return rewritten
}

function mergeCustomers(payload = {}) {
  requireRole(['Owner'], 'customer merge')
  requireFeature('customers')
  const input = customerMergeSchema.parse(payload || {})
  if (input.sourceCustomerId === input.targetCustomerId) throw new Error('Choose two different customer records to merge.')
  const source = state.customers.find((item) => item.id === input.sourceCustomerId && !item.merged_into)
  const target = state.customers.find((item) => item.id === input.targetCustomerId && !item.merged_into)
  if (!source || !target) throw new Error('Both customers must be active records in this local workspace.')

  // createBackup snapshots the encrypted pre-merge store before any record changes.
  const backup = createBackup()
  const sourceId = source.id
  const targetId = target.id
  const sourceName = source.business_name || source.owner_name || source.email || sourceId
  const targetName = target.business_name || target.owner_name || target.email || targetId
  const timestamp = now()
  const sourcePreferences = state.workflowPreferences.find((item) => item.customer_id === sourceId)
  const targetPreferences = state.workflowPreferences.find((item) => item.customer_id === targetId)
  const customerRecords = Array.isArray(state.featureRecords?.customers) ? state.featureRecords.customers : []
  const sourceProfile = customerRecords.find((item) => item.kind === 'customer_profile' && item.customerId === sourceId)
  const targetProfile = customerRecords.find((item) => item.kind === 'customer_profile' && item.customerId === targetId)
  const preMergeState = JSON.stringify(state)
  if (sourcePreferences && targetPreferences) {
    for (const [key, value] of Object.entries(sourcePreferences)) {
      if (key !== 'customer_id' && (targetPreferences[key] === undefined || targetPreferences[key] === null || targetPreferences[key] === '') && value !== '') targetPreferences[key] = value
    }
    state.workflowPreferences = state.workflowPreferences.filter((item) => item !== sourcePreferences)
  }

  if (sourceProfile && targetProfile) {
    for (const [key, value] of Object.entries(sourceProfile)) {
      if (key === 'id' || key === 'customerId') continue
      if (Array.isArray(value)) {
        const merged = [...value, ...(Array.isArray(targetProfile[key]) ? targetProfile[key] : [])]
        const unique = new Map(merged.map((item, index) => [item?.id || `${key}-${index}-${JSON.stringify(item)}`, item]))
        targetProfile[key] = [...unique.values()]
      } else if (value && typeof value === 'object') {
        targetProfile[key] = { ...value, ...(targetProfile[key] && typeof targetProfile[key] === 'object' ? targetProfile[key] : {}) }
      } else if (targetProfile[key] === undefined || targetProfile[key] === null || targetProfile[key] === '') {
        targetProfile[key] = value
      }
    }
    state.featureRecords.customers = customerRecords.filter((item) => item !== sourceProfile)
  }

  const referencesRewritten = rewriteMergedCustomerReferences(source, target)
  const targetPreferredFields = ['owner_name', 'email', 'industry', 'service_area', 'preferred_contact']
  for (const key of targetPreferredFields) {
    if ((!target[key] || String(target[key]).trim() === '') && source[key]) target[key] = source[key]
  }
  target.status = target.status || source.status || 'Active'
  target.updated_at = timestamp
  source.merged_into = targetId
  source.merged_at = timestamp
  source.merge_backup_path = backup.backupPath
  source.status = 'Merged'
  if (Array.isArray(state.featureRecords?.customers)) {
    const customerData = state.featureRecords.customers
    const selfRelationships = new Set(customerData.filter((item) => item.kind === 'customer_relationship' && item.customerId && item.customerId === item.relatedCustomerId))
    if (selfRelationships.size) state.featureRecords.customers = customerData.filter((item) => !selfRelationships.has(item))
  }
  try {
    recordAudit('customer.merged', 'Customer records merged locally', {
      sourceCustomerId: sourceId,
      sourceCustomerName: sourceName,
      targetCustomerId: targetId,
      targetCustomerName: targetName,
      referencesRewritten,
      safetyBackupPath: backup.backupPath,
      cloudSync: 'Local records only; shared Firestore records were not merged or deleted.',
    }, activeSession.email)
  } catch (error) {
    state = JSON.parse(preMergeState)
    try { persist() } catch {}
    throw new Error(`The merge could not be committed. Restore the pre-merge backup at ${backup.backupPath} if the local store is inconsistent. ${error.message}`)
  }
  return { sourceCustomerId: sourceId, targetCustomerId: targetId, referencesRewritten, safetyBackupPath: backup.backupPath, customers: listCustomers() }
}

function activeWorkspaceId() {
  return state.userProfiles.find((user) => user.firebase_uid === activeSession?.firebaseUid || user.email === activeSession?.email)?.workspace_id || ''
}

function customerTime(value) {
  const parsed = Date.parse(value || '')
  return Number.isNaN(parsed) ? 0 : parsed
}

function sharedCustomerFields(customer, workspaceId) {
  return {
    workspace_id: workspaceId,
    created_by: activeSession.firebaseUid,
    desktop_customer_id: customer.id,
    name: customer.business_name || customer.owner_name || 'Customer',
    owner_name: customer.owner_name || '',
    email: String(customer.email || '').endsWith('@overhead.local') ? '' : customer.email || '',
    industry: customer.industry || '',
    service_area: customer.service_area || '',
    preferred_contact: customer.preferred_contact || 'Email',
    status: customer.status || 'Active',
    created_at: customer.created_at || now(),
    updated_at: customer.updated_at || now(),
  }
}

function applySharedCustomer(remote) {
  const localId = remote.desktop_customer_id || remote.id
  let customer = state.customers.find((item) => item.id === localId || item.shared_customer_id === remote.id)
  if (customer?.merged_into) return customer
  if (!customer) {
    customer = { id: localId, created_at: remote.created_at || now() }
    state.customers.push(customer)
  }
  Object.assign(customer, {
    id: localId,
    shared_customer_id: remote.id,
    business_name: remote.name || remote.business_name || remote.owner_name || 'Customer',
    owner_name: remote.owner_name || remote.name || 'Owner pending',
    email: remote.email || 'customer@overhead.local',
    industry: remote.industry || 'Shared workspace customer',
    service_area: remote.service_area || 'Not specified',
    preferred_contact: remote.preferred_contact || 'Email',
    status: remote.status || 'Active',
    created_at: remote.created_at || customer.created_at || now(),
    updated_at: remote.updated_at || now(),
  })
  return customer
}

let customerSyncInFlight = null
async function syncCustomersWithWorkspace() {
  if (customerSyncInFlight) throw new Error('Customer synchronization is already running. Please wait for it to finish.')
  customerSyncInFlight = performCustomerSync()
  try { return await customerSyncInFlight } finally { customerSyncInFlight = null }
}
async function performCustomerSync() {
  requireSession('customer synchronization')
  if (!isCylinderDeployment() && startupLicenseVerification.status !== 'active') throw new Error('Demo Mode cannot synchronize workspace customers. Restart OverHead and sign in again to retry license verification.')
  if (activeSession.role === 'Customer') throw new Error('Customer accounts cannot synchronize the workspace customer register.')
  if (!activeSession.firebaseIdToken || !activeSession.firebaseUid) {
    state.customerSync = { status: 'Waiting for shared sign-in', last_synced_at: state.customerSync?.last_synced_at || '', message: 'Sign in with the shared workspace account to synchronize customer records.' }
    persist()
    return state.customerSync
  }
  const workspaceId = activeWorkspaceId()
  if (!workspaceId) throw new Error('The shared workspace ID is unavailable for customer synchronization.')
  const session = activeSession, store = state, token = session.firebaseIdToken
  const checkSession = () => { if (activeSession !== session || state !== store) throw new Error('The account changed during customer synchronization. Sign in and retry.') }
  const remoteCustomers = await listFirestoreDocuments(`workspaces/${workspaceId}/customers`, token)
  checkSession()
  const remoteById = new Map(remoteCustomers.map((customer) => [customer.id, customer]))
  let uploaded = 0
  let downloaded = 0

  for (const localCustomer of state.customers.filter((customer) => !customer.merged_into && !isUntouchedBuiltInSampleCustomer(customer))) {
    const remoteId = localCustomer.shared_customer_id || localCustomer.id
    const remoteCustomer = remoteById.get(remoteId)
    if (!remoteCustomer) {
      checkSession()
      await writeFirestoreDocument(`workspaces/${workspaceId}/customers/${encodeURIComponent(remoteId)}`, sharedCustomerFields(localCustomer, workspaceId), token)
      checkSession()
      localCustomer.shared_customer_id = remoteId
      uploaded += 1
      continue
    }
    if (customerTime(remoteCustomer.updated_at) > customerTime(localCustomer.updated_at)) {
      applySharedCustomer(remoteCustomer)
      downloaded += 1
    } else if (customerTime(localCustomer.updated_at) > customerTime(remoteCustomer.updated_at)) {
      const fields = sharedCustomerFields(localCustomer, workspaceId)
      delete fields.workspace_id
      delete fields.created_by
      delete fields.created_at
      checkSession()
      await updateFirestoreDocument(`workspaces/${workspaceId}/customers/${encodeURIComponent(remoteId)}`, fields, token)
      checkSession()
      localCustomer.shared_customer_id = remoteId
      uploaded += 1
    } else {
      localCustomer.shared_customer_id = remoteId
    }
    remoteById.delete(remoteId)
  }

  for (const remoteCustomer of remoteById.values()) {
    applySharedCustomer(remoteCustomer)
    downloaded += 1
  }
  state.customerSync = {
    status: 'Synchronized',
    last_synced_at: now(),
    message: `Customer records are up to date. ${uploaded} uploaded, ${downloaded} downloaded.`,
  }
  persist()
  return state.customerSync
}

async function reserveLegacyDesktopSeats() {
  if (isCylinderDeployment() || activeSession?.role !== 'Owner' || !activeSession?.firebaseIdToken || !activeSession?.firebaseUid) return { migrated: 0, pending: [] }
  state.pendingSeatRequests ||= {}
  const candidates = state.userProfiles.filter((user) =>
    user.role !== 'Owner'
    && !user.firebase_uid
    && user.shared_seat_reserved !== true
    && ['active', 'pending verification'].includes(String(user.status || '').toLowerCase())
    && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(user.email || '')))
  let migrated = 0
  const pending = []
  for (const user of candidates) {
    const email = user.email.trim().toLowerCase()
    const requestId = state.pendingSeatRequests[email] || (state.pendingSeatRequests[email] = crypto.randomUUID())
    persist()
    try {
      const result = await billingApiRequest('reserve_local_seat', {
        email,
        name: user.owner_name || email,
        role: user.role === 'Front Desk' ? 'Manager' : 'Staff',
        requestId,
      })
      if (result.localSeatReserved === true || result.complete === true) {
        user.shared_seat_reserved = true
        delete state.pendingSeatRequests[email]
        migrated += 1
        persist()
      } else {
        pending.push({ email, reason: 'The central seat reservation did not complete.' })
      }
    } catch (error) {
      pending.push({ email, reason: error.message || 'The central seat reservation could not be completed.' })
    }
  }
  return { migrated, pending }
}

async function synchronizeCustomersAfterSignIn(session) {
  let licenseVerification = { status: 'demo', reason: startupLicenseVerification.reason, tier: '', planName: '' }
  if (activeSession.role !== 'Customer' && !isCylinderDeployment()) {
    try {
      const remote = await getRemoteEntitlements()
      licenseVerification = remote.verification || licenseVerification
    } catch (error) {
      startupLicenseVerification = { status: 'demo', reason: `Billing could not verify a license at startup: ${error.message || 'connection unavailable'}`, remote: null }
      activeSession.licenseVerification = { status: 'demo', reason: startupLicenseVerification.reason, tier: '', planName: '' }
      licenseVerification = activeSession.licenseVerification
    }
  } else if (activeSession.role === 'Customer' && !isCylinderDeployment()) {
    startupLicenseVerification = { status: 'demo', reason: 'This account does not have an active OverHead workspace license.', remote: null }
    activeSession.licenseVerification = { status: 'demo', reason: startupLicenseVerification.reason, tier: '', planName: '' }
    licenseVerification = activeSession.licenseVerification
  } else if (isCylinderDeployment()) {
    const allowed = Boolean(activeSession.cylinderAccess?.allowed)
    licenseVerification = { status: allowed ? 'active' : 'demo', reason: allowed ? '' : activeSession.cylinderAccess?.reason || 'Cylinder access is not active.', tier: allowed ? 'cylinder' : '', planName: allowed ? 'Cylinder' : '' }
    startupLicenseVerification = { status: allowed ? 'active' : 'demo', reason: licenseVerification.reason, remote: null }
    activeSession.licenseVerification = licenseVerification
  }
  session = { ...session, licenseVerification }
  if (licenseVerification.status !== 'active') return { ...session, seatMigration: { migrated: 0, pending: [] }, customerSync: state.customerSync }
  const seatMigration = await reserveLegacyDesktopSeats().catch((error) => ({ migrated: 0, pending: [{ reason: error.message || 'Existing staff seats could not be synchronized.' }] }))
  session = { ...session, seatMigration }
  if (activeSession.role === 'Customer' || !state.appToggles.autoSyncCustomers) return { ...session, customerSync: state.customerSync }
  try {
    return { ...session, customerSync: await syncCustomersWithWorkspace() }
  } catch (error) {
    state.customerSync = { status: 'Needs attention', last_synced_at: state.customerSync?.last_synced_at || '', message: error.message || 'Customer synchronization could not finish.' }
    persist()
    return { ...session, customerSync: state.customerSync }
  }
}

function listTasks() {
  requireSession('task viewing')
  return [...state.adminTasks.filter((task) => !task.notice_role || activeSession.role === 'Owner' || task.notice_role === activeSession.role)].sort((a, b) => {
    if (Number(b.protected) !== Number(a.protected)) return Number(b.protected) - Number(a.protected)
    return b.updated_at.localeCompare(a.updated_at)
  })
}

function updateTaskStatus(payload) {
  requireRole(['Owner', 'Front Desk', 'Bookkeeper', 'Support'], 'task updates')
  requireFeature('tasks')
  const input = taskStatusSchema.parse(payload || {})
  const task = state.adminTasks.find((item) => item.id === input.taskId)
  if (!task) throw new Error('Task not found.')
  task.status = input.status
  task.updated_at = now()
  persist()
  recordAudit('task.updated', 'Task status updated', input)
  return listTasks()
}

function queueWorkflowJob(payload) {
  requireRole(['Owner', 'Front Desk', 'Support'], 'workflow queue changes')
  requireFeature('workflow_jobs')
  const input = jobSchema.parse(payload || {})
  const createdAt = now()
  const job = {
    id: createId('job'),
    type: input.type,
    title: input.title,
    payload: input.payload,
    status: 'Queued',
    attempts: 0,
    run_at: input.runAt || createdAt,
    last_error: '',
    created_at: createdAt,
    updated_at: createdAt,
  }
  state.workflowJobs.unshift(job)
  persist()
  recordAudit('workflow.job_queued', 'Workflow job queued', { id: job.id, type: job.type, title: job.title })
  return listWorkflowJobs()
}

function processDueJobs() {
  requireSession('workflow job processing')
  processDueLocalPolicies()
  const due = state.workflowJobs.filter((job) => job.status === 'Queued' && job.run_at <= now()).slice(0, 10)
  due.forEach((job) => {
    job.attempts += 1
    try {
      if (job.payload?.failReason) throw new Error(String(job.payload.failReason))
      if (job.type === 'office.reminder' || job.type === 'owner.digest' || job.type.startsWith('workflow.')) {
        state.adminTasks.unshift({ id: createId('task'), title: job.title, area: job.type === 'owner.digest' ? 'Owner Digest' : 'Automation', status: 'Open', priority: 'Normal', due_at: now(), protected: 0, created_at: now(), updated_at: now(), workflow_job_id: job.id })
      } else {
        throw new Error(`No local worker is registered for ${job.type}.`)
      }
      job.status = 'Complete'
      job.last_error = ''
      recordAudit('workflow.job_completed', 'Workflow job completed', { id: job.id, type: job.type })
    } catch (error) {
      job.last_error = error.message || 'Workflow job failed.'
      if (job.attempts >= 3) {
        job.status = 'Dead Letter'
        recordAudit('workflow.job_dead_lettered', 'Workflow job moved to dead letter', { id: job.id, attempts: job.attempts, error: job.last_error })
      } else {
        job.status = 'Queued'
        const retryDelayMinutes = 2 ** job.attempts
        job.run_at = new Date(Date.now() + retryDelayMinutes * 60 * 1000).toISOString()
        recordAudit('workflow.job_retry_scheduled', 'Workflow job retry scheduled', { id: job.id, attempts: job.attempts, retryDelayMinutes, error: job.last_error })
      }
    }
    job.updated_at = now()
  })
  if (due.length) persist()
  return listWorkflowJobs()
}

function processDueLocalPolicies() {
  const securityRecords = state.featureRecords?.security || []
  const reportRecords = state.featureRecords?.reporting || []
  if (['Owner', 'Bookkeeper'].includes(activeSession.role)) processDueLocalReportSchedules(reportRecords)
  if (activeSession.role === 'Owner') {
    processDueLocalExportSchedule(securityRecords)
    processDueAccessReview(securityRecords)
    applyLocalInactiveUserPolicy(securityRecords)
  }
}

function processDueLocalReportSchedules(records) {
  const due = records.filter((item) => item?.kind === 'schedule' && item.status === 'Scheduled' && Date.parse(item.run_at) <= Date.now() && item.created_by_email === activeSession.email).slice(0, 10)
  if (!due.length) return
  const sources = { invoices: state.invoices, quotes: state.quotes, appointments: state.appointments, tasks: state.adminTasks, customers: state.customers, expenses: state.expenses }
  const exportDir = path.join(dataRoot, 'exports', 'scheduled-reports')
  fs.mkdirSync(exportDir, { recursive: true })
  for (const schedule of due) {
    try {
      const filters = schedule.filters || {}
      if (!Object.hasOwn(sources, schedule.report_type)) throw new Error('Unsupported report type. Recreate this schedule from Report Studio.')
      if (!['30', '90', '365', 'all'].includes(String(filters.period || '30'))) throw new Error('Invalid report date range.')
      const cutoff = filters.period === 'all' ? 0 : Date.now() - Number(filters.period || '30') * 86400000
      const status = String(filters.status || 'All')
      const needle = String(filters.query || '').trim().slice(0, 200).toLocaleLowerCase()
      const rows = sources[schedule.report_type].filter((record) => {
        const dateValue = record.created_at || record.updated_at || record.scheduled_for || record.due_at || record.due_date || record.expense_date
        const timestamp = dateValue ? Date.parse(dateValue) || 0 : 0
        return (!cutoff || (timestamp > 0 && timestamp >= cutoff)) && (status === 'All' || String(record.status || 'Unspecified') === status) && (!needle || Object.values(record).some((value) => typeof value === 'string' && value.toLocaleLowerCase().includes(needle)))
      })
      const quote = (value) => `"${String(value ?? '').replaceAll('"', '""')}"`
      const csv = [['Record ID', 'Title', 'Status', 'Date', 'Amount'], ...rows.map((record) => [record.id, record.title || record.business_name || record.label, record.status, record.created_at || record.updated_at || record.due_date || record.expense_date, record.amount])].map((row) => row.map(quote).join(',')).join('\r\n')
      const safeId = String(schedule.id || '').replace(/[^a-zA-Z0-9-]/g, '').slice(0, 80) || hashValue(schedule).slice(0, 20)
      const outputPath = path.join(exportDir, `overhead-${schedule.report_type}-${new Date().toISOString().slice(0, 10)}-${safeId}.csv`)
      fs.writeFileSync(`${outputPath}.tmp`, `\uFEFF${csv}`, { encoding: 'utf8', flag: 'w' })
      fs.renameSync(`${outputPath}.tmp`, outputPath)
      Object.assign(schedule, { status: 'Delivered', delivery: 'local_csv', output_path: outputPath, delivered_at: now(), updated_at: now() })
      state.adminTasks.unshift({ id: createId('task'), title: `Scheduled ${schedule.report_type} report ready`, area: 'Reports', status: 'Open', priority: 'Normal', due_at: now(), report_schedule_id: schedule.id, output_path: outputPath, created_at: now(), updated_at: now() })
      recordAudit('report.scheduled_export_created', 'Scheduled report CSV created locally', { scheduleId: schedule.id, reportType: schedule.report_type, rowCount: rows.length }, activeSession.email)
    } catch (error) {
      Object.assign(schedule, { status: 'Failed', last_error: String(error?.message || 'Scheduled report export failed.').slice(0, 300), updated_at: now() })
      recordAudit('report.scheduled_export_failed', 'Scheduled report CSV could not be created', { scheduleId: schedule.id, error: schedule.last_error }, activeSession.email)
    }
  }
  persist()
}

function processDueLocalExportSchedule(records) {
  const schedule = records.find((item) => item?.id === 'data-export-schedule' && item.enabled && item.status === 'Scheduled' && Date.parse(item.run_at) <= Date.now() && item.created_by_email === activeSession.email)
  if (!schedule) return
  try {
    const result = createDataExport()
    Object.assign(schedule, { status: 'Delivered', output_path: result.exportPath, delivered_at: now(), updated_at: now() })
    state.adminTasks.unshift({ id: createId('task'), title: 'Scheduled full data export ready', area: 'Reports', status: 'Open', priority: 'High', due_at: now(), output_path: result.exportPath, created_at: now(), updated_at: now() })
  } catch (error) {
    Object.assign(schedule, { status: 'Failed', last_error: String(error?.message || 'Scheduled export failed.').slice(0, 300), updated_at: now() })
  }
  persist()
}

function processDueAccessReview(records) {
  const schedule = records.find((item) => item?.id === 'access-review-schedule' && item.enabled && Date.parse(item.next_at) <= Date.now() && item.created_by_email === activeSession.email)
  if (!schedule) return
  const dueAt = schedule.next_at
  const exists = state.adminTasks.some((task) => task.access_review_due_at === dueAt && task.status !== 'Complete')
  if (!exists) state.adminTasks.unshift({ id: createId('task'), title: 'Scheduled access review due', area: 'Security', status: 'Open', priority: 'High', due_at: now(), access_review_due_at: dueAt, created_at: now(), updated_at: now() })
  const interval = Math.min(365, Math.max(7, Number(schedule.interval_days) || 30))
  schedule.last_review_task_at = now()
  schedule.next_at = new Date(Date.now() + interval * 86400000).toISOString()
  schedule.updated_at = now()
  persist()
}

function applyLocalInactiveUserPolicy(records) {
  const policy = records.find((item) => item?.id === 'inactive-user-policy' && item.enabled)
  const days = Number(policy?.inactive_days)
  if (!Number.isInteger(days) || days < 30 || days > 3650) return
  const cutoff = Date.now() - days * 86400000
  let changed = false
  for (const user of state.userProfiles) {
    if (user.status !== 'Active' || user.role === 'Owner' || user.firebase_uid) continue
    const lastSeen = Date.parse(user.last_sign_in || user.created_at || '')
    if (lastSeen && lastSeen < cutoff) {
      user.status = 'Suspended'
      user.suspended_at = now()
      user.suspension_reason = `Automatically suspended after ${days} days without a local sign-in.`
      user.updated_at = now()
      changed = true
      recordAudit('user.suspended', 'Local user automatically suspended for inactivity', { email: user.email, inactiveDays: days }, activeSession.email)
    }
  }
  if (changed) persist()
}

function retryWorkflowJob(payload) {
  requireRole(['Owner', 'Front Desk', 'Support'], 'workflow retry')
  const input = retryJobSchema.parse(payload || {})
  const job = state.workflowJobs.find((item) => item.id === input.jobId)
  if (!job) throw new Error('Workflow job not found.')
  if (job.status !== 'Dead Letter') throw new Error('Only dead-letter jobs can be retried manually.')
  job.status = 'Queued'
  job.attempts = 0
  job.last_error = ''
  job.run_at = now()
  job.updated_at = now()
  persist()
  recordAudit('workflow.job_retried', 'Dead-letter workflow job returned to queue', { id: job.id })
  return listWorkflowJobs()
}

function listWorkflowJobs() {
  requireSession('workflow job viewing')
  return [...state.workflowJobs].sort((a, b) => b.updated_at.localeCompare(a.updated_at))
}

function listFraudSignals() {
  requireSession('fraud signal viewing')
  return [...state.fraudSignals].sort((a, b) => b.created_at.localeCompare(a.created_at))
}

function acknowledgeLegal(payload) {
  requireRole(['Owner'], 'legal acknowledgement')
  requireFeature('legal_acknowledgements')
  const input = legalAckSchema.parse(payload || {})
  const document = state.legalDocuments.find((item) => item.title === input.title)
  if (!document) throw new Error('Legal document not found.')
  const createdAt = now()
  const acknowledgement = {
    id: createId('ack'),
    email: input.email || 'owner@overhead.local',
    title: document.title,
    version: document.version,
    checksum: hashValue(document),
    accepted_at: createdAt,
  }
  state.legalAcknowledgements.unshift(acknowledgement)
  persist()
  recordAudit('legal.acknowledged', 'Legal document acknowledged', acknowledgement, acknowledgement.email)
  return [...state.legalAcknowledgements]
}

function createCustomer(payload) {
  requireRole(['Owner', 'Front Desk', 'Support'], 'customer creation')
  requireFeature('customers')
  enforceCustomerLimit()
  const input = customerSchema.parse(payload || {})
  const createdAt = now()
  const customer = {
    id: createId('cust'),
    business_name: input.businessName,
    owner_name: input.ownerName || 'Owner pending',
    email: input.email || 'customer@overhead.local',
    industry: input.industry,
    service_area: input.serviceArea,
    preferred_contact: input.preferredContact,
    status: 'Active setup',
    created_at: createdAt,
    updated_at: createdAt,
  }
  state.customers.push(customer)
  state.savedFormMemory.customer = {
    industry: input.industry,
    serviceArea: input.serviceArea,
    preferredContact: input.preferredContact,
  }
  state.workflowPreferences.push({
    customer_id: customer.id,
    booking_rules: 'Capture request details before booking.',
    answer_tone: 'Direct, polite, short.',
    quote_rules: 'Owner review required before sending.',
    invoice_rules: 'Send after completion and remind at day 3.',
    followup_rules: 'Send review request after paid invoice.',
    human_review_required: 1,
  })
  state.adminTasks.push({
    id: createId('task'),
    customer_id: customer.id,
    title: `Configure ${customer.business_name} workflow rules`,
    area: 'Customers',
    status: 'Open',
    priority: 'High',
    due_at: createdAt,
    protected: 1,
    created_at: createdAt,
    updated_at: createdAt,
  })
  persist()
  recordAudit('customer.created', 'Customer created', { id: customer.id, businessName: customer.business_name })
  if (state.appToggles.autoSyncCustomers && activeSession?.firebaseIdToken) {
    syncCustomersWithWorkspace().catch((error) => {
      state.customerSync = { status: 'Needs attention', last_synced_at: state.customerSync?.last_synced_at || '', message: error.message || 'Customer synchronization could not finish.' }
      persist()
    })
  }
  return { customers: listCustomers(), tasks: listTasks() }
}

function addPlaybookTask(customer, title, priority = 'High', protectedTask = 1) {
  const existing = state.adminTasks.find((task) => task.customer_id === customer.id && task.title === title && task.status !== 'Complete')
  if (existing) return existing
  const createdAt = now()
  const task = {
    id: createId('task'),
    customer_id: customer.id,
    title,
    area: 'Owner Control',
    status: 'Open',
    priority,
    due_at: createdAt,
    protected: protectedTask,
    created_at: createdAt,
    updated_at: createdAt,
  }
  state.adminTasks.unshift(task)
  return task
}

function applyCustomerPlaybook(payload = {}) {
  requireRole(['Owner', 'Front Desk', 'Support'], 'customer playbook setup')
  const input = customerPlaybookSchema.parse(payload)
  const customer = state.customers.find((item) => item.id === input.customerId && !item.merged_into)
  if (!customer) throw new Error('Customer record not found.')
  const template = customerPlaybookTemplates[input.template]
  let preferences = state.workflowPreferences.find((item) => item.customer_id === customer.id)
  if (!preferences) {
    preferences = { customer_id: customer.id }
    state.workflowPreferences.push(preferences)
  }
  Object.assign(preferences, {
    booking_rules: template.bookingRules,
    answer_tone: template.answerTone,
    quote_rules: template.quoteRules,
    invoice_rules: template.invoiceRules,
    followup_rules: template.followupRules,
    human_review_required: 1,
    playbook_key: input.template,
    playbook_name: template.name,
    playbook_applied_at: now(),
  })
  template.tasks.forEach((title) => addPlaybookTask(customer, `${customer.business_name}: ${title}`))
  customer.status = 'Playbook active'
  customer.updated_at = now()
  persist()
  recordAudit('playbook.applied', 'Customer operating playbook applied', { customerId: customer.id, customer: customer.business_name, playbook: template.name }, activeSession.email)
  return { customers: listCustomers(), tasks: listTasks() }
}

function buildGuidedLaunchPlan() {
  requireRole(['Owner'], 'guided first-day setup')
  const tasks = [
    ['Add your first customer record', 'Customers', 'High'],
    ['Apply an Intake Control playbook to the first customer', 'Workflows', 'High'],
    ['Review owner approval rules before staff begin work', 'Owner Control', 'High'],
    ['Create a local backup before adding live customer records', 'Security', 'Normal'],
  ]
  const createdAt = now()
  let added = 0
  tasks.forEach(([title, area, priority]) => {
    const existing = state.adminTasks.find((task) => task.title === title && task.status !== 'Complete')
    if (existing) return
    state.adminTasks.unshift({
      id: createId('task'), customer_id: null, title, area, status: 'Open', priority,
      due_at: createdAt, protected: 1, created_at: createdAt, updated_at: createdAt,
    })
    added += 1
  })
  state.guidedLaunchRuns.unshift({ id: createId('guided-launch'), created_at: createdAt, created_by: activeSession.email, tasks_added: added })
  persist()
  recordAudit('guided_launch.created', 'First-day setup plan prepared', { tasksAdded: added }, activeSession.email)
  return { tasks: listTasks(), tasksAdded: added }
}

function listAuditEvents(limit = 25) {
  requireSession('audit viewing')
  return state.auditEvents.slice(0, Number(limit) || 25)
}

function updateSetting({ key, value }) {
  requireRole(['Owner'], 'settings changes')
  if (!key || typeof key !== 'string') throw new Error('Setting key is required.')
  state.settings[key] = {
    value,
    checksum: hashValue({ key, value }),
    updated_at: now(),
  }
  persist()
  recordAudit('settings.updated', 'Setting updated', { key })
  return state.settings
}

function createBackup() {
  requireRole(['Owner', 'Bookkeeper'], 'backup creation')
  requireFeature('backups')
  const backupDir = path.join(dataRoot, 'backups')
  fs.mkdirSync(backupDir, { recursive: true })
  const backupName = `overhead-backup-${new Date().toISOString().replace(/[:.]/g, '-')}-${crypto.randomBytes(4).toString('hex')}.secure`
  const backupPath = path.join(backupDir, backupName)
  const temporaryPath = `${backupPath}.partial`
  try {
    // Publish only a complete, readable snapshot. The exclusive temporary file
    // also prevents a stale partial from being silently overwritten.
    fs.copyFileSync(dbPath, temporaryPath, fs.constants.COPYFILE_EXCL)
    const backupContents = fs.readFileSync(temporaryPath, 'utf8')
    const backupState = JSON.parse(decryptStore(backupContents))
    if (!validRestoreState(backupState)) throw new Error('The saved data structure is invalid.')
    fs.renameSync(temporaryPath, backupPath)
  } catch (error) {
    try { fs.rmSync(temporaryPath, { force: true }) } catch {}
    throw new Error(`A verified backup could not be created. Your current data was not changed. ${error.message}`)
  }
  recordAudit('backup.created', 'Local database backup created', { backupPath })
  return { backupPath, createdAt: now() }
}

function getBackupPath(filePath) {
  if (!filePath || typeof filePath !== 'string') throw new Error('Backup file path is required.')
  const backupDir = path.resolve(path.join(dataRoot, 'backups'))
  const resolved = path.resolve(filePath)
  const relative = path.relative(backupDir, resolved)
  if (!relative || relative.startsWith(`..${path.sep}`) || relative === '..' || path.isAbsolute(relative)) {
    throw new Error('The selected file is not inside the OverHead backups folder.')
  }
  if (path.extname(resolved).toLowerCase() !== '.secure') throw new Error('The selected file is not a supported OverHead backup.')
  const stat = fs.lstatSync(resolved)
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('The selected backup is not a regular file.')
  return { resolved, stat }
}

function readBackupSnapshot(filePath) {
  const { resolved, stat } = getBackupPath(filePath)
  const contents = fs.readFileSync(resolved, 'utf8')
  const parsed = JSON.parse(decryptStore(contents))
  const valid = validRestoreState(parsed)
  return {
    parsed,
    metadata: {
      valid,
      fileName: path.basename(resolved),
      backupPath: resolved,
      createdAt: stat.mtime.toISOString(),
      sizeBytes: stat.size,
      sha256: crypto.createHash('sha256').update(contents).digest('hex'),
      schema: parsed?.schema || 'unknown',
    },
  }
}

function inspectBackup(filePath) {
  return readBackupSnapshot(filePath).metadata
}

function verifyBackup(filePath) {
  requireRole(['Owner', 'Bookkeeper'], 'backup verification')
  requireFeature('backups')
  const result = inspectBackup(filePath)
  recordAudit('backup.verified', result.valid ? 'Local backup verified' : 'Local backup rejected', { fileName: result.fileName, valid: result.valid })
  return result
}

function previewBackupRestore(filePath) {
  requireRole(['Owner'], 'restore preview')
  requireFeature('restore_validation')
  let snapshot
  try {
    snapshot = readBackupSnapshot(filePath)
  } catch {
    throw new Error('The selected backup could not be opened. Choose a valid OverHead backup from the backups folder.')
  }
  if (!snapshot.metadata.valid) throw new Error('The selected backup data structure is invalid and cannot be restored.')

  const collectionCounts = Object.fromEntries(Object.entries(snapshot.parsed)
    .filter(([, value]) => Array.isArray(value))
    .map(([key, value]) => [key, value.length]))
  const preview = {
    valid: true,
    fileName: snapshot.metadata.fileName,
    createdAt: snapshot.metadata.createdAt,
    sizeBytes: snapshot.metadata.sizeBytes,
    sha256: snapshot.metadata.sha256,
    schema: snapshot.metadata.schema,
    collectionCounts,
  }
  recordAudit('restore.previewed', 'Validated local backup restore preview created', {
    fileName: preview.fileName,
    schema: preview.schema,
    collectionCounts,
  })
  return preview
}

function listBackups() {
  requireRole(['Owner', 'Bookkeeper'], 'backup inventory')
  requireFeature('backups')
  const backupDir = path.join(dataRoot, 'backups')
  if (!fs.existsSync(backupDir)) return []
  return fs.readdirSync(backupDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && !entry.isSymbolicLink() && path.extname(entry.name).toLowerCase() === '.secure')
    .map((entry) => {
      const backupPath = path.join(backupDir, entry.name)
      try {
        const verification = inspectBackup(backupPath)
        return { ...verification, verified: verification.valid, error: null }
      } catch (error) {
        let stat = null
        try { stat = fs.statSync(backupPath) } catch {}
        return {
          valid: false,
          verified: false,
          fileName: entry.name,
          backupPath,
          createdAt: stat?.mtime?.toISOString() || null,
          sizeBytes: stat?.size ?? null,
          sha256: null,
          schema: null,
          error: error.message,
        }
      }
    })
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
}

function createDataExport() {
  requireRole(['Owner', 'Bookkeeper'], 'data export')
  requireFeature('data_export')
  recordFraudSignal('sensitive_data_export', 'Medium', { exportType: 'full' })
  const exportDir = path.join(dataRoot, 'exports')
  fs.mkdirSync(exportDir, { recursive: true })
  const exportPath = path.join(exportDir, `overhead-export-${new Date().toISOString().replace(/[:.]/g, '-')}.zip`)
  const zip = new AdmZip()
  const publicState = {
    schema: state.schema,
    exportedAt: now(),
    customers: listCustomers(),
    tasks: listTasks(),
    legalDocuments: state.legalDocuments,
    legalAcknowledgements: state.legalAcknowledgements,
    workflowJobs: listWorkflowJobs(),
    supportTickets: state.supportTickets,
    auditEvents: listAuditEvents(500),
    settings: state.settings,
  }
  zip.addFile('overhead-export.json', Buffer.from(JSON.stringify(publicState, null, 2)))
  zip.addFile('README.txt', Buffer.from('OverHead local export. Keep this file private because it may contain customer and workflow information.'))
  zip.writeZip(exportPath)
  recordAudit('data.exported', 'Data export created', { exportPath })
  return { exportPath, createdAt: now() }
}

function previewDataExport() {
  requireRole(['Owner', 'Bookkeeper'], 'data export preview')
  requireFeature('data_export')

  // Match the collections and visibility rules used by createDataExport without
  // serializing record values or creating an archive on disk.
  const collections = [
    {
      name: 'customers',
      count: state.customers.filter((customer) => !customer.merged_into).length,
      fieldCategories: ['identity', 'contact details', 'business details', 'preferences', 'record timestamps'],
      includesPersonalInformation: true,
    },
    {
      name: 'tasks',
      count: state.adminTasks.filter((task) => !task.notice_role || activeSession.role === 'Owner' || task.notice_role === activeSession.role).length,
      fieldCategories: ['task descriptions', 'status and priority', 'assignment', 'scheduling', 'record references'],
      includesPersonalInformation: false,
    },
    {
      name: 'legalDocuments',
      count: state.legalDocuments.length,
      fieldCategories: ['document titles', 'legal text', 'document metadata'],
      includesPersonalInformation: false,
    },
    {
      name: 'legalAcknowledgements',
      count: state.legalAcknowledgements.length,
      fieldCategories: ['acknowledgement records', 'user identity', 'timestamps'],
      includesPersonalInformation: true,
    },
    {
      name: 'workflowJobs',
      count: state.workflowJobs.length,
      fieldCategories: ['job type', 'status and retries', 'workflow details', 'record references'],
      includesPersonalInformation: false,
    },
    {
      name: 'supportTickets',
      count: state.supportTickets.length,
      fieldCategories: ['support messages', 'contact details', 'ticket status', 'timestamps'],
      includesPersonalInformation: true,
    },
    {
      name: 'auditEvents',
      count: Math.min(500, state.auditEvents.length),
      fieldCategories: ['event descriptions', 'actor identity', 'event details', 'timestamps'],
      includesPersonalInformation: true,
    },
    {
      name: 'settings',
      count: Object.keys(state.settings || {}).length,
      fieldCategories: ['application preferences', 'setting values', 'timestamps'],
      includesPersonalInformation: false,
    },
  ]
  const collectionCounts = Object.fromEntries(collections.map(({ name, count }) => [name, count]))
  const preview = {
    previewedAt: now(),
    format: 'ZIP archive containing overhead-export.json and README.txt',
    fileNamePattern: 'overhead-export-<timestamp>.zip',
    createsFile: false,
    totalRecords: collections.reduce((total, collection) => total + collection.count, 0),
    containsPersonalInformation: collections.some((collection) => collection.includesPersonalInformation),
    collections,
    notes: [
      'Counts describe the current local data snapshot; they can change before an export is created.',
      'The export contains customer, support, legal acknowledgement, and audit information. Review and protect the completed archive accordingly.',
    ],
  }

  // Keep the audit payload to aggregate metadata only; never copy customer or
  // support record values into the audit log as part of a preview.
  recordAudit('data.export.previewed', 'Data export contents previewed', {
    collectionCounts,
    totalRecords: preview.totalRecords,
    containsPersonalInformation: preview.containsPersonalInformation,
  }, activeSession.email)
  return preview
}

function saveStripeConnection(payload) {
  requireRole(['Owner'], 'Stripe connection setup')
  requireFeature('stripe')
  const input = stripeConfigSchema.parse(payload || {})
  const existing = state.stripeConnections.find((item) => item.mode === input.mode)
  const connection = {
    id: existing?.id || createId('stripe'),
    mode: input.mode,
    client_id_hint: input.clientId ? `${input.clientId.slice(0, 12)}...` : '',
    account_id: input.accountId,
    publishable_key_hint: input.publishableKey ? `${input.publishableKey.slice(0, 12)}...` : '',
    status: input.accountId ? 'Test account noted' : 'Waiting for test account',
    updated_at: now(),
  }
  if (existing) Object.assign(existing, connection)
  else state.stripeConnections.unshift(connection)
  persist()
  recordAudit('stripe.local_prepared', 'Stripe test setup prepared without local payment secrets', { mode: input.mode, accountId: input.accountId, clientIdConfigured: Boolean(input.clientId) })
  return listStripeConnections()
}

function listStripeConnections() {
  requireSession('Stripe connection viewing')
  return [...state.stripeConnections].sort((a, b) => b.updated_at.localeCompare(a.updated_at))
}

function getStripeAuthorizationUrl() {
  requireRole(['Owner'], 'Stripe setup')
  const url = 'https://dashboard.stripe.com/test/apikeys'
  recordAudit('stripe.test_dashboard_opened', 'Stripe test dashboard opened; live checkout and webhooks remain server-side work', {})
  return { url, clientIdConfigured: false, mode: 'test', message: 'Stripe test preparation is browser-only until the server webhook is deployed.' }
}

function importStripeSnapshot(payload = {}) {
  requireRole(['Owner', 'Bookkeeper'], 'Stripe import')
  requireFeature('stripe')
  const input = stripeImportSchema.parse(payload)
  const snapshot = {
    id: createId('stripe_import'),
    account_id: input.accountId,
    business_name: input.businessName,
    manager_email: input.managerEmail || activeSession.email,
    purchased_tier: input.purchasedTier,
    payment_status: input.paymentStatus,
    external_customer_id: input.externalCustomerId,
    external_subscription_id: input.externalSubscriptionId,
    customer_count: input.customerCount,
    subscription_count: input.subscriptionCount,
    invoice_count: input.invoiceCount,
    payment_count: input.paymentCount,
    imported_at: now(),
  }
  state.stripeImports.unshift(snapshot)
  persist()
  recordAudit('stripe.imported', 'Stripe data summary imported', snapshot)
  return listStripeImports()
}

function listStripeImports() {
  requireSession('Stripe import viewing')
  return [...state.stripeImports].sort((a, b) => b.imported_at.localeCompare(a.imported_at))
}

function applyPaymentRecord(payload = {}) {
  requireRole(['Owner', 'Bookkeeper'], 'payment record processing')
  const input = paymentRecordSchema.parse(payload)
  const record = {
    id: createId('payrecord'),
    provider: input.provider,
    manager_email: input.managerEmail || activeSession.email,
    tier: input.tier,
    payment_status: input.paymentStatus,
    external_customer_id: input.externalCustomerId,
    external_subscription_id: input.externalSubscriptionId,
    amount: input.amount,
    currency: input.currency,
    processed_at: now(),
  }
  state.paymentRecords.unshift(record)
  if (['paid', 'trial'].includes(input.paymentStatus)) {
    applySubscription({
      managerEmail: record.manager_email,
      tier: input.tier,
      paymentProvider: input.provider === 'stripe' ? 'stripe' : 'manual',
      paymentStatus: input.paymentStatus,
      externalCustomerId: input.externalCustomerId,
      externalSubscriptionId: input.externalSubscriptionId,
    }, { skipRoleCheck: true })
  }
  persist()
  recordAudit('payment.processed', 'Payment record processed and access updated', record)
  return { paymentRecords: listPaymentRecords(), entitlements: getEntitlementState() }
}

function listPaymentRecords() {
  requireSession('payment record viewing')
  return [...state.paymentRecords].sort((a, b) => b.processed_at.localeCompare(a.processed_at))
}

function getSquareAuthorizationUrl() {
  requireRole(['Owner'], 'Square setup')
  const applicationId = process.env.OVERHEAD_SQUARE_APPLICATION_ID || state.settings.squareApplicationId?.value || ''
  const redirectUri = process.env.OVERHEAD_SQUARE_REDIRECT_URI || state.settings.squareRedirectUri?.value || 'https://developer.squareup.com/apps'
  const scopes = [
    'MERCHANT_PROFILE_READ',
    'PAYMENTS_READ',
    'CUSTOMERS_READ',
    'ITEMS_READ',
    'ORDERS_READ',
  ]
  const url = new URL('https://connect.squareup.com/oauth2/authorize')
  if (applicationId) url.searchParams.set('client_id', applicationId)
  url.searchParams.set('scope', scopes.join(' '))
  url.searchParams.set('session', 'false')
  url.searchParams.set('state', crypto.randomUUID())
  url.searchParams.set('redirect_uri', redirectUri)
  recordAudit('square.oauth_opened', 'Square browser verification started', { scopes })
  return { url: url.toString(), scopes, redirectUri, applicationIdConfigured: Boolean(applicationId) }
}

function saveSquareConnection(payload = {}) {
  requireRole(['Owner'], 'Square setup')
  requireFeature('stripe')
  const input = squareConfigSchema.parse(payload)
  const existing = state.squareConnections.find((item) => item.environment === input.environment)
  const connection = {
    id: existing?.id || createId('square'),
    environment: input.environment,
    application_id_hint: input.applicationId ? `${input.applicationId.slice(0, 10)}...` : '',
    merchant_id: input.merchantId,
    location_id: input.locationId,
    access_token_hash: input.accessToken ? hashValue(input.accessToken) : '',
    refresh_token_hash: input.refreshToken ? hashValue(input.refreshToken) : '',
    status: input.accessToken ? 'Connected' : 'Needs browser verification',
    updated_at: now(),
  }
  if (existing) Object.assign(existing, connection)
  else state.squareConnections.unshift(connection)
  persist()
  recordAudit('square.connected', 'Square connection saved', { merchantId: input.merchantId, environment: input.environment })
  return listSquareConnections()
}

function listSquareConnections() {
  requireSession('Square connection viewing')
  return [...state.squareConnections].sort((a, b) => b.updated_at.localeCompare(a.updated_at))
}

function importSquareSnapshot(payload = {}) {
  requireRole(['Owner', 'Bookkeeper'], 'Square import')
  requireFeature('stripe')
  const input = squareImportSchema.parse(payload)
  const importedAt = now()
  const snapshot = {
    id: createId('square_import'),
    business_name: input.businessName,
    merchant_id: input.merchantId,
    location_name: input.locationName,
    location_id: input.locationId,
    customer_count: input.customerCount,
    catalog_item_count: input.catalogItemCount,
    order_count: input.orderCount,
    payment_count: input.paymentCount,
    imported_at: importedAt,
  }
  state.squareImports.unshift(snapshot)
  if (input.businessName) {
    state.savedFormMemory.customer = {
      ...state.savedFormMemory.customer,
      businessName: input.businessName,
      serviceArea: input.locationName || state.savedFormMemory.customer.serviceArea || '',
      preferredContact: 'Square',
    }
  }
  persist()
  recordAudit('square.imported', 'Square data summary imported', snapshot)
  return listSquareImports()
}

function listSquareImports() {
  requireSession('Square import viewing')
  return [...state.squareImports].sort((a, b) => b.imported_at.localeCompare(a.imported_at))
}

function applySubscription(payload, options = {}) {
  if (!options.skipRoleCheck) requireRole(['Owner'], 'subscription management')
  const input = subscriptionSchema.parse(payload || {})
  if (input.tier === 'cylinder' && !isCylinderDeployment()) throw new Error('Cylinder is available only in the OverHead Cylinder Windows Server application.')
  const createdAt = now()
  const managerEmail = input.managerEmail || activeSession?.email || 'owner@overhead.local'
  const existing = state.subscriptions.find((item) => item.manager_email === managerEmail)
  const subscription = {
    id: existing?.id || createId('sub'),
    subscription_number: existing?.subscription_number || numberedRecord('SUB'),
    manager_email: managerEmail,
    tier: isCylinderDeployment() ? 'cylinder' : input.tier,
    payment_provider: input.paymentProvider,
    payment_status: input.paymentStatus,
    external_customer_id: input.externalCustomerId,
    external_subscription_id: input.externalSubscriptionId,
    trial_ends_at: input.trialEndsAt,
    activated_at: existing?.activated_at || createdAt,
    updated_at: createdAt,
  }
  if (existing) Object.assign(existing, subscription)
  else state.subscriptions.unshift(subscription)
  syncEntitlements(subscription)
  syncUserLicenses(managerEmail)
  persist()
  recordAudit('subscription.applied', 'Plan entitlement applied', {
    managerEmail,
    tier: subscription.tier,
    paymentStatus: input.paymentStatus,
  }, managerEmail)
  if (!activeSession) {
    const plan = planDefinitions[subscription.tier] || planDefinitions.silver
    return {
    activeTier: subscription.tier,
      activePlan: plan,
      subscription,
      allSubscriptions: [...state.subscriptions],
      usage: {
        users: state.userProfiles.length,
        managers: state.managerProfiles.length,
        customers: state.customers.filter((customer) => !customer.merged_into).length,
      },
    }
  }
  return getEntitlementState()
}

function syncEntitlements(subscription) {
  const plan = planDefinitions[subscription.tier] || planDefinitions.silver
  const existing = state.entitlements.find((item) => item.manager_email === subscription.manager_email)
  const entitlement = {
    id: existing?.id || createId('entitlement'),
    manager_email: subscription.manager_email,
    tier: subscription.tier,
    plan_name: plan.name,
    level: plan.level,
    max_users: plan.maxUsers,
    max_customers: plan.maxCustomers,
    features: plan.features,
    active: ['paid', 'trial'].includes(subscription.payment_status),
    updated_at: now(),
  }
  if (existing) Object.assign(existing, entitlement)
  else state.entitlements.unshift(entitlement)
}

function getEntitlementState() {
  requireSession('entitlement viewing')
  const verified = isCylinderDeployment() ? Boolean(activeSession.cylinderAccess?.allowed) : startupLicenseVerification.status === 'active'
  const subscription = verified && !isCylinderDeployment() ? currentSubscription() : null
  const plan = verified && !isCylinderDeployment() ? currentPlan() : null
  return {
    verification: activeSession.licenseVerification || { status: 'demo', reason: startupLicenseVerification.reason },
    activeTier: verified ? (isCylinderDeployment() ? 'cylinder' : subscription?.tier || '') : '',
    activePlan: plan,
    subscription,
    allSubscriptions: [...state.subscriptions],
    usage: {
      users: state.userProfiles.length,
      managers: state.managerProfiles.length,
      customers: state.customers.filter((customer) => !customer.merged_into).length,
    },
  }
}

function saveBillingProfile(payload = {}) {
  requireRole(['Owner'], 'billing profile management')
  const input = billingProfileSchema.parse(payload)
  if (!input.consentToRecurringBilling) throw new Error('Recurring billing consent is required for subscription plans.')
  if (!input.cancellationPathAcknowledged) throw new Error('Cancellation path acknowledgement is required.')
  if (!input.billingPolicyAcknowledged) throw new Error('Acknowledgement of the Subscription Billing & Authorization Policy is required.')
  const managerEmail = input.managerEmail || activeSession?.email || 'owner@overhead.local'
  const existing = state.billingProfiles.find((item) => item.manager_email === managerEmail)
  const profile = {
    id: existing?.id || createId('billing'),
    manager_email: managerEmail,
    legal_name: input.legalName,
    billing_email: input.billingEmail,
    phone: input.phone,
    address: {
      line1: input.addressLine1,
      line2: input.addressLine2,
      city: input.city,
      region: input.region,
      postal_code: input.postalCode,
      country: input.country,
    },
    tax_id_type: input.taxIdType,
    tax_id_last4: input.taxIdLast4,
    invoice_terms: input.invoiceTerms,
    invoice_footer: input.invoiceFooter,
    consent_to_recurring_billing: input.consentToRecurringBilling,
    cancellation_path_acknowledged: input.cancellationPathAcknowledged,
    billing_policy_acknowledged: input.billingPolicyAcknowledged,
    updated_at: now(),
  }
  state.savedFormMemory.billing = {
    legalName: input.legalName,
    billingEmail: input.billingEmail,
    phone: input.phone,
    addressLine1: input.addressLine1,
    addressLine2: input.addressLine2,
    city: input.city,
    region: input.region,
    postalCode: input.postalCode,
    country: input.country,
    taxIdType: input.taxIdType,
    invoiceTerms: input.invoiceTerms,
    invoiceFooter: input.invoiceFooter,
  }
  if (existing) Object.assign(existing, profile)
  else state.billingProfiles.unshift(profile)
  persist()
  recordAudit('billing.profile_saved', 'Billing profile saved', {
    managerEmail,
    legalName: input.legalName,
    billingEmail: input.billingEmail,
    taxIdType: input.taxIdType,
  }, managerEmail)
  return listBillingProfiles()
}

function listBillingProfiles() {
  requireSession('billing profile viewing')
  return [...state.billingProfiles].sort((a, b) => b.updated_at.localeCompare(a.updated_at))
}

async function createSupportTicket(payload = {}) {
  requireRole(['Owner', 'Front Desk', 'Support', 'Customer'], 'support ticket creation')
  const createdAt = now()
  const ticket = {
    id: createId('support'),
    customer_id: payload.customerId || null,
    subject: String(payload.subject || 'Support request').trim(),
    priority: String(payload.priority || 'Normal').trim(),
    status: 'Open',
    details: String(payload.details || '').trim(),
    created_at: createdAt,
    updated_at: createdAt,
  }
  state.supportTickets.unshift(ticket)
  persist()
  if (activeSession?.firebaseIdToken && activeSession?.firebaseUid) {
    const workspaceId = state.userProfiles.find((item) => item.email === activeSession.email)?.workspace_id
    if (workspaceId) {
      await writeFirestoreDocument(`workspaces/${workspaceId}/support_tickets/${ticket.id}`, {
        workspace_id: workspaceId, created_by: activeSession.firebaseUid, customer_id: ticket.customer_id || '', subject: ticket.subject, priority: ticket.priority, status: ticket.status, details: ticket.details, created_at: ticket.created_at, updated_at: ticket.updated_at,
      }, activeSession.firebaseIdToken)
    }
  }
  recordAudit('support.ticket_created', 'Support ticket created', { id: ticket.id, subject: ticket.subject })
  return [...state.supportTickets]
}

async function listSharedSupportTickets() {
  requireSession('shared support ticket viewing')
  if (!activeSession?.firebaseIdToken) return []
  const workspaceId = state.userProfiles.find((item) => item.email === activeSession.email)?.workspace_id
  if (!workspaceId) return []
  return listFirestoreDocuments(`workspaces/${workspaceId}/support_tickets`, activeSession.firebaseIdToken)
}

function buildOfficeChecklist() {
  requireSession('office checklist viewing')
  const health = getHealth()
  const checklist = [
    { id: 'profile', label: 'Owner profile created', status: state.userProfiles.length ? 'Done' : 'Open' },
    { id: 'plan', label: 'Plan entitlement active', status: currentSubscription() ? 'Done' : 'Open' },
    { id: 'customers', label: 'First customer record added', status: state.customers.some((customer) => !customer.merged_into) ? 'Done' : 'Open' },
    { id: 'backup', label: 'Backup available', status: health.backupCount ? 'Done' : 'Open' },
    { id: 'legal', label: 'Terms acknowledged', status: state.legalAcknowledgements.length ? 'Done' : 'Open' },
    { id: 'risk', label: 'Fraud/risk queue reviewed', status: health.openFraudSignalCount ? 'Review' : 'Done' },
    { id: 'stripe', label: 'Stripe setup checked', status: health.stripeConnectionCount ? 'Done' : 'Optional' },
  ]
  return checklist
}

function createQuickNote(payload = {}) {
  requireRole(['Owner', 'Front Desk', 'Support'], 'quick note creation')
  const title = String(payload.title || 'Quick note').trim()
  const details = String(payload.details || '').trim()
  const createdAt = now()
  const task = {
    id: createId('task'),
    customer_id: payload.customerId || null,
    title,
    area: 'Notes',
    status: 'Open',
    priority: 'Normal',
    due_at: createdAt,
    protected: 0,
    created_at: createdAt,
    updated_at: createdAt,
  }
  state.adminTasks.unshift(task)
  persist()
  recordAudit('note.created', 'Quick note created', { id: task.id, title, details })
  return listTasks()
}

async function createFillablePdf(payload = {}) {
  requireRole(['Owner', 'Front Desk', 'Support'], 'fillable PDF generation')
  const input = pdfRequestSchema.parse(payload)
  const customer = state.customers.find((item) => item.id === input.customerId && !item.merged_into) || state.customers.find((item) => !item.merged_into)
  const outputDir = path.join(dataRoot, 'pdfs')
  fs.mkdirSync(outputDir, { recursive: true })
  const pdfPath = path.join(outputDir, `overhead-${input.packetType}-${new Date().toISOString().replace(/[:.]/g, '-')}.pdf`)

  const pdfDoc = await PDFDocument.create()
  const page = pdfDoc.addPage([612, 792])
  const form = pdfDoc.getForm()
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica)
  const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold)
  page.drawText('OverHead Customer Intake Packet', { x: 48, y: 735, size: 20, font: bold, color: rgb(0.06, 0.09, 0.13) })
  page.drawText('Fill, review, and attach this packet to the customer record.', { x: 48, y: 708, size: 10, font, color: rgb(0.32, 0.4, 0.42) })

  const fields = [
    ['Business Name', customer?.business_name || '', 660],
    ['Owner Name', customer?.owner_name || '', 610],
    ['Email', customer?.email || '', 560],
    ['Industry', customer?.industry || '', 510],
    ['Service Area', customer?.service_area || '', 460],
    ['Requested Work', '', 410],
    ['Quote Notes', '', 340],
    ['Approval Notes', '', 270],
  ]

  fields.forEach(([label, value, y]) => {
    page.drawText(label, { x: 48, y: y + 24, size: 10, font: bold, color: rgb(0.06, 0.09, 0.13) })
    const field = form.createTextField(label.toLowerCase().replace(/\s+/g, '_'))
    field.setText(value)
    field.addToPage(page, { x: 48, y, width: 516, height: label.includes('Notes') || label.includes('Work') ? 54 : 30 })
  })

  const reviewed = form.createCheckBox('owner_review_required')
  reviewed.addToPage(page, { x: 48, y: 218, width: 14, height: 14 })
  page.drawText('Owner review required before sending to customer', { x: 70, y: 219, size: 10, font })

  const saved = await pdfDoc.save()
  fs.writeFileSync(pdfPath, saved)
  recordAudit('pdf.created', 'Fillable PDF created', { pdfPath, packetType: input.packetType, customerId: customer?.id || '' })
  return { pdfPath, createdAt: now() }
}

async function createSubscriptionReceipt() {
  requireRole(['Owner', 'Bookkeeper'], 'subscription receipt generation')
  const subscription = currentSubscription()
  if (!subscription) throw new Error('There is no active plan record to summarize yet.')
  const plan = currentPlan()
  const billing = state.billingProfiles.find((item) => item.manager_email === subscription.manager_email) || {}
  const licenses = state.licenses.filter((item) => item.manager_email === subscription.manager_email)
  const outputDir = path.join(dataRoot, 'pdfs')
  fs.mkdirSync(outputDir, { recursive: true })
  const pdfPath = path.join(outputDir, `overhead-subscription-receipt-${new Date().toISOString().replace(/[:.]/g, '-')}.pdf`)
  const pdf = await PDFDocument.create()
  const page = pdf.addPage([612, 792])
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold)
  const ink = rgb(0.06, 0.09, 0.13)
  const muted = rgb(0.32, 0.4, 0.42)
  let y = 742
  const row = (label, value) => {
    page.drawText(label, { x: 48, y, size: 9, font: bold, color: ink })
    page.drawText(String(value || 'Not available').slice(0, 82), { x: 205, y, size: 9, font, color: ink })
    page.drawLine({ start: { x: 48, y: y - 7 }, end: { x: 564, y: y - 7 }, thickness: 0.4, color: rgb(0.82, 0.85, 0.88) })
    y -= 24
  }
  page.drawText('OverHead Subscription Receipt & Account Summary', { x: 48, y, size: 18, font: bold, color: ink })
  y -= 20
  page.drawText('Letter-size account record generated by OverHead. Keep with your business records.', { x: 48, y, size: 9, font, color: muted })
  y -= 34
  row('Receipt generated', now())
  row('Business', billing.legal_name || activeSession.email)
  row('Billing email', billing.billing_email || subscription.manager_email)
  row('Plan', `${plan.name} — ${plan.level}`)
  row('Subscription number', subscription.subscription_number)
  row('Payment status', subscription.payment_status)
  row('Payment provider', subscription.payment_provider || 'Stripe')
  row('Stripe customer reference', subscription.external_customer_id || 'Pending Stripe confirmation')
  row('Stripe subscription reference', subscription.external_subscription_id || 'Pending Stripe confirmation')
  row('Plan includes', plan.features.join(', '))
  y -= 4
  page.drawText('Assigned workspace licenses', { x: 48, y, size: 11, font: bold, color: ink })
  y -= 19
  if (!licenses.length) page.drawText('License records will appear after the next entitlement refresh.', { x: 48, y, size: 9, font, color: muted })
  licenses.slice(0, 7).forEach((license) => {
    page.drawText(`${license.holder_name || license.email} — ${license.tier} — ${license.status}`, { x: 48, y, size: 9, font, color: ink })
    y -= 15
  })
  y -= 10
  page.drawText('Payment note', { x: 48, y, size: 10, font: bold, color: ink })
  y -= 15
  page.drawText('Stripe is the authoritative processor record for card transactions. This OverHead receipt summarizes the plan, access,', { x: 48, y, size: 8, font, color: muted })
  y -= 12
  page.drawText('billing references, and assigned licenses connected to this workspace at the time this document was generated.', { x: 48, y, size: 8, font, color: muted })
  const saved = await pdf.save()
  fs.writeFileSync(pdfPath, saved)
  recordAudit('billing.receipt_created', 'Subscription receipt PDF created', { pdfPath, tier: subscription.tier, subscriptionNumber: subscription.subscription_number })
  return { pdfPath, createdAt: now() }
}

async function createOperationalDocument(payload = {}) {
  const type = String(payload.type || ''); const id = String(payload.id || '')
  const definitions = { quote: { rows: state.quotes, roles: ['Owner', 'Front Desk'], title: 'Quote' }, invoice: { rows: state.invoices, roles: ['Owner', 'Front Desk', 'Bookkeeper'], title: 'Invoice' } }
  const definition = definitions[type]; if (!definition) throw new Error('Choose a quote or invoice document type.')
  requireRole(definition.roles, `${type} document generation`)
  const record = definition.rows.find((item) => item.id === id); if (!record) throw new Error('That record was not found.')
  const customer = state.customers.find((item) => item.id === record.customer_id) || {}
  const outputDir = path.join(dataRoot, 'pdfs'); fs.mkdirSync(outputDir, { recursive: true })
  const pdfPath = path.join(outputDir, `overhead-${type}-${record.id}.pdf`)
  const pdf = await PDFDocument.create(); const page = pdf.addPage([612, 792]); const font = await pdf.embedFont(StandardFonts.Helvetica); const bold = await pdf.embedFont(StandardFonts.HelveticaBold)
  const ink = rgb(0.06, 0.09, 0.13); let y = 740
  page.drawText(`OverHead ${definition.title}`, { x: 48, y, size: 22, font: bold, color: ink }); y -= 42
  const row = (label, value) => { page.drawText(label, { x: 48, y, size: 10, font: bold, color: ink }); page.drawText(String(value || 'Not provided').slice(0, 76), { x: 205, y, size: 10, font, color: ink }); y -= 28 }
  row('Record number', record.id); row('Status', record.status); row('Customer', customer.business_name || customer.owner_name); row('Customer email', customer.email); row('Title', record.title); row('Amount', `$${Number(record.amount || 0).toFixed(2)}`); row(type === 'invoice' ? 'Due date' : 'Notes', type === 'invoice' ? record.due_date : record.notes)
  page.drawText('Generated locally by OverHead. Review details before sending to a customer.', { x: 48, y: 100, size: 9, font, color: rgb(0.32, 0.4, 0.42) })
  fs.writeFileSync(pdfPath, await pdf.save()); record.document_path = pdfPath; record.updated_at = now(); persist(); recordAudit(`${type}.document_created`, `${type} PDF created`, { id, pdfPath }); return { pdfPath, createdAt: now() }
}

function createDataRequest(payload = {}) {
  requireRole(['Owner', 'Support'], 'data request management')
  const input = dataRequestSchema.parse(payload)
  const request = {
    id: createId('datareq'),
    request_type: input.requestType,
    subject_email: input.subjectEmail || 'owner@overhead.local',
    status: 'Open',
    notes: input.notes,
    created_at: now(),
    updated_at: now(),
  }
  state.dataRequests.unshift(request)
  persist()
  recordAudit('compliance.data_request', 'Data request created', request)
  return listDataRequests()
}

function listDataRequests() {
  requireSession('privacy request viewing')
  return [...state.dataRequests].sort((a, b) => b.updated_at.localeCompare(a.updated_at))
}

function completeDataDeletion(payload = {}) {
  requireRole(['Owner'], 'data deletion')
  const input = dataDeletionSchema.parse(payload)
  const request = state.dataRequests.find((item) => item.id === input.requestId)
  if (!request || request.request_type !== 'delete' || request.status !== 'Open') throw new Error('Open deletion request not found.')
  if (!request.subject_email || request.subject_email.endsWith('@overhead.local')) throw new Error('A customer email is required before local deletion can be completed.')
  const affectedCustomers = state.customers.filter((customer) => customer.email === request.subject_email)
  if (!affectedCustomers.length) throw new Error('No local customer record matches this deletion request.')
  const backup = createBackup()
  const customerIds = new Set(affectedCustomers.map((customer) => customer.id))
  const documentRoot = path.resolve(path.join(dataRoot, 'documents')) + path.sep
  const removedDocuments = state.documents.filter((document) => customerIds.has(document.customer_id))
  removedDocuments.forEach((document) => {
    const documentPath = path.resolve(document.stored_path || '')
    if (documentPath.startsWith(documentRoot) && fs.existsSync(documentPath)) fs.unlinkSync(documentPath)
  })
  state.customers = state.customers.filter((customer) => !customerIds.has(customer.id))
  state.documents = state.documents.filter((document) => !customerIds.has(document.customer_id))
  state.workflowPreferences = state.workflowPreferences.filter((item) => !customerIds.has(item.customer_id))
  state.appointments = state.appointments.filter((item) => !customerIds.has(item.customer_id))
  state.quotes = state.quotes.filter((item) => !customerIds.has(item.customer_id))
  state.invoices = state.invoices.filter((item) => !customerIds.has(item.customer_id))
  state.adminTasks = state.adminTasks.filter((item) => !customerIds.has(item.customer_id))
  request.status = 'Completed'
  request.completed_at = now()
  request.updated_at = now()
  recordAudit('compliance.data_deleted', 'Local customer data deletion completed', { requestId: request.id, customerCount: affectedCustomers.length, documentCount: removedDocuments.length, safetyBackupPath: backup.backupPath })
  persist()
  return { customerCount: affectedCustomers.length, documentCount: removedDocuments.length, safetyBackupPath: backup.backupPath }
}

function getComplianceSummary() {
  requireSession('compliance viewing')
  const required = ['Terms of Use', 'Privacy Notice', 'Acceptable Use Policy', 'AI Use Disclosure', 'Data Retention Policy', 'Support Policy', 'Subscription Billing & Authorization Policy', 'Free Trial Policy', 'Cancellation & Prorated Refund Policy', 'Workspace License & Access Policy']
  const acknowledged = new Set(state.legalAcknowledgements.map((ack) => ack.title))
  const missing = required.filter((title) => !acknowledged.has(title))
  return {
    status: missing.length ? 'Needs acknowledgement' : 'Operational',
    requiredDocuments: required,
    missingDocuments: missing,
    legalAcknowledgementCount: state.legalAcknowledgements.length,
    openDataRequests: state.dataRequests.filter((request) => request.status === 'Open').length,
    retentionDays: state.settings.retentionDays?.value || 365,
    exportAllowed: state.appToggles.allowDataExport,
    encryptedAtRest: fs.existsSync(dbPath) && fs.readFileSync(dbPath, 'utf8').startsWith('safeStorage:v1:'),
    aggregate: {
      customers: state.customers.filter((customer) => !customer.merged_into).length,
      users: state.userProfiles.length,
      managers: state.managerProfiles.length,
      auditEvents: state.auditEvents.length,
      fraudSignals: state.fraudSignals.length,
      supportTickets: state.supportTickets.length,
    },
  }
}

function readRestorePackage(filePath) {
  if (!filePath || typeof filePath !== 'string') throw new Error('Restore file path is required.')
  const resolved = path.resolve(filePath)
  if (!fs.existsSync(resolved)) throw new Error('Restore file not found.')
  const fileText = fs.readFileSync(resolved, 'utf8')
  const parsed = JSON.parse(decryptStore(fileText))
  const valid = validRestoreState(parsed)
  return { valid, schema: parsed?.schema || 'unknown', filePath: resolved, parsed }
}

function validateRestorePackage(filePath) {
  requireRole(['Owner'], 'restore validation')
  requireFeature('restore_validation')
  const validation = readRestorePackage(filePath)
  recordAudit('restore.validated', validation.valid ? 'Restore package validated' : 'Restore package rejected', { filePath: validation.filePath, valid: validation.valid })
  return { valid: validation.valid, schema: validation.schema, filePath: validation.filePath }
}

function validRestoreState(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || parsed.schema !== 'overhead-local-store-v2') return false
  // Missing newer collections may use defaults; present collections must be valid.
  if (!Array.isArray(parsed.customers) || !Array.isArray(parsed.adminTasks) || !Array.isArray(parsed.userProfiles)) return false
  return Object.entries(defaultState()).every(([key, value]) => {
    if (!(key in parsed)) return true
    if (Array.isArray(value)) return Array.isArray(parsed[key]) && parsed[key].every(row => row && typeof row === 'object' && !Array.isArray(row))
    if (value && typeof value === 'object') return parsed[key] && typeof parsed[key] === 'object' && !Array.isArray(parsed[key])
    return typeof parsed[key] === typeof value
  })
}

function restoreFromPackage(payload = {}) {
  requireRole(['Owner'], 'restore execution')
  requireFeature('restore_validation')
  const input = restoreSchema.parse(payload)
  const validation = readRestorePackage(input.filePath)
  recordAudit('restore.validated', validation.valid ? 'Restore package validated' : 'Restore package rejected', { filePath: validation.filePath, valid: validation.valid })
  if (!validation.valid) throw new Error('Restore package was rejected.')
  const backup = createBackup()
  const restored = upgradeState(validation.parsed)
  state = restored
  seed()
  recordAudit('restore.completed', 'Local workspace restored from validated package', { filePath: validation.filePath, safetyBackupPath: backup.backupPath })
  persist()
  activeSession = null
  return { restored: true, safetyBackupPath: backup.backupPath }
}

async function createSupportBundle(integrityReport = null) {
  requireRole(['Owner', 'Support'], 'support bundle creation')
  requireFeature('support_bundle')
  const session = activeSession
  const store = state
  const bundleDir = path.join(dataRoot, 'support-bundles')
  fs.mkdirSync(bundleDir, { recursive: true })
  const bundleName = `overhead-support-${new Date().toISOString().replace(/[:.]/g, '-')}-${crypto.randomBytes(4).toString('hex')}.zip`
  const bundlePath = path.join(bundleDir, bundleName)
  const temporaryBundlePath = `${bundlePath}.partial`
  const zip = new AdmZip()
  zip.addFile('health.json', Buffer.from(JSON.stringify(getHealth(), null, 2)))
  zip.addFile('audit-events.json', Buffer.from(JSON.stringify(listAuditEvents(100), null, 2)))
  zip.addFile('tasks.json', Buffer.from(JSON.stringify(listTasks(), null, 2)))
  zip.addFile('customers.json', Buffer.from(JSON.stringify(listCustomers(), null, 2)))
  if (integrityReport) zip.addFile('integrity-report.json', Buffer.from(JSON.stringify(integrityReport, null, 2)))
  // Diagnostics must not export passwords, verification codes, or provider sessions.
  if (state.appToggles.supportBundleIncludesStore) {
    const supportState = {
      schema: state.schema, createdAt: state.createdAt, updatedAt: state.updatedAt,
      customerSync: state.customerSync, appToggles: state.appToggles,
      counts: Object.fromEntries(Object.entries(state).filter(([, value]) => Array.isArray(value)).map(([key, value]) => [key, value.length])),
    }
    zip.addFile('overhead-store.json', Buffer.from(JSON.stringify(supportState, null, 2)))
  }
  // AdmZip's sync writer compresses the whole archive on Electron's main
  // thread. Its async encoder yields during compression; write to a temporary
  // path and rename only after the complete archive is safely on disk.
  try {
    await zip.writeZipPromise(temporaryBundlePath)
    if (activeSession !== session || state !== store) throw new Error('The account changed while the support bundle was being prepared. Sign in and retry.')
    fs.renameSync(temporaryBundlePath, bundlePath)
  } catch (error) {
    try { fs.rmSync(temporaryBundlePath, { force: true }) } catch {}
    throw error
  }

  const createdAt = now()
  state.supportTickets.unshift({
    id: createId('support'),
    customer_id: null,
    subject: 'Support bundle created',
    priority: 'Normal',
    status: 'Ready',
    details: bundlePath,
    created_at: createdAt,
    updated_at: createdAt,
  })
  persist()
  recordAudit('support.bundle_created', 'Support bundle created', { bundlePath })
  return { bundlePath, createdAt }
}

function persistIntegritySnapshot(report, appVersion = '0.1.0') {
  const status = report?.status === 'clean' ? 'clean' : 'attention'
  const snapshot = {
    id: createId('integrity'),
    snapshot_type: 'runtime',
    app_version: appVersion,
    file_manifest: JSON.stringify(report?.files || []),
    signature_status: status,
    created_at: now(),
  }
  state.integritySnapshots.unshift(snapshot)
  state.integritySnapshots = state.integritySnapshots.slice(0, 100)
  persist()
  if (status !== 'clean') {
    recordAudit('integrity.attention', 'Runtime integrity attention needed', report || {})
  }
  return snapshot
}

function getHealth() {
  if (!activeSession) {
    return {
      status: state ? 'locked' : 'starting',
      dataRoot,
      databaseExists: Boolean(dbPath && fs.existsSync(dbPath)),
      encryptedAtRest: Boolean(dbPath && fs.existsSync(dbPath) && fs.readFileSync(dbPath, 'utf8').startsWith('safeStorage:v1:')),
      locked: true,
      deploymentMode: isCylinderDeployment() ? 'cylinder' : 'desktop',
      deviceName: os.hostname(),
    }
  }
  return {
    status: 'ready',
    dataRoot,
    databasePath: dbPath,
    databaseExists: fs.existsSync(dbPath),
    encryptedAtRest: fs.existsSync(dbPath) && fs.readFileSync(dbPath, 'utf8').startsWith('safeStorage:v1:'),
    customerCount: state.customers.filter((customer) => !customer.merged_into).length,
    taskCount: state.adminTasks.length,
    auditCount: state.auditEvents.length,
    backupCount: fs.existsSync(path.join(dataRoot, 'backups')) ? fs.readdirSync(path.join(dataRoot, 'backups')).length : 0,
    supportBundleCount: fs.existsSync(path.join(dataRoot, 'support-bundles')) ? fs.readdirSync(path.join(dataRoot, 'support-bundles')).length : 0,
    exportCount: fs.existsSync(path.join(dataRoot, 'exports')) ? fs.readdirSync(path.join(dataRoot, 'exports')).length : 0,
    pdfCount: fs.existsSync(path.join(dataRoot, 'pdfs')) ? fs.readdirSync(path.join(dataRoot, 'pdfs')).length : 0,
    queuedJobCount: state.workflowJobs.filter((job) => job.status === 'Queued').length,
    openFraudSignalCount: state.fraudSignals.filter((signal) => signal.status === 'Open').length,
    stripeConnectionCount: state.stripeConnections.length,
    squareConnectionCount: state.squareConnections.length,
    squareImportCount: state.squareImports.length,
    paymentRecordCount: state.paymentRecords.length,
    billingProfileCount: state.billingProfiles.length,
    activeTier: isCylinderDeployment() ? (activeSession.cylinderAccess?.allowed ? 'cylinder' : '') : startupLicenseVerification.status === 'active' ? currentSubscription()?.tier || '' : '',
    licenseVerification: activeSession.licenseVerification || { status: startupLicenseVerification.status, reason: startupLicenseVerification.reason },
    deploymentMode: isCylinderDeployment() ? 'cylinder' : 'desktop',
    deviceName: os.hostname(),
  }
}

module.exports = {
  acknowledgeLegal,
  createBackup,
  listBackups,
  verifyBackup,
  previewBackupRestore,
  createCustomer,
  mergeCustomers,
  createAppointment,
  createQuote,
  createInvoice,
  createExpense,
  listExpenses,
  updateExpenseStatus,
  setExpenseBudget,
  getExpenseSummary,
  updateOperationalStatus,
  assignOperationalCustomer,
  connectMicrosoft,
  previewMicrosoftImport,
  importMicrosoftPreview,
  undoMicrosoftImport,
  applyCustomerPlaybook,
  buildGuidedLaunchPlan,
  previewDataExport,
  createDataExport,
  attachCustomerDocument,
  annotateStoredPdf,
  createDataRequest,
  completeDataDeletion,
  createQuickNote,
  createFillablePdf,
  createOperationalDocument,
  createSubscriptionReceipt,
  createApprovalRequest,
  createSupportBundle,
  createSupportTicket,
  createCustomerPortalInvite,
  createEmbeddedCheckout,
  startFreeGoldTrial,
  cancelSubscriptionWithUnusedTimeRefund,
  createStaffAccount,
  cylinderManagement,
  createEmployeeLicense,
  decideApprovalRequest,
  getBootstrap,
  getComplianceSummary,
  getRemoteEntitlements,
  getStripeConnectorStatus,
  syncStripeBilling,
  getRemoteBillingActivity,
  getEntitlementState,
  getHealth,
  getDeveloperWorkspace,
  getStoredDocumentPath,
  exportDocumentBundle,
  searchStoredDocumentContents,
  getRememberedSignIn,
  checkSignInUsername,
  requestPasswordResetEmail,
  resumeRememberedSession,
  getStripeAuthorizationUrl,
  getSquareAuthorizationUrl,
  initBackend,
  listAuditEvents,
  listApprovalRequests,
  listBillingProfiles,
  listCustomers,
  syncCustomersWithWorkspace,
  listDataRequests,
  listDocuments,
  listFraudSignals,
  listLicenses,
  listMicrosoftConnections,
  listEmployeeLicenses,
  listStripeConnections,
  listStripeImports,
  listSquareConnections,
  listSquareImports,
  listSharedSupportTickets,
  listTasks,
  listFeatureRecords,
  upsertFeatureRecord,
  updateFeatureRecordStatuses,
  deleteFeatureRecord,
  listUserProfiles,
  listWorkflowJobs,
  lockSession,
  listDeviceSessions,
  revokeDeviceSession,
  persistIntegritySnapshot,
  processDueJobs,
  queueWorkflowJob,
  retryWorkflowJob,
  recordFraudSignal,
  recordDeveloperEditorLaunch,
  saveStripeConnection,
  saveSquareConnection,
  saveBillingProfile,
  setDeveloperEditor,
  setDeveloperWorkspace,
  registerSharedProfile,
  registerCustomerAccess,
  signInSharedProfile,
  importSquareSnapshot,
  importStripeSnapshot,
  applyPaymentRecord,
  listPaymentRecords,
  registerProfile,
  verifyEmail,
  signIn,
  applySubscription,
  buildOfficeChecklist,
  resetPassword,
  changeSignInCredentials,
  updateToggle,
  updateSetting,
  updateTaskStatus,
  updateUserProfile,
  refreshUserLicense,
  updateEmployeeLicense,
  validateRestorePackage,
  restoreFromPackage,
}
