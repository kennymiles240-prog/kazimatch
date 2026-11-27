const { json, methodNotAllowed, adminDb, requireUser, errorResponse } = require('../lib/server');
module.exports = async (req, res) => {
  try {
    if (req.method !== 'POST') return methodNotAllowed(res, ['POST']);
    const user = await requireUser(req);
    const db = adminDb();
    const { data: profile, error: profileError } = await db.from('profiles').select('cv_path').eq('user_id', user.id).maybeSingle();
    if (profileError) throw profileError;
    if (profile?.cv_path) {
      const { error: storageError } = await db.storage.from('cvs').remove([profile.cv_path]);
      if (storageError) throw storageError;
    }
    const { error: updateError } = await db.from('profiles').update({ cv_path: null, cv_profile: null, cv_scanned_at: null, updated_at: new Date().toISOString() }).eq('user_id', user.id);
    if (updateError) throw updateError;
    await db.from('job_matches').delete().eq('user_id', user.id);
    await db.from('notifications').delete().eq('user_id', user.id).eq('kind', 'job_match');
    return json(res, 200, { ok: true });
  } catch (error) { return errorResponse(res, error); }
};
