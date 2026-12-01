const { spawnSync } = require('node:child_process');
const { resolve } = require('node:path');
const { readFileSync, readdirSync } = require('node:fs');
const { createHash } = require('node:crypto');
const { runtimeConnection } = require('./supabase-runtime.cjs');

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
  const db = new PrismaClient({ datasourceUrl: runtimeConnection(process.env.DATABASE_URL) });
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
    const applied = state.ledger
      ? await db.$queryRaw`SELECT migration_name, checksum, finished_at
          FROM "waripark"."_prisma_migrations" WHERE rolled_back_at IS NULL`
      : [];
    const directory = resolve('prisma/migrations');
    const migrations = readdirSync(directory,{withFileTypes:true}).filter(entry=>entry.isDirectory());
    const upToDate = applied.length===migrations.length && !applied.some(row=>!row.finished_at) && migrations.every(entry=>{
      const sql = readFileSync(resolve(directory,entry.name,'migration.sql'));
      const checksum = createHash('sha256').update(sql).digest('hex');
      return applied.some(row=>row.migration_name===entry.name&&row.checksum===checksum);
    });
    if (upToDate) console.log('Sin migraciones pendientes: historial verificado en Supabase.');
    else prisma('migrate','deploy');
    if (state.marker === marker) await db.$executeRaw`COMMENT ON TABLE "waripark"."ParkingLot" IS NULL`;
  } finally {
    await db.$disconnect();
  }
}

void main().catch(error=>{ console.error(error.message); process.exitCode=1; });
