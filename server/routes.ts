import { Body, Controller, Get, Header, Headers, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { Server } from 'socket.io';
import { z } from 'zod';
import { active, authorized, checkout, count, Db, Direction, ensure, hash, hour, interval, live, local, lock, minute, Parking, parse, phone, plate, secret, walking, date } from './domain';
import { bookingSpace, PricingService, spaceFree } from './space-pricing';
import { OwnerAccess } from './platform';

@WebSocketGateway()
export class Updates {
  @WebSocketServer() private server?: Server;
  constructor(private db: Db) { if(process.env.VERCEL!=='1') setInterval(()=>void this.tick().catch(console.error),30_000).unref(); }
  refresh() { this.server?.emit('availability'); }
  async tick(){
    const now=new Date(), cutoff=new Date(+now-15*minute);
    const sensors=await this.db.sensor.findMany({where:{offlineAlert:false,OR:[{lastSeen:null,createdAt:{lt:cutoff}},{lastSeen:{lt:cutoff}}]},include:{lot:true}});
    await this.db.$transaction(async tx=>{
      const expired=await tx.reservation.findMany({where:{status:'PENDING',holdUntil:{lte:now}},select:{id:true,lotId:true},orderBy:[{lotId:'asc'},{id:'asc'}],take:100});
      for(const item of expired){
        await tx.$queryRaw`SELECT id FROM "ParkingLot" WHERE id = ${item.lotId} FOR UPDATE`;
        const changed=await tx.reservation.updateMany({where:{id:item.id,status:'PENDING',holdUntil:{lte:now}},data:{status:'CANCELLED'}});
        if(!changed.count) continue;
        await tx.payment.updateMany({where:{reservationId:item.id,status:'PENDING'},data:{status:'VOID'}});
        await tx.coupon.updateMany({where:{redeemedById:item.id},data:{redeemedById:null}});
      }
    });
    for(const sensor of sensors) {
      await this.db.$transaction(async tx=>{
        const marked=await tx.sensor.updateMany({where:{id:sensor.id,offlineAlert:false,lastSeen:sensor.lastSeen},data:{offlineAlert:true}});
        if(marked.count) await tx.notification.create({data:{dedupe:'offline:'+sensor.id+':'+(sensor.lastSeen?.toISOString()??'initial'),kind:'SENSOR',body:sensor.lot.name+' lleva más de 15 minutos sin señal',userId:sensor.lot.ownerId}});
      });
    }
    const bookings=await this.db.reservation.findMany({where:{status:{in:['CONFIRMED','CHECKED_IN']},end:{gt:now,lte:new Date(+now+15*minute)}}});
    for(const booking of bookings){
      const dedupe='ending:'+booking.id+':'+booking.end.toISOString();
      await this.db.notification.upsert({where:{dedupe},create:{dedupe,kind:'ENDING',body:'Quedan 15 minutos o menos. Puedes extender tu reserva.',reservationId:booking.id},update:{}});
    }
    const at=new Date(Math.floor(+now/(15*minute))*15*minute), localTime=local(at);
    const lots=await this.db.parkingLot.findMany({where:{published:true},include:{sensor:true}});
    const samples=lots.filter(l=>live(l.sensor)).map(l=>({lotId:l.id,at,localHour:localTime.getUTCHours(),localDay:localTime.getUTCDay(),occupancy:count(l)/l.capacity}));
    if(samples.length) await this.db.occupancySample.createMany({data:samples,skipDuplicates:true});
    if(sensors.length) this.refresh();
  }
}

@Controller('iot')
export class IoTController {
  constructor(private db:Db,private updates:Updates){}
  @Post('event')
  async event(@Headers('x-api-key') key:string|undefined,@Body() body:unknown){
    const sensor=key ? await this.db.sensor.findUnique({where:{keyHash:hash(key)}}) : null;
    authorized(key,sensor ? key : undefined);
    if(!sensor) throw new NotFoundException();
    const {eventId,direction,deviceAt,synchronized}=parse(z.object({eventId:z.string().min(1).max(80),direction:z.nativeEnum(Direction),deviceAt:date.optional(),synchronized:z.boolean().default(true)}),body);
    const result=await this.db.$transaction(async tx=>{
      const lot=await lock(tx,sensor.lotId);
      const inserted=await tx.ioTEvent.createMany({data:[{sensorId:sensor.id,eventId,direction,deviceAt}],skipDuplicates:true});
      let updated=lot;
      if(inserted.count&&direction!=='HEARTBEAT') updated={...lot,...await tx.parkingLot.update({where:{id:lot.id},data:direction==='ENTRY'?{entries:{increment:1}}:{exits:{increment:1}}})};
      await tx.sensor.update({where:{id:sensor.id},data:{lastSeen:new Date(),offlineAlert:false,synchronized}});
      return {accepted:!!inserted.count,occupied:count(updated)};
    });
    this.updates.refresh();
    return result;
  }
}

@Controller()
export class CatalogController {
  constructor(private parking:Parking){}
  @Get('health') health(){return {status:'ok'};}
  @Get('lots')
  async lots(@Query() query:unknown){
    const input=parse(z.object({lat:z.coerce.number().min(-90).max(90).optional(),lng:z.coerce.number().min(-180).max(180).optional(),start:date.optional(),end:date.optional()}),query);
    const start=input.start??new Date(),end=input.end??new Date(+start+hour);
    parse(interval,{start:start.toISOString(),end:end.toISOString()});
    const db=this.parking.db, localTime=local(start);
    const lots=await db.parkingLot.findMany({where:{published:true},include:{sensor:true,monthlyPlan:true,_count:{select:{spaces:true}},events:{where:{estaActivo:true,end:{gt:new Date()}},orderBy:{start:'asc'},take:10}}});
    const history=await db.occupancySample.groupBy({by:['lotId'],where:{at:{gte:new Date(Date.now()-30*24*hour)},localDay:localTime.getUTCDay(),localHour:localTime.getUTCHours()},_avg:{occupancy:true},_count:true});
    return Promise.all(lots.map(async l=>{
      const sample=history.find(s=>s.lotId===l.id);
      return {id:l.id,name:l.name,address:l.address,lat:l.lat,lng:l.lng,covered:l.covered,open24:l.open24,motorcycle:l.motorcycle,capacity:l.capacity,monthlyPlan:l.monthlyPlan,events:l.events,
        live:live(l.sensor),spaceCount:l._count.spaces,available:await this.parking.spaces(db,l,start,end),quote:await this.parking.quote(db,l,start,end),
        walking:input.lat!==undefined&&input.lng!==undefined?walking(l,{lat:input.lat,lng:input.lng}):null,
        prediction:sample&&sample._count>=4?Math.round((sample._avg.occupancy??0)*100):null};
    }));
  }
  @Get('offers')
  async offers(@Query() query:unknown){
    const point=parse(z.object({lat:z.coerce.number().min(-90).max(90),lng:z.coerce.number().min(-180).max(180)}),query);
    const now=new Date();
    const rows=await this.parking.db.offer.findMany({where:{end:{gt:now},start:{lt:new Date(+now+24*hour)},lot:{published:true,lat:{gte:point.lat-.02,lte:point.lat+.02},lng:{gte:point.lng-.02,lte:point.lng+.02}}},include:{lot:{select:{id:true,name:true,lat:true,lng:true}}},orderBy:{start:'asc'}});
    return rows.filter(row=>walking(row.lot,point)<=15);
  }
  @Get('pricing/:id')
  async quote(@Param('id') id:string,@Query() query:unknown){
    const {start,end}=parse(interval,query);
    const lot=await this.parking.db.parkingLot.findFirst({where:{id,published:true}});
    if(!lot) throw new NotFoundException();
    return this.parking.quote(this.parking.db,lot,start,end);
  }
  @Post('monthly/:id')
  async monthly(@Param('id') id:string,@Body() body:unknown){
    const input=parse(z.object({phone,plate}),body);
    const token=secret();
    return this.parking.db.$transaction(async tx=>{
      const lot=await lock(tx,id), plan=lot.monthlyPlan;
      ensure(plan,'Plan mensual no disponible');
      const start=new Date(), end=new Date(+start+30*24*hour);
      const used=await tx.subscription.findMany({where:{planId:plan.id,end:{gt:start}},select:{space:true}});
      const spot=Array.from({length:plan.spots},(_,i)=>i+1).find(i=>!used.some(s=>s.space===i));
      ensure(spot,'Plan mensual sin plazas');
      const record=await tx.subscription.create({data:{...input,start,end,space:spot,planId:plan.id,manageHash:hash(token)}});
      return {id:record.id,space:spot,start,end,priceCents:plan.priceCents,pass:record.pass,token};
    });
  }
}

@Controller('reservations')
export class ReservationController {
  constructor(private parking:Parking,private updates:Updates,private pricing:PricingService){}
  @Post('guest')
  async guest(@Body() body:unknown){
    const input=parse(checkout,body), {start,end}=parse(interval,body), token=input.requestKey;
    const response=await this.parking.db.$transaction(async tx=>{
      const lot=await lock(tx,input.lotId);
      const existing=await tx.reservation.findUnique({where:{manageHash:hash(token)}});
      if(existing){
        ensure(existing.lotId===lot.id&&existing.parkingSpaceId===(input.parkingSpaceId??null)&&existing.phone===input.phone&&existing.plate===input.plate&&+existing.start===+start&&+existing.end===+end,'Ya se usó la clave para otra reserva');
        return this.parking.reservation(tx,existing.id,token);
      }
      ensure(+start>=Date.now()-minute&&+start<=Date.now()+365*24*hour,'Fecha de inicio inválida');
      const space=await bookingSpace(this.parking,tx,lot,start,end,input.parkingSpaceId);
      const detail=space?await this.pricing.calculate(tx,lot,space,start,(+end-+start)/hour):null;
      const quote=detail??await this.parking.quote(tx,lot,start,end);
      if(input.expectedTotalCents!==undefined) ensure(quote.totalCents===input.expectedTotalCents,'El precio cambió. Revisa la cotización actualizada.');
      const coupon=input.coupon?await tx.coupon.findUnique({where:{code:input.coupon}}):null;
      if(input.coupon) ensure(coupon&&coupon.phone===input.phone&&!coupon.redeemedById&&+coupon.expiresAt>Date.now(),'Cupón inválido o utilizado');
      const discountCents=Math.min(coupon?.cents??0,quote.totalCents);
      const record=await tx.reservation.create({data:{lotId:lot.id,parkingSpaceId:space?.id,start,end,phone:input.phone,plate:input.plate,holdUntil:new Date(Date.now()+lot.holdMinutes*minute),manageHash:hash(token),baseCents:quote.baseCents,feeCents:quote.feeCents,discountCents,payments:{create:{operation:'booking',method:input.method,amountCents:quote.totalCents-discountCents,commissionCents:quote.feeCents}}}});
      if(detail&&space) await tx.priceHistory.create({data:{reservationId:record.id,parkingSpaceId:space.id,precioBase:detail.precioBase,precioFinalHora:detail.precioPorHora,reglasAplicadas:{reglas:detail.reglasAplicadas,desglose:detail.desglose},totalCobrado:(quote.totalCents-discountCents)/100}});
      if(coupon){
        const redeemed=await tx.coupon.updateMany({where:{code:coupon.code,redeemedById:null},data:{redeemedById:record.id}});
        ensure(redeemed.count,'Cupón utilizado');
      }
      return this.parking.reservation(tx,record.id,token);
    });
    this.updates.refresh();
    return {...response,token};
  }

  @Get(':id')
  get(@Param('id') id:string,@Headers('x-reservation-token') token:string){return this.parking.reservation(this.parking.db,id,token);}

  @Post(':id/pay')
  pay(@Param('id') id:string,@Headers('x-reservation-token') token:string){
    return this.mutate(id,token,async(tx,r,lot)=>{
      if(r.status==='CONFIRMED') return;
      ensure(r.status==='PENDING'&&+r.holdUntil>Date.now()&&+r.end>Date.now(),'La retención expiró');
      ensure(await this.parking.spaces(tx,lot,r.start,r.end,r.id)>0,'El cupo dejó de estar disponible');
      if(r.parkingSpaceId){
        const space=await tx.parkingSpace.findUniqueOrThrow({where:{id:r.parkingSpaceId}});
        ensure(await spaceFree(tx,space,r.start,r.end,r.id),'El espacio asignado dejó de estar disponible');
      }
      await tx.payment.updateMany({where:{reservationId:id,operation:'booking',status:'PENDING'},data:{status:'PAID',paidAt:new Date()}});
      await tx.reservation.update({where:{id},data:{status:'CONFIRMED'}});
    });
  }

  @Post(':id/extend')
  extend(@Param('id') id:string,@Headers('x-reservation-token') token:string,@Body() body:unknown){
    const {operation}=parse(z.object({operation:z.string().uuid()}),body);
    return this.mutate(id,token,async(tx,r,lot)=>{
      if(r.payments.some(p=>p.operation===operation)) return;
      ensure(['CONFIRMED','CHECKED_IN'].includes(r.status)&&+r.end>Date.now(),'Reserva no extensible');
      const end=new Date(+r.end+hour);
      ensure(+end-+r.start<=24*hour,'Duración máxima de 24 horas');
      ensure(await this.parking.spaces(tx,lot,r.end,end,r.id)>0,'Sin cupo para la extensión');
      if(r.parkingSpaceId){
        const space=await tx.parkingSpace.findUniqueOrThrow({where:{id:r.parkingSpaceId}});
        ensure(await spaceFree(tx,space,r.end,end,r.id),'El espacio está reservado para otra persona');
      }
      await tx.payment.create({data:{reservationId:id,operation,method:r.payments[0].method,amountCents:400,commissionCents:43,status:'PAID',paidAt:new Date()}});
      await tx.reservation.update({where:{id},data:{end,baseCents:{increment:357},feeCents:{increment:43}}});
    });
  }

  @Post(':id/cancel')
  cancel(@Param('id') id:string,@Headers('x-reservation-token') token:string){
    return this.mutate(id,token,async(tx,r)=>{
      if(r.status==='CANCELLED') return;
      ensure(r.status==='PENDING'||(r.status==='CONFIRMED'&&+r.start-Date.now()>=10*minute),'Cancelación gratuita cerrada');
      await this.parking.refund(tx,id,'CANCELLED');
      await tx.coupon.updateMany({where:{redeemedById:id},data:{redeemedById:null}});
    });
  }

  private async mutate(id:string,token:string,fn:(tx:Parameters<Parking['reservation']>[0],r:Awaited<ReturnType<Parking['reservation']>>,lot:Awaited<ReturnType<typeof lock>>)=>Promise<void>){
    const result=await this.parking.db.$transaction(async tx=>{
      const first=await this.parking.reservation(tx,id,token);
      const lot=await lock(tx,first.lotId);
      await fn(tx,await this.parking.reservation(tx,id,token),lot);
      return this.parking.reservation(tx,id,token);
    });
    this.updates.refresh();
    return result;
  }
}

@Controller('ops')
export class OwnerController {
  constructor(private parking:Parking,private updates:Updates,private access:OwnerAccess,private pricing:PricingService){}
  private get db(){return this.parking.db;}
  @Get('owner/:id/board')
  async board(@Headers('x-ops-key') key:string,@Param('id') id:string,@Query('day') rawDay:unknown){
    const ownerId=await this.access.ownerId(key);
    const day=parse(z.string().regex(/^\d{4}-\d{2}-\d{2}$/),rawDay);
    const from=new Date(day+'T00:00:00-05:00');
    ensure(Number.isFinite(+from)&&local(from).toISOString().slice(0,10)===day,'Fecha inválida');
    const to=new Date(+from+24*hour),now=new Date();
    const lot=await this.db.parkingLot.findFirst({where:{id,ownerId,published:true},include:{
      monthlyPlan:{select:{spots:true}},sensor:{select:{lastSeen:true,synchronized:true}},
      spaces:{select:{id:true,codigo:true,estado:true},orderBy:{codigo:'asc'}}
    }});
    if(!lot)throw new NotFoundException('Cochera no disponible');
    const bookings=await this.db.reservation.findMany({
      where:{...active(now),lotId:id,start:{lt:to},end:{gt:from}},
      orderBy:[{start:'asc'},{id:'asc'}],
      select:{id:true,parkingSpaceId:true,plate:true,start:true,end:true,holdUntil:true,status:true}
    });
    const current=bookings.filter(b=>+b.start-(b.status==='CHECKED_IN'?10*minute:0)<=+now&&+b.end>+now);
    const today=now>=from&&now<to;
    const nextMinute=new Date(+now+minute);
    const busySpaces=new Set(bookings.filter(b=>b.start<nextMinute&&b.end>now).map(b=>b.parkingSpaceId));
    const numberedFree=lot.spaces.filter(s=>s.estado==='LIBRE'&&!busySpaces.has(s.id)).length;
    const generalFree=today?await this.parking.spaces(this.db,lot,now,nextMinute):0;
    return {from,to,now,spaces:lot.spaces,bookings,capacity:lot.capacity,monthlySpots:lot.monthlyPlan?.spots??0,
      sensorLive:live(lot.sensor),physicalCount:count(lot),openHour:lot.open24?0:lot.openHour,closeHour:lot.open24?24:lot.closeHour,
      current:today?{free:lot.spaces.length?Math.min(generalFree,numberedFree):generalFree,
        reserved:current.filter(b=>b.status!=='CHECKED_IN').length,
        checkedIn:current.filter(b=>b.status==='CHECKED_IN').length}:null
    };
  }
  @Get('owner')
  async dashboard(@Headers('x-ops-key') key:string){
    const ownerId=await this.access.ownerId(key), now=new Date(), localTime=local(now);
    const today=Date.UTC(localTime.getUTCFullYear(),localTime.getUTCMonth(),localTime.getUTCDate())+5*hour;
    const week=today-((localTime.getUTCDay()+6)%7)*24*hour;
    const month=Date.UTC(localTime.getUTCFullYear(),localTime.getUTCMonth(),1)+5*hour;
    const lots=await this.db.parkingLot.findMany({where:{ownerId},include:{sensor:true,events:true}});
    const notices=await this.db.notification.findMany({where:{userId:ownerId},orderBy:{createdAt:'desc'},take:20});
    return {notices,lots:await Promise.all(lots.map(async l=>{
      const payments=await this.db.payment.findMany({where:{reservation:{lotId:l.id},status:'PAID',paidAt:{gte:new Date(Math.min(week,month))}},include:{reservation:{select:{discountCents:true}}}});
      const sum=(since:number)=>payments.reduce((acc,p)=>acc+(p.paidAt&&+p.paidAt>=since?p.amountCents-p.commissionCents+(p.operation==='booking'?p.reservation.discountCents:0):0),0);
      const hours=await this.db.occupancySample.groupBy({by:['localHour'],where:{lotId:l.id,at:{gte:new Date(+now-30*24*hour)}},_avg:{occupancy:true}});
      const bookings=await this.db.payment.findMany({
        where:{operation:'booking',reservation:{lotId:l.id}},
        orderBy:[{createdAt:'desc'},{id:'desc'}],take:20,
        select:{createdAt:true,reservation:{select:{id:true,plate:true,start:true,end:true,holdUntil:true,status:true,parkingSpace:{select:{codigo:true}}}}}
      });
      const reservations=bookings.map(({createdAt,reservation})=>({
        ...reservation,createdAt,status:reservation.status==='PENDING'&&reservation.holdUntil<=now?'EXPIRED':reservation.status
      }));
      const {sensor,...lot}=l;
      return {...lot,occupied:count(l),live:live(sensor),lastSeen:sensor?.lastSeen,earnings:[sum(today),sum(week),sum(month)],hours,reservations};
    }))};
  }
  @Post('owner/:id/:action')
  async owner(@Headers('x-ops-key') key:string,@Param('id') id:string,@Param('action') action:string,@Body() body:unknown){
    const ownerId=await this.access.ownerId(key);
    const result=await this.db.$transaction(async tx=>{
      const lot=await lock(tx,id);
      ensure(lot.ownerId===ownerId,'Cochera sin acceso');
      if(action==='manual-booking'){
        const {start,end}=parse(interval,body);
        const input=parse(z.object({phone,plate,parkingSpaceId:z.string().uuid().optional(),requestKey:z.string().uuid()}),body);
        const manageHash=hash('manual:'+ownerId+':'+id+':'+input.requestKey);
        const prior=await tx.reservation.findUnique({where:{manageHash},select:{id:true,parkingSpaceId:true,start:true,end:true,phone:true,plate:true}});
        if(prior){
          ensure(prior.parkingSpaceId===(input.parkingSpaceId??null)&&+prior.start===+start&&+prior.end===+end&&prior.phone===input.phone&&prior.plate===input.plate,'La solicitud ya corresponde a otra reserva');
          return {id:prior.id};
        }
        ensure(+start>=Date.now()-minute&&+start<=Date.now()+365*24*hour,'Fecha de inicio inválida');
        ensure(input.parkingSpaceId||!(await tx.parkingSpace.count({where:{parkingLotId:id}})),'Selecciona una plaza');
        const space=await bookingSpace(this.parking,tx,lot,start,end,input.parkingSpaceId);
        const detail=space?await this.pricing.calculate(tx,lot,space,start,(+end-+start)/hour):null;
        const quote=detail??await this.parking.quote(tx,lot,start,end);
        const record=await tx.reservation.create({data:{lotId:id,parkingSpaceId:space?.id,phone:input.phone,plate:input.plate,
          start,end,holdUntil:new Date(),status:'CONFIRMED',manageHash,baseCents:quote.baseCents,feeCents:0,
          payments:{create:{operation:'booking',method:'CASH',amountCents:quote.baseCents,commissionCents:0}}
        },select:{id:true}});
        if(detail&&space)await tx.priceHistory.create({data:{reservationId:record.id,parkingSpaceId:space.id,
          precioBase:detail.precioBase,precioFinalHora:detail.precioPorHora,
          reglasAplicadas:{reglas:detail.reglasAplicadas,desglose:detail.desglose},totalCobrado:0}});
        return record;
      }
      if(action==='check-in'){
        const {reservationId}=parse(z.object({reservationId:z.string().uuid()}),body);
        const booking=await tx.reservation.findFirst({where:{id:reservationId,lotId:id},select:{status:true,start:true,end:true}});
        if(booking?.status==='CHECKED_IN')return {status:booking.status};
        ensure(booking?.status==='CONFIRMED'&&Date.now()>=+booking.start-10*minute&&Date.now()<+booking.end,'Reserva sin confirmar o fuera de horario');
        return tx.reservation.update({where:{id:reservationId},data:{status:'CHECKED_IN'},select:{status:true}});
      }
      if(action==='retention'){
        const data=parse(z.object({holdMinutes:z.number().int().min(1).max(30)}),body);
        return tx.parkingLot.update({where:{id},data,select:{holdMinutes:true}});
      }
      if(action==='adjust'){
        const occupied=parse(z.object({occupied:z.number().int().min(0).max(lot.capacity)}),body).occupied;
        await tx.parkingLot.update({where:{id},data:{manualAdjustment:occupied-lot.entries+lot.exits}});
        return {occupied};
      }
      if(action==='peak'){
        const h=z.number().int().min(0).max(24);
        const data=parse(z.object({peakMorningFrom:h,peakMorningTo:h,peakEveningFrom:h,peakEveningTo:h}).refine(v=>v.peakMorningFrom<v.peakMorningTo&&v.peakEveningFrom<v.peakEveningTo),body);
        return tx.parkingLot.update({where:{id},data});
      }
      if(action==='event'){
        const data=parse(z.object({start:date,end:date,name:z.string().trim().min(1).max(80),hourlyCents:z.number().int().positive().max(100000)}).refine(v=>+v.end>+v.start),body);
        return tx.eventPricing.create({data:{lotId:id,...data}});
      }
      if(action==='offer'){
        const data=parse(interval,body);
        ensure(+data.end>Date.now(),'La oferta ya terminó');
        return tx.offer.create({data:{lotId:id,...data}});
      }
      if(action==='pass'){
        const {pass,noSpace}=parse(z.object({pass:z.string().uuid(),noSpace:z.boolean().default(false)}),body);
        const membership=await tx.subscription.findFirst({where:{pass,plan:{lotId:id},start:{lte:new Date()},end:{gt:new Date()}},select:{space:true}});
        if(membership){
          const time=local(new Date());
          ensure(!noSpace&&time.getUTCDay()>=1&&time.getUTCDay()<=5&&time.getUTCHours()>=8&&time.getUTCHours()<18,'Pase mensual fuera del horario de atención');
          return {status:'MONTHLY',space:membership.space};
        }
        const r=await tx.reservation.findFirst({where:{lotId:id,pass},include:{issuedCoupon:true}});
        if(r?.status==='CHECKED_IN'&&!noSpace) return {status:r.status};
        if(r?.status==='GUARANTEE'&&noSpace) return {status:r.status,coupon:r.issuedCoupon?.code,alternativeLotId:r.alternativeLotId};
        ensure(r?.status==='CONFIRMED'&&Date.now()>=+r.start-10*minute&&Date.now()<+r.end,'Pase inválido o fuera de horario');
        if(!noSpace) return tx.reservation.update({where:{id:r.id},data:{status:'CHECKED_IN'},select:{status:true}});
        const alternatives=(await tx.parkingLot.findMany({where:{published:true,id:{not:id}},include:{monthlyPlan:true}})).sort((a,b)=>walking(a,lot)-walking(b,lot));
        let alternativeLotId:string|undefined;
        for(const candidate of alternatives){
          if(await this.parking.spaces(tx,candidate,new Date(Math.max(+r.start,Date.now())),r.end)>0){alternativeLotId=candidate.id;break;}
        }
        await this.parking.refund(tx,r.id,'GUARANTEE');
        await tx.reservation.update({where:{id:r.id},data:{alternativeLotId}});
        const coupon=await tx.coupon.create({data:{code:secret().slice(0,16),phone:r.phone,issuedForId:r.id,expiresAt:new Date(Date.now()+90*24*hour)}});
        return {status:'GUARANTEE',coupon:coupon.code,alternativeLotId};
      }
      throw new NotFoundException();
    });
    this.updates.refresh();
    return result;
  }

  private async city(key:string,hourFilter:unknown){
    authorized(key,process.env.ADMIN_KEY);
    const localHour=parse(z.coerce.number().int().min(0).max(23).optional(),hourFilter);
    const data=await this.db.occupancySample.groupBy({by:['lotId','localHour'],where:{localHour,at:{gte:new Date(Date.now()-30*24*hour)}},_avg:{occupancy:true},_count:true});
    const lots=await this.db.parkingLot.findMany({where:{published:true},select:{id:true,name:true,lat:true,lng:true}});
    return data.flatMap(row=>{const lot=lots.find(l=>l.id===row.lotId);return lot?[{...lot,hour:row.localHour,occupancy:row._avg.occupancy??0,samples:row._count}]:[];});
  }
  @Get('city') heat(@Headers('x-ops-key') key:string,@Query('hour') filter:unknown){return this.city(key,filter);}
  @Get('city.csv')
  @Header('Content-Type','text/csv; charset=utf-8')
  @Header('Content-Disposition','attachment; filename="ocupacion-ayacucho.csv"')
  async csv(@Headers('x-ops-key') key:string){
    const rows=await this.city(key,undefined);
    return ['cochera,latitud,longitud,hora_ayacucho,ocupacion,muestras',...rows.map(r=>['"'+r.name.replace(/^[=+@-]/,"'$&").replaceAll('"','""')+'"',r.lat,r.lng,r.hour,r.occupancy,r.samples].join(','))].join('\r\n');
  }
}
