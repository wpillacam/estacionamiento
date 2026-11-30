import {createRoot} from 'react-dom/client';
import {useEffect,useState,lazy,Suspense,useMemo,useRef, type FormEvent} from 'react';
import {create} from 'zustand';
import {persist} from 'zustand/middleware';
import {io} from 'socket.io-client';
import {api,Booking,Lot,sol,iso,localInput,displayTime,post,message,nav,destinations} from './shared';
import './style.css';
const MapView=lazy(()=>import('./map'));
const Ops=lazy(()=>import('./ops'));
interface SpaceQuote { id:string; codigo:string; tipo:string; techo:string; ubicacion:string; available:boolean; quote:Lot['quote']&{precioPorHora:number;desglose:string[]} }
const spaceLabel=(s:SpaceQuote)=>s.tipo.toLowerCase()+' '+(s.techo==='CON_TECHO'?'con techo':'sin techo');
type Pass={id:string;token:string};
type Car={lat:number;lng:number;photo?:string};
const useSession=create<{pass:Pass|null;car:Car|null;monthly:Monthly|null;savePass:(pass:Pass|null)=>void;saveCar:(car:Car)=>void;saveMonthly:(monthly:Monthly)=>void}>()(persist(set=>({pass:null,car:null,monthly:null,savePass:pass=>set({pass}),saveCar:car=>set({car}),saveMonthly:monthly=>set({monthly})}),{name:'parkayacucho-v3'}));
const key=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,'0')).join('');
const op=()=>{const v=key();return v.slice(0,8)+'-'+v.slice(8,12)+'-4'+v.slice(13,16)+'-8'+v.slice(17,20)+'-'+v.slice(20,32);};
type Nearby={id:string;start:string;end:string;lot:{id:string;name:string}};
type Monthly={space:number;end:string;pass:string};
type PastBooking={id:string;start:string;end:string;status:string;lot:{name:string}};
function QR({value,label}:{value:string;label:string}){
  const [src,setSrc]=useState('');
  useEffect(()=>{let active=true;setSrc('');void import('qrcode').then(q=>q.toDataURL(value,{width:190,margin:2})).then(result=>{if(active)setSrc(result);}).catch(()=>{});return()=>{active=false;};},[value]);
  return src?<img className="qr" src={src} alt={label} width="190" height="190"/>:<p>Generando QR…</p>;
}
const clean=(s:string)=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
const filters=['Con espacio','Techada','24 horas','Moto'];
const fallback='Cargando mapa…';
function App(){
  const [view,setView]=useState('Buscar'),[lots,setLots]=useState<Lot[]>([]),[target,setTarget]=useState(destinations[0]),[query,setQuery]=useState(destinations[0].name);
  const [start,setStart]=useState(''),[duration,setDuration]=useState(1),[max,setMax]=useState(30),[walk,setWalk]=useState(5),[tags,setTags]=useState<string[]>([]);
  const [selected,setSelected]=useState<string>(),[mode,setMode]=useState<'detail'|'checkout'|'monthly'>('detail'),[coupon,setCoupon]=useState('');
  const [booking,setBooking]=useState<Booking|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[searchError,setSearchError]=useState(''),[remoteError,setRemoteError]=useState('');
  const [revision,setRevision]=useState(0),[firstLoaded,setFirstLoaded]=useState(false);
  const {pass,car,monthly,savePass,saveCar,saveMonthly}=useSession();
  const [near,setNear]=useState<{lat:number;lng:number}|null>(null),[offers,setOffers]=useState<Nearby[]>([]),[account,setAccount]=useState(''),[history,setHistory]=useState<PastBooking[]>([]);
  const savedAt=useRef<string|undefined>(undefined);
  const pending=useRef<{signature:string;requestKey:string;start:string;end:string}|null>(null), extension=useRef<string|undefined>(undefined);
  const [calendar,setCalendar]=useState(false);
  const [spaceId,setSpaceId]=useState<string>(),[spaceData,setSpaceData]=useState<{free:number;spaces:SpaceQuote[];events:{id:string;name:string}[]}>(),[spaceError,setSpaceError]=useState('');
  const navTo=(name:string)=>{setError('');setView(name);};
  const dates=()=>{const from=start?iso(start):new Date().toISOString();return{start:from,end:new Date(+new Date(from)+duration*3600000).toISOString()};};

  useEffect(()=>{
    const socket=io();
    const refresh=()=>setRevision(r=>r+1);
    socket.on('availability',refresh);
    const timer=window.setInterval(refresh,30000);
    return()=>{socket.disconnect();window.clearInterval(timer);};
  },[]);
  useEffect(()=>{
    const controller=new AbortController(),from=start?iso(start):new Date().toISOString(),to=new Date(+new Date(from)+duration*3600000).toISOString();
    const params=new URLSearchParams({lat:String(target.lat),lng:String(target.lng),start:from,end:to});
    api<Lot[]>('/lots?'+params,{signal:controller.signal}).then(data=>{setLots(data);setRemoteError('');}).catch(e=>{if(!controller.signal.aborted)setRemoteError(message(e));}).finally(()=>{if(!controller.signal.aborted)setFirstLoaded(true);});
    return()=>controller.abort();
  },[target,start,duration,revision]);
  useEffect(()=>{
    if(!pass)return;
    const ctrl=new AbortController();
    api<Booking>('/reservations/'+pass.id,{headers:{'x-reservation-token':pass.token},signal:ctrl.signal}).then(setBooking).catch(e=>{if(!ctrl.signal.aborted&&view==='Mi reserva')setError(message(e));});
    return()=>ctrl.abort();
  },[pass,revision,view]);
  useEffect(()=>{
    if(booking?.status==='CHECKED_IN'&&savedAt.current!==booking.id){
      savedAt.current=booking.id;
      if(!car||car.lat!==booking.lot.lat||car.lng!==booking.lot.lng) saveCar({lat:booking.lot.lat,lng:booking.lot.lng});
    }
  },[booking,car,saveCar]);
  useEffect(()=>{
    if(!near)return;
    const controller=new AbortController();
    void api<Nearby[]>('/offers?'+new URLSearchParams({lat:String(near.lat),lng:String(near.lng)}),{signal:controller.signal}).then(setOffers).catch(e=>{if(!controller.signal.aborted)setSearchError(message(e));});
    return()=>controller.abort();
  },[near,revision]);
  const visible=useMemo(()=>lots.filter(l=>(l.walking??0)<=walk&&(l.spaceCount>0||l.quote.totalCents<=max*100)&&(!tags.includes('Con espacio')||l.available>0)&&(!tags.includes('Techada')||l.covered)&&(!tags.includes('24 horas')||l.open24)&&(!tags.includes('Moto')||l.motorcycle)).sort((a,b)=>(a.walking??0)-(b.walking??0)||a.quote.totalCents-b.quote.totalCents),[lots,walk,max,tags]);
  const lot=lots.find(l=>l.id===selected);
  const chosen=spaceData?.spaces.find(s=>s.id===spaceId);
  const price=chosen?.quote??lot?.quote;
  const spaceGroups=spaceData?.spaces.reduce<Record<string,SpaceQuote[]>>((result,s)=>{
    const key=spaceLabel(s)+'|'+s.quote.precioPorHora+'|'+s.quote.totalCents;
    if(s.quote.totalCents<=max*100) (result[key]??=[]).push(s);
    return result;
  },{});
  useEffect(()=>{
    if(!selected)return;
    const ctrl=new AbortController();
    api<NonNullable<typeof spaceData>>('/space-pricing/'+selected+'/spaces?'+new URLSearchParams(dates()),{signal:ctrl.signal}).then(data=>{setSpaceData(data);setSpaceError('');}).catch(e=>{if(!ctrl.signal.aborted)setSpaceError(message(e));});
    return()=>ctrl.abort();
  },[selected,start,duration,revision]);
  const select=(item:Lot)=>{setSelected(item.id);setMode('detail');setSpaceId(undefined);setSpaceData(undefined);setSpaceError('');setError('');};
  function search(e:FormEvent){
    e.preventDefault();
    const coordinates=query.trim().match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
    if(coordinates&&Math.abs(+coordinates[1]+13.16)<0.25&&Math.abs(+coordinates[2]+74.22)<0.25){setTarget({name:query,lat:+coordinates[1],lng:+coordinates[2]});setSearchError('');return;}
    const match=destinations.find(d=>clean(query).includes(clean(d.name)))??destinations.find(d=>query.trim()&&clean(d.name).includes(clean(query.trim())));
    if(!match){setSearchError('Elige un lugar sugerido o ingresa coordenadas de Ayacucho.');return;}
    setTarget(match);setQuery(match.name);setSearchError('');setSelected(undefined);
  }
  async function run<T>(fn:()=>Promise<T>){
    setBusy(true);setError('');
    try{return await fn();}catch(e){setError(message(e));}finally{setBusy(false);}
  }
  async function checkout(e:FormEvent<HTMLFormElement>){
    e.preventDefault();if(!lot)return;
    const form=Object.fromEntries(new FormData(e.currentTarget)),signature=JSON.stringify({form,start,duration,id:lot.id,spaceId,total:chosen?.quote.totalCents});
    if(pending.current?.signature!==signature)pending.current={signature,requestKey:key(),...dates()};
    const {requestKey,start:from,end}=pending.current;
    await run(async()=>{
      const next=await api<Booking>('/reservations/guest',post({...form,lotId:lot.id,parkingSpaceId:spaceId,expectedTotalCents:chosen?.quote.totalCents,requestKey,start:from,end,coupon:form.coupon||undefined}));
      savePass({id:next.id,token:next.token??requestKey});setBooking(next);pending.current=null;setSelected(undefined);navTo('Mi reserva');
    });
    setRevision(n=>n+1);
  }
  function action(command:string){
    if(!pass||!booking)return;
    if(command==='extend')extension.current??=op();
    void run(async()=>{
      const next=await api<Booking>('/reservations/'+pass.id+'/'+command,post(command==='extend'?{operation:extension.current}:{},{'x-reservation-token':pass.token}));
      setBooking(next);if(command==='extend')extension.current=undefined;
    });
  }
  function remember(){
    const l=booking?.lot;
    if(l){saveCar({lat:l.lat,lng:l.lng});navTo('Mi carro');}
  }
  function photo(file?:File){
    if(!file||!car)return;
    if(!file.type.startsWith('image/')||file.size>2_000_000){setError('Elige una imagen de hasta 2 MB.');return;}
    const reader=new FileReader();reader.onload=()=>{try{saveCar({...car,photo:String(reader.result)});}catch{setError('No hay espacio para guardar la foto.');}};reader.readAsDataURL(file);
  }
  const screenError=error&&<p role="alert" className="error">{error}</p>;
  return <><header className="top"><button className="brand" onClick={()=>navTo('Buscar')}><span className="brand-icon">P</span><span>ParkAyacucho<small>ESTACIONA MEJOR</small></span></button><nav aria-label="Secciones">{['Buscar','Mi reserva','Mi carro','Dueños','Ciudad'].map(n=><button key={n} aria-current={view===n?'page':undefined} onClick={()=>navTo(n)}>{n}</button>)}</nav><span className="city-label">AYACUCHO, PE</span></header>
  {view==='Buscar'?<main className="shell">
    <section className="intro"><div><div className="eyebrow"><span className="dot"/> PARKING EN AYACUCHO</div><h1>Tu espacio en <em>Ayacucho.</em></h1><p>Encuentra una cochera cerca de tu destino y reserva en minutos.</p></div><aside className="sensor-badge"><span className="sensor-icon">◉</span><div><strong>Disponibilidad con sensores</strong><small>Conteo en entrada y salida</small></div></aside></section>
    <form className="search" onSubmit={search}><label className="destination"><span>DESTINO</span><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="¿A dónde vas?" list="destinations" required/><datalist id="destinations">{destinations.map(d=><option key={d.name} value={d.name}/>)}</datalist></label><div className="time-field"><span>CUÁNDO</span><button type="button" onClick={()=>setCalendar(!calendar)}>{start?displayTime(iso(start)):'Ahora'}</button></div><label className="time-field"><span>DURACIÓN</span><select value={duration} onChange={e=>setDuration(+e.target.value)}>{[1,2,3,4,6,8,12,24].map(h=><option key={h} value={h}>{h} {h===1?'hora':'horas'}</option>)}</select></label><button className="primary" type="submit">⌕ &nbsp; Buscar</button></form>
    {calendar&&<div className="calendar"><button onClick={()=>setStart('')}>Ahora</button><button onClick={()=>{const time=localInput(Date.now()+86400000).slice(0,10);setStart(time+'T09:00');}}>Mañana</button><label>Fecha y hora de Lima <input type="datetime-local" min={localInput(Date.now())} value={start} onChange={e=>setStart(e.target.value)}/></label>{lots.flatMap(l=>l.events).filter((e,i,a)=>a.findIndex(v=>v.name===e.name&&v.start===e.start)===i).map(e=><button key={e.id} onClick={()=>setStart(localInput(new Date(e.start)))}>{e.name}</button>)}</div>}
    {searchError&&<p className="error" role="alert">{searchError}</p>}
    <div className="actions nearby"><button onClick={()=>{
      if(near){setNear(null);setOffers([]);return;}
      if(!navigator.geolocation){setSearchError('Ubicación no disponible');return;}
      navigator.geolocation.getCurrentPosition(({coords})=>{setSearchError('');setNear({lat:coords.latitude,lng:coords.longitude});},()=>setSearchError('El navegador no pudo obtener tu ubicación.'),{timeout:8000});
    }}>{near?'Desactivar ofertas cercanas':'Ver ofertas cerca de mí'}</button>{near&&!offers.length&&<small>Sin ofertas cercanas para las próximas 24 h.</small>}</div>
    {offers.map(o=><p key={o.id} className="notice"><button onClick={()=>{const item=lots.find(l=>l.id===o.lot.id);if(item){setStart(+new Date(o.start)>Date.now()?localInput(new Date(o.start)):'');select(item);}}}><strong>30% de descuento · {o.lot.name}</strong> · {displayTime(o.start)} a {displayTime(o.end)}</button></p>)}
    <div className="filters">{filters.map(tag=><button className={tags.includes(tag)?'filter active':'filter'} aria-pressed={tags.includes(tag)} key={tag} onClick={()=>setTags(t=>t.includes(tag)?t.filter(x=>x!==tag):[...t,tag])}>{tag}</button>)}<label className="filter">A pie <select value={walk} onChange={e=>setWalk(+e.target.value)}>{[5,10,15,30].map(x=><option key={x} value={x}>{x} min</option>)}</select></label><label className="filter">Hasta <select value={max} onChange={e=>setMax(+e.target.value)}>{[5,10,20,30,60,120,500].map(x=><option key={x} value={x}>S/ {x}</option>)}</select></label></div>
    <section className="explore"><div className="results"><div className="results-title"><div className="eyebrow">CERCA DE TU DESTINO</div><h2>{target.name}</h2><p>{firstLoaded?visible.length+' cocheras · '+walk+' min a pie (estimado)':'Cargando cocheras…'}</p></div>{remoteError&&<p className="error" role="alert">{remoteError}<button onClick={()=>setRevision(r=>r+1)}>Reintentar</button></p>}{!remoteError&&firstLoaded&&!visible.length&&<p className="empty">No hay cocheras que coincidan. Amplía la distancia o cambia los filtros.</p>}
    {visible.map(l=><button className="lot" key={l.id} onClick={()=>select(l)}><div className="lot-main"><span className="lot-icon">P</span><div><strong>{l.name}</strong><small>{l.address} · {l.walking} min a pie</small><span className={'availability '+(l.live?'':'stale')}><span className="dot"/>{l.available} cupos {l.live?'· Sensor activo':'· Sin lectura en vivo'}</span></div></div><div className="price"><b>{l.spaceCount?'Ver tarifas':sol(l.quote.totalCents)}</b><small>{l.spaceCount?'Precio por espacio':'Total con comisión'}</small></div></button>)}</div>
    <div className="map-box"><Suspense fallback={fallback}><MapView lots={visible} target={target} select={select} selected={selected}/></Suspense><span className="map-label"><span className="dot"/> {target.name}</span></div></section>
    <footer><span>ParkAyacucho V3.0</span><span>Tarifas en soles · Comisión incluida · Pagos de demostración</span></footer>
  </main>:<main className="shell secondary">
  {(view==='Dueños'||view==='Ciudad')?<Suspense fallback="Cargando…"><Ops city={view==='Ciudad'} revision={revision}/></Suspense>:null}
  {view==='Mi reserva'&&<section className="panel"><div className="eyebrow">PASE DIGITAL</div><h1>Mi reserva</h1>{screenError}
    {monthly&&<details><summary>Pase mensual · Plaza {monthly.space}</summary><p>Vence {displayTime(monthly.end)} · L–V 08:00–18:00</p><QR value={monthly.pass} label="Pase QR mensual"/><code>{monthly.pass}</code></details>}
    <details><summary>Consultar historial de mi cuenta</summary><form className="form" onSubmit={e=>{e.preventDefault();const form=Object.fromEntries(new FormData(e.currentTarget));void run(async()=>setHistory(await api<PastBooking[]>('/accounts/reservations',post(form))));}}><label>Celular<input name="phone" type="tel" required/></label><label>Contraseña<input name="password" type="password" minLength={12} required/></label><button className="primary" disabled={busy}>Consultar</button></form>{history.map(r=><p key={r.id}>{r.lot.name} · {displayTime(r.start)} · {displayTime(r.end)}</p>)}</details>
    {!booking?<p>Busca una cochera para crear tu reserva.</p>:<><h2>{booking.lot.name}</h2>{booking.parkingSpace&&<p>Espacio {booking.parkingSpace.codigo}</p>}<p>{displayTime(booking.start)} — {displayTime(booking.end)} · {({PENDING:'Pendiente de pago',CONFIRMED:'Confirmada',CHECKED_IN:'Ingreso registrado',CANCELLED:'Cancelada',GUARANTEE:'Garantía aplicada'} as Record<string,string>)[booking.status]}</p>
    <dl className="breakdown"><div><dt>Estacionamiento</dt><dd>{sol(booking.baseCents)}</dd></div><div><dt>Comisión</dt><dd>{sol(booking.feeCents)}</dd></div>{booking.discountCents>0&&<div><dt>Cupón</dt><dd>− {sol(booking.discountCents)}</dd></div>}<div><dt>Total</dt><dd>{sol(booking.baseCents+booking.feeCents-booking.discountCents)}</dd></div></dl>
    {booking.priceHistory?.[0]&&<ul className="pricing-steps">{booking.priceHistory[0].reglasAplicadas.desglose.map(step=><li key={step}>{step}</li>)}</ul>}
    {booking.notifications.slice(0,1).map(n=><p className="notice" key={n.id}>{n.body}</p>)}
    {booking.status==='PENDING'&&<><QR value={'PARKAYACUCHO:SIMULADO:'+booking.payments[0].method+':'+booking.payments[0].id} label="QR de pago simulado"/><p>El QR de demostración vence al terminar la retención de cinco minutos.</p><button className="primary" disabled={busy} onClick={()=>action('pay')}>Simular pago</button></>}
    {booking.pass&&pass&&<details><summary>Asociar a mi cuenta</summary><form className="form" onSubmit={e=>{e.preventDefault();const password=new FormData(e.currentTarget).get('password');void run(async()=>{await api('/accounts/claim',post({reservationId:pass.id,password},{'x-reservation-token':pass.token}));setAccount('Reserva asociada al celular de la compra.');});}}><label>Contraseña de cuenta (12 caracteres como mínimo)<input name="password" type="password" minLength={12} maxLength={128} required/></label><button className="primary" disabled={busy}>Guardar en mi cuenta</button>{account&&<p className="notice">{account}</p>}</form></details>}
    {booking.pass&&<><QR value={booking.pass} label="Pase QR de entrada"/><details><summary>Código del pase</summary><code>{booking.pass}</code></details><div className="actions"><button className="primary" disabled={busy||Date.now()>=+new Date(booking.end)} onClick={()=>action('extend')}>Extender 1 hora + S/ 4.00</button>{booking.status==='CHECKED_IN'&&<button onClick={remember}>Guardar ubicación del carro</button>}</div></>}
    {(booking.status==='PENDING'||booking.status==='CONFIRMED')&&<button disabled={busy||booking.status==='CONFIRMED'&&+new Date(booking.start)-Date.now()<600000} onClick={()=>action('cancel')}>Cancelar gratis</button>}
    {(booking.status==='CANCELLED'||booking.status==='GUARANTEE')&&<p>Reembolso simulado: {sol(booking.payments.filter(p=>p.status==='REFUNDED').reduce((a,p)=>a+p.amountCents,0))}</p>}
    {booking.issuedCoupon&&<p className="notice">Cupón S/ 5.00: <strong>{booking.issuedCoupon.code}</strong></p>}
    {booking.alternativeLotId&&<button className="primary" onClick={()=>{const alternative=lots.find(l=>l.id===booking.alternativeLotId);if(alternative){setStart('');select(alternative);setCoupon(booking.issuedCoupon?.code??'');navTo('Buscar');}}}>Ver cochera alternativa</button>}</>}
  </section>}
  {view==='Mi carro'&&<section className="panel"><div className="eyebrow">UBICACIÓN GUARDADA</div><h1>¿Dónde dejé mi carro?</h1>{screenError}{car?<><div className="car-map"><Suspense fallback={fallback}><MapView target={car}/></Suspense></div><div className="actions"><a className="primary" href={nav(car.lat,car.lng)} target="_blank" rel="noreferrer">Ir caminando</a><label className="file">Añadir foto<input type="file" accept="image/*" onChange={e=>photo(e.target.files?.[0])}/></label></div>{car.photo&&<img className="car-photo" alt="Lugar donde estacionaste" src={car.photo}/>}</>:<p>Guarda la ubicación desde tu reserva al registrar el ingreso.</p>}</section>}
  </main>}
  {view==='Buscar'&&lot&&<div className="overlay" onClick={()=>setSelected(undefined)}><section className="dialog" role="dialog" aria-modal="true" aria-label={lot.name} onClick={e=>e.stopPropagation()}><button className="close" onClick={()=>setSelected(undefined)} aria-label="Cerrar">×</button><div className="eyebrow">{mode==='checkout'?'RESERVA COMO INVITADO':mode==='monthly'?'PLAN PARA TRABAJADORES':'DETALLE DE COCHERA'}</div><h2>{lot.name}</h2><p>{lot.address} · {lot.walking} min a pie (estimado)</p>{screenError}
  {mode==='detail'&&spaceError&&<p className="error" role="alert">{spaceError} <button onClick={()=>setRevision(n=>n+1)}>Reintentar</button></p>}
  {mode==='detail'&&spaceGroups&&Object.values(spaceGroups).map(group=>{const first=group[0],available=group.filter(s=>s.available);return <section className="space-group" key={first.id}><strong>{spaceLabel(first)} · {sol(Math.round(first.quote.precioPorHora*100))}/hora</strong><p>{Math.min(available.length,spaceData?.free??0)} libres para el horario elegido</p><div className="actions">{group.map(s=><button key={s.id} disabled={!s.available} onClick={()=>{setSpaceId(s.id);setMode('checkout');}} aria-label={'Reservar espacio '+s.codigo}>{s.codigo}</button>)}</div></section>;})}
  {mode==='detail'&&!!spaceData?.spaces.length&&!Object.keys(spaceGroups??{}).length&&<p>Ningún espacio cumple el precio máximo seleccionado.</p>}
  {mode==='detail'&&spaceData?.events.map(event=><p className="notice" key={event.id}>{event.name} · Precio especial activo</p>)}
  {mode!=='monthly'&&price&&(chosen||spaceData?.spaces.length===0)&&<><p><strong>{lot.available} cupos</strong> · {lot.live?'Conteo del sensor actualizado':'Sensor sin lectura en vivo'}</p>{chosen?<><p>Espacio {chosen.codigo} · {duration} h × {sol(Math.round(chosen.quote.precioPorHora*100))}/hora</p><ul className="pricing-steps">{chosen.quote.desglose.map(step=><li key={step}>{step}</li>)}</ul></>:<p>{price.labels.join(' · ')}</p>}{lot.prediction!==null&&<p className="notice">Ocupación típica a esta hora: {lot.prediction}%. {lot.prediction>=80?'Reserva con anticipación.':''}</p>}<dl className="breakdown"><div><dt>Estacionamiento</dt><dd>{sol(price.baseCents)}</dd></div><div><dt>Comisión (12%)</dt><dd>{sol(price.feeCents)}</dd></div><div><dt>Total</dt><dd>{sol(price.totalCents)}</dd></div></dl></>}
  {mode==='detail'&&<><div className="actions">{spaceData?.spaces.length===0&&<button className="primary" disabled={!lot.available} onClick={()=>setMode('checkout')}>Reservar espacio</button>}{lot.monthlyPlan&&<button onClick={()=>setMode('monthly')}>Plan mensual · {sol(lot.monthlyPlan.priceCents)}</button>}</div><a href={nav(lot.lat,lot.lng)} target="_blank" rel="noreferrer">Ver ruta a pie</a></>}
  {mode==='checkout'&&<form onSubmit={checkout} className="form"><label>Celular<input name="phone" type="tel" autoComplete="tel" placeholder="987654321" required/></label><label>Placa<input name="plate" placeholder="ABC-123" required/></label><label>Pago simulado<select name="method"><option value="YAPE">Yape</option><option value="PLIN">Plin</option><option value="CARD">Tarjeta</option></select></label><label>Cupón (opcional)<input name="coupon" value={coupon} onChange={e=>setCoupon(e.target.value)}/></label><button className="primary" disabled={busy||!!spaceId&&!chosen?.available}>Generar QR de pago</button></form>}
  {mode==='monthly'&&<form className="form" onSubmit={e=>{e.preventDefault();const data=Object.fromEntries(new FormData(e.currentTarget));void run(async()=>{const m=await api<Monthly>('/monthly/'+lot.id,post(data));saveMonthly(m);setSelected(undefined);navTo('Mi reserva');});}}><p>Lunes a viernes de 8:00 a 18:00 · Espacio asignado · {sol(lot.monthlyPlan?.priceCents??18000)} por 30 días.</p><label>Celular<input name="phone" type="tel" required/></label><label>Placa<input name="plate" required/></label><button className="primary" disabled={busy}>Contratar plan simulado</button></form>}
  </section></div>}
  </>;
}
createRoot(document.getElementById('root')!).render(<App/>);
