const { json, methodNotAllowed, adminDb, requireUser, errorResponse } = require('../lib/server');
const { randomUUID } = require('crypto');

module.exports = async (req, res) => {
  try {
    if (req.method !== 'POST') return methodNotAllowed(res, ['POST']);
    const user = await requireUser(req);
    const publicKey = process.env.INTASEND_PUBLISHABLE_KEY;
    if (!publicKey) { const error = new Error('INTASEND_PUBLISHABLE_KEY is not configured in Vercel.'); error.status = 503; throw error; }
    const amount = Number(process.env.PREMIUM_PRICE || 15);
    const currency = String(process.env.PREMIUM_CURRENCY || 'USD').toUpperCase();
    if (!Number.isFinite(amount) || amount <= 0 || !['USD', 'KES'].includes(currency)) {
      const error = new Error('Configure a valid premium amount and a supported USD or KES currency.'); error.status = 503; throw error;
    }
    const appUrl = process.env.PUBLIC_APP_URL;
    if (!appUrl) { const error = new Error('Set PUBLIC_APP_URL in Vercel before enabling checkout.'); error.status = 503; throw error; }
    const apiRef = `KAZIMATCH-${randomUUID()}`;
    const db = adminDb();
    const { error: billingError } = await db.from('billing').insert({
      user_id: user.id, api_ref: apiRef, expected_amount: amount, currency, status: 'pending'
    });
    if (billingError) throw billingError;
    const metadata = user.user_metadata || {};
    const response = await fetch('https://api.intasend.com/api/v1/checkout/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-IntaSend-Public-API-Key': publicKey },
      body: JSON.stringify({
        amount, currency, email: user.email,
        first_name: metadata.first_name || 'KaziMatch',
        last_name: metadata.last_name || 'Member',
        api_ref: apiRef, unique_api_ref: true,
        redirect_url: `${appUrl.replace(/\/$/, '')}/?payment=returned`,
        host: appUrl,
        channel: 'WEBSITE'
      })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.url) {
      console.error('IntaSend checkout error:', data);
      const error = new Error('Could not create the premium checkout. Confirm your IntaSend test/live key and account setup.'); error.status = 502; throw error;
    }
    await db.from('billing').update({ provider_checkout_id: data.id || null }).eq('api_ref', apiRef);
    return json(res, 200, { checkout_url: data.url, amount, currency, api_ref: apiRef });
  } catch (error) { return errorResponse(res, error); }
};
