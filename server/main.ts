import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { join } from 'node:path';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Db, Parking } from './domain';
import { AccountsController } from './accounts';
import { OwnerAccess, PlatformController } from './platform';
import { PricingService } from './space-pricing';
import { SpacePricingController } from './space-routes';
import { CatalogController, IoTController, OwnerController, ReservationController, Updates } from './routes';

@Module({
  controllers:[CatalogController,IoTController,ReservationController,OwnerController,AccountsController,SpacePricingController,PlatformController],
  providers:[Db,Parking,Updates,PricingService,OwnerAccess]
})
class AppModule {}

export async function createApp(options: {local?:boolean} = {}){
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.setGlobalPrefix('api');
  if(options.local){ app.useStaticAssets(join(process.cwd(),'dist')); app.enableShutdownHooks(); }

  await app.get(Db).$connect();
  await app.init();
  return app;
}
if(require.main===module){
  void createApp({local:true}).then(app=>app.listen(Number(process.env.PORT??3000),'0.0.0.0'));
}
