import { Body, ConflictException, Controller, Get, Headers, Injectable, NotFoundException, Param, Post, UnauthorizedException } from '@nestjs/common';
import { CommercialStatus, Prisma } from '@prisma/client';
import { z } from 'zod';
import { authorized, count, date, Db, ensure, hash, parse, phone, secret } from './domain';

@Injectable()
export class OwnerAccess {
  constructor(private db:Db){}
  async ownerId(key:string|undefined){
    if(!key||key.length>256) throw new UnauthorizedException('Credencial inválida');
    if(process.env.OWNER_KEY && hash(key)===hash(process.env.OWNER_KEY)){
      const ownerId=process.env.OWNER_ID??'demo-owner';
      // Una cochera migrada conserva únicamente el acceso individual del cliente.
      const managed=await this.db.platformClient.findUnique({where:{ownerId},select:{id:true}});
      if(!managed)return ownerId;
    }
    const client=await this.db.platformClient.findUnique({where:{accessKeyHash:hash(key)},select:{ownerId:true,enabled:true}});
    if(!client?.enabled) throw new UnauthorizedException('Credencial inválida');
    return client.ownerId;
  }
}

const clientFields=z.object({name:z.string().trim().min(2).max(100),email:z.string().trim().email().max(150).nullable()});
const onboarding=clientFields.extend({phone});
const subscriptionBody=z.object({
  plan:z.string().trim().min(2).max(70),
  status:z.nativeEnum(CommercialStatus),
  monthlyCents:z.number().int().min(0).max(10_000_000),
  startsAt:date,
  renewsAt:date.nullable()
}).refine(data=>!data.renewsAt||data.renewsAt>data.startsAt,'La renovación debe ser posterior al inicio');
const lotBody=z.object({
  name:z.string().trim().min(2).max(100),address:z.string().trim().min(3).max(180),
  lat:z.number().min(-90).max(90),lng:z.number().min(-180).max(180),
  capacity:z.number().int().min(1).max(2000),baseCents:z.number().int().min(0).max(100_000),
  covered:z.boolean(),open24:z.boolean(),motorcycle:z.boolean(),published:z.boolean(),
  openHour:z.number().int().min(0).max(23),closeHour:z.number().int().min(1).max(24),
}).refine(data=>data.open24||data.closeHour>data.openHour,'El cierre debe ser posterior a la apertura');

const selectClient={
  id:true,ownerId:true,name:true,email:true,enabled:true,createdAt:true,
  owner:{select:{phone:true,lots:{
    orderBy:{name:'asc'},select:{id:true,name:true,address:true,lat:true,lng:true,capacity:true,baseCents:true,covered:true,open24:true,motorcycle:true,published:true,openHour:true,closeHour:true}
  }}},
  subscription:true
} satisfies Prisma.PlatformClientSelect;

@Controller('platform')
export class PlatformController {
  constructor(private db:Db){}
  private auth(key:string|undefined){authorized(key,process.env.PLATFORM_ADMIN_KEY);}
  private async client(id:string){
    const client=await this.db.platformClient.findUnique({where:{id},select:{id:true,ownerId:true}});
    if(!client)throw new NotFoundException('Cliente inexistente');
    return client;
  }
  @Get()
  async dashboard(@Headers('x-platform-key') key?:string){
    this.auth(key);
    const clients=await this.db.platformClient.findMany({select:selectClient,orderBy:{createdAt:'desc'}});
    const ownerIds=clients.map(c=>c.ownerId);
    const from=new Date(Date.now()-30*86400000);
    const [reservations,payments]=await Promise.all([
      this.db.reservation.count({where:{lot:{ownerId:{in:ownerIds}},status:{in:['CONFIRMED','CHECKED_IN']},start:{gte:from,lte:new Date()}}}),
      this.db.payment.aggregate({where:{status:'PAID',paidAt:{gte:from},reservation:{lot:{ownerId:{in:ownerIds}}}},_sum:{amountCents:true}})
    ]);
    return {clients,reservations,bookingCents:payments._sum.amountCents??0};
  }
  @Post('clients')
  async createClient(@Headers('x-platform-key') key:string,@Body() body:unknown){
    this.auth(key);
    const {phone,...data}=parse(onboarding,body);
    const accessKey=secret();
    try {
      const client=await this.db.$transaction(async tx=>{
        const existing=await tx.user.findUnique({where:{phone},select:{id:true,role:true}});
        ensure(!existing||existing.role==='OWNER','El celular ya pertenece a un conductor');
        const owner=existing??await tx.user.create({data:{phone,role:'OWNER'},select:{id:true}});
        return tx.platformClient.create({data:{...data,ownerId:owner.id,accessKeyHash:hash(accessKey)},select:selectClient});
      });
      return {client,accessKey};
    } catch(error) {
      if(error instanceof Prisma.PrismaClientKnownRequestError&&error.code==='P2002') throw new ConflictException('El cliente ya está registrado');
      throw error;
    }
  }
  @Post('clients/:id/profile')
  async profile(@Headers('x-platform-key') key:string,@Param('id') id:string,@Body() body:unknown){
    this.auth(key);
    await this.client(id);
    const data=parse(clientFields.extend({enabled:z.boolean()}),body);
    return this.db.platformClient.update({where:{id},data,select:selectClient});
  }
  @Post('clients/:id/access')
  async rotate(@Headers('x-platform-key') key:string,@Param('id') id:string){
    this.auth(key);
    await this.client(id);
    const accessKey=secret();
    await this.db.platformClient.update({where:{id},data:{accessKeyHash:hash(accessKey)}});
    return {accessKey};
  }
  @Post('clients/:id/subscription')
  async subscription(@Headers('x-platform-key') key:string,@Param('id') id:string,@Body() body:unknown){
    this.auth(key);
    await this.client(id);
    const data=parse(subscriptionBody,body);
    return this.db.commercialSubscription.upsert({where:{clientId:id},create:{clientId:id,...data},update:data});
  }
  @Post('clients/:id/lots')
  async lot(@Headers('x-platform-key') key:string,@Param('id') id:string,@Body() body:unknown){
    this.auth(key);
    const owner=await this.client(id);
    const {lotId}=parse(z.object({lotId:z.string().uuid().optional()}),body);
    const data=parse(lotBody,body);
    if(!lotId)return this.db.parkingLot.create({data:{...data,ownerId:owner.ownerId}});
    return this.db.$transaction(async tx=>{
      // El mismo bloqueo protege las altas de plazas y las reservas de esta cochera.
      await tx.$queryRaw`SELECT id FROM "ParkingLot" WHERE id = ${lotId} AND "ownerId" = ${owner.ownerId} FOR UPDATE`;
      const lot=await tx.parkingLot.findFirst({where:{id:lotId,ownerId:owner.ownerId},include:{monthlyPlan:true,_count:{select:{spaces:true}}}});
      if(!lot)throw new NotFoundException('Cochera inexistente para este cliente');
      ensure(data.capacity>=count(lot),'La capacidad es menor que la ocupación actual');
      ensure(data.capacity>=lot._count.spaces+(lot.monthlyPlan?.spots??0),'La capacidad es menor que las plazas configuradas');
      if((lot.published&&!data.published)||data.capacity<lot.capacity||data.open24!==lot.open24||data.openHour!==lot.openHour||data.closeHour!==lot.closeHour){
        const now=new Date(), bookings=await tx.reservation.count({where:{lotId,end:{gt:now},OR:[
          {status:{in:['CONFIRMED','CHECKED_IN']}},{status:'PENDING',holdUntil:{gt:now}}
        ]}});
        ensure(!bookings,'Resuelve las reservas vigentes o futuras antes de cambiar disponibilidad u horario');
      }
      return tx.parkingLot.update({where:{id:lotId},data});
    });
  }
}
