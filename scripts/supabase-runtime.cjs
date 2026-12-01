function runtimeConnection(connection) {
  const url = new URL(connection);
  if (url.hostname.endsWith('.pooler.supabase.com') && ['', '5432', '6543'].includes(url.port)) {
    // Las funciones comparten conexiones por transacción; Prisma Migrate usa el puerto de sesión.
    url.port = '6543';
    url.searchParams.set('pgbouncer', 'true');
    if (!url.searchParams.has('connection_limit')) url.searchParams.set('connection_limit', '1');
  }
  return url.toString();
}

module.exports = { runtimeConnection };
