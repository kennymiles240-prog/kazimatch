const { createClient } = require('@supabase/supabase-js');

function json(res, status, payload) {
  res.status(status).setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  return res.send(JSON.stringify(payload));
}

function methodNotAllowed(res, allowed = ['POST']) {
  res.setHeader('Allow', allowed.join(', '));
  return json(res, 405, { error: `Method not allowed. Use ${allowed.join(' or ')}.` });
}

function supabaseConfig() {
  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const anonKey = process.env.SUPABASE_ANON_KEY;
  if (!url || !serviceKey || !anonKey) {
    const error = new Error('Supabase environment variables are not configured.');
    error.status = 503;
    throw error;
  }
  return { url, serviceKey, anonKey };
}

function adminDb() {
  const { url, serviceKey } = supabaseConfig();
  return createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false }
  });
}

async function requireUser(req) {
  const { url, anonKey } = supabaseConfig();
  const auth = req.headers.authorization || '';
  const token = auth.replace(/^Bearer\s+/i, '').trim();
  if (!token) {
    const error = new Error('Please sign in to continue.');
    error.status = 401;
    throw error;
  }
  const client = createClient(url, anonKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false }
  });
  const { data, error: authError } = await client.auth.getUser(token);
  if (authError || !data?.user) {
    const error = new Error('Your session is invalid or has expired. Please sign in again.');
    error.status = 401;
    throw error;
  }
  return data.user;
}

function errorResponse(res, error) {
  const status = Number(error?.status) || 500;
  if (status >= 500) console.error(error);
  return json(res, status, {
    error: status >= 500 ? 'The server could not complete that request. Check the project setup and server logs.' : error.message
  });
}

async function openAIJson(input, schemaName, schema, instructions) {
  if (!process.env.OPENAI_API_KEY) {
    const error = new Error('OPENAI_API_KEY is not configured in Vercel.');
    error.status = 503;
    throw error;
  }
  const response = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      model: process.env.OPENAI_MODEL || 'gpt-4.1-mini',
      instructions,
      input,
      text: {
        format: {
          type: 'json_schema',
          name: schemaName,
          strict: true,
          schema
        }
      }
    })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.error('OpenAI API error:', data);
    const error = new Error('AI processing failed. Check the OpenAI key, model access and API limits.');
    error.status = 502;
    throw error;
  }
  let text = data.output_text;
  if (!text && Array.isArray(data.output)) {
    text = data.output.flatMap(item => item.content || [])
      .filter(part => part.type === 'output_text')
      .map(part => part.text).join('\n');
  }
  if (!text) {
    const error = new Error('The AI service returned no readable result.');
    error.status = 502;
    throw error;
  }
  try { return JSON.parse(text); }
  catch {
    const error = new Error('The AI response could not be read. Please try again.');
    error.status = 502;
    throw error;
  }
}

function isAdmin(user) {
  const emails = (process.env.ADMIN_EMAILS || '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
  return Boolean(user?.email && emails.includes(user.email.toLowerCase()));
}

function cleanString(value, max = 5000) {
  return String(value ?? '').trim().slice(0, max);
}

module.exports = { json, methodNotAllowed, adminDb, requireUser, errorResponse, openAIJson, isAdmin, cleanString };
