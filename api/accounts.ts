import { Body, Controller, ForbiddenException, Headers, Post } from '@nestjs/common';
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { z } from 'zod';
import { ensure, Parking, parse, phone } from './domain';

const derive=promisify(scrypt);
async function passwordHash(password:string,salt:string) {
  return (await derive(password,salt,64) as Buffer).toString('hex');
}
@Controller('accounts')
export class AccountsController {
  constructor(private parking:Parking){}
  @Post('claim')
  async claim(@Body() body:unknown,@Headers('x-reservation-token') token:string){
    const input=parse(z.object({reservationId:z.string().uuid(),password:z.string().min(12).max(128)}),body);
    const db=this.parking.db;
    const reservation=await this.parking.reservation(db,input.reservationId,token);
    ensure(['CONFIRMED','CHECKED_IN'].includes(reservation.status),'Confirma el pago antes de crear tu cuenta');
    const saved=await db.user.findUnique({where:{phone:reservation.phone}});
    const salt=saved?.passwordSalt??randomBytes(16).toString('hex');
    const digest=await passwordHash(input.password,salt);
    return db.$transaction(async tx=>{
      let user=saved;
      if(!user) user=await tx.user.upsert({
        where:{phone:reservation.phone},update:{},
        create:{phone:reservation.phone,passwordSalt:salt,passwordDigest:digest}
      });
      if(user.role!=='DRIVER'||user.passwordSalt!==salt||!user.passwordDigest||!timingSafeEqual(Buffer.from(user.passwordDigest),Buffer.from(digest))) throw new ForbiddenException('Credenciales de cuenta inválidas');
      await tx.reservation.update({where:{id:reservation.id},data:{userId:user.id}});
      return {phone:user.phone};
    });
  }
  @Post('reservations')
  async reservations(@Body() body:unknown){
    const input=parse(z.object({phone,password:z.string().min(12).max(128)}),body);
    const db=this.parking.db,user=await db.user.findUnique({where:{phone:input.phone}});
    const digest=await passwordHash(input.password,user?.passwordSalt??'parkayacucho-salt-fallback');
    if(!user?.passwordDigest||!timingSafeEqual(Buffer.from(user.passwordDigest),Buffer.from(digest))) throw new ForbiddenException('Credenciales de cuenta inválidas');
    return db.reservation.findMany({where:{userId:user.id},orderBy:{start:'desc'},take:30,select:{id:true,start:true,end:true,status:true,baseCents:true,feeCents:true,discountCents:true,lot:{select:{name:true}}}});
  }
}
