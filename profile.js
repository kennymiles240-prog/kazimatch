const { json, methodNotAllowed, adminDb, requireUser, errorResponse, cleanString } = require('../lib/server');

module.exports = async (req, res) => {
  try {
    if (!['GET', 'POST'].includes(req.method)) return methodNotAllowed(res, ['GET', 'POST']);
    const user = await requireUser(req);
    const db = adminDb();
    if (req.method === 'GET') {
      const { data, error } = await db.from('profiles').select('*').eq('user_id', user.id).maybeSingle();
      if (error) throw error;
      return json(res, 200, { profile: data || null, user: { id: user.id, email: user.email } });
    }
    const body = req.body || {};
    const updates = {
      user_id: user.id,
      first_name: cleanString(body.first_name, 80),
      last_name: cleanString(body.last_name, 80),
      county: cleanString(body.county, 80),
      preferred_roles: Array.isArray(body.preferred_roles) ? body.preferred_roles.slice(0, 12).map(x => cleanString(x, 100)).filter(Boolean) : [],
      preferred_locations: Array.isArray(body.preferred_locations) ? body.preferred_locations.slice(0, 10).map(x => cleanString(x, 80)).filter(Boolean) : [],
      updated_at: new Date().toISOString()
    };
    const { data, error } = await db.from('profiles').upsert(updates, { onConflict: 'user_id' }).select('*').single();
    if (error) throw error;
    return json(res, 200, { profile: data });
  } catch (error) { return errorResponse(res, error); }
};
