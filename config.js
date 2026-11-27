/*
  Public browser configuration.
  Supabase URL and anon/publishable key are designed to be public. Protect every
  table and storage bucket with the RLS policies in supabase/schema.sql.
  NEVER put service-role, OpenAI or IntaSend secret keys in this file.
*/
window.KAZIMATCH_CONFIG = {
  SUPABASE_URL: "https://YOUR_PROJECT.supabase.co",
  SUPABASE_ANON_KEY: "YOUR_SUPABASE_ANON_OR_PUBLISHABLE_KEY",
  APP_NAME: "KaziMatch"
};
