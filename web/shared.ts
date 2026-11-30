export type Quote={baseCents:number;feeCents:number;totalCents:number;labels:string[]};
export type Lot={id:string;name:string;address:string;lat:number;lng:number;covered:boolean;open24:boolean;motorcycle:boolean;capacity:number;available:number;spaceCount:number;live:boolean;walking:number|null;prediction:number|null;quote:Quote;monthlyPlan:{priceCents:number;spots:number}|null;events:{id:string;name:string;start:string;end:string;hourlyCents:number}[]};
export type Booking={plate?:string;holdUntil?:string;parkingSpace?:{codigo:string}|null;priceHistory?:{reglasAplicadas:{desglose:string[]}}[];id:string;lotId:string;token?:string;lot:Lot;start:string;end:string;status:string;pass:string|null;baseCents:number;feeCents:number;discountCents:number;alternativeLotId:string|null;issuedCoupon:{code:string}|null;payments:{id:string;method:string;status:string;amountCents:number}[];notifications:{id:string;body:string}[]};
export const sol=(cents:number)=>'S/ '+(cents/100).toFixed(2);
export const localInput=(time:Date|number)=>new Date(+time-5*3600000).toISOString().slice(0,16);
export const iso=(value:string)=>new Date(value+':00-05:00').toISOString();
export const displayTime=(value:string)=>new Intl.DateTimeFormat('es-PE',{timeZone:'America/Lima',dateStyle:'short',timeStyle:'short'}).format(new Date(value));
export async function api<T>(path:string, options:RequestInit={}):Promise<T>{
  const response=await fetch('/api'+path,{...options,headers:{...(options.body?{'Content-Type':'application/json'}:{}),...options.headers}});
  if(!response.ok){
    const error=await response.json().catch(()=>null);
    throw new Error(error?.message?.toString()??'Servicio no disponible. Intenta de nuevo.');
  }
  return response.json();
}
export const post=(body:unknown,headers?:Record<string,string>)=>({method:'POST',body:JSON.stringify(body),headers});
export const message=(e:unknown)=>e instanceof Error?e.message:'Ocurrió un error';
export const nav=(lat:number,lng:number)=>'https://www.google.com/maps/dir/?api=1&destination='+lat+','+lng+'&travelmode=walking';
export const destinations=[
  {name:'Plaza de Armas',lat:-13.16013,lng:-74.22573},
  {name:'Mercado Carlos F. Vivanco',lat:-13.16187,lng:-74.22808},
  {name:'Templo de Santo Domingo',lat:-13.15894,lng:-74.22512},
  {name:'Mirador de Acuchimay',lat:-13.17692,lng:-74.22133},
  {name:'Terminal Terrestre',lat:-13.14321,lng:-74.22275}
];
