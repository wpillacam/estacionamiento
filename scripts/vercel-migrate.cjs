const { spawnSync } = require('node:child_process');
const { resolve } = require('node:path');

const baseline = '202611270001_baseline';
const marker = 'waripark:202611270001_baseline:admin-initialized';

function prisma(...args) {
  const result = spawnSync(process.execPath,
    [resolve('node_modules/prisma/build/index.js'), ...args],
    {stdio:'inherit',env:process.env});
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error('Falló Prisma: ' + args.join(' '));
}

async function main() {
  if (process.env.VERCEL_ENV !== 'production' || !process.env.WARIPARK_DATABASE_URL) return;
  process.env.DATABASE_URL = process.env.WARIPARK_DATABASE_URL;
  const { PrismaClient } = require('@prisma/client');
  const db = new PrismaClient();
  try {
    const [state] = await db.$queryRaw`
      SELECT obj_description(to_regclass('"waripark"."ParkingLot"'), 'pg_class') AS marker,
             to_regclass('"waripark"."_prisma_migrations"') IS NOT NULL AS ledger
    `;
    if (state.marker === marker) {
      const rows = state.ledger
        ? await db.$queryRaw`SELECT 1 FROM "waripark"."_prisma_migrations" WHERE migration_name = ${baseline} AND finished_at IS NOT NULL AND rolled_back_at IS NULL`
        : [];
      if (!rows.length) prisma('migrate','resolve','--applied',baseline);
    }
    prisma('migrate','deploy');
    if (state.marker === marker) await db.$executeRaw`COMMENT ON TABLE "waripark"."ParkingLot" IS NULL`;
  } finally {
    await db.$disconnect();
  }
}

void main().catch(error=>{ console.error(error.message); process.exitCode=1; });
