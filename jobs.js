const { json, methodNotAllowed, adminDb, errorResponse, cleanString } = require('../lib/server');

module.exports = async (req, res) => {
  try {
    if (req.method !== 'GET') return methodNotAllowed(res, ['GET']);
    const db = adminDb();
    const { data, error } = await db.from('jobs')
      .select('id,title,company,location,county,category,description,employment_type,salary_min,salary_max,currency,source_name,source_url,application_url,opens_at,deadline,status,is_verified,created_at')
      .eq('published', true)
      .order('created_at', { ascending: false })
      .limit(300);
    if (error) throw error;
    const q = cleanString(req.query.q, 120).toLowerCase();
    const county = cleanString(req.query.county, 80).toLowerCase();
    const status = cleanString(req.query.status, 20).toLowerCase();
    const jobs = (data || []).filter(job => {
      const haystack = [job.title, job.company, job.location, job.county, job.category, job.description].join(' ').toLowerCase();
      return (!q || haystack.includes(q)) && (!county || county === 'all counties' || (job.county || '').toLowerCase() === county) && (!status || status === 'all' || job.status === status);
    });
    return json(res, 200, { jobs, total: jobs.length });
  } catch (error) { return errorResponse(res, error); }
};
