const { json, methodNotAllowed, adminDb, requireUser, errorResponse } = require('../lib/server');
module.exports = async (req, res) => {
  try {
    if (req.method !== 'GET') return methodNotAllowed(res, ['GET']);
    const user = await requireUser(req);
    const { data, error } = await adminDb().from('job_matches')
      .select('id,job_id,fit_score,rationale,missing_skills,updated_at,jobs(id,title,company,location,county,category,description,employment_type,salary_min,salary_max,currency,source_name,source_url,application_url,opens_at,deadline,status,is_verified)')
      .eq('user_id', user.id).order('fit_score', { ascending: false }).limit(40);
    if (error) throw error;
    return json(res, 200, { matches: data || [] });
  } catch (error) { return errorResponse(res, error); }
};
