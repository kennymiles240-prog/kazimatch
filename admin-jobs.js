const { json, methodNotAllowed, adminDb, requireUser, errorResponse, isAdmin, cleanString } = require('../lib/server');
module.exports = async (req, res) => {
  try {
    if (!['GET', 'POST'].includes(req.method)) return methodNotAllowed(res, ['GET', 'POST']);
    const user = await requireUser(req);
    if (!isAdmin(user)) return json(res, 403, { error: 'Administrator access required.' });
    if (req.method === 'GET') return json(res, 200, { is_admin: true });
    const body = req.body || {};
    const title = cleanString(body.title, 180);
    const company = cleanString(body.company, 160);
    const applicationUrl = cleanString(body.application_url, 1000);
    if (!title || !company || !applicationUrl || !/^https:\/\//i.test(applicationUrl)) {
      const error = new Error('Enter a job title, employer and secure HTTPS application link.'); error.status = 400; throw error;
    }
    const parseDate = (value, endOfDay = false) => {
      if (!value) return null;
      const date = new Date(`${value}T${endOfDay ? '23:59:59' : '00:00:00'}+03:00`);
      return Number.isFinite(date.getTime()) ? date.toISOString() : null;
    };
    const opensAt = parseDate(body.opens_at) || new Date().toISOString();
    const deadline = parseDate(body.deadline, true);
    const status = deadline && new Date(deadline).getTime() < Date.now() ? 'closed' : (new Date(opensAt).getTime() > Date.now() ? 'upcoming' : 'open');
    const row = {
      title, company, location: cleanString(body.location, 120), county: cleanString(body.county, 80),
      category: cleanString(body.category, 100), description: cleanString(body.description, 8000),
      employment_type: cleanString(body.employment_type, 80),
      salary_min: body.salary_min === '' || body.salary_min == null ? null : Number(body.salary_min),
      salary_max: body.salary_max === '' || body.salary_max == null ? null : Number(body.salary_max),
      currency: cleanString(body.currency || 'KES', 3).toUpperCase(),
      source_name: 'KaziMatch employer/admin listing', source_url: applicationUrl,
      application_url: applicationUrl, opens_at: opensAt,
      deadline, status, is_verified: true, published: true,
      created_by: user.id, updated_at: new Date().toISOString()
    };
    const { data, error } = await adminDb().from('jobs').insert(row).select('id,title,company,status').single();
    if (error) throw error;
    return json(res, 201, { job: data });
  } catch (error) { return errorResponse(res, error); }
};
