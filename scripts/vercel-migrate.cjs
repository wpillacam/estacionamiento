const { spawnSync } = require('node:child_process');
const { resolve } = require('node:path');

if (process.env.VERCEL_ENV !== 'production' || !process.env.WARIPARK_DATABASE_URL) process.exit(0);
const result = spawnSync(process.execPath,
  [resolve('node_modules/prisma/build/index.js'), 'migrate', 'deploy'],
  {stdio:'inherit',env:{...process.env,DATABASE_URL:process.env.WARIPARK_DATABASE_URL}});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
