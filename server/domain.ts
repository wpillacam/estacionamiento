import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { Direction, Method, ParkingLot, Prisma, PrismaClient, ReservationStatus } from '@prisma/client';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

@Injectable()
export class Db extends PrismaClient {}
export const hash = (value: string) => createHash('sha256').update(value).digest('hex');
export const secret = () => randomBytes(32).toString('hex');
export const minute = 60_000;
export const hour = 60 * minute;
export const local = (date: Date) => new Date(+date - 5 * hour);
export const live = (sensor: {lastSeen: Date | null; synchronized: boolean} | null) =>
  !!sensor?.synchronized && !!sensor.lastSeen && Date.now() - +sensor.lastSeen <= 15 * minute;
export const count = (lot: ParkingLot) => Math.min(lot.capacity, Math.max(0, lot.entries - lot.exits + lot.manualAdjustment));
export const date = z.string().datetime({offset:true}).transform(value => new Date(value));
export const phone = z.string().regex(/^(\+51)?9\d{8}$/).transform(value => value.slice(-9));
export const plate = z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{5,8}$/);
export function parse<T extends z.ZodTypeAny>(schema: T, value: unknown): z.output<T> {
  const result = schema.safeParse(value);
  if (!result.success) throw new BadRequestException(result.error.issues.map(issue => issue.path.join('.') + ' ' + issue.message));
  return result.data;
}
export function authorized(key: string | undefined, expected: string | undefined) {
  if (!expected || !key || !timingSafeEqual(Buffer.from(hash(key)), Buffer.from(hash(expected)))) throw new UnauthorizedException('Credencial inválida');
}
export async function lockLotRow(tx: Prisma.TransactionClient, id: string, ownerId?: string) {
  // El pool por transacción no garantiza el search_path de la sesión anterior.
  const connection = process.env.DATABASE_URL;
  const schema = (connection ? new URL(connection).searchParams.get('schema') : null) ?? 'public';
  const table = Prisma.raw('"' + schema.replaceAll('"', '""') + '"."ParkingLot"');
  const owner = ownerId ? Prisma.sql`AND "ownerId" = ${ownerId}` : Prisma.empty;
  await tx.$queryRaw`SELECT id FROM ${table} WHERE id = ${id} ${owner} FOR UPDATE`;
}
export async function lock(tx: Prisma.TransactionClient, id: string) {
  await lockLotRow(tx,id);
  const lot = await tx.parkingLot.findUnique({where:{id},include:{sensor:true,monthlyPlan:true}});
  if (!lot?.published) throw new NotFoundException('Cochera no disponible');
  return lot;
}
export function walking(a: {lat:number;lng:number}, b: {lat:number;lng:number}) {
  const dy = (a.lat - b.lat) * 111_195;
  const dx = (a.lng - b.lng) * 111_195 * Math.cos((a.lat+b.lat)*Math.PI/360);
  return Math.max(1, Math.ceil(Math.hypot(dx,dy) * 1.25 / 75));
}
export function hoursValid(lot: ParkingLot, start: Date, end: Date) {
  if (lot.open24) return true;
  const first = local(start), last = local(new Date(+end - 1));
  return first.toISOString().slice(0,10) === last.toISOString().slice(0,10) &&
    first.getUTCHours() >= lot.openHour && last.getUTCHours() < lot.closeHour;
}
export const active = (now: Date): Prisma.ReservationWhereInput => ({OR:[
  {status:{in:['CONFIRMED','CHECKED_IN']}}, {status:'PENDING',holdUntil:{gt:now}}
]});

@Injectable()
export class Parking {
  constructor(readonly db: Db) {}

  async quote(tx: Prisma.TransactionClient, lot: ParkingLot, start: Date, end: Date) {
    const events = await tx.eventPricing.findMany({where:{lotId:lot.id,multiplicador:null,estaActivo:true,start:{lt:end},end:{gt:start}},orderBy:[{start:'desc'},{id:'asc'}]});
    const offers = await tx.offer.findMany({where:{lotId:lot.id,start:{lt:end},end:{gt:start}}});
    const sensor = await tx.sensor.findUnique({where:{lotId:lot.id}});
    let fractionalCents = 0;
    const labels = new Set<string>();
    const boundaries = [ +start, +end, ...events.flatMap(e=>[+e.start,+e.end]), ...offers.flatMap(o=>[+o.start,+o.end]) ];
    for (let time = Math.floor(+start/hour)*hour + hour; time < +end; time += hour) boundaries.push(time);
    const cuts = [...new Set(boundaries.filter(t=>t>=+start&&t<=+end))].sort((a,b)=>a-b);
    for (let index=0; index<cuts.length-1; index++) {
      const time = cuts[index], localHour = local(new Date(time)).getUTCHours();
      const event = events.find(e=>+e.start<=time&&time<+e.end);
      const peak = (localHour>=lot.peakMorningFrom&&localHour<lot.peakMorningTo)||(localHour>=lot.peakEveningFrom&&localHour<lot.peakEveningTo);
      const off = offers.some(o=>+o.start<=time&&time<+o.end) || (live(sensor) && Math.abs(time-Date.now())<hour && count(lot)/lot.capacity<0.3);
      const rate = event?.hourlyCents ?? lot.baseCents*(off?0.7:peak?1.2:1);
      labels.add(event?.name ?? (off?'Hora muerta · 30% de descuento':peak?'Hora pico · 20% adicional':'Tarifa base'));
      fractionalCents += rate * (cuts[index+1]-time)/hour;
    }
    const baseCents = Math.round(fractionalCents), feeCents = Math.round(baseCents*0.12);
    return {baseCents,feeCents,totalCents:baseCents+feeCents,labels:[...labels]};
  }

  async spaces(tx: Prisma.TransactionClient, lot: ParkingLot & {monthlyPlan?: {spots:number}|null}, start: Date, end: Date, exclude?:string) {
    if (!hoursValid(lot,start,end)) return 0;
    const now = new Date();
    const bookings = await tx.reservation.findMany({where:{...active(now),lotId:lot.id,id:exclude?{not:exclude}:undefined,start:{lt:end},end:{gt:start}},select:{start:true,end:true,status:true}});
    // Las plazas mensuales son inventario dedicado y las salidas futuras son desconocidas.
    const dedicated = lot.monthlyPlan?.spots ?? 0;
    const physical = +start < +now + 15*minute ? Math.max(0,count(lot)-bookings.filter(b=>b.status==='CHECKED_IN'&&+b.start<=+now&&+b.end>+now).length) : 0;
    const changes = bookings.flatMap(b=>[[Math.max(+start,+b.start),1],[Math.min(+end,+b.end),-1]]).sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
    let used=0, peak=0;
    for(const [,delta] of changes){used+=delta; peak=Math.max(peak,used);}
    return Math.max(0,lot.capacity-dedicated-physical-peak);
  }

  async reservation(tx: Prisma.TransactionClient, id: string, token?: string) {
    const record = await tx.reservation.findUnique({where:{id},include:{lot:true,parkingSpace:{select:{id:true,codigo:true,tipo:true,techo:true}},priceHistory:true,payments:true,issuedCoupon:true,notifications:{orderBy:{createdAt:'desc'}}}});
    if (!record) throw new NotFoundException('Reserva inexistente');
    if (!token || !timingSafeEqual(Buffer.from(record.manageHash), Buffer.from(hash(token)))) throw new ForbiddenException('Acceso a reserva inválido');
    const {manageHash,pass,phone,plate,userId,...result} = record;
    const {entries,exits,manualAdjustment,ownerId,...publicLot}=result.lot;
    const isActive=['CONFIRMED','CHECKED_IN'].includes(record.status)&&+record.end>Date.now();
    const notifications=result.notifications.filter(n=>n.kind!=='ENDING'||isActive&&n.dedupe==='ending:'+record.id+':'+record.end.toISOString());
    return {...result,phone,plate,lot:publicLot,notifications,pass:isActive?pass:null};
  }

  async refund(tx:Prisma.TransactionClient,id:string,status:ReservationStatus) {
    await tx.payment.updateMany({where:{reservationId:id,status:'PAID'},data:{status:'REFUNDED'}});
    await tx.payment.updateMany({where:{reservationId:id,status:'PENDING'},data:{status:'VOID'}});
    await tx.reservation.update({where:{id},data:{status}});
  }
}

export const interval = z.object({start:date,end:date}).refine(v=>+v.end>+v.start&&+v.end-+v.start<=24*hour,'Duración máxima de 24 horas');
export const checkout = z.object({lotId:z.string().uuid(),parkingSpaceId:z.string().uuid().optional(),expectedTotalCents:z.number().int().nonnegative().optional(),phone,plate,method:z.nativeEnum(Method),coupon:z.string().max(60).optional(),requestKey:z.string().regex(/^[a-f0-9-]{36,64}$/)});
export function ensure(ok: unknown, message: string): asserts ok { if (!ok) throw new ConflictException(message); }
export {Direction,Method};
