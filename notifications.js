const { json, methodNotAllowed, adminDb, requireUser, errorResponse } = require('../lib/server');
module.exports = async (req, res) => {
  try {
    if (!['GET', 'PATCH'].includes(req.method)) return methodNotAllowed(res, ['GET', 'PATCH']);
    const user = await requireUser(req);
    const db = adminDb();
    if (req.method === 'PATCH') {
      const id = req.body?.id;
      let query = db.from('notifications').update({ read_at: new Date().toISOString() }).eq('user_id', user.id).is('read_at', null);
      if (id) query = db.from('notifications').update({ read_at: new Date().toISOString() }).eq('user_id', user.id).eq('id', id);
      const { error } = await query;
      if (error) throw error;
      return json(res, 200, { ok: true });
    }
    const { data, error } = await db.from('notifications').select('id,kind,title,body,job_id,read_at,created_at').eq('user_id', user.id).order('created_at', { ascending: false }).limit(40);
    if (error) throw error;
    return json(res, 200, { notifications: data || [], unread: (data || []).filter(n => !n.read_at).length });
  } catch (error) { return errorResponse(res, error); }
};
