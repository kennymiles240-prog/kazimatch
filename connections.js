const { json, methodNotAllowed, adminDb, requireUser, errorResponse } = require('../lib/server');
module.exports = async (req, res) => {
  try {
    if (req.method !== 'GET') return methodNotAllowed(res, ['GET']);
    const user = await requireUser(req);
    const db = adminDb();
    const { data: profile, error: profileError } = await db.from('profiles').select('premium_until').eq('user_id', user.id).maybeSingle();
    if (profileError) throw profileError;
    if (!profile?.premium_until || new Date(profile.premium_until).getTime() <= Date.now()) {
      return json(res, 403, { error: 'Special Connections are available to active Premium members.' });
    }
    const { data, error } = await db.from('connections').select('id,name,organization,role,county,industry,description,contact_name,contact_email,contact_phone,linkedin_url').eq('is_active', true).order('created_at', { ascending: false }).limit(100);
    if (error) throw error;
    return json(res, 200, { connections: data || [], premium_until: profile.premium_until });
  } catch (error) { return errorResponse(res, error); }
};
