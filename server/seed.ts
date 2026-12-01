import { Db, hash, hour, local } from './domain';

async function seed(){
  const db=new Db();
  try {
    const owner=await db.user.upsert({where:{id:'demo-owner'},update:{},create:{id:'demo-owner',phone:'900000000',role:'OWNER'}});
    const examples=[
      {id:'30aa551f-6127-4d20-a3f8-f180ecb78101',name:'Cochera Alameda',address:'Sector Plaza de Armas',lat:-13.16079,lng:-74.22606,capacity:18,baseCents:500,covered:true,open24:true,manualAdjustment:10},
      {id:'30aa551f-6127-4d20-a3f8-f180ecb78102',name:'Portal del Centro',address:'Sector Santo Domingo',lat:-13.15908,lng:-74.22599,capacity:25,baseCents:450,covered:false,open24:true,manualAdjustment:8},
      {id:'30aa551f-6127-4d20-a3f8-f180ecb78103',name:'Estacionamiento Los Portales',address:'Sector Mercado Vivanco',lat:-13.16182,lng:-74.22705,capacity:13,baseCents:400,covered:true,open24:false,manualAdjustment:8},
      {id:'30aa551f-6127-4d20-a3f8-f180ecb78104',name:'Cochera San Cristóbal',address:'Centro Histórico',lat:-13.16155,lng:-74.22429,capacity:22,baseCents:550,covered:true,open24:true,manualAdjustment:5}
    ];
    for(const example of examples){
      await db.parkingLot.upsert({where:{id:example.id},update:{},create:{...example,ownerId:owner.id}});
      const key=process.env.DEMO_SENSOR_KEY??'demo-iot-local';
      const keyHash=hash(example===examples[0]?key:key+'-'+example.id.slice(-2));
      await db.sensor.upsert({where:{lotId:example.id},update:{keyHash},create:{lotId:example.id,keyHash}});
    }
    await db.monthlyPlan.upsert({where:{lotId:examples[0].id},update:{},create:{lotId:examples[0].id,spots:3}});
    // Serie sintética exclusiva de la instalación de demostración.
    if(process.env.DEMO_HISTORY==='true'){
      const rows=[];
      for(let back=1;back<=30*24;back++){
        const at=new Date(Math.floor(Date.now()/hour)*hour-back*hour),localTime=local(at),h=localTime.getUTCHours();
        for(const [i,lot] of examples.entries()){
          const delta=((back*17+i*13)%11)/100;
          rows.push({lotId:lot.id,at,localDay:localTime.getUTCDay(),localHour:h,occupancy:Math.min(.99,(h>=7&&h<9||h>=17&&h<19?.76:h>=10&&h<12?.19:.36)+delta+i*.025)});
        }
      }
      await db.occupancySample.createMany({data:rows,skipDuplicates:true});
    }
  } finally {await db.$disconnect();}
}
void seed().catch(error=>{console.error(error);process.exitCode=1;});
