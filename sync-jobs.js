const { XMLParser } = require('fast-xml-parser');
const { json, adminDb, errorResponse } = require('../lib/server');

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', textNodeName: '#text', trimValues: true });
const one = value => Array.isArray(value) ? value[0] : value;
const str = value => {
  value = one(value);
  if (value && typeof value === 'object') return String(value['#text'] || value['@_href'] || '');
  return String(value || '');
};
const stripHtml = value => str(value).replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/\s+/g, ' ').trim().slice(0, 7000);
const asDate = value => { const date = value ? new Date(str(value)) : null; return date && Number.isFinite(date.getTime()) ? date.toISOString() : null; };

function feedItems(xml) {
  const parsed = parser.parse(xml);
  if (parsed.rss?.channel?.item) return [].concat(parsed.rss.channel.item);
  if (parsed.feed?.entry) return [].concat(parsed.feed.entry);
  if (parsed['rdf:RDF']?.item) return [].concat(parsed['rdf:RDF'].item);
  return [];
}

function normalizeItem(item, feedUrl) {
  const title = stripHtml(item.title);
  let link = str(item.link) || str(item.guid);
  if (item.link && typeof item.link === 'object' && item.link['@_href']) link = item.link['@_href'];
  if (!/^https?:\/\//i.test(link)) return null;
  if (!title) return null;
  const description = stripHtml(item.description || item.summary || item.content || item['content:encoded']);
  const published = asDate(item.pubDate || item.published || item.updated || item.date);
  const deadline = asDate(item.deadline || item.closingDate || item['job:closingDate']);
  const opensAt = asDate(item.startDate || item.openingDate);
  const host = (() => { try { return new URL(feedUrl).hostname.replace(/^www\./, ''); } catch { return 'External feed'; } })();
  const company = stripHtml(item.company || item.employer || item['job:company'] || item.author || host).slice(0, 160) || host;
  const location = stripHtml(item.location || item['job:location'] || item.city || item.region).slice(0, 120);
  const county = stripHtml(item.county || item['job:county']).slice(0, 80);
  const status = deadline && new Date(deadline).getTime() < Date.now() ? 'closed' : (opensAt && new Date(opensAt).getTime() > Date.now() ? 'upcoming' : 'open');
  return {
    title: title.slice(0, 180), company, location, county,
    category: stripHtml(item.category || item.industry).slice(0, 100),
    description, employment_type: stripHtml(item.employmentType || item.type).slice(0, 80),
    source_name: host, source_url: link, application_url: link,
    published_at: published, opens_at: opensAt, deadline, status,
    is_verified: false, published: true, updated_at: new Date().toISOString()
  };
}

module.exports = async (req, res) => {
  try {
    if (req.method !== 'GET' && req.method !== 'POST') return json(res, 405, { error: 'Method not allowed' });
    const secret = process.env.CRON_SECRET;
    if (!secret || (req.headers.authorization || '') !== `Bearer ${secret}`) return json(res, 401, { error: 'Unauthorized cron request' });
    const db = adminDb();
    const feedUrls = (process.env.JOB_FEED_URLS || '').split(',').map(x => x.trim()).filter(Boolean);
    let imported = 0, failedFeeds = 0;
    for (const feedUrl of feedUrls.slice(0, 30)) {
      try {
        const response = await fetch(feedUrl, { headers: { 'User-Agent': 'KaziMatchJobAggregator/1.0 (+contact the site administrator)' }, signal: AbortSignal.timeout(12000) });
        if (!response.ok) throw new Error(`Feed HTTP ${response.status}`);
        const xml = await response.text();
        const rows = feedItems(xml).map(item => normalizeItem(item, feedUrl)).filter(Boolean).slice(0, 100);
        if (rows.length) {
          const { error } = await db.from('jobs').upsert(rows, { onConflict: 'source_url', ignoreDuplicates: true });
          if (error) throw error;
          imported += rows.length;
        }
      } catch (feedError) { failedFeeds++; console.error('Job feed failed:', feedUrl, feedError.message); }
    }

    const { data: jobs, error: jobsError } = await db.from('jobs').select('id,title,status,opens_at,deadline,published_at').eq('published', true).limit(2000);
    if (jobsError) throw jobsError;
    let statusChanges = 0;
    const maxAgeDays = Math.max(1, Number(process.env.JOB_MAX_AGE_DAYS || 90));
    for (const job of jobs || []) {
      let nextStatus = 'open';
      if (job.deadline && new Date(job.deadline).getTime() < Date.now()) nextStatus = 'closed';
      else if (job.opens_at && new Date(job.opens_at).getTime() > Date.now()) nextStatus = 'upcoming';
      else if (!job.deadline && job.published_at && new Date(job.published_at).getTime() < Date.now() - maxAgeDays * 86400000) nextStatus = 'closed';
      if (nextStatus === job.status) continue;
      const { error: updateError } = await db.from('jobs').update({ status: nextStatus, updated_at: new Date().toISOString() }).eq('id', job.id);
      if (updateError) { console.error(updateError); continue; }
      statusChanges++;
      const kind = nextStatus === 'closed' ? 'job_closed' : (nextStatus === 'open' ? 'job_opened' : 'job_upcoming');
      const { data: matches } = await db.from('job_matches').select('user_id').eq('job_id', job.id).limit(5000);
      if (matches?.length) {
        const notices = matches.map(match => ({
          user_id: match.user_id, job_id: job.id, kind,
          title: nextStatus === 'closed' ? `Application period ended: ${job.title}` : (nextStatus === 'open' ? `Now open: ${job.title}` : `Upcoming opportunity: ${job.title}`),
          body: nextStatus === 'closed' ? 'This listing has reached its closing date. Check the employer page for any update.' : (nextStatus === 'open' ? 'This role is now open. Review the requirements and apply through the employer.' : 'This opportunity is scheduled to open soon. Check its dates before applying.')
        }));
        await db.from('notifications').upsert(notices, { onConflict: 'user_id,job_id,kind', ignoreDuplicates: true });
      }
    }
    return json(res, 200, { ok: true, feeds_checked: feedUrls.length, imported_attempts: imported, failed_feeds: failedFeeds, status_changes: statusChanges });
  } catch (error) { return errorResponse(res, error); }
};
