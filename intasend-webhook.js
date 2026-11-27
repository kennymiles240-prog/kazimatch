const { json, adminDb, errorResponse } = require('../lib/server');
module.exports = async (req, res) => {
  try {
    if (req.method !== 'POST') return json(res, 405, { error: 'Method not allowed' });
    const expectedChallenge = process.env.INTASEND_CHALLENGE;
    if (!expectedChallenge || req.body?.challenge !== expectedChallenge) return json(res, 401, { error: 'Invalid webhook challenge' });
    const event = req.body || {};
    if (event.topic !== 'collection_event' || event.state !== 'COMPLETE' || !event.api_ref) return json(res, 200, { received: true, action: 'no entitlement change' });
    const db = adminDb();
    const { data: bill, error: billError } = await db.from('billing').select('*').eq('api_ref', event.api_ref).maybeSingle();
    if (billError) throw billError;
    if (!bill) return json(res, 404, { error: 'Billing reference not found' });
    if (!event.invoice_id || !process.env.INTASEND_PUBLISHABLE_KEY) {
      const error = new Error('Payment verification is not configured.'); error.status = 503; throw error;
    }
    // The webhook challenge authenticates the sender; also verify the invoice directly
    // with IntaSend before changing paid entitlements.
    const verifyResponse = await fetch('https://api.intasend.com/api/v1/payment/status/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-IntaSend-Public-API-Key': process.env.INTASEND_PUBLISHABLE_KEY },
      body: JSON.stringify({ invoice_id: event.invoice_id })
    });
    const verifyData = await verifyResponse.json().catch(() => ({}));
    if (!verifyResponse.ok) {
      console.error('IntaSend status verification failed:', verifyData);
      const error = new Error('Could not verify the IntaSend payment status.'); error.status = 502; throw error;
    }
    const invoice = verifyData.invoice || verifyData;
    const receivedAmount = Number(invoice.value);
    if (invoice.state !== 'COMPLETE' || String(invoice.api_ref) !== String(bill.api_ref) ||
        String(invoice.currency).toUpperCase() !== String(bill.currency).toUpperCase() ||
        !Number.isFinite(receivedAmount) || Math.abs(receivedAmount - Number(bill.expected_amount)) > 0.001) {
      return json(res, 409, { error: 'The verified invoice is not complete or does not match this order.' });
    }
    const { data: activation, error: activationError } = await db.rpc('activate_premium_for_payment', {
      p_api_ref: bill.api_ref,
      p_invoice_id: invoice.invoice_id || event.invoice_id,
      p_amount: receivedAmount,
      p_currency: String(invoice.currency).toUpperCase()
    });
    if (activationError) throw activationError;
    const outcome = Array.isArray(activation) ? activation[0] : activation;
    if (outcome?.result === 'mismatch') return json(res, 400, { error: 'Payment amount or currency did not match this order' });
    return json(res, 200, { received: true, premium_until: outcome?.premium_until || null, already_processed: outcome?.result === 'already_paid' });
  } catch (error) { return errorResponse(res, error); }
};
