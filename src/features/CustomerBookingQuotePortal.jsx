import { useMemo, useState } from 'react'
import './CustomerBookingQuotePortal.css'

const today = () => new Date().toISOString().slice(0, 10)
const money = (amount, currency = 'USD') => {
  try { return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(Number(amount) || 0) }
  catch { return `${currency} ${(Number(amount) || 0).toFixed(2)}` }
}

/**
 * Customer-facing view for an already-authenticated Customer account.
 * The host must provide quotes filtered by the signed-in customer and secure
 * callbacks that persist requests. This view never reads staff-local records.
 */
export default function CustomerBookingQuotePortal({
  session,
  quotes = [],
  serviceOptions = [],
  onSubmitBooking,
  onRespondToQuote,
}) {
  const [booking, setBooking] = useState({ service: '', date: '', timeWindow: '', details: '' })
  const [responses, setResponses] = useState({})
  const [busy, setBusy] = useState('')
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  const customerName = session?.ownerName || session?.email || 'Customer'
  const visibleQuotes = useMemo(() => quotes.filter((quote) => !['accepted', 'declined', 'expired', 'canceled', 'cancelled'].includes(String(quote.status || '').toLowerCase())), [quotes])

  async function requestBooking(event) {
    event.preventDefault()
    setError(''); setNotice('')
    if (!booking.service.trim() || !booking.date || !booking.timeWindow.trim()) { setError('Choose a service, date, and time window.'); return }
    if (typeof onSubmitBooking !== 'function') { setError('Booking requests are not connected for this workspace yet. Contact the business directly to schedule.'); return }
    setBusy('booking')
    try {
      await onSubmitBooking({ service: booking.service.trim(), requestedDate: booking.date, timeWindow: booking.timeWindow.trim(), details: booking.details.trim() })
      setBooking({ service: '', date: '', timeWindow: '', details: '' })
      setNotice('Your booking request was sent. The business will confirm availability separately; this is not a confirmed appointment.')
    } catch (reason) { setError(reason?.message || 'The request could not be sent. Please try again or contact the business.') }
    finally { setBusy('') }
  }

  async function respond(quote, decision) {
    setError(''); setNotice('')
    if (typeof onRespondToQuote !== 'function') { setError('Quote responses are not connected for this workspace. Contact the business to respond.'); return }
    setBusy(quote.id)
    try {
      await onRespondToQuote({ quoteId: quote.id, response: decision, message: responses[quote.id] || '' })
      setNotice(decision === 'approve' ? 'Your approval request was recorded for the business to confirm.' : decision === 'decline' ? 'Your decision was sent to the business.' : 'Your change request was sent to the business.')
    } catch (reason) { setError(reason?.message || 'Your response could not be sent. Please try again.') }
    finally { setBusy('') }
  }

  return <main className="customer-booking-portal">
    <header className="cbp-hero"><div><p className="cbp-eyebrow">Customer workspace</p><h1>Welcome, {customerName}</h1><p>Request a time that works for you and review estimates shared by the business.</p></div><div className="cbp-account"><span>Signed in as</span><strong>{session?.email || 'Verified customer'}</strong></div></header>
    {(notice || error) && <p className={error ? 'cbp-alert error' : 'cbp-alert success'} role={error ? 'alert' : 'status'}>{error || notice}</p>}
    <div className="cbp-grid">
      <section className="cbp-panel">
        <div className="cbp-panel-heading"><div><span className="cbp-step">01 · Request</span><h2>Ask for an appointment</h2><p>Choose a preferred time. The business must confirm it before it becomes a booking.</p></div></div>
        <form className="cbp-form" onSubmit={requestBooking}>
          <label>Service<select required value={booking.service} onChange={(event) => setBooking((current) => ({ ...current, service: event.target.value }))}><option value="">Choose a service</option>{serviceOptions.map((service) => <option key={typeof service === 'string' ? service : service.id || service.name} value={typeof service === 'string' ? service : service.name}>{typeof service === 'string' ? service : service.name}</option>)}{!serviceOptions.length && <option value="General service request">General service request</option>}</select></label>
          <div className="cbp-form-row"><label>Preferred date<input type="date" min={today()} required value={booking.date} onChange={(event) => setBooking((current) => ({ ...current, date: event.target.value }))} /></label><label>Preferred time window<input required maxLength={60} value={booking.timeWindow} onChange={(event) => setBooking((current) => ({ ...current, timeWindow: event.target.value }))} placeholder="For example, morning" /></label></div>
          <label>Details for the business<textarea rows="4" maxLength={1200} value={booking.details} onChange={(event) => setBooking((current) => ({ ...current, details: event.target.value }))} placeholder="Describe the work or access needs. Do not include payment-card details." /></label>
          <button className="cbp-primary" disabled={busy === 'booking'}>{busy === 'booking' ? 'Sending request…' : 'Send appointment request'}</button>
          {!onSubmitBooking && <small className="cbp-setup-hint">Online requests are not active for this workspace. Contact the business to schedule.</small>}
        </form>
      </section>
      <section className="cbp-panel cbp-quote-panel">
        <div className="cbp-panel-heading"><div><span className="cbp-step">02 · Review</span><h2>Quotes for you</h2><p>Review the estimate and tell the business how you want to proceed.</p></div><span className="cbp-count">{visibleQuotes.length}</span></div>
        {visibleQuotes.length ? <div className="cbp-quotes">{visibleQuotes.map((quote) => <article className="cbp-quote" key={quote.id}>
          <div className="cbp-quote-top"><div><span className="cbp-quote-id">Estimate {quote.id || ''}</span><h3>{quote.title || 'Service estimate'}</h3></div><strong>{money(quote.amount, quote.currency || 'USD')}</strong></div>
          {quote.description && <p>{quote.description}</p>}{quote.notes && <p className="cbp-note">{quote.notes}</p>}
          <label className="cbp-response-note">Message (optional)<textarea rows="2" maxLength={600} value={responses[quote.id] || ''} onChange={(event) => setResponses((current) => ({ ...current, [quote.id]: event.target.value }))} placeholder="Question or requested change" /></label>
          <div className="cbp-quote-actions"><button type="button" className="cbp-primary" disabled={busy === quote.id} onClick={() => respond(quote, 'approve')}>Request approval</button><button type="button" className="cbp-secondary" disabled={busy === quote.id} onClick={() => respond(quote, 'change')}>Request a change</button><button type="button" className="cbp-text-button" disabled={busy === quote.id} onClick={() => respond(quote, 'decline')}>Decline</button></div>
        </article>)}</div> : <div className="cbp-empty"><span className="cbp-empty-icon">✓</span><strong>No quotes are waiting for your review</strong><span>When the business shares an estimate with your account, it will appear here.</span></div>}
        {!onRespondToQuote && visibleQuotes.length > 0 && <small className="cbp-setup-hint">Online quote responses are not active for this workspace. Contact the business to respond.</small>}
      </section>
    </div>
    <footer className="cbp-footer"><strong>How responses work</strong><span>These buttons send a response for the business to review. They are not a legally binding electronic signature. This page does not collect payment; any payment link or signed agreement must be provided through a separately configured service.</span></footer>
  </main>
}
