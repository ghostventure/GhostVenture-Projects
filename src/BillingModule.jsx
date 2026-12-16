import { useCallback, useEffect, useRef, useState } from 'react'
import { BadgeCheck, Check, CreditCard, FileText, LockKeyhole, ReceiptText, RefreshCw, ShieldCheck, Sparkles } from 'lucide-react'
import './BillingModule.css'

export const planTiers = [
  { id: 'silver', name: 'Silver', level: 'Basic', audience: 'Solo owner or lean front desk', price: '$59/mo', additionalSeatPrice: '$29, then $14.99 minimum/mo', summary: 'Basic office control priced for one small shop that needs order without adding five subscriptions.', features: ['1 included user seat', '250 customer records', 'Task queue', 'Basic backups', 'Support bundle'] },
  { id: 'gold', name: 'Gold', level: 'Advanced', audience: 'Busy local service office', price: '$129/mo', additionalSeatPrice: '$64, $32, $16, then $14.99 minimum/mo', summary: 'Advanced workflow support for offices that would otherwise stack scheduling, CRM, and helpdesk tools.', features: ['1 included user seat', '1,500 customer records', 'Workflow automation', 'Legal center', 'Priority support'] },
  { id: 'black', name: 'Black', level: 'Premium', audience: 'High-touch business with sensitive records', price: '$299/mo', additionalSeatPrice: '$149, $74, $37, $18, then $14.99 minimum/mo', summary: 'Premium protection and recovery for sensitive records, higher-volume offices, and white-glove setup.', features: ['1 included user seat', '10,000 customer records', 'Encrypted local store', 'Audit ledger', 'Concierge setup'] },
]

const initialBilling = {
  legalName: '', billingEmail: '', phone: '', addressLine1: '', addressLine2: '', city: '', region: '', postalCode: '', country: 'US',
  taxIdType: '', taxIdLast4: '', invoiceTerms: 'Due on receipt', invoiceFooter: 'Thank you for using OverHead.',
  consentToRecurringBilling: false, cancellationPathAcknowledged: false, billingPolicyAcknowledged: false, freeTrialPolicyAcknowledged: false,
}

function tierRank(tier = 'silver') {
  return { silver: 1, gold: 2, black: 3 }[tier] || 0
}

function isUnlocked(planId, activeTier) {
  return tierRank(activeTier) >= tierRank(planId)
}

function displayError(error, fallback) {
  const message = String(error?.message || error || fallback).replace(/^Error invoking remote method '[^']+':\s*Error:\s*/i, '').replace(/^Error:\s*/i, '')
  if (/OPERATION_NOT_ALLOWED|BILLING_NOT_ENABLED/i.test(message)) return 'Billing is not enabled for this OverHead account yet. Check Firebase Authentication and billing setup, then try again.'
  return message || fallback
}

export default function BillingModule({ backendState, draftSession, session, refreshBackend, setOperationNotice }) {
  const saved = backendState?.savedFormMemory?.billing || {}
  const [moduleView, setModuleView] = useState('subscription')
  const [activePlan, setActivePlan] = useState(() => backendState?.entitlements?.activeTier || 'silver')
  const [billing, setBilling] = useState(() => ({ ...initialBilling, ...saved, billingEmail: saved.billingEmail || draftSession?.email || '' }))
  const [checkout, setCheckout] = useState(null)
  const [billingError, setBillingError] = useState('')
  const [billingNotice, setBillingNotice] = useState('')
  const [billingBusy, setBillingBusy] = useState(false)
  const [billingActivity, setBillingActivity] = useState([])
  const [billingActivityStatus, setBillingActivityStatus] = useState('idle')
  const [billingActivityError, setBillingActivityError] = useState('')
  const billingActionRef = useRef(false)
  const billingActivityRequestRef = useRef(false)
  const billingActivityRefreshPendingRef = useRef(false)
  const verifiedPlan = backendState?.entitlements?.verification?.status === 'active'
  const activeTier = verifiedPlan ? backendState?.entitlements?.activeTier || '' : ''
  const demoMode = backendState?.entitlements?.verification?.status === 'demo'
  useEffect(() => { if (verifiedPlan && activeTier) setActivePlan(activeTier) }, [activeTier, verifiedPlan])
  useEffect(() => window.overheadBackend?.onBillingNavigate?.((section) => {
    if (['subscription', 'payments', 'licenses'].includes(section)) setModuleView(section)
  }), [])
  const currentPlan = planTiers.find((plan) => plan.id === activeTier) || null
  const selectedPlan = planTiers.find((plan) => plan.id === activePlan) || planTiers[0]
  const allPlans = planTiers.map((plan) => ({ ...plan, unlocked: verifiedPlan && isUnlocked(plan.id, activeTier) }))
  const recentBillingActivity = [...billingActivity].sort((left, right) => (Date.parse(right[1] || '') || 0) - (Date.parse(left[1] || '') || 0))

  const postNotice = useCallback((message) => {
    setBillingNotice(message)
    setOperationNotice(message)
  }, [setOperationNotice])

  function beginBillingAction() {
    if (billingActionRef.current) return false
    billingActionRef.current = true
    setBillingError('')
    setBillingBusy(true)
    return true
  }

  function finishBillingAction() {
    billingActionRef.current = false
    setBillingBusy(false)
  }

  function updateBilling(key, value) {
    setBilling((current) => ({ ...current, [key]: value }))
  }

  async function persistBillingProfile() {
    if (!window.overheadBackend?.saveBillingProfile) throw new Error('The secure billing profile service is unavailable in this build.')
    await window.overheadBackend.saveBillingProfile({ ...billing, managerEmail: draftSession?.email || 'owner@overhead.local' })
  }

  async function saveBillingAndTier() {
    if (!beginBillingAction()) return
    try {
      await persistBillingProfile()
      postNotice('Billing profile saved. Your selected tier is ready for secure checkout.')
      await refreshBackend()
    } catch (error) {
      setBillingError(displayError(error, 'The billing profile could not be saved.'))
    } finally {
      finishBillingAction()
    }
  }

  async function openEmbeddedCheckout() {
    if (!beginBillingAction()) return
    try {
      await persistBillingProfile()
      if (!window.overheadBackend?.createEmbeddedCheckout) throw new Error('The secure billing service is not available in this build yet.')
      const result = await window.overheadBackend.createEmbeddedCheckout({ tier: activePlan, acceptBillingPolicy: billing.billingPolicyAcknowledged })
      if (result.alreadySubscribed) {
        postNotice(result.message || 'This workspace already has the selected plan. No new charge was created.')
        return
      }
      setCheckout(result)
    } catch (error) {
      setBillingError(displayError(error, 'Secure checkout could not be opened.'))
    } finally {
      finishBillingAction()
    }
  }

  async function startFreeGoldTrial() {
    if (!billing.freeTrialPolicyAcknowledged) {
      setBillingError('Review and accept the Free Trial Policy before starting the trial.')
      return
    }
    if (!window.confirm('Start your one free 90-day Gold trial? No card is required and no charge will be made.')) return
    if (!beginBillingAction()) return
    try {
      if (!window.overheadBackend?.startFreeGoldTrial) throw new Error('The secure free-trial service is not available in this build yet.')
      const result = await window.overheadBackend.startFreeGoldTrial({ acceptTrialPolicy: billing.freeTrialPolicyAcknowledged })
      await window.overheadBackend?.getRemoteEntitlements?.()
      await refreshBackend()
      setActivePlan('gold')
      window.overheadBackend?.notifyLicenseUpdated?.()
      postNotice('Free Gold trial started. No card was charged. It ends ' + new Date(result.trialEndsAt).toLocaleDateString() + '.')
      await refreshBillingActivity()
    } catch (error) {
      setBillingError(displayError(error, 'The free trial could not be started.'))
    } finally {
      finishBillingAction()
    }
  }

  async function createReceipt() {
    if (!beginBillingAction()) return
    try {
      if (!window.overheadBackend?.createSubscriptionReceipt) throw new Error('The receipt service is not available.')
      const result = await window.overheadBackend.createSubscriptionReceipt()
      postNotice('Full subscription receipt created: ' + result.pdfPath)
    } catch (error) {
      setBillingError(displayError(error, 'The receipt could not be created.'))
    } finally {
      finishBillingAction()
    }
  }

  const refreshBillingActivity = useCallback(async () => {
    if (billingActivityRequestRef.current) {
      billingActivityRefreshPendingRef.current = true
      return
    }
    billingActivityRequestRef.current = true
    setBillingActivityStatus('loading')
    setBillingActivityError('')
    try {
      if (!window.overheadBackend?.getRemoteBillingActivity) throw new Error('The secure billing activity service is not available in this build yet.')
      const result = await window.overheadBackend.getRemoteBillingActivity()
      setBillingActivity(Array.isArray(result?.events) ? result.events : [])
      setBillingActivityStatus('loaded')
    } catch (error) {
      setBillingActivityStatus('error')
      setBillingActivityError(displayError(error, 'Billing activity could not be refreshed.'))
    } finally {
      billingActivityRequestRef.current = false
      if (billingActivityRefreshPendingRef.current) {
        billingActivityRefreshPendingRef.current = false
        setBillingActivityStatus('idle')
      }
    }
  }, [])

  useEffect(() => {
    if (moduleView === 'subscription' && billingActivityStatus === 'idle') void refreshBillingActivity()
  }, [moduleView, billingActivityStatus, refreshBillingActivity])

  async function cancelWithUnusedTimeRefund() {
    if (!window.confirm('Cancel the subscription now? OverHead will calculate unused paid time and refund that amount to the original payment method. Access will end immediately.')) return
    if (!beginBillingAction()) return
    try {
      if (!window.overheadBackend?.cancelSubscriptionWithUnusedTimeRefund) throw new Error('The secure cancellation service is not available in this build yet.')
      const result = await window.overheadBackend.cancelSubscriptionWithUnusedTimeRefund()
      const amount = Number(result.refundAmount || 0) / 100
      const refundSummary = result.refundStatus === 'not_applicable'
        ? 'No unused paid time was available to refund.'
        : amount.toLocaleString(undefined, { style: 'currency', currency: String(result.currency || 'usd').toUpperCase() }) + ' was sent back to the original payment method.'
      await window.overheadBackend?.getRemoteEntitlements?.()
      await refreshBackend()
      window.overheadBackend?.notifyLicenseUpdated?.()
      postNotice('Subscription canceled. ' + refundSummary)
      await refreshBillingActivity()
    } catch (error) {
      setBillingError(displayError(error, 'The subscription could not be canceled and refunded.'))
    } finally {
      finishBillingAction()
    }
  }

  const checkoutComplete = useCallback(async () => {
    setCheckout(null)
    let syncError = ''
    let verificationStatus = ''
    try {
      const remote = await window.overheadBackend?.getRemoteEntitlements?.()
      verificationStatus = remote?.verification?.status || ''
      await refreshBackend()
      window.overheadBackend?.notifyLicenseUpdated?.()
    } catch (error) {
      syncError = displayError(error, 'The license refresh could not be completed.')
    }
    await refreshBillingActivity()
    if (syncError) setBillingError(`Checkout completed. The license refresh needs another attempt: ${syncError}`)
    postNotice(verificationStatus === 'demo'
      ? 'Payment submitted. OverHead remains in Demo Mode for this session. Restart and sign in again after Billing confirms your license.'
      : 'Payment submitted. Your plan will update after Stripe confirms it.')
  }, [postNotice, refreshBackend, refreshBillingActivity])

  return <div className="oh-billing-workspace">
    <nav className="oh-billing-module-tabs" role="tablist" aria-label="Billing module">
      {[['subscription', 'Plans & Subscription'], ['payments', 'Payments'], ['licenses', 'Licenses']].map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={moduleView === id} className={moduleView === id ? 'active' : ''} onClick={() => setModuleView(id)}>{label}</button>)}
    </nav>
    {moduleView === 'subscription' && <section className="panel page-panel oh-billing" aria-label="OverHead Billing">
    <header className="oh-billing-header">
      <div className="oh-billing-brand"><span className="oh-billing-mark"><CreditCard size={21} /></span><div><span className="oh-billing-kicker">OVERHEAD WORKSPACE</span><h2>OverHead Billing</h2><p>Plans, payment details, and workspace access in one place.</p></div></div>
      <div className="oh-billing-header-actions"><div className="oh-billing-status"><span className="oh-status-icon"><ShieldCheck size={17} /></span><div><small>{verifiedPlan ? 'VERIFIED PLAN' : 'LICENSE STATUS'}</small><strong>{currentPlan ? <>{currentPlan.name} <span>{currentPlan.level}</span></> : demoMode ? 'Demo Mode' : 'Checking with Billing'}</strong></div></div></div>
    </header>

    {billingError && <div className="oh-billing-alert" role="alert">{billingError}</div>}
    {billingNotice && <div className="oh-billing-notice" role="status">{billingNotice}</div>}
    {demoMode && <div className="billing-protection-note" role="status"><strong>OverHead is in Demo Mode</strong><span>{backendState?.entitlements?.verification?.reason || 'Billing has not supplied an active verified license.'} Once Billing confirms the plan, restart OverHead and sign in again to check the license.</span>{window.overheadDesktop?.powerCycle && <button className="primary-action" type="button" onClick={() => window.overheadDesktop.powerCycle()}>Power cycle to retry</button>}</div>}

    <section className="oh-billing-block">
      <div className="oh-billing-section-title"><div><span>01 / YOUR PLAN</span><h3>Choose the right fit</h3><p>Your selection takes effect after checkout confirms.</p></div><span className="oh-billing-secure"><LockKeyhole size={14} /> Protected checkout</span></div>
      <div className="oh-tier-grid">
        {allPlans.map((plan) => <button key={plan.id} className={'oh-tier-card' + (activePlan === plan.id ? ' is-selected' : '') + (plan.id === 'gold' ? ' is-featured' : '')} type="button" onClick={() => setActivePlan(plan.id)} aria-pressed={activePlan === plan.id}>
          {plan.id === 'gold' && <span className="oh-tier-ribbon"><Sparkles size={12} /> MOST POPULAR</span>}
          <div className="oh-tier-top"><div><strong>{plan.name}</strong><span>{plan.level} · {plan.audience}</span></div>{activePlan === plan.id && <span className="oh-tier-check"><Check size={14} /></span>}</div>
          <div className="oh-tier-price">{plan.price.replace('/mo', '')}<small> / month</small></div>
          <p className="oh-tier-summary">{plan.summary}</p>
          <ul>{plan.features.map((feature) => <li key={feature}><Check size={14} />{feature}</li>)}</ul>
          <span className="oh-tier-access"><BadgeCheck size={14} />{plan.unlocked ? 'Included in current access' : 'Unlocks after plan activation'}</span>
        </button>)}
      </div>
      <p className="oh-billing-footnote">One user seat is included. Additional seats are {selectedPlan.additionalSeatPrice}; the monthly total is capped at $499. The first paid month is free at checkout.</p>
    </section>

    <div className="oh-billing-lower-grid">
      <section className="oh-billing-block oh-billing-profile">
        <div className="oh-billing-section-title"><div><span>02 / BILLING PROFILE</span><h3>Where should receipts go?</h3><p>Keep the business and invoice details current.</p></div><FileText size={19} /></div>
        <div className="oh-billing-fields">
          <BillingField label="Legal billing name" value={billing.legalName} onChange={(value) => updateBilling('legalName', value)} placeholder="Business legal name" />
          <BillingField label="Billing email" value={billing.billingEmail} onChange={(value) => updateBilling('billingEmail', value)} placeholder="billing@example.com" type="email" />
          <BillingField label="Phone" value={billing.phone} onChange={(value) => updateBilling('phone', value)} placeholder="Billing phone" />
          <BillingField label="Street address" value={billing.addressLine1} onChange={(value) => updateBilling('addressLine1', value)} placeholder="Street address" />
          <BillingField label="Address line 2" value={billing.addressLine2} onChange={(value) => updateBilling('addressLine2', value)} placeholder="Suite or unit (optional)" />
          <BillingField label="City" value={billing.city} onChange={(value) => updateBilling('city', value)} placeholder="City" />
          <BillingField label="State / region" value={billing.region} onChange={(value) => updateBilling('region', value)} placeholder="State or region" />
          <BillingField label="Postal code" value={billing.postalCode} onChange={(value) => updateBilling('postalCode', value)} placeholder="ZIP or postal code" />
          <BillingField label="Country" value={billing.country} onChange={(value) => updateBilling('country', value)} placeholder="US" />
          <BillingField label="Tax ID type" value={billing.taxIdType} onChange={(value) => updateBilling('taxIdType', value)} placeholder="EIN, VAT, GST" />
          <BillingField label="Tax ID last four" value={billing.taxIdLast4} onChange={(value) => updateBilling('taxIdLast4', value)} placeholder="Last 4 only" />
          <BillingField label="Invoice terms" value={billing.invoiceTerms} onChange={(value) => updateBilling('invoiceTerms', value)} placeholder="Due on receipt" />
          <BillingField label="Invoice footer" value={billing.invoiceFooter} onChange={(value) => updateBilling('invoiceFooter', value)} placeholder="Thank you for using OverHead." />
        </div>
        <label className="oh-billing-consent"><input type="checkbox" checked={billing.consentToRecurringBilling} onChange={(event) => updateBilling('consentToRecurringBilling', event.target.checked)} /><span>I authorize recurring billing for the selected tier.</span></label>
        <label className="oh-billing-consent"><input type="checkbox" checked={billing.cancellationPathAcknowledged} onChange={(event) => updateBilling('cancellationPathAcknowledged', event.target.checked)} /><span>I understand the cancellation path and access timing.</span></label>
        <label className="oh-billing-consent"><input type="checkbox" checked={billing.billingPolicyAcknowledged} onChange={(event) => updateBilling('billingPolicyAcknowledged', event.target.checked)} /><span>I have reviewed and accept the Subscription Billing &amp; Authorization Policy.</span></label>
        <button className="oh-button-secondary" type="button" disabled={billingBusy} onClick={saveBillingAndTier}>{billingBusy ? 'Saving…' : 'Save billing profile'}</button>
      </section>

      <aside className="oh-billing-summary">
        <span className="oh-billing-summary-kicker">03 / ORDER SUMMARY</span><h3>Your selection</h3>
        <div className="oh-summary-plan"><span className="oh-summary-icon"><CreditCard size={17} /></span><div><strong>{selectedPlan.name} plan</strong><small>OverHead workspace</small></div></div>
        <div className="oh-summary-price"><span>Monthly plan</span><strong>{selectedPlan.price.replace('/mo', '')}<small> / mo</small></strong></div>
        <div className="oh-summary-divider" />
        <p className="oh-summary-includes">Includes {selectedPlan.features.slice(0, 3).join(', ').toLowerCase()}.</p>
        <div className="oh-summary-note"><ShieldCheck size={16} /><span>Stripe handles card entry. OverHead does not store your card number or security code.</span></div>
        <button className="oh-button-primary" type="button" disabled={billingBusy || !billing.consentToRecurringBilling || !billing.cancellationPathAcknowledged || !billing.billingPolicyAcknowledged} onClick={openEmbeddedCheckout}>{billingBusy ? 'Preparing checkout…' : 'Continue to secure checkout'}</button>
        <div className="oh-trial-card"><div><Sparkles size={16} /><strong>Try Gold for 90 days</strong></div><p>One trial per workspace. No card and no charge.</p><label className="oh-billing-consent"><input type="checkbox" checked={billing.freeTrialPolicyAcknowledged} onChange={(event) => updateBilling('freeTrialPolicyAcknowledged', event.target.checked)} /><span>I have reviewed the Free Trial Policy.</span></label><button className="oh-button-secondary" type="button" disabled={billingBusy || !billing.freeTrialPolicyAcknowledged} onClick={startFreeGoldTrial}>{billingBusy ? 'Starting trial…' : 'Start free Gold trial'}</button></div>
      </aside>
    </div>

    <section className="oh-billing-activity">
      <div className="oh-billing-section-title"><div><span>ACCOUNT / ACTIVITY</span><h3>Subscription history</h3><p>Review billing changes and create a receipt.</p></div><button className="oh-refresh-button" type="button" onClick={refreshBillingActivity} disabled={billingActivityStatus === 'loading'} aria-label="Refresh billing activity"><RefreshCw size={16} />{billingActivityStatus === 'loading' ? 'Refreshing…' : 'Refresh'}</button></div>
      <div className="oh-activity-actions"><button className="oh-button-secondary" type="button" disabled={billingBusy || !backendState?.entitlements?.subscription} onClick={createReceipt}>Create subscription receipt</button><button className="oh-button-danger" type="button" disabled={billingBusy || !backendState?.entitlements?.subscription?.external_subscription_id} onClick={cancelWithUnusedTimeRefund}>Cancel plan &amp; refund eligible unused time</button></div>
      {billingActivityError && <div className="oh-billing-alert" role="alert">{billingActivityError}</div>}
      {billingActivityStatus === 'loading' && <p className="oh-activity-empty" role="status">Loading billing activity…</p>}
      {billingActivityStatus === 'loaded' && recentBillingActivity.length > 0 && <div className="oh-activity-list">{recentBillingActivity.map(([title, at, detail], index) => <div className="oh-activity-row" key={title + '-' + at + '-' + index}><span className="oh-activity-dot" /><div><strong>{title}</strong><small>{detail || 'Workspace billing updated'}</small></div><time>{at ? new Date(at).toLocaleString() : ''}</time></div>)}</div>}
      {billingActivityStatus === 'loaded' && recentBillingActivity.length === 0 && <p className="oh-activity-empty">No subscription activity has been recorded for this workspace yet.</p>}
      <p className="oh-billing-disclaimer">Free trial access lasts 90 days and does not require a card. Paid cancellation ends access immediately; the secure billing service calculates any eligible unused-time refund. Trial periods have no payment to refund.</p>
    </section>

    {checkout && <EmbeddedBillingCheckout checkout={checkout} onClose={() => setCheckout(null)} onComplete={checkoutComplete} />}
  </section>}
    {moduleView === 'payments' && <BillingPaymentsModule backendState={backendState} refreshBackend={refreshBackend} setOperationNotice={setOperationNotice} />}
    {moduleView === 'licenses' && <BillingLicensesModule backendState={backendState} refreshBackend={refreshBackend} setOperationNotice={setOperationNotice} session={session} />}
  </div>
}

function BillingField({ label, value, onChange, placeholder, type = 'text' }) {
  return <label className="oh-billing-field"><span>{label}</span><input type={type} value={value || ''} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} autoComplete="off" /></label>
}

function BillingPaymentsModule({ backendState, refreshBackend, setOperationNotice }) {
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const connector = backendState?.stripeConnector || {}
  const [stripeDraft, setStripeDraft] = useState({ mode: 'test', clientId: '', accountId: '', publishableKey: '' })
  const [importDraft, setImportDraft] = useState({ accountId: '', businessName: '', managerEmail: '', purchasedTier: 'silver', paymentStatus: 'paid', externalCustomerId: '', externalSubscriptionId: '', customerCount: 0, subscriptionCount: 0, invoiceCount: 0, paymentCount: 0 })
  const update = (setter, key, value) => setter((current) => ({ ...current, [key]: value }))
  async function run(action) {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true); setError(''); setNotice('')
    try {
      const message = await action()
      if (message) { setNotice(message); setOperationNotice(message) }
    }
    catch (reason) { setError(displayError(reason, 'The billing operation could not be completed.')) }
    finally {
      busyRef.current = false
      setBusy(false)
      try { await refreshBackend() }
      catch (reason) { setError((current) => current || displayError(reason, 'The billing action completed, but its local summary could not be refreshed.')) }
    }
  }
  async function syncBilling() {
    const result = await window.overheadBackend.syncStripeBilling()
    window.overheadBackend?.notifyLicenseUpdated?.()
    return result.message
  }
  async function openStripe() {
    const result = await window.overheadBackend.openStripeAuthorization()
    return result.message
  }
  async function saveStripe() {
    await window.overheadBackend.saveStripeConnection(stripeDraft)
    return 'Test details saved. Account authorization has not been verified.'
  }
  async function importStripe() {
    await window.overheadBackend.importStripeSnapshot(importDraft)
    return 'Stripe summary imported.'
  }
  return <section className="panel page-panel">
    <div className="section-head"><div><p className="eyebrow">Payments</p><h2>Billing service and payment references</h2></div><ReceiptText size={20} /></div>
    {error && <p className="form-error" role="alert">{error}</p>}
    {notice && <p className="form-success" role="status">{notice}</p>}
    <div className="backend-health" aria-live="polite">
      <strong>Shared billing: {connector.status || 'Not checked'}</strong>
      <span>{connector.sharedSignIn ? 'Shared account signed in' : 'Shared account sign-in required'}</span>
      <span>{connector.tier ? `${connector.tier.toUpperCase()} — ${String(connector.billing_status || '').replaceAll('_', ' ')}` : 'Sync to check the plan shown on your website account.'}</span>
      <span>{connector.message}</span>
      <small>Last successful sync: {connector.last_synced_at ? new Date(connector.last_synced_at).toLocaleString() : 'Never'}.</small>
      <button className="primary-action" type="button" disabled={busy || !connector.sharedSignIn} onClick={() => run(syncBilling)}>{busy ? 'Working…' : 'Sync plan and license'}</button>
      <small>This reads the shared billing record. It does not authorize a merchant account or charge a card.</small>
    </div>
    <div className="tool-grid">
      <div className="backend-health"><strong>Stripe test mode</strong><span>Open the Stripe test dashboard. Live checkout and webhooks require secure server configuration.</span><button className="primary-action" type="button" disabled={busy} onClick={() => run(openStripe)}>Open Stripe Test Dashboard</button></div>
      <div className="backend-health"><strong>Save non-secret test details</strong><label>Mode<input value="Test only" readOnly /></label>
        <BillingAdminField label="Client ID" value={stripeDraft.clientId} onChange={(value) => update(setStripeDraft, 'clientId', value)} placeholder="ca_..." />
        <BillingAdminField label="Account ID" value={stripeDraft.accountId} onChange={(value) => update(setStripeDraft, 'accountId', value)} placeholder="acct_..." />
        <BillingAdminField label="Publishable key" value={stripeDraft.publishableKey} onChange={(value) => update(setStripeDraft, 'publishableKey', value)} placeholder="pk_test_..." />
        <p className="form-hint">Never enter secret keys or webhook signing secrets here.</p><button className="ghost-button" type="button" disabled={busy} onClick={() => run(saveStripe)}>Save Test Details</button>
      </div>
      <div className="backend-health"><strong>Import test-only reference data</strong>
        <BillingAdminField label="Business name" value={importDraft.businessName} onChange={(value) => update(setImportDraft, 'businessName', value)} />
        <BillingAdminField label="Account ID" value={importDraft.accountId} onChange={(value) => update(setImportDraft, 'accountId', value)} placeholder="acct_..." />
        <BillingAdminField label="Manager email" value={importDraft.managerEmail} onChange={(value) => update(setImportDraft, 'managerEmail', value)} placeholder="manager@example.com" />
        <label>Paid tier<select value={importDraft.purchasedTier} onChange={(event) => update(setImportDraft, 'purchasedTier', event.target.value)}><option value="silver">Silver</option><option value="gold">Gold</option><option value="black">Black</option></select></label>
        <label>Payment status<select value={importDraft.paymentStatus} onChange={(event) => update(setImportDraft, 'paymentStatus', event.target.value)}><option value="paid">Paid</option><option value="trial">Trial</option><option value="past_due">Past due</option><option value="canceled">Canceled</option></select></label>
        <BillingAdminField label="Stripe customer ID" value={importDraft.externalCustomerId} onChange={(value) => update(setImportDraft, 'externalCustomerId', value)} placeholder="cus_..." />
        <BillingAdminField label="Stripe subscription ID" value={importDraft.externalSubscriptionId} onChange={(value) => update(setImportDraft, 'externalSubscriptionId', value)} placeholder="sub_..." />
        {['customerCount', 'subscriptionCount', 'invoiceCount', 'paymentCount'].map((key) => <BillingAdminField key={key} label={key.replace('Count', 's').replace(/^./, (letter) => letter.toUpperCase())} value={String(importDraft[key])} onChange={(value) => update(setImportDraft, key, value)} />)}
        <button className="ghost-button" type="button" disabled={busy} onClick={() => run(importStripe)}>Save Test Reference</button><p className="form-hint">Reference data does not change subscriptions or grant paid access. A verified server event does that.</p>
      </div>
      <div className="backend-health"><strong>Saved Stripe data</strong><span>{backendState?.stripeConnections?.length ?? 0} connections · {backendState?.stripeImports?.length ?? 0} imports · {backendState?.paymentRecords?.length ?? 0} payments read</span>{(backendState?.stripeImports || []).slice(0, 3).map((item) => <small key={item.id}>{item.business_name || item.account_id} · {item.payment_count} payments</small>)}</div>
    </div>
  </section>
}

function BillingLicensesModule({ backendState, refreshBackend, setOperationNotice, session }) {
  const [employee, setEmployee] = useState({ employeeName: '', email: '', jobTitle: '', accessLevel: 'Support', expiresAt: '' })
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  async function run(action, success) {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true); setError(''); setNotice('')
    try { await action(); await refreshBackend(); window.overheadBackend?.notifyLicenseUpdated?.(); setNotice(success); setOperationNotice(success) }
    catch (reason) { setError(displayError(reason, 'The license update could not be completed.')) }
    finally { busyRef.current = false; setBusy(false) }
  }
  const canManage = session?.role === 'Owner'
  return <section className="panel page-panel">
    <div className="section-head"><div><p className="eyebrow">Licenses</p><h2>Issued access and license records</h2></div><BadgeCheck size={20} /></div>
    <p className="section-copy">Billing and license changes are managed here. OverHead reads these issued licenses to enforce workspace access and limits.</p>
    {error && <p className="form-error" role="alert">{error}</p>}
    {notice && <p className="form-success" role="status">{notice}</p>}
    <div className="settings-layout"><div className="feature-list"><div className="support-item"><strong>Workspace user licenses</strong><span>{(backendState?.licenses || []).length} issued</span></div>
      {(backendState?.licenses || []).map((license) => <div className="support-item" key={license.id}><strong>{license.holder_name || license.email}</strong><span>{license.status} · {license.tier} license</span><p>License: {license.license_number}<br />Subscription: {license.subscription_number}</p><small>{license.email} · renewed {license.renewed_at ? new Date(license.renewed_at).toLocaleDateString() : 'not yet'}</small>{canManage && <button className="mini-button" type="button" disabled={busy} onClick={() => run(() => window.overheadBackend.refreshUserLicense({ email: license.email }), `License refreshed for ${license.email}.`)}>Refresh license</button>}</div>)}
    </div><div className="profile-form"><div className="backend-health"><strong>OverHead employee licenses</strong><span>These licenses are separate from customer workspace access. Only an OverHead owner can issue or suspend them.</span></div>
      {canManage && <><BillingAdminField label="Employee name" value={employee.employeeName} onChange={(value) => setEmployee((current) => ({ ...current, employeeName: value }))} />
        <BillingAdminField label="Employee email" value={employee.email} onChange={(value) => setEmployee((current) => ({ ...current, email: value }))} placeholder="employee@overhead.com" />
        <BillingAdminField label="Job title" value={employee.jobTitle} onChange={(value) => setEmployee((current) => ({ ...current, jobTitle: value }))} placeholder="Support specialist" />
        <label>Access level<select value={employee.accessLevel} onChange={(event) => setEmployee((current) => ({ ...current, accessLevel: event.target.value }))}><option>Support</option><option>Operations</option><option>Management</option><option>Administrator</option></select></label>
        <label>Expiration date (optional)<input type="date" value={employee.expiresAt} onChange={(event) => setEmployee((current) => ({ ...current, expiresAt: event.target.value }))} /></label>
        <button className="primary-action" type="button" disabled={busy || !employee.employeeName.trim() || !employee.email.trim()} onClick={() => run(async () => { await window.overheadBackend.createEmployeeLicense(employee); setEmployee({ employeeName: '', email: '', jobTitle: '', accessLevel: 'Support', expiresAt: '' }) }, `Employee license issued to ${employee.email}.`)}>Issue employee license</button></>}
      <div className="approval-list license-list">{(backendState?.employeeLicenses || []).map((license) => <article key={license.id}><div><strong>{license.employee_name} · {license.status}</strong><span>{license.job_title} · {license.access_level}</span><small>Employee: {license.employee_number}<br />License: {license.employee_license_number}</small></div>{canManage && <div className="button-row"><button className="mini-button" type="button" disabled={busy} onClick={() => run(() => window.overheadBackend.updateEmployeeLicense({ employeeLicenseId: license.id, status: license.status === 'Active' ? 'Suspended' : 'Active' }), `Employee license marked ${license.status === 'Active' ? 'suspended' : 'active'}.`)}>{license.status === 'Active' ? 'Suspend' : 'Restore'}</button></div>}</article>)}</div>
    </div></div>
  </section>
}

function BillingAdminField({ label, value, onChange, placeholder = '' }) {
  return <label>{label}<input value={value ?? ''} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} autoComplete="off" /></label>
}

function EmbeddedBillingCheckout({ checkout, onClose, onComplete }) {
  const [error, setError] = useState('')
  const mountCheckout = useCallback(async () => {
    try {
      if (!window.Stripe) throw new Error('Stripe checkout could not be loaded.')
      const stripe = window.Stripe(checkout.publishableKey)
      const embedded = await stripe.initEmbeddedCheckout({ fetchClientSecret: async () => checkout.clientSecret, onComplete })
      embedded.mount('#overhead-billing-checkout')
      return () => embedded.destroy()
    } catch (reason) {
      setError(displayError(reason, 'Stripe checkout could not be started.'))
      return undefined
    }
  }, [checkout, onComplete])

  useEffect(() => {
    let cleanup
    let script = document.querySelector('script[data-overhead-stripe]')
    const ready = async () => { cleanup = await mountCheckout() }
    if (window.Stripe) ready()
    else if (script) script.addEventListener('load', ready, { once: true })
    else {
      script = document.createElement('script')
      script.src = 'https://js.stripe.com/clover/stripe.js'
      script.async = true
      script.dataset.overheadStripe = 'true'
      script.onload = ready
      script.onerror = () => setError('Stripe could not be loaded. Check your connection and try again.')
      document.head.appendChild(script)
    }
    return () => { if (cleanup) cleanup() }
  }, [mountCheckout])

  return <div className="oh-checkout-overlay" role="dialog" aria-modal="true" aria-label="Secure Stripe checkout"><div className="oh-checkout-panel"><div className="oh-checkout-heading"><span className="oh-billing-mark"><CreditCard size={20} /></span><div><span className="oh-billing-kicker">SECURE STRIPE CHECKOUT</span><h3>Complete your plan</h3></div><button type="button" onClick={onClose} aria-label="Close checkout">×</button></div><p>Your payment details go directly to Stripe. OverHead receives confirmation and the plan entitlement, never your card number or security code.</p><div id="overhead-billing-checkout" />{error && <div className="oh-billing-alert" role="alert">{error}</div>}</div></div>
}
