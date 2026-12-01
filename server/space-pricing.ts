import { Injectable, NotFoundException } from '@nestjs/common';
import { ParkingLot, ParkingSpace, Prisma, PriceType, SpaceLocation, SpaceRoof, SpaceState, SpaceType } from '@prisma/client';
import { z } from 'zod';
import { date, Db, ensure, hour, local, minute, Parking } from './domain';

const money=z.number().finite().min(0).max(100000);
const clock=z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
const days=['DOM','LUN','MAR','MIE','JUE','VIE','SAB'] as const;
export const ruleInput=z.object({
  nombre:z.string().trim().min(1).max(80),prioridad:z.number().int().min(0).max(1000),
  aplicaA_tipo:z.nativeEnum(SpaceType).nullable().default(null),aplicaA_techo:z.nativeEnum(SpaceRoof).nullable().default(null),
  aplicaA_ubicacion:z.nativeEnum(SpaceLocation).nullable().default(null),tipoPrecio:z.nativeEnum(PriceType),
  valor:z.number().finite().min(-100000).max(100000),horarioInicio:clock.nullable().default(null),horarioFin:clock.nullable().default(null),
  diasSemana:z.array(z.enum(days)).max(7).default([]),fechaInicio:date.nullable().default(null),fechaFin:date.nullable().default(null),estaActiva:z.boolean().default(true)
}).refine(v=>v.tipoPrecio==='MONTO_EXTRA'||v.valor>=(v.tipoPrecio==='PORCENTAJE'?-100:0),'Valor inválido')
  .refine(v=>!!v.horarioInicio===!!v.horarioFin&&(!v.horarioInicio||v.horarioInicio!==v.horarioFin),'Completa ambas horas')
  .refine(v=>!!v.fechaInicio===!!v.fechaFin&&(!v.fechaInicio||+v.fechaFin!>+v.fechaInicio),'Completa un intervalo de fechas válido');

export const lotPrices=z.object({baseCents:z.number().int().min(0).max(100_000).optional(),precioBaseAuto:money,precioBaseMoto:money,precioMinimoReserva:money,precioDiaCompleto:money.nullable(),precioMensual:money.nullable()});
export const spaceInput=z.object({codigo:z.string().trim().min(1).max(30),tipo:z.nativeEnum(SpaceType),techo:z.nativeEnum(SpaceRoof),ubicacion:z.nativeEnum(SpaceLocation),estado:z.nativeEnum(SpaceState).default('LIBRE'),cargaEv:z.boolean().optional(),precioHoraOverride:money.nullable().default(null)});
export const eventInput=z.object({nombreEvento:z.string().trim().min(1).max(80),fechaInicio:date,fechaFin:date,multiplicador:z.number().min(.1).max(10),estaActivo:z.boolean().default(true)}).refine(v=>+v.fechaFin>+v.fechaInicio);
export const quoteInput=z.object({parkingSpaceId:z.string().uuid(),fechaInicio:date,duracionHoras:z.coerce.number().min(1/60).max(24)});
export const templates={
  basic:{auto:5,moto:3,rules:[{nombre:'Con techo',aplicaA_techo:'CON_TECHO',tipoPrecio:'MONTO_EXTRA',valor:1},{nombre:'Auto sin techo',aplicaA_techo:'SIN_TECHO',aplicaA_tipo:'AUTO',tipoPrecio:'FIJO_POR_HORA',valor:5}]},
  premium:{auto:6,moto:3,rules:[{nombre:'Auto con techo',aplicaA_techo:'CON_TECHO',aplicaA_tipo:'AUTO',tipoPrecio:'FIJO_POR_HORA',valor:7},{nombre:'Auto sin techo',aplicaA_techo:'SIN_TECHO',aplicaA_tipo:'AUTO',tipoPrecio:'FIJO_POR_HORA',valor:5}]},
  moto:{moto:3,rules:[]}
} satisfies Record<string,{auto?:number;moto:number;rules:Omit<Prisma.PricingRuleCreateManyInput,'parkingLotId'|'prioridad'>[]}>;

export function spaceFree(tx:Prisma.TransactionClient,space:ParkingSpace,start:Date,end:Date,exclude?:string){
  if(space.estado!=='LIBRE') return Promise.resolve(false);
  return tx.reservation.count({where:{parkingSpaceId:space.id,id:exclude?{not:exclude}:undefined,start:{lt:end},end:{gt:start},OR:[
    {status:{in:['CONFIRMED','CHECKED_IN']}},{status:'PENDING',holdUntil:{gt:new Date()}}
  ]}}).then(n=>n===0);
}

export async function bookingSpace(
  parking:Parking,tx:Prisma.TransactionClient,lot:ParkingLot & {monthlyPlan?:{spots:number}|null},
  start:Date,end:Date,spaceId?:string
){
  ensure(await parking.spaces(tx,lot,start,end)>0,'Sin cupo para ese horario');
  if(!spaceId)return null;
  const space=await tx.parkingSpace.findFirst({where:{id:spaceId,parkingLotId:lot.id}});
  ensure(space&&await spaceFree(tx,space,start,end),'Ese espacio ya no está libre');
  return space;
}

@Injectable()
export class PricingService {
  constructor(private db:Db){}
  async calcularPrecio(parkingLotId:string,parkingSpaceId:string,fechaInicio:Date,duracionHoras:number,tx:Prisma.TransactionClient=this.db){
    ensure(Number.isFinite(duracionHoras)&&duracionHoras>0&&duracionHoras<=24,'Duración inválida');
    const space=await tx.parkingSpace.findFirst({where:{id:parkingSpaceId,parkingLotId,parkingLot:{published:true}},include:{parkingLot:true}});
    if(!space)throw new NotFoundException('Espacio inexistente');
    return this.calculate(tx,space.parkingLot,space,fechaInicio,duracionHoras);
  }
  async calculate(tx:Prisma.TransactionClient,lot:ParkingLot,space:ParkingSpace,start:Date,duration:number){
    const [rules,event]=await Promise.all([
      space.precioHoraOverride===null?tx.pricingRule.findMany({where:{parkingLotId:lot.id,estaActiva:true},orderBy:[{prioridad:'desc'},{id:'asc'}]}):[],
      tx.eventPricing.findFirst({where:{lotId:lot.id,estaActivo:true,multiplicador:{not:null},start:{lte:start},end:{gt:start}},orderBy:[{start:'desc'},{id:'asc'}]})
    ]);
    const timestamp=local(start), clockTime=timestamp.toISOString().slice(11,16);
    const active=rules.filter(r=>{
      if((r.aplicaA_tipo&&r.aplicaA_tipo!==space.tipo)||(r.aplicaA_techo&&r.aplicaA_techo!==space.techo)||(r.aplicaA_ubicacion&&r.aplicaA_ubicacion!==space.ubicacion))return false;
      if((r.fechaInicio&&start<r.fechaInicio)||(r.fechaFin&&start>=r.fechaFin))return false;
      let day=timestamp.getUTCDay();
      if(r.horarioInicio&&r.horarioFin){
        if(r.horarioInicio<r.horarioFin){if(clockTime<r.horarioInicio||clockTime>=r.horarioFin)return false;}
        else if(clockTime<r.horarioFin)day=(day+6)%7;
        else if(clockTime<r.horarioInicio)return false;
      }
      return !r.diasSemana.length||r.diasSemana.includes(days[day]);
    });
    const base=space.precioHoraOverride??(space.tipo==='MOTO'?lot.precioBaseMoto:lot.precioBaseAuto)??new Prisma.Decimal(lot.baseCents).div(100);
    let rate=new Prisma.Decimal(base);
    const breakdown=[(space.precioHoraOverride===null?'Base':'Precio individual')+' S/ '+rate.toFixed(2)];
    const applied:{id:string;nombre:string;tipo:string;valor:string;precio:string}[]=[];
    const fixed=active.find(r=>r.tipoPrecio==='FIJO_POR_HORA');
    const ordered=[...(fixed?[fixed]:[]),...active.filter(r=>r.tipoPrecio==='MONTO_EXTRA'),...active.filter(r=>r.tipoPrecio==='PORCENTAJE')];
    // El fijo de mayor prioridad gana. Los extras preceden al porcentaje para gravar la tarifa diferenciada.
    for(const r of ordered){
      rate=r.tipoPrecio==='FIJO_POR_HORA'?r.valor:r.tipoPrecio==='PORCENTAJE'?rate.mul(r.valor.div(100).plus(1)):rate.plus(r.valor);
      const modifier=r.tipoPrecio==='FIJO_POR_HORA'?'':r.tipoPrecio==='PORCENTAJE'?(r.valor.gte(0)?'+':'')+r.valor+'% ':(r.valor.gte(0)?'+':'−')+'S/ '+r.valor.abs().toFixed(2)+' ';
      breakdown.push(modifier+r.nombre+' = S/ '+rate.toFixed(2));
      applied.push({id:r.id,nombre:r.nombre,tipo:r.tipoPrecio,valor:r.valor.toString(),precio:rate.toFixed(2)});
    }
    if(event?.multiplicador){
      rate=rate.mul(event.multiplicador);
      breakdown.push('Evento '+event.name+' ×'+event.multiplicador+' = S/ '+rate.toFixed(2));
      applied.push({id:event.id,nombre:event.name,tipo:'EVENTO',valor:event.multiplicador.toString(),precio:rate.toFixed(2)});
    }
    const minimum=lot.precioMinimoReserva??new Prisma.Decimal(0);
    if(rate.lt(minimum)){rate=minimum;breakdown.push('Mínimo por hora S/ '+rate.toFixed(2));}
    const precioPorHora=rate.toDecimalPlaces(2).toNumber(), precioTotal=rate.mul(duration).toDecimalPlaces(2).toNumber();
    const baseCents=Math.round(precioTotal*100),feeCents=Math.round(baseCents*.12);
    return {precioBase:base.toNumber(),precioPorHora,precioTotal,desglose:breakdown,reglasAplicadas:applied,baseCents,feeCents,totalCents:baseCents+feeCents,labels:breakdown};
  }
  async list(lot:ParkingLot,start:Date,end:Date,free:number){
    const spaces=await this.db.parkingSpace.findMany({where:{parkingLotId:lot.id},orderBy:{codigo:'asc'}});
    const quotes=await Promise.all(spaces.map(async s=>({id:s.id,codigo:s.codigo,tipo:s.tipo,techo:s.techo,ubicacion:s.ubicacion,estado:s.estado,cargaEv:s.cargaEv,
      available:free>0&&await spaceFree(this.db,s,start,end),quote:await this.calculate(this.db,lot,s,start,(+end-+start)/hour)
    })));
    return quotes;
  }
}
