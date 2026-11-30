import { Body, Controller, Get, Headers, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { authorized, ensure, hour, interval, lock, Parking, parse } from './domain';
import { eventInput, lotPrices, PricingService, quoteInput, ruleInput, spaceInput, templates } from './space-pricing';
import { Updates } from './routes';

@Controller('space-pricing')
export class SpacePricingController {
  constructor(private parking:Parking,private pricing:PricingService,private updates:Updates){}
  @Get(':id/spaces')
  async spaces(@Param('id') id:string,@Query() query:unknown){
    const {start,end}=parse(interval,query);
    const db=this.parking.db;
    const lot=await db.parkingLot.findFirst({where:{id,published:true},include:{monthlyPlan:true}});
    ensure(lot,'Cochera no disponible');
    const [free,events]=await Promise.all([
      this.parking.spaces(db,lot,start,end),
      db.eventPricing.findMany({where:{lotId:id,estaActivo:true,multiplicador:{not:null},start:{lte:start},end:{gt:start}},select:{id:true,name:true,multiplicador:true},orderBy:{start:'desc'},take:1})
    ]);
    return {free,events,spaces:await this.pricing.list(lot,start,end,free)};
  }
  @Get(':id/quote')
  quote(@Param('id') id:string,@Query() query:unknown){
    const q=parse(quoteInput,query);
    return this.pricing.calcularPrecio(id,q.parkingSpaceId,q.fechaInicio,q.duracionHoras);
  }
  private auth(key:string){
    authorized(key,process.env.OWNER_KEY);
    return process.env.OWNER_ID??'demo-owner';
  }
  @Get(':id/manage')
  async manage(@Param('id') id:string,@Headers('x-ops-key') key:string,@Query('history') history?:string){
    const ownerId=this.auth(key);
    const lot=await this.parking.db.parkingLot.findFirst({where:{id,ownerId},include:{
      pricingRules:{orderBy:[{prioridad:'desc'},{nombre:'asc'}]},spaces:{orderBy:{codigo:'asc'}},
      events:{where:{multiplicador:{not:null}},orderBy:{start:'desc'}}
    }});
    ensure(lot,'Cochera sin acceso');
    const audit=history==='true'?await this.parking.db.priceHistory.findMany({where:{parkingSpace:{parkingLotId:id}},orderBy:{createdAt:'desc'},take:50,include:{
      parkingSpace:{select:{codigo:true}},reservation:{select:{status:true,payments:{select:{status:true,amountCents:true}}}}
    }}):[];
    return {lot,audit};
  }
  @Post(':id/manage/:action')
  async mutate(@Param('id') id:string,@Param('action') action:string,@Body() body:unknown,@Headers('x-ops-key') key:string){
    const ownerId=this.auth(key);
    const db=this.parking.db;
    const target=parse(z.object({id:z.string().uuid().optional()}),body);
    const result=await db.$transaction(async tx=>{
      const lot=await lock(tx,id);
      ensure(lot.ownerId===ownerId,'Cochera sin acceso');
      if(action==='prices')return tx.parkingLot.update({where:{id},data:parse(lotPrices,body)});
      if(action==='template'){
        const tpl=templates[parse(z.object({template:z.enum(['basic','premium','moto'])}),body).template];
        await tx.parkingLot.update({where:{id},data:{precioBaseAuto:'auto' in tpl?tpl.auto:undefined,precioBaseMoto:tpl.moto}});
        // Las plantillas se pueden repetir y dejan intactas las reglas personalizadas.
        for(const rule of tpl.rules){
          const existing=await tx.pricingRule.findFirst({where:{parkingLotId:id,nombre:rule.nombre,aplicaA_tipo:rule.aplicaA_tipo??null,aplicaA_techo:rule.aplicaA_techo??null,aplicaA_ubicacion:null,horarioInicio:null,fechaInicio:null}});
          if(!existing)await tx.pricingRule.create({data:{...rule,parkingLotId:id,prioridad:50}});
        }
        return {ok:true};
      }
      if(action==='rule'){
        const data=parse(ruleInput,body);
        if(!target.id)return tx.pricingRule.create({data:{parkingLotId:id,...data}});
        const updated=await tx.pricingRule.updateMany({where:{id:target.id,parkingLotId:id},data});
        ensure(updated.count,'Regla inexistente');
        return {ok:true};
      }
      if(action==='toggle'){
        const {id:ruleId,estaActiva}=parse(z.object({id:z.string().uuid(),estaActiva:z.boolean()}),body);
        const updated=await tx.pricingRule.updateMany({where:{id:ruleId,parkingLotId:id},data:{estaActiva}});
        ensure(updated.count,'Regla inexistente');
        return {ok:true};
      }
      if(action==='event'){
        const data=parse(eventInput,body);
        return tx.eventPricing.create({data:{lotId:id,name:data.nombreEvento,start:data.fechaInicio,end:data.fechaFin,multiplicador:data.multiplicador,estaActivo:data.estaActivo,hourlyCents:0}});
      }
      if(action==='event-toggle'){
        const data=parse(z.object({id:z.string().uuid(),estaActivo:z.boolean()}),body);
        const updated=await tx.eventPricing.updateMany({where:{id:data.id,lotId:id,multiplicador:{not:null}},data:{estaActivo:data.estaActivo}});
        ensure(updated.count,'Evento inexistente');
        return {ok:true};
      }
      if(action==='space'){
        const data=parse(spaceInput,body);
        const duplicate=await tx.parkingSpace.findFirst({where:{parkingLotId:id,codigo:data.codigo,id:target.id?{not:target.id}:undefined}});
        ensure(!duplicate,'El código ya existe');
        if(!target.id){
          const count=await tx.parkingSpace.count({where:{parkingLotId:id}});
          ensure(count<lot.capacity-(lot.monthlyPlan?.spots??0),'Se alcanzó la capacidad reservable');
          return tx.parkingSpace.create({data:{parkingLotId:id,...data}});
        }
        const updated=await tx.parkingSpace.updateMany({where:{id:target.id,parkingLotId:id},data});
        ensure(updated.count,'Espacio inexistente');
        return {ok:true};
      }
      ensure(false,'Acción inválida');
    });
    this.updates.refresh();
    return result;
  }
}
