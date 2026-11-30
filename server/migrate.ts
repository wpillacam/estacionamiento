import { PrismaClient } from '@prisma/client';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

async function main(){
  const db=new PrismaClient();
  try {
    const [state]=await db.$queryRaw<{schema:boolean;ledger:boolean}[]>`SELECT to_regclass('"ParkingLot"') IS NOT NULL AS schema, to_regclass('_prisma_migrations') IS NOT NULL AS ledger`;
    if(state.schema&&!state.ledger){
      // La primera versión de Compose creó este esquema con db push.
      const required=['User','ParkingLot','Sensor','IoTEvent','Reservation','Payment','MonthlyPlan','Subscription','EventPricing','Review','Favorite','Notification','Coupon','OccupancySample','Offer'];
      const tables=await db.$queryRaw<{tablename:string}[]>`SELECT tablename FROM pg_catalog.pg_tables WHERE schemaname = current_schema()`;
      if(!required.every(name=>tables.some(table=>table.tablename===name))) throw new Error('Esquema previo incompleto; verifica la base antes de migrar');
      prisma('migrate','resolve','--applied','202611270001_baseline');
    }
    prisma('migrate','deploy');
  } finally { await db.$disconnect(); }
}
function prisma(...args:string[]){
  const result=spawnSync(process.execPath,[resolve('node_modules/prisma/build/index.js'),...args],{stdio:'inherit'});
  if(result.error||result.status!==0)throw result.error??new Error('Falló prisma '+args.join(' '));
}
void main().catch(error=>{console.error(error);process.exitCode=1;});
