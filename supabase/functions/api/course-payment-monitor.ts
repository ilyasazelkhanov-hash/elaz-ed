// The caller has already verified Telegram's webhook secret. Store no profile or payload.
const COURSE_INVOICE = /^(?:course:[0-9]+:[0-9]+|purchase:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i
type TelegramReceipt = {
  currency?: unknown
  total_amount?: unknown
  invoice_payload?: unknown
  telegram_payment_charge_id?: unknown
}
type Receipt = { p_charge: string, p_event: 'paid' | 'refunded' }

export function coursePaymentReceipts(message: {
  successful_payment?: TelegramReceipt
  refunded_payment?: TelegramReceipt
} | undefined): Receipt[] {
  const out: Receipt[] = []
  for (const [event, payment] of [
    ['paid', message?.successful_payment],
    ['refunded', message?.refunded_payment],
  ] as const) {
    const charge = payment?.telegram_payment_charge_id
    if (payment?.currency !== 'XTR' ||
        typeof payment.total_amount !== 'number' || !Number.isSafeInteger(payment.total_amount) || payment.total_amount <= 0 ||
        typeof payment.invoice_payload !== 'string' || !COURSE_INVOICE.test(payment.invoice_payload) ||
        typeof charge !== 'string' || !charge.trim() || charge.length > 256) continue
    out.push({ p_charge: charge, p_event: event })
  }
  return out
}

export async function observeCoursePayments(
  message: Parameters<typeof coursePaymentReceipts>[0],
  record: (receipt: Receipt, signal: AbortSignal) => PromiseLike<{ error?: unknown }>,
  onUnavailable: () => void,
) {
  for (const receipt of coursePaymentReceipts(message)) {
    try {
      const { error } = await record(receipt, AbortSignal.timeout(1500))
      if (error) onUnavailable()
    } catch {
      // Never make diagnostics a new condition for applying a purchase/refund.
      onUnavailable()
    }
  }
}
