# OHD customer invoices and receipt records

This backend handles a business's invoices to its own customers. It is separate from OBS, which handles the OverHead workspace owner's subscription, tier, and licenses.

## Quote conversion

`createInvoiceFromQuote({ quoteId, dueDate })` accepts only an existing quote in `Accepted` status with a customer that still belongs to the workspace. It stores `quote_id` on the invoice. Repeating the request returns the existing invoice (`duplicate: true`) instead of creating a second invoice. The conversion is audited.

## Receipt ledger

`recordInvoicePayment({ invoiceId, amount, method, reference, idempotencyKey, notes })` records a receipt that the business has already confirmed. Supported methods are `cash`, `check`, `bank_transfer`, and `external_card`. For `external_card`, a processor reference is required. Reusing an idempotency key with the same invoice and details returns the original record; changing the invoice, amount, method, reference, or notes is rejected.

This operation does **not** charge a card, create a payment intent, or call the OBS subscription billing API. No card number, CVC, or other card credentials are accepted. Online customer payment collection requires a separate merchant-account integration with its own secure server endpoints, provider authorization, and signed event verification.

Invoice `amount_paid`, `balance_due`, and `Paid`/`Partially Paid` status are derived from confirmed receipt records. The generic invoice status operation cannot mark an invoice paid. A paid invoice with no receipt history from an older version is flagged for review and cannot receive an additional payment until resolved. Invoices with received payments cannot be voided or reassigned to another customer.

## Scheduling and operational record rules

Appointment creation accepts a valid local `datetime-local` value and rejects invalid or normalized dates such as February 31. Quote, appointment, and invoice status changes follow allowed forward transitions; repeating the current status is idempotent, and callers can provide `expectedStatus` to reject stale updates. Customer references are checked against the workspace.

## Deletion and backups

Completing a customer deletion request creates the existing safety backup first, then removes matching customer invoices and their receipt records from the active local store. The safety backup retains the pre-deletion store; the deletion audit records invoice and receipt counts and its backup path. Review applicable record-retention obligations before completing a deletion request.

## Current payment provider capability

The existing Stripe desktop connection is test setup and manually imported summary data. The existing Square connection stores token hashes and has read-only authorization scopes; imports are summaries entered by an operator. Neither provides a verified merchant-side customer charging endpoint. Do not treat either connector as client payment collection or use OBS subscription billing for customer invoices.
