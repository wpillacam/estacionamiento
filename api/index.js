const { createApp } = require('../build/main.js');
const { runtimeConnection } = require('../scripts/supabase-runtime.cjs');

let application;
module.exports = async function handle(req, res) {
  res.setHeader('Cache-Control','private, no-store');
  const connection = process.env.WARIPARK_DATABASE_URL;
  if (!connection) {
    res.statusCode = 503;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    return res.end(JSON.stringify({message:'La conexión a Supabase aún no está configurada.'}));
  }
  process.env.DATABASE_URL = runtimeConnection(connection);
  const url = new URL(req.url, 'http://localhost');
  const path = url.searchParams.get('__wariparkPath');
  if (path !== null) {
    url.searchParams.delete('__wariparkPath');
    req.url = '/api/' + path.split('/').map(encodeURIComponent).join('/') + url.search;
  }
  application ??= createApp().catch(error => {
    application = undefined;
    throw error;
  });
  const app = await application;
  return app.getHttpAdapter().getInstance()(req, res);
};
