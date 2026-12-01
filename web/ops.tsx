import SelectField from './select-field';
import {lazy,Suspense,useEffect,useState,type FormEvent} from 'react';
import MapView,{Heat} from './map';
import OwnerPrices from './owner-prices';
import {api,destinations,displayTime,iso,localInput,message,post,sol} from './shared';

const OwnerBoard=lazy(()=>import('./owner-board'));
const reservationLabels={
  PENDING:'Pendiente de pago', CONFIRMED:'Confirmada', CHECKED_IN:'Ingreso registrado',
  CANCELLED:'Cancelada', GUARANTEE:'Garantía aplicada', EXPIRED:'Retención vencida'
} as const;
type OwnerReservation={id:string;plate:string;start:string;end:string;holdUntil:string;createdAt:string;status:keyof typeof reservationLabels;parkingSpace:{codigo:string}|null};
type Owner={notices:{id:string;body:string}[];lots:{id:string;name:string;capacity:number;published:boolean;holdMinutes:number;reservations:OwnerReservation[];occupied:number;live:boolean;lastSeen:string|null;earnings:number[];hours:{localHour:number;_avg:{occupancy:number|null}}[];peakMorningFrom:number;peakMorningTo:number;peakEveningFrom:number;peakEveningTo:number}[]};
const ownerActions=[
  ['board','Tablero de aforo'],['prices','Precios y tarifas'],['retention','Retención de reserva'],['peak','Horas pico'],['event','Tarifa de evento'],
  ['offer','Promoción del 30%'],['adjust','Corregir conteo'],['pass','Validar pase']
] as const;
type OwnerAction=typeof ownerActions[number][0];
type Fields=Record<string,FormDataEntryValue>;
export default function Ops({city,revision}:{city:boolean;revision:number}){
  const [input,setInput]=useState(''),[key,setKey]=useState(''),[hour,setHour]=useState(12),[owner,setOwner]=useState<Owner>(),[heat,setHeat]=useState<Heat[]>([]),[error,setError]=useState(''),[notice,setNotice]=useState(''),[reload,setReload]=useState(0),[busy,setBusy]=useState(false);
  const [actions,setActions]=useState<Record<string,OwnerAction>>({});
  const headers={'x-ops-key':key};
  useEffect(()=>{setInput('');setKey('');setOwner(undefined);setHeat([]);setError('');setNotice('');},[city]);
  useEffect(()=>{
    if(!key)return;
    const signal=new AbortController();
    (city?api<Heat[]>('/ops/city?hour='+hour,{headers:{'x-ops-key':key},signal:signal.signal}).then(setHeat):api<Owner>('/ops/owner',{headers:{'x-ops-key':key},signal:signal.signal}).then(setOwner)).then(()=>setError('')).catch(e=>{if(!signal.signal.aborted)setError(message(e));});
    return()=>signal.abort();
  },[key,city,hour,revision,reload]);
  async function submit(e:FormEvent<HTMLFormElement>,id:string,action:Exclude<OwnerAction,'prices'|'board'>){
    e.preventDefault();setBusy(true);setError('');setNotice('');
    const fields:Fields=Object.fromEntries(new FormData(e.currentTarget));
    try{
      const body=action==='retention'?{holdMinutes:Number(fields.holdMinutes)}:action==='pass'?{pass:fields.pass,noSpace:fields.noSpace==='on'}:action==='adjust'?{occupied:Number(fields.occupied)}:action==='peak'?Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,Number(v)])):{start:iso(String(fields.start)),end:iso(String(fields.end)),...(action==='event'?{name:fields.name,hourlyCents:Math.round(Number(fields.price)*100)}:{})};
      const result=await api<{status?:string;coupon?:string;alternativeLotId?:string}>('/ops/owner/'+id+'/'+action,post(body,headers));
      setNotice(result.status==='GUARANTEE'?'Garantía aplicada · Cupón '+result.coupon+(result.alternativeLotId?' · Alternativa encontrada':''):result.status==='CHECKED_IN'||result.status==='MONTHLY'?'Ingreso registrado.':action==='offer'?'Oferta publicada para conductores cercanos que habilitaron su ubicación.':'Cambios guardados.');
      setReload(n=>n+1);
    }catch(e){setError(message(e));}finally{setBusy(false);}
  }
  async function csv(){
    try{
      const r=await fetch('/api/ops/city.csv',{headers});
      if(!r.ok)throw new Error('No se pudo descargar el reporte');
      const link=document.createElement('a');link.href=URL.createObjectURL(await r.blob());link.download='ocupacion-ayacucho.csv';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);
    }catch(e){setError(message(e));}
  }
  const hourLabel=(h:number)=>String(h).padStart(2,'0')+':00';
  return <section className="panel"><div className="eyebrow">{city?'MOVILIDAD URBANA':'GESTIÓN DE COCHERAS'}</div><h1>{city?'Ocupación de Ayacucho':'Panel del dueño'}</h1>
    <form className="actions" onSubmit={e=>{e.preventDefault();setOwner(undefined);setError('');setNotice('');setKey(input);setReload(n=>n+1);}}><label>Clave {city?'municipal':'de operador'} <input type="password" value={input} onChange={e=>setInput(e.target.value)} required/></label><button className="primary">Ingresar</button></form>
    {error&&<p className="error" role="alert">{error}</p>}{notice&&<p className="notice" role="status">{notice}</p>}
    {city&&key&&<><div className="actions"><label>Hora de Ayacucho <SelectField value={hour} onChange={e=>setHour(+e.target.value)}>{Array.from({length:24},(_,h)=><option key={h} value={h}>{hourLabel(h)}</option>)}</SelectField></label><button onClick={()=>void csv()}>Descargar reporte CSV</button></div><div className="car-map"><MapView target={destinations[0]} heat={heat}/></div><p>Promedio de los últimos 30 días · Verde hasta 45%, ámbar hasta 75%, rojo por encima de 75%.</p>{!heat.length&&<p>Sin lecturas registradas a esta hora.</p>}</>}
    {!city&&owner&&<>{owner.notices.map(n=><p className="notice" key={n.id}>{n.body}</p>)}{!owner.lots.length&&<p className="notice">Esta clave todavía no tiene cocheras. Pide a Administración que asigne el local a tu cuenta.</p>}
    {owner.lots.map(l=>{
      const action=actions[l.id]??'board';
      return <article key={l.id} className="owner-lot"><h2>{l.name}</h2><p>{l.capacity-l.occupied} libres de {l.capacity} · {l.live?'Sensor activo':'Sensor sin lectura en vivo'}{l.lastSeen&&' · '+displayTime(l.lastSeen)}</p>
    <div className="earnings">{l.earnings.map((n,i)=><div key={i}><small>{['Hoy','Semana','Mes'][i]}</small><b>{sol(n)}</b></div>)}</div>
    <details className="owner-reservations" aria-label={'Reservas recientes de '+l.name}>
      <summary>Reservas recientes</summary>
      <div className="actions"><button type="button" onClick={()=>setReload(n=>n+1)}>Actualizar reservas</button></div>
      {l.reservations.length?<ul>{l.reservations.map(r=><li key={r.id}>
        <span><strong className="plate">{r.plate}</strong>{r.parkingSpace&&<small>Plaza {r.parkingSpace.codigo}</small>}</span>
        <span><strong>{reservationLabels[r.status]}</strong><small>{displayTime(r.start)} a {displayTime(r.end)}</small></span>
        <small>{r.status==='PENDING'?'Retenida hasta '+displayTime(r.holdUntil):'Registrada '+displayTime(r.createdAt)}</small>
      </li>)}</ul>:<p>Todavía no hay reservas registradas para esta cochera.</p>}
    </details>
    {l.published?<><div className="owner-tools" role="group" aria-label={'Gestión de '+l.name}>
      {ownerActions.map(([value,label])=><button key={value} type="button" disabled={busy} aria-pressed={action===value} onClick={()=>{setActions(prev=>({...prev,[l.id]:value}));setError('');setNotice('');}}>{label}</button>)}
    </div>
    {action==='board'?<Suspense fallback={<p>Cargando tablero…</p>}><OwnerBoard id={l.id} access={key} revision={revision+reload}
      onChange={()=>setReload(n=>n+1)} onConfigure={()=>setActions(prev=>({...prev,[l.id]:'prices'}))}/></Suspense>:
      action==='prices'?<OwnerPrices id={l.id} access={key} revision={revision}/>:(
    <form key={action} className="form owner-task" onSubmit={e=>void submit(e,l.id,action)}>
    {action==='retention'&&<><label>Minutos de retención<input name="holdMinutes" type="number" min="1" max="30" step="1" defaultValue={l.holdMinutes} required/></label><p>La plaza queda apartada mientras el conductor completa el pago. Este ajuste se aplica a las nuevas reservas.</p></>}
    {action==='adjust'&&<label>Vehículos dentro<input name="occupied" type="number" min="0" max={l.capacity} defaultValue={l.occupied} required/></label>}
    {action==='peak'&&Object.entries({peakMorningFrom:'Mañana desde',peakMorningTo:'Mañana hasta',peakEveningFrom:'Tarde desde',peakEveningTo:'Tarde hasta'}).map(([name,label])=><label key={name}>{label}<input name={name} type="number" min="0" max="24" defaultValue={l[name as 'peakMorningFrom']} required/></label>)}
    {action==='offer'&&<p>Publica un descuento del 30% para conductores cercanos que activaron las ofertas.</p>}{(action==='event'||action==='offer')&&<><label>Inicio (Ayacucho)<input name="start" type="datetime-local" defaultValue={localInput(Date.now()+3600000)} required/></label><label>Fin (Ayacucho)<input name="end" type="datetime-local" defaultValue={localInput(Date.now()+2*3600000)} required/></label>{action==='event'&&<><label>Evento<input name="name" required/></label><label>Tarifa por hora (S/)<input name="price" type="number" min=".01" step=".01" required/></label></>}</>}
    {action==='pass'&&<><label>Código QR del pase<input name="pass" required/></label><label className="inline"><input name="noSpace" type="checkbox"/>La cochera no tiene espacio</label></>}
    <button className="primary" disabled={busy}>{action==='pass'?'Procesar pase':action==='offer'?'Publicar oferta':'Guardar'}</button></form>)}</>:<p className="notice">Cochera en borrador. Pide a Administración que la publique para configurar precios, promociones y operación.</p>}
    <details className="owner-occupancy"><summary>Ocupación media por hora</summary>{l.hours.length?<div className="chart">{Array.from({length:24},(_,h)=>{const value=l.hours.find(row=>row.localHour===h)?._avg.occupancy;const label=value==null?'Sin lecturas':Math.round(value*100)+'%';return <div key={h} title={hourLabel(h)+' · '+label}><span style={{height:(value==null?0:Math.max(3,value*100))+'%'}}/><small>{String(h).padStart(2,'0')}</small></div>;})}</div>:<p>El gráfico se llena con las lecturas del sensor.</p>}</details>
    </article>;})}</>}
  </section>;
}
