import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const config = window.KAZIMATCH_CONFIG || {};
const isConfigured = config.SUPABASE_URL && !config.SUPABASE_URL.includes('YOUR_PROJECT') && config.SUPABASE_ANON_KEY && !config.SUPABASE_ANON_KEY.includes('YOUR_SUPABASE');
let supabase = null;
let currentUser = null;
let profile = null;
let allJobs = [];
let matches = [];
let notifications = [];
let currentPage = 'dashboard';
let isAdmin = false;
let authMode = 'signin';
let lastNoticeIds = new Set();
let toastTimer;

$('#yearText').textContent = new Date().getFullYear();
$('#footerYear').textContent = new Date().getFullYear();
$('#todayText').textContent = new Intl.DateTimeFormat('en-KE', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date());

function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
}
function safeUrl(value) {
  try { const url = new URL(value); return ['https:', 'http:'].includes(url.protocol) ? url.href : '#'; }
  catch { return '#'; }
}
function initials(name = '') {
  return name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0].toUpperCase()).join('') || 'KM';
}
function toast(message, error = false) {
  const el = $('#toast');
  el.textContent = message;
  el.style.background = error ? '#7c303d' : '#162740';
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3600);
}
function fmtDate(value) {
  if (!value) return 'Date not stated';
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) return 'Date not stated';
  return new Intl.DateTimeFormat('en-KE', { day: 'numeric', month: 'short', year: 'numeric' }).format(d);
}
function timeAgo(value) {
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) return '';
  const diff = Math.max(1, Math.floor((Date.now() - d.getTime()) / 86400000));
  return diff === 1 ? '1 day ago' : `${diff} days ago`;
}
function activePremium() {
  return Boolean(profile?.premium_until && new Date(profile.premium_until).getTime() > Date.now());
}
function getJobFromMatch(match) { return Array.isArray(match.jobs) ? match.jobs[0] : match.jobs; }
function apiHeaders() { return {}; }
async function api(path, options = {}) {
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData.session?.access_token;
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(path, { ...options, headers, body: options.body && typeof options.body !== 'string' ? JSON.stringify(options.body) : options.body });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}
function setAuthMode(mode) {
  authMode = mode;
  const signup = mode === 'signup';
  $('#authTitle').textContent = signup ? 'Create your account' : 'Welcome back';
  $('#authSubtitle').textContent = signup ? 'Set up your profile and discover your next opportunity.' : 'Sign in to see opportunities selected for you.';
  $('#nameFields').classList.toggle('hidden', !signup);
  $('#confirmPasswordWrap').classList.toggle('hidden', !signup);
  $('#termsWrap').classList.toggle('hidden', !signup);
  $('#authSwitchText').textContent = signup ? 'Already have an account?' : 'New to KaziMatch?';
  $('#authSwitch').textContent = signup ? 'Sign in' : 'Create an account';
  $('#authSubmit').innerHTML = signup ? 'Create account <span>→</span>' : 'Sign in <span>→</span>';
  $('#authPassword').autocomplete = signup ? 'new-password' : 'current-password';
  $('#confirmPassword').required = signup;
  $('#firstName').required = signup;
  $('#lastName').required = signup;
  $('#termsCheck').required = signup;
}
$('#authSwitch').addEventListener('click', () => setAuthMode(authMode === 'signin' ? 'signup' : 'signin'));

function showAuth() {
  $('#authScreen').classList.remove('hidden');
  $('#appShell').classList.add('hidden');
}
function showApp() {
  $('#authScreen').classList.add('hidden');
  $('#appShell').classList.remove('hidden');
}

async function apiCallWithOptionalToken(path, options = {}) { return api(path, options); }

async function loadProfile() {
  const result = await api('/api/profile');
  profile = result.profile || {};
  if (!profile.user_id) {
    const meta = currentUser.user_metadata || {};
    const name = `${meta.first_name || ''} ${meta.last_name || ''}`.trim();
    const result2 = await api('/api/profile', { method: 'POST', body: {
      first_name: meta.first_name || '', last_name: meta.last_name || '', county: '', preferred_roles: [], preferred_locations: []
    } });
    profile = result2.profile;
  }
  syncUserLabels();
}
function syncUserLabels() {
  const fullName = `${profile?.first_name || ''} ${profile?.last_name || ''}`.trim() || currentUser?.user_metadata?.full_name || 'Your profile';
  $('#sidebarUserName').textContent = fullName;
  $('#sidebarUserEmail').textContent = currentUser?.email || '';
  $('#userAvatar').textContent = initials(fullName);
  $('#topAvatar').textContent = initials(fullName);
}
async function loadJobs() {
  const result = await api('/api/jobs');
  allJobs = result.jobs || [];
  $('#jobsNavCount').textContent = allJobs.filter(job => job.status === 'open').length;
}
async function loadMatches() {
  try { const result = await api('/api/matches'); matches = result.matches || []; }
  catch (error) { console.warn(error); matches = []; }
  $('#matchesNavCount').textContent = matches.length;
}
async function loadNotifications(silent = false) {
  try {
    const result = await api('/api/notifications');
    notifications = result.notifications || [];
    const unread = result.unread || 0;
    $('#notificationNavCount').textContent = unread;
    $('#notificationNavCount').classList.toggle('hidden', unread < 1);
    $('#bellDot').classList.toggle('hidden', unread < 1);
    if (!silent && 'Notification' in window && Notification.permission === 'granted') {
      const fresh = notifications.filter(item => !item.read_at && !lastNoticeIds.has(item.id));
      fresh.slice(0, 3).forEach(item => new Notification(item.title, { body: item.body, icon: '/favicon.ico' }));
    }
    lastNoticeIds = new Set(notifications.map(item => item.id));
  } catch (error) { console.warn('Notifications:', error.message); }
}
async function loadAdminFlag() {
  try { const result = await api('/api/admin-jobs'); isAdmin = Boolean(result.is_admin); }
  catch { isAdmin = false; }
}
async function refreshAppData() {
  await Promise.all([loadProfile(), loadJobs(), loadMatches(), loadNotifications(true), loadAdminFlag()]);
  renderPage();
}
async function onSession(user) {
  currentUser = user;
  if (!user) { currentUser = null; profile = null; matches = []; notifications = []; showAuth(); return; }
  showApp();
  try { await refreshAppData(); }
  catch (error) { toast(error.message, true); }
  const paymentReturned = new URLSearchParams(location.search).get('payment');
  if (paymentReturned) {
    history.replaceState({}, '', location.pathname);
    if (paymentReturned === 'returned') {
      toast('Payment returned. Premium activates after IntaSend confirms the payment. Refresh your profile in a moment.');
      setTimeout(async () => { try { await loadProfile(); renderPage(); } catch {} }, 5000);
    }
  }
}

$('#authForm').addEventListener('submit', async event => {
  event.preventDefault();
  if (!isConfigured) return toast('Add your Supabase project URL and anon key in public/config.js first.', true);
  const email = $('#authEmail').value.trim();
  const password = $('#authPassword').value;
  const button = $('#authSubmit');
  button.disabled = true; button.textContent = authMode === 'signup' ? 'Creating account…' : 'Signing in…';
  try {
    if (authMode === 'signup') {
      if (password !== $('#confirmPassword').value) throw new Error('Your passwords do not match.');
      if (!$('#termsCheck').checked) throw new Error('Please confirm you are 18 or older and agree to AI-assisted CV processing.');
      const first = $('#firstName').value.trim(); const last = $('#lastName').value.trim();
      const { data, error } = await supabase.auth.signUp({ email, password, options: { data: { first_name: first, last_name: last, full_name: `${first} ${last}`.trim() }, emailRedirectTo: location.origin } });
      if (error) throw error;
      if (!data.session) { toast('Account created. Check your email to confirm your address, then sign in.'); setAuthMode('signin'); }
      else { toast('Your KaziMatch account is ready.'); await onSession(data.user); }
    } else {
      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
      toast('Welcome back.'); await onSession(data.user);
    }
  } catch (error) { toast(error.message, true); }
  finally { button.disabled = false; button.innerHTML = authMode === 'signup' ? 'Create account <span>→</span>' : 'Sign in <span>→</span>'; }
});

$('#signOutBtn').addEventListener('click', async () => { await supabase.auth.signOut(); toast('You have signed out.'); });
$('#browserNotifyBtn').addEventListener('click', async () => {
  if (!('Notification' in window)) return toast('This browser does not support desktop notifications.', true);
  const permission = await Notification.requestPermission();
  toast(permission === 'granted' ? 'Browser notifications enabled while KaziMatch is open.' : 'Notification permission was not granted.');
});
$('#openSidebar').addEventListener('click', () => $('#sidebar').classList.add('open'));
$('#closeSidebar').addEventListener('click', () => $('#sidebar').classList.remove('open'));

function navTo(page) {
  currentPage = page;
  $$('.nav-item').forEach(button => button.classList.toggle('active', button.dataset.page === page));
  $('#sidebar').classList.remove('open');
  const titles = { dashboard: 'Overview', jobs: 'Explore jobs', matches: 'AI matches', upcoming: 'Upcoming opportunities', closed: 'Concluded opportunities', profile: 'My CV & profile', connections: 'Special connections', notifications: 'Notifications', premium: 'KaziMatch Plus' };
  $('#topbarTitle').textContent = titles[page] || 'KaziMatch';
  renderPage();
}
document.addEventListener('click', event => {
  const pageBtn = event.target.closest('[data-page]');
  if (pageBtn) { event.preventDefault(); navTo(pageBtn.dataset.page); }
  if (event.target.closest('[data-static="privacy"]')) { event.preventDefault(); $('#privacyModal').classList.remove('hidden'); }
  if (event.target.closest('[data-close-modal]')) { $('#privacyModal').classList.add('hidden'); $('#paymentModal').classList.add('hidden'); }
  const detail = event.target.closest('[data-job-detail]'); if (detail) showJobDetail(detail.dataset.jobDetail);
  const runMatch = event.target.closest('[data-run-matches]'); if (runMatch) runAIMatches(runMatch);
  const markRead = event.target.closest('[data-mark-read]'); if (markRead) markNotification(markRead.dataset.markRead);
  if (event.target.id === 'markAllRead') markNotification('all');
  const premiumButton = event.target.closest('[data-open-premium]'); if (premiumButton) openPremiumModal();
});

function formatSalary(job) {
  if (job.salary_min == null && job.salary_max == null) return 'Salary not stated';
  const currency = job.currency || 'KES';
  const fmt = value => Number(value).toLocaleString('en-KE', { maximumFractionDigits: 0 });
  if (job.salary_min != null && job.salary_max != null) return `${currency} ${fmt(job.salary_min)}–${fmt(job.salary_max)}`;
  return `${currency} ${fmt(job.salary_min ?? job.salary_max)}${job.salary_min != null ? '+' : ''}`;
}
function statusTag(status) {
  const map = { open: ['Open now', 'green'], upcoming: ['Upcoming', 'gold'], closed: ['Concluded', 'red'] };
  const [label, type] = map[status] || ['Listing', ''];
  return `<span class="tag ${type}">${label}</span>`;
}
function jobCard(job, match = null) {
  if (!job) return '';
  const companyInitial = initials(job.company);
  const description = escapeHtml(job.description || 'The employer has not provided a detailed job description. Open the application page to review the full requirements.');
  const application = safeUrl(job.application_url || job.source_url);
  const deadlineText = job.deadline ? `Closes ${fmtDate(job.deadline)}` : 'Deadline not stated';
  return `<article class="job-card">
    <div class="job-card-top"><div class="company-mark">${escapeHtml(companyInitial)}</div><div class="job-main"><h3>${escapeHtml(job.title)} ${job.is_verified ? '<span class="verified">✓ Verified source</span>' : ''}</h3><p>${escapeHtml(job.company || 'Employer not stated')} · ${escapeHtml(job.location || job.county || 'Kenya')}</p><div class="job-meta">${statusTag(job.status)}<span class="tag">${escapeHtml(job.employment_type || 'Not specified')}</span>${job.category ? `<span class="tag">${escapeHtml(job.category)}</span>` : ''}</div></div>${match ? `<div class="match-score-wrap">${Number(match.fit_score)}%</div>` : ''}</div>
    <p class="job-card-desc">${description}</p>
    ${match ? `<div class="ai-summary">${escapeHtml(match.rationale || '')}${match.missing_skills?.length ? `<div class="match-missing">Skills to strengthen: ${escapeHtml(match.missing_skills.join(', '))}</div>` : ''}</div>` : ''}
    <div class="job-card-foot"><div><div class="deadline-text">${escapeHtml(deadlineText)}</div><div class="deadline-text">${escapeHtml(formatSalary(job))}</div></div><div class="job-card-actions"><button class="detail-btn" data-job-detail="${escapeHtml(job.id)}">Details</button>${application !== '#' && job.status !== 'closed' ? `<a class="apply-link" href="${escapeHtml(application)}" target="_blank" rel="noopener noreferrer">Apply ↗</a>` : ''}</div></div>
  </article>`;
}
function emptyState(title, message, buttonLabel = '', page = '') {
  return `<div class="empty-state"><div class="empty-icon">✧</div><strong>${escapeHtml(title)}</strong><p>${escapeHtml(message)}</p>${buttonLabel ? `<button class="btn btn-primary" data-page="${escapeHtml(page)}">${escapeHtml(buttonLabel)}</button>` : ''}</div>`;
}
function renderDashboard() {
  const active = allJobs.filter(job => job.status === 'open');
  const upcoming = allJobs.filter(job => job.status === 'upcoming');
  const topMatches = matches.slice(0, 3);
  const profileName = profile?.first_name || 'there';
  const cvReady = Boolean(profile?.cv_profile);
  return `<div class="welcome-row"><div><span class="eyebrow-small">YOUR CAREER, IN FOCUS</span><h1>Good ${new Date().getHours() < 12 ? 'morning' : new Date().getHours() < 17 ? 'afternoon' : 'evening'}, ${escapeHtml(profileName)}.</h1><p>Here is what is happening in your job search today.</p></div><div class="welcome-actions"><button class="btn btn-outline" data-page="jobs">Explore opportunities</button><button class="btn btn-primary" data-page="profile">${cvReady ? 'Update my CV' : 'Upload my CV'} <span>→</span></button></div></div>
  <div class="stats-grid">
    <div class="stat-card"><div class="stat-top">Open opportunities <span class="stat-ico">▤</span></div><div class="stat-value">${active.length}</div><div class="stat-caption">Currently accepting applications</div></div>
    <div class="stat-card"><div class="stat-top">Your AI matches <span class="stat-ico">✳</span></div><div class="stat-value">${matches.length}</div><div class="stat-caption">Based on your uploaded CV</div></div>
    <div class="stat-card"><div class="stat-top">Upcoming roles <span class="stat-ico">◷</span></div><div class="stat-value">${upcoming.length}</div><div class="stat-caption">Scheduled to open later</div></div>
    <div class="stat-card"><div class="stat-top">Profile status <span class="stat-ico">♙</span></div><div class="stat-value" style="font-size:18px">${cvReady ? 'Ready' : 'Not set'}</div><div class="stat-caption">${cvReady ? `CV scanned ${fmtDate(profile.cv_scanned_at)}` : 'Upload a CV to start matching'}</div></div>
  </div>
  <div class="dashboard-grid"><div>
    <section class="panel"><div class="panel-head"><div><h2>Make your next move</h2><p>${cvReady ? 'Your CV has been scanned. Refresh your matches as new jobs arrive.' : 'Add your CV so the AI can understand your skills and experience.'}</p></div><span class="tag green">AI career tools</span></div>
      <div class="cv-box"><div class="cv-icon">▧</div><div class="cv-copy"><strong>${cvReady ? 'Your CV profile is ready' : 'Build your career profile'}</strong><span>${cvReady ? `${(profile.cv_profile.skills || []).length} skills identified · ${profile.cv_profile.experience_years || 0} years experience identified` : 'Upload a PDF or Word CV. KaziMatch will extract your professional skills and compare them with available roles.'}</span></div><button class="btn btn-primary" data-page="profile">${cvReady ? 'View profile' : 'Upload CV'} →</button></div>
    </section>
    <section class="panel section-space"><div class="panel-head"><div><h2>Recommended for you</h2><p>Roles with the strongest AI fit to your profile</p></div><button class="inline-link" data-page="matches">See all matches →</button></div>
      ${topMatches.length ? `<div class="job-list">${topMatches.map(match => { const job = getJobFromMatch(match); return job ? `<div class="job-row"><div class="company-mark">${escapeHtml(initials(job.company))}</div><div class="job-main"><h3>${escapeHtml(job.title)}</h3><p>${escapeHtml(job.company)} · ${escapeHtml(job.location || job.county || 'Kenya')}</p><div class="job-meta">${statusTag(job.status)}<span class="tag">${escapeHtml(job.employment_type || 'Role')}</span></div></div><div class="job-side"><div class="score">${match.fit_score}%</div><div class="score-label">FIT SCORE</div></div></div>` : ''; }).join('')}</div>` : emptyState('No matches yet','Scan your CV and generate matches to see roles that align with your experience.','Go to my CV','profile')}
    </section>
  </div><div>
    <section class="panel"><div class="panel-head"><div><h2>Career shortcuts</h2><p>Pick up where you left off</p></div></div><div class="quick-links"><button class="quick-link" data-page="jobs"><span>⌕</span>Browse jobs</button><button class="quick-link" data-page="upcoming"><span>◷</span>Coming soon</button><button class="quick-link" data-page="profile"><span>▧</span>My CV</button><button class="quick-link" data-page="connections"><span>◎</span>Connections</button></div></section>
    <section class="panel section-space"><div class="panel-head"><div><h2>Premium access</h2><p>Open up your professional network</p></div><span class="tag gold">$15 / 30 days</span></div><p class="ai-summary">Connect with curated recruiters, employers and industry contacts through Special Connections.</p><button class="btn btn-outline btn-wide" data-page="premium">Explore KaziMatch Plus →</button></section>
    ${isAdmin ? adminPanel() : ''}
  </div></div>`;
}
function renderJobsPage(status = 'all') {
  const filtered = status === 'all' ? allJobs : allJobs.filter(job => job.status === status);
  const pageTitle = status === 'all' ? 'Explore jobs across Kenya' : status === 'upcoming' ? 'Opportunities opening soon' : 'Concluded opportunities';
  const subtitle = status === 'all' ? 'Search listings collected from connected feeds and verified employer submissions.' : status === 'upcoming' ? 'Keep an eye on opportunities with future opening dates.' : 'These listings have passed their stated deadline or are marked as closed.';
  return `<div class="page-heading"><div><span class="eyebrow">THE OPPORTUNITY BOARD</span><h1>${pageTitle}</h1><p>${subtitle}</p></div><span class="tag">${filtered.length} listings</span></div>
  <div class="toolbar"><div class="search-control"><input id="jobSearch" type="search" placeholder="Search job title, company, skill or keyword…"></div><select id="countyFilter" class="select-control"><option value="">All counties</option>${['Nairobi','Mombasa','Kisumu','Nakuru','Uasin Gishu','Kiambu','Machakos','Kakamega','Nyeri','Meru','Kajiado','Garissa','Turkana','Kilifi','Laikipia'].map(c => `<option>${c}</option>`).join('')}</select><select id="statusFilter" class="select-control"><option value="all">All statuses</option><option value="open">Open now</option><option value="upcoming">Upcoming</option><option value="closed">Concluded</option></select></div>
  <p class="filters-note">Listings retain a link to their original employer or source. Always confirm the deadline and requirements before applying.</p><div id="jobResults" class="job-cards">${filtered.length ? filtered.map(job => jobCard(job)).join('') : emptyState('No listings published yet','Connect approved job feeds or add employer listings from the administrator panel. New listings will appear here.')}</div>
  ${status === 'all' && isAdmin ? adminPanel() : ''}`;
}
function adminPanel() {
  return `<section class="panel admin-panel section-space"><div class="panel-head"><div><h2>Administrator · Publish a job</h2><p>Add a listing from an employer that has authorised publication.</p></div><span class="tag green">Admin</span></div><form id="adminJobForm" class="admin-form">
    <input name="title" placeholder="Job title" required maxlength="180"><input name="company" placeholder="Employer / company" required maxlength="160"><input name="location" placeholder="Location e.g. Nairobi"><input name="county" placeholder="County"><input name="category" placeholder="Category / industry"><input name="employment_type" placeholder="Full-time, contract, internship…"><input name="application_url" type="url" placeholder="https:// employer application link" required class="full"><label class="form-field">Opening date<input name="opens_at" type="date"></label><label class="form-field">Application deadline<input name="deadline" type="date"></label><textarea name="description" placeholder="Job description and requirements" class="full"></textarea><button class="btn btn-primary" type="submit">Publish listing →</button>
  </form></section>`;
}
function renderMatches() {
  const cards = matches.map(match => { const job = getJobFromMatch(match); return job ? `<div class="match-card"><div class="match-side"><div class="match-score-wrap">${match.fit_score}%</div><small>FIT SCORE</small></div><div class="match-content"><h3>${escapeHtml(job.title)}</h3><div class="match-company">${escapeHtml(job.company)} · ${escapeHtml(job.location || job.county || 'Kenya')} · ${escapeHtml(job.status)}</div><p class="match-reason">${escapeHtml(match.rationale || 'AI match based on your CV profile.')}</p>${match.missing_skills?.length ? `<div class="match-missing">Skills to strengthen: ${escapeHtml(match.missing_skills.join(', '))}</div>` : ''}<div class="job-meta">${statusTag(job.status)}<span class="tag">${escapeHtml(job.employment_type || 'Not specified')}</span><span class="tag">${escapeHtml(fmtDate(job.deadline))}</span></div><div class="job-card-actions" style="margin-top:12px"><button class="detail-btn" data-job-detail="${escapeHtml(job.id)}">View details</button>${job.status !== 'closed' && safeUrl(job.application_url || job.source_url) !== '#' ? `<a class="apply-link" href="${escapeHtml(safeUrl(job.application_url || job.source_url))}" target="_blank" rel="noopener noreferrer">Apply ↗</a>` : ''}</div></div></div>` : ''; }).join('');
  return `<div class="page-heading"><div><span class="eyebrow">YOUR PERSONAL SHORTLIST</span><h1>AI job matches</h1><p>See how your professional profile aligns with available roles.</p></div><button class="btn btn-primary" data-run-matches>✳ Refresh AI matches</button></div>
  <div class="match-banner"><div><h2>Your next role could be closer than you think.</h2><p>AI compares your CV with the job requirements and explains the fit. Review each employer's requirements yourself.</p></div><button class="btn" data-page="profile">${profile?.cv_profile ? 'View CV profile' : 'Upload your CV'} →</button></div>
  ${!profile?.cv_profile ? emptyState('Your CV is needed first','Upload and scan your CV so KaziMatch can understand your skills and experience.','Upload CV','profile') : cards || emptyState('No strong matches found yet','Try refreshing after more jobs are published, or update your CV and job preferences.','Explore all jobs','jobs')}`;
}
function renderProfile() {
  const cv = profile?.cv_profile;
  const skills = cv?.skills || [];
  return `<div class="page-heading"><div><span class="eyebrow">YOUR CAREER PROFILE</span><h1>My CV & profile</h1><p>Keep your professional details current to improve job relevance.</p></div>${activePremium() ? '<span class="tag gold">PLUS MEMBER</span>' : ''}</div>
  <div class="profile-grid"><div>
    <section class="panel"><div class="panel-head"><div><h2>Personal details & preferences</h2><p>Only you can view and update this profile.</p></div></div><form id="profileForm" class="profile-form">
      <label class="form-field">First name<input class="field-control" name="first_name" value="${escapeHtml(profile?.first_name || '')}" required maxlength="80"></label><label class="form-field">Last name<input class="field-control" name="last_name" value="${escapeHtml(profile?.last_name || '')}" required maxlength="80"></label>
      <label class="form-field">Your county<select class="field-control" name="county"><option value="">Select county</option>${['Baringo','Bomet','Bungoma','Busia','Elgeyo-Marakwet','Embu','Garissa','Homa Bay','Isiolo','Kajiado','Kakamega','Kericho','Kiambu','Kilifi','Kirinyaga','Kisii','Kisumu','Kitui','Kwale','Laikipia','Lamu','Machakos','Makueni','Mandera','Marsabit','Meru','Migori','Mombasa','Murang’a','Nairobi','Nakuru','Nandi','Narok','Nyamira','Nyandarua','Nyeri','Samburu','Siaya','Taita-Taveta','Tana River','Tharaka-Nithi','Trans Nzoia','Turkana','Uasin Gishu','Vihiga','Wajir','West Pokot'].map(c => `<option ${profile?.county === c ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('')}</select></label>
      <label class="form-field">Preferred job titles<input class="field-control" name="preferred_roles" value="${escapeHtml((profile?.preferred_roles || []).join(', '))}" placeholder="e.g. Nurse, Accountant, Developer"></label>
      <label class="form-field full">Preferred locations<input class="field-control" name="preferred_locations" value="${escapeHtml((profile?.preferred_locations || []).join(', '))}" placeholder="e.g. Nairobi, Kisumu, Remote"></label>
      <button class="btn btn-primary" type="submit">Save profile →</button>
    </form></section>
    <section class="panel section-space"><div class="panel-head"><div><h2>Upload or replace your CV</h2><p>Accepted: PDF, DOC, DOCX, TXT or RTF · Maximum 10 MB</p></div><span class="tag green">Private storage</span></div>
      <div class="cv-file-row"><input id="cvFile" type="file" accept=".pdf,.doc,.docx,.txt,.rtf,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"><button id="scanCvBtn" class="btn btn-primary" type="button">Upload & scan with AI</button></div>
      <label class="checkline" style="margin-top:13px"><input id="cvConsent" type="checkbox"><span>I understand my CV will be processed by the configured AI provider to extract professional skills and create job matches. I have removed unnecessary personal identifiers from the file.</span></label>
      <div id="cvStatus" class="cv-status">${cv ? `Last scanned ${escapeHtml(fmtDate(profile.cv_scanned_at))}. Upload a new version to refresh your career profile.` : 'No CV has been scanned yet.'}</div>${cv ? '<button id="deleteCvBtn" type="button" class="inline-link" style="color:#bf5c63;margin-top:10px">Remove my CV and AI profile</button>' : ''}
    </section>
  </div><div>
    <section class="panel"><div class="panel-head"><div><h2>AI CV insights</h2><p>Professional details extracted from your CV</p></div><span class="tag purple">AI scan</span></div>
      ${cv ? `<p class="ai-summary">${escapeHtml(cv.professional_summary || 'No summary was identified.')}</p><div class="section-space"><span class="eyebrow-small">SKILLS IDENTIFIED</span><div class="skills-list">${skills.map(skill => `<span class="skill-pill">${escapeHtml(skill)}</span>`).join('') || '<span class="tag">No skills identified</span>'}</div></div><div class="section-space"><span class="eyebrow-small">ROLE TITLES</span><div class="skills-list">${(cv.job_titles || []).map(x => `<span class="tag">${escapeHtml(x)}</span>`).join('') || '<span class="tag">Not stated</span>'}</div></div><div class="section-space"><span class="eyebrow-small">EDUCATION</span><p class="ai-summary">${escapeHtml((cv.education || []).join(' · ') || 'Not identified')}</p></div><div class="section-space"><span class="eyebrow-small">EXPERIENCE</span><p class="ai-summary">${Number(cv.experience_years || 0)} years identified · ${escapeHtml(cv.seniority || 'Seniority not stated')}</p></div>` : emptyState('No CV insights yet','Upload a recent CV to see the skills and experience identified by the AI.')}
    </section>
    <section class="panel section-space"><div class="panel-head"><div><h2>Account & privacy</h2><p>${escapeHtml(currentUser?.email || '')}</p></div></div><p class="ai-summary">Your CV remains in private storage. KaziMatch does not publish it to employers. Review the privacy and AI-use notice before uploading a new file.</p><button class="inline-link" data-static="privacy">Read privacy & AI notice →</button></section>
  </div></div>`;
}
function renderConnections() {
  if (!activePremium()) return `<div class="premium-hero"><span class="eyebrow">YOUR NETWORK, EXPANDED</span><h2>Good opportunities often start with a conversation.</h2><p>Special Connections brings together curated recruiters, employers and industry professionals. Premium gives you access to the contact details of participating connections.</p><button class="btn" data-open-premium>Unlock Special Connections · $15 / 30 days →</button></div><div class="premium-lock"><div class="lock-icon">◎</div><h3>Special Connections is a Premium feature</h3><p>Upgrade to explore verified and curated professional contacts listed by the KaziMatch team. Contact details are shown only after active payment confirmation.</p><button class="btn btn-primary" data-open-premium>Get Premium access</button></div>`;
  return `<div class="page-heading"><div><span class="eyebrow">YOUR PROFESSIONAL NETWORK</span><h1>Special connections</h1><p>Reach out respectfully. An introduction does not guarantee employment.</p></div><span class="tag gold">PLUS ACTIVE</span></div><div id="connectionsArea"><div class="empty-state">Loading your connections…</div></div>`;
}
function renderNotifications() {
  return `<div class="page-heading"><div><span class="eyebrow">STAY UP TO DATE</span><h1>Notifications</h1><p>Job matches, opening dates and application deadlines.</p></div><button id="markAllRead" class="btn btn-outline">Mark all as read</button></div>
  ${notifications.length ? notifications.map(note => `<article class="notification-item ${note.read_at ? '' : 'unread'}"><span class="notice-dot" style="${note.read_at ? 'background:#cdd5df' : ''}"></span><div style="flex:1"><h3>${escapeHtml(note.title)}</h3><p>${escapeHtml(note.body)}</p><time>${escapeHtml(timeAgo(note.created_at))}</time></div>${!note.read_at ? `<button class="inline-link" data-mark-read="${escapeHtml(note.id)}">Mark read</button>` : ''}</article>`).join('') : emptyState('All quiet for now','When a relevant role appears or a matched opportunity changes status, you will see it here.')}`;
}
function renderPremium() {
  return `<div class="premium-hero"><span class="eyebrow">KAZIMATCH PLUS</span><h2>Build connections that move your career forward.</h2><p>Special Connections gives members access to curated recruiter, employer and industry contact listings. Reach out with a clear, professional introduction and your best application materials.</p><button class="btn" data-open-premium>${activePremium() ? 'View membership details' : 'Unlock Premium for $15 →'}</button></div>
  <div class="connection-grid"><div class="panel"><div class="stat-ico">◎</div><h3 style="font:800 14px Manrope">Special Connections</h3><p class="ai-summary">Contact details for participating recruiters, employers and industry professionals curated by the KaziMatch team.</p></div><div class="panel"><div class="stat-ico">✦</div><h3 style="font:800 14px Manrope">Professional visibility</h3><p class="ai-summary">Guidance on how to introduce yourself and follow up professionally with listed contacts.</p></div></div>
  <div class="panel section-space"><div class="panel-head"><div><h2>Membership</h2><p>One simple package</p></div><span class="tag gold">$15 / 30 days</span></div>${activePremium() ? `<p class="ai-summary">Your Premium membership is active until <strong>${escapeHtml(fmtDate(profile.premium_until))}</strong>.</p>` : '<p class="ai-summary">Your membership starts after IntaSend confirms your payment. Payment redirection alone does not activate Premium.</p>'}<button class="btn btn-primary" data-open-premium>${activePremium() ? 'Membership active' : 'Continue to payment →'}</button></div>`;
}
function renderPage() {
  const content = $('#pageContent');
  if (!content) return;
  if (currentPage === 'dashboard') content.innerHTML = renderDashboard();
  else if (currentPage === 'jobs') content.innerHTML = renderJobsPage('all');
  else if (currentPage === 'matches') content.innerHTML = renderMatches();
  else if (currentPage === 'upcoming') content.innerHTML = renderJobsPage('upcoming');
  else if (currentPage === 'closed') content.innerHTML = renderJobsPage('closed');
  else if (currentPage === 'profile') content.innerHTML = renderProfile();
  else if (currentPage === 'connections') content.innerHTML = renderConnections();
  else if (currentPage === 'notifications') content.innerHTML = renderNotifications();
  else if (currentPage === 'premium') content.innerHTML = renderPremium();
  if (currentPage === 'jobs' || currentPage === 'upcoming' || currentPage === 'closed') initJobFilters();
  if (currentPage === 'profile') initProfileForm();
  if (currentPage === 'jobs' && isAdmin) initAdminForm();
  if (currentPage === 'connections' && activePremium()) loadConnections();
}
function initJobFilters() {
  const search = $('#jobSearch'), county = $('#countyFilter'), status = $('#statusFilter'), result = $('#jobResults');
  if (!search || !result) return;
  const selectedStatus = currentPage === 'upcoming' ? 'upcoming' : currentPage === 'closed' ? 'closed' : 'all';
  if (status) status.value = selectedStatus;
  const update = () => {
    const query = search.value.trim().toLowerCase(); const countyVal = county.value.toLowerCase(); const statusVal = status.value;
    const filtered = allJobs.filter(job => {
      const text = [job.title, job.company, job.location, job.county, job.category, job.description].join(' ').toLowerCase();
      return (!query || text.includes(query)) && (!countyVal || (job.county || '').toLowerCase() === countyVal) && (statusVal === 'all' || job.status === statusVal);
    });
    result.innerHTML = filtered.length ? filtered.map(job => jobCard(job)).join('') : emptyState('No jobs match these filters','Try a different title, keyword, county or status.');
  };
  search.addEventListener('input', update); county.addEventListener('change', update); status.addEventListener('change', update);
}
function initProfileForm() {
  $('#profileForm')?.addEventListener('submit', async event => {
    event.preventDefault(); const data = new FormData(event.currentTarget);
    try {
      const saved = await api('/api/profile', { method: 'POST', body: {
        first_name: data.get('first_name'), last_name: data.get('last_name'), county: data.get('county'),
        preferred_roles: String(data.get('preferred_roles') || '').split(',').map(x => x.trim()).filter(Boolean),
        preferred_locations: String(data.get('preferred_locations') || '').split(',').map(x => x.trim()).filter(Boolean)
      } });
      profile = { ...profile, ...saved.profile }; syncUserLabels(); toast('Your profile has been saved.'); renderPage();
    } catch (error) { toast(error.message, true); }
  });
  $('#scanCvBtn')?.addEventListener('click', scanCv);
  $('#deleteCvBtn')?.addEventListener('click', deleteCv);
}
async function scanCv() {
  const file = $('#cvFile')?.files?.[0];
  if (!file) return toast('Choose a CV file first.', true);
  if (file.size > 10 * 1024 * 1024) return toast('Your CV must be 10 MB or smaller.', true);
  if (!$('#cvConsent').checked) return toast('Please confirm the CV processing consent before uploading.', true);
  const allowed = /\.(pdf|doc|docx|txt|rtf)$/i.test(file.name);
  if (!allowed) return toast('Upload a PDF, DOC, DOCX, TXT or RTF file.', true);
  const button = $('#scanCvBtn'); const status = $('#cvStatus');
  button.disabled = true; button.textContent = 'Uploading & scanning…'; status.textContent = 'Uploading to your private CV folder. AI scanning may take a short moment.';
  try {
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-100);
    const storagePath = `${currentUser.id}/${Date.now()}_${safeName}`;
    const { error: uploadError } = await supabase.storage.from('cvs').upload(storagePath, file, { upsert: false, contentType: file.type || 'application/octet-stream' });
    if (uploadError) throw new Error(uploadError.message || 'CV upload failed. Check the private bucket and storage policies.');
    const result = await api('/api/analyze-cv', { method: 'POST', body: { storage_path: storagePath } });
    profile = { ...profile, cv_path: storagePath, cv_profile: result.profile, cv_scanned_at: new Date().toISOString() };
    toast('CV scanned successfully.');
    await loadMatches(); await loadNotifications(true); renderPage();
    if (currentPage !== 'matches') toast('CV scanned. Open AI matches and generate your shortlist.');
  } catch (error) { status.textContent = error.message; toast(error.message, true); }
  finally { button.disabled = false; button.textContent = 'Upload & scan with AI'; }
}

async function deleteCv() {
  if (!confirm('Remove your stored CV, extracted AI profile and saved job matches? This cannot be undone.')) return;
  try {
    await api('/api/delete-cv', { method: 'POST', body: {} });
    profile = { ...profile, cv_path: null, cv_profile: null, cv_scanned_at: null };
    matches = [];
    toast('Your CV and AI profile have been removed.');
    renderPage();
  } catch (error) { toast(error.message, true); }
}

async function runAIMatches(button) {
  if (!profile?.cv_profile) { toast('Upload and scan your CV first.', true); return navTo('profile'); }
  const old = button?.innerHTML; if (button) { button.disabled = true; button.textContent = 'Comparing jobs…'; }
  try {
    const result = await api('/api/match-jobs', { method: 'POST', body: {} });
    matches = result.matches || [];
    await loadNotifications(true);
    toast(result.message || `Found ${matches.length} relevant matches.`);
    renderPage();
  } catch (error) { toast(error.message, true); }
  finally { if (button?.isConnected) { button.disabled = false; button.innerHTML = old || '✳ Refresh AI matches'; } }
}
async function loadConnections() {
  const container = $('#connectionsArea'); if (!container) return;
  try {
    const result = await api('/api/connections'); const data = result.connections || [];
    container.innerHTML = data.length ? `<div class="connection-grid">${data.map(item => `<article class="connection-card"><span class="eyebrow-small">${escapeHtml(item.industry || 'PROFESSIONAL CONTACT')}</span><h3>${escapeHtml(item.name)}</h3><div class="match-company">${escapeHtml(item.role || '')} · ${escapeHtml(item.organization || '')}</div><p>${escapeHtml(item.description || 'A curated professional contact on KaziMatch.')}</p><div class="connection-contact">${item.contact_name ? `<strong>${escapeHtml(item.contact_name)}</strong>` : ''}${item.county ? `<span>${escapeHtml(item.county)}</span>` : ''}${item.contact_email ? `<a href="mailto:${escapeHtml(item.contact_email)}">✉ ${escapeHtml(item.contact_email)}</a>` : ''}${item.contact_phone ? `<a href="tel:${escapeHtml(item.contact_phone)}">☎ ${escapeHtml(item.contact_phone)}</a>` : ''}${item.linkedin_url ? `<a href="${escapeHtml(safeUrl(item.linkedin_url))}" target="_blank" rel="noopener noreferrer">LinkedIn profile ↗</a>` : ''}</div></article>`).join('')}</div>` : emptyState('Your network is growing','No connections have been published yet. The KaziMatch administrator will add curated contacts as partnerships become available.');
  } catch (error) { container.innerHTML = `<div class="premium-lock"><h3>Could not load connections</h3><p>${escapeHtml(error.message)}</p></div>`; }
}
async function markNotification(id) {
  try { await api('/api/notifications', { method: 'PATCH', body: id === 'all' ? {} : { id } }); await loadNotifications(true); renderPage(); }
  catch (error) { toast(error.message, true); }
}
function openPremiumModal() { if (activePremium()) { navTo('connections'); return; } $('#paymentModal').classList.remove('hidden'); }
$('#checkoutBtn').addEventListener('click', async () => {
  const button = $('#checkoutBtn'); button.disabled = true; button.textContent = 'Creating secure checkout…';
  try { const result = await api('/api/create-checkout', { method: 'POST', body: {} }); location.href = result.checkout_url; }
  catch (error) { toast(error.message, true); button.disabled = false; button.innerHTML = 'Continue to secure payment <span>→</span>'; }
});
function showJobDetail(id) {
  const job = allJobs.find(item => item.id === id); if (!job) return;
  const application = safeUrl(job.application_url || job.source_url);
  const box = document.createElement('div'); box.className = 'modal'; box.innerHTML = `<div class="modal-card modal-wide"><button class="modal-close" aria-label="Close">×</button><span class="eyebrow">${escapeHtml(job.company || 'EMPLOYER')}</span><h2>${escapeHtml(job.title)}</h2><div class="job-meta">${statusTag(job.status)}<span class="tag">${escapeHtml(job.location || job.county || 'Kenya')}</span><span class="tag">${escapeHtml(job.employment_type || 'Not specified')}</span></div><p>${escapeHtml(job.description || 'No full description was supplied. Follow the employer link for complete requirements.')}</p><p class="ai-summary"><strong>Salary:</strong> ${escapeHtml(formatSalary(job))}<br><strong>Deadline:</strong> ${escapeHtml(fmtDate(job.deadline))}<br><strong>Source:</strong> ${escapeHtml(job.source_name || 'Employer')}</p>${application !== '#' && job.status !== 'closed' ? `<a class="btn btn-primary" href="${escapeHtml(application)}" target="_blank" rel="noopener noreferrer">Open application page ↗</a>` : '<span class="tag red">This opportunity is concluded or has no valid application link</span>'}<p class="fine-print">Verify the opportunity with the employer. KaziMatch does not collect application fees on behalf of employers.</p></div>`;
  document.body.appendChild(box); box.addEventListener('click', event => { if (event.target === box || event.target.closest('.modal-close')) box.remove(); });
}
function initAdminForm() {
  $('#adminJobForm')?.addEventListener('submit', async event => {
    event.preventDefault(); const data = Object.fromEntries(new FormData(event.currentTarget).entries());
    try { await api('/api/admin-jobs', { method: 'POST', body: data }); toast('Job listing published.'); await loadJobs(); renderPage(); }
    catch (error) { toast(error.message, true); }
  });
}

async function boot() {
  if (!isConfigured) {
    $('#configWarning').classList.remove('hidden');
    $('#configWarning').innerHTML = 'Setup required: edit <strong>public/config.js</strong> and add your Supabase project URL and anon/publishable key. Then run the SQL setup in <strong>supabase/schema.sql</strong>.';
    $('#authSubmit').disabled = true;
    return;
  }
  supabase = createClient(config.SUPABASE_URL, config.SUPABASE_ANON_KEY);
  const { data } = await supabase.auth.getSession();
  await onSession(data.session?.user || null);
  supabase.auth.onAuthStateChange(async (_event, session) => { await onSession(session?.user || null); });
  setInterval(() => { if (currentUser) loadNotifications(false); }, 60000);
}
setAuthMode('signin');
boot().catch(error => { console.error(error); toast('KaziMatch could not start. Check Supabase configuration.', true); });
