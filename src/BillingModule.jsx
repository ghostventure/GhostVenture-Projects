import { useCallback, useEffect, useState } from 'react'
import { BadgeCheck, Check, CreditCard, FileText, LockKeyhole, RefreshCw, ShieldCheck, Sparkles } from 'lucide-react'
import './BillingModule.css'

export const planTiers = [
  { id: 'silver', name: 'Silver', level: 'Basic', audience: 'Solo owner or lean front desk', price: '$59/mo', additionalSeatPrice: '$29, then $14.99 minimum/mo', summary: 'Basic office control priced for one small shop that needs order without adding five subscriptions.', features: ['1 included user seat', '250 customer records', 'Task queue', 'Basic backups', 'Support bundle'] },
  { id: 'gold', name: 'Gold', level: 'Advanced', audience: 'Busy local service office', price: '$129/mo', additionalSeatPrice: '$64, $32, $16, then $14.99 minimum/mo', summary: 'Advanced workflow support for offices that would otherwise stack scheduling, CRM, and helpdesk tools.', features: ['1 included user seat', '1,500 customer records', 'Workflow automation', 'Legal center', 'Priority support'] },
  { id: 'black', name: 'Black', level: 'Premium', audience: 'High-touch business with sensitive records', price: '$299/mo', additionalSeatPrice: '$149, $74, $37, $18, then $14.99 minimum/mo', summary: 'Premium protection and recovery for sensitive records, higher-volume offices, and white-glove setup.', features: ['1 included user seat', '10,000 customer records', 'Encrypted local store', 'Audit ledger', 'Concierge setup'] },
]

export function selectedPlanName(planId) {
  return planTiers.find((plan) => plan.id === planId)?.name || 'Silver'
}

export function PublicPlanSelector({ activePlan, choosePlan }) {
  return <>
    <h2>Choose the desk size</h2>
    <p>Selecting a tier starts registration. Workspace data stays locked until an account signs in.</p>
    <div className="public-plan-stack">
      {planTiers.map((plan) => <button className={activePlan === plan.id ? 'public-plan active' : 'public-plan'} type="button" key={plan.id} onClick={() => choosePlan(plan.id)}>
        <strong>{plan.name}</strong>
        <span>{plan.level} - {plan.price}</span>
        <p>{plan.summary}</p>
        <small>{plan.features.slice(0, 4).join(' / ')}</small>
      </button>)}
    </div>
  </>
}

const initialBilling = {
  legalName: '', billingEmail: '', phone: '', addressLine1: '', addressLine2: '', city: '', region: '', postalCode: '', country: 'US',
  taxIdType: '', taxIdLast4: '', invoiceTerms: 'Due on receipt', invoiceFooter: 'Thank you for using OverHead.',
  consentToRecurringBilling: false, cancellationPathAcknowledged: false, billingPolicyAcknowledged: false, freeTrialPolicyAcknowledged: false,
}

function tierRank(tier = 'silver') {
  return { silver: 1, gold: 2, black: 3 }[tier] || 1
}

function isUnlocked(planId, activeTier) {
  return tierRank(activeTier) >= tierRank(planId)
}

function displayError(error, fallback) {
  const message = String(error?.message || error || fallback).replace(/^Error invoking remote method '[^']+':\s*Error:\s*/i, '').replace(/^Error:\s*/i, '')
  if (/OPERATION_NOT_ALLOWED|BILLING_NOT_ENABLED/i.test(message)) return 'Billing is not enabled for this OverHead account yet. Check Firebase Authentication and billing setup, then try again.'
  return message || fallback
}

export default function BillingModule({ backendState, activePlan, setActivePlan, draftSession, refreshBackend, setOperationNotice }) {
  const saved = backendState?.savedFormMemory?.billing || {}
  const [billing, setBilling] = useState(() => ({ ...initialBilling, ...saved, billingEmail: saved.billingEmail || draftSession?.email || '' }))
  const [checkout, setCheckout] = useState(null)
  const [billingError, setBillingError] = useState('')
  const [billingNotice, setBillingNotice] = useState('')
  const [billingBusy, setBillingBusy] = useState(false)
  const [billingActivity, setBillingActivity] = useState([])
  const activeTier = backendState?.entitlements?.activeTier || 'silver'
  const currentPlan = planTiers.find((plan) => plan.id === activeTier) || planTiers[0]
  const selectedPlan = planTiers.find((plan) => plan.id === activePlan) || planTiers[0]
  const allPlans = planTiers.map((plan) => ({ ...plan, unlocked: isUnlocked(plan.id, activeTier) }))
  const standaloneBillingWindow = new URLSearchParams(window.location.search).get('module') === 'billing'

  const postNotice = useCallback((message) => {
    setBillingNotice(message)
    setOperationNotice(message)
  }, [setOperationNotice])

  async function openDedicatedWindow() {
    setBillingError('')
    try {
      if (!window.overheadBackend?.openBillingModule) throw new Error('The Billing window is not available in this OverHead build.')
      await window.overheadBackend.openBillingModule()
    } catch (error) {
      setBillingError(displayError(error, 'The billing window could not be opened.'))
    }
  }

  function updateBilling(key, value) {
    setBilling((current) => ({ ...current, [key]: value }))
  }

  async function persistBillingProfile() {
    if (!window.overheadBackend?.saveBillingProfile) throw new Error('The secure billing profile service is unavailable in this build.')
    await window.overheadBackend.saveBillingProfile({ ...billing, managerEmail: draftSession?.email || 'owner@overhead.local' })
  }

  async function saveBillingAndTier() {
    if (billingBusy) return
    setBillingError('')
    setBillingBusy(true)
    try {
      await persistBillingProfile()
      postNotice('Billing profile saved. Your selected tier is ready for secure checkout.')
      await refreshBackend()
    } catch (error) {
      setBillingError(displayError(error, 'The billing profile could not be saved.'))
    } finally {
      setBillingBusy(false)
    }
  }

  async function openEmbeddedCheckout() {
    if (billingBusy) return
    setBillingError('')
    setBillingBusy(true)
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
      setBillingBusy(false)
    }
  }

  async function startFreeGoldTrial() {
    if (!billing.freeTrialPolicyAcknowledged) {
      setBillingError('Review and accept the Free Trial Policy before starting the trial.')
      return
    }
    if (!window.confirm('Start your one free 90-day Gold trial? No card is required and no charge will be made.')) return
    setBillingError('')
    setBillingBusy(true)
    try {
      if (!window.overheadBackend?.startFreeGoldTrial) throw new Error('The secure free-trial service is not available in this build yet.')
      const result = await window.overheadBackend.startFreeGoldTrial({ acceptTrialPolicy: billing.freeTrialPolicyAcknowledged })
      await window.overheadBackend?.getRemoteEntitlements?.()
      await refreshBackend()
      setActivePlan('gold')
      postNotice('Free Gold trial started. No card was charged. It ends ' + new Date(result.trialEndsAt).toLocaleDateString() + '.')
    } catch (error) {
      setBillingError(displayError(error, 'The free trial could not be started.'))
    } finally {
      setBillingBusy(false)
    }
  }

  async function createReceipt() {
    setBillingError('')
    try {
      if (!window.overheadBackend?.createSubscriptionReceipt) throw new Error('The receipt service is not available.')
      const result = await window.overheadBackend.createSubscriptionReceipt()
      postNotice('Full subscription receipt created: ' + result.pdfPath)
    } catch (error) {
      setBillingError(displayError(error, 'The receipt could not be created.'))
    }
  }

  async function refreshBillingActivity() {
    setBillingError('')
    try {
      if (!window.overheadBackend?.getRemoteBillingActivity) throw new Error('The secure billing activity service is not available in this build yet.')
      const result = await window.overheadBackend.getRemoteBillingActivity()
      setBillingActivity(result.events || [])
    } catch (error) {
      setBillingError(displayError(error, 'Billing activity could not be refreshed.'))
    }
  }

  async function cancelWithUnusedTimeRefund() {
    if (!window.confirm('Cancel the subscription now? OverHead will calculate unused paid time and refund that amount to the original payment method. Access will end immediately.')) return
    setBillingError('')
    setBillingBusy(true)
    try {
      if (!window.overheadBackend?.cancelSubscriptionWithUnusedTimeRefund) throw new Error('The secure cancellation service is not available in this build yet.')
      const result = await window.overheadBackend.cancelSubscriptionWithUnusedTimeRefund()
      const amount = Number(result.refundAmount || 0) / 100
      const refundSummary = result.refundStatus === 'not_applicable'
        ? 'No unused paid time was available to refund.'
        : amount.toLocaleString(undefined, { style: 'currency', currency: String(result.currency || 'usd').toUpperCase() }) + ' was sent back to the original payment method.'
      await window.overheadBackend?.getRemoteEntitlements?.()
      await refreshBackend()
      postNotice('Subscription canceled. ' + refundSummary)
    } catch (error) {
      setBillingError(displayError(error, 'The subscription could not be canceled and refunded.'))
    } finally {
      setBillingBusy(false)
    }
  }

  const checkoutComplete = useCallback(async () => {
    setCheckout(null)
    await window.overheadBackend?.getRemoteEntitlements?.()
    await refreshBackend()
    postNotice('Payment submitted. Your plan will update after Stripe confirms it.')
  }, [postNotice, refreshBackend])

  return <section className="panel page-panel oh-billing" aria-label="OverHead Billing">
    <header className="oh-billing-header">
      <div className="oh-billing-brand"><span className="oh-billing-mark"><CreditCard size={21} /></span><div><span className="oh-billing-kicker">OVERHEAD WORKSPACE</span><h2>OverHead Billing</h2><p>Plans, payment details, and workspace access in one place.</p></div></div>
      <div className="oh-billing-header-actions"><div className="oh-billing-status"><span className="oh-status-icon"><ShieldCheck size={17} /></span><div><small>ACTIVE PLAN</small><strong>{currentPlan.name} <span>{currentPlan.level}</span></strong></div></div>{!standaloneBillingWindow && window.overheadBackend?.openBillingModule && <button className="oh-open-window" type="button" onClick={openDedicatedWindow}>Open dedicated window</button>}</div>
    </header>

    {billingError && <div className="oh-billing-alert" role="alert">{billingError}</div>}
    {billingNotice && <div className="oh-billing-notice" role="status">{billingNotice}</div>}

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
      <div className="oh-billing-section-title"><div><span>ACCOUNT / ACTIVITY</span><h3>Subscription history</h3><p>Review billing changes and create a receipt.</p></div><button className="oh-refresh-button" type="button" onClick={refreshBillingActivity} disabled={billingBusy} aria-label="Refresh billing activity"><RefreshCw size={16} /> Refresh</button></div>
      <div className="oh-activity-actions"><button className="oh-button-secondary" type="button" disabled={billingBusy} onClick={createReceipt}>Create subscription receipt</button><button className="oh-button-danger" type="button" disabled={billingBusy || !backendState?.entitlements?.subscription?.external_subscription_id} onClick={cancelWithUnusedTimeRefund}>Cancel plan &amp; refund eligible unused time</button></div>
      {billingActivity.length ? <div className="oh-activity-list">{billingActivity.map(([title, at, detail], index) => <div className="oh-activity-row" key={title + '-' + at + '-' + index}><span className="oh-activity-dot" /><div><strong>{title}</strong><small>{detail || 'Workspace billing updated'}</small></div><time>{at ? new Date(at).toLocaleString() : ''}</time></div>)}</div> : <p className="oh-activity-empty">No billing activity loaded. Select Refresh to check the account ledger.</p>}
      <p className="oh-billing-disclaimer">Free trial access lasts 90 days and does not require a card. Paid cancellation ends access immediately; the secure billing service calculates any eligible unused-time refund. Trial periods have no payment to refund.</p>
    </section>

    {checkout && <EmbeddedBillingCheckout checkout={checkout} onClose={() => setCheckout(null)} onComplete={checkoutComplete} />}
  </section>
}

function BillingField({ label, value, onChange, placeholder, type = 'text' }) {
  return <label className="oh-billing-field"><span>{label}</span><input type={type} value={value || ''} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} autoComplete="off" /></label>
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
