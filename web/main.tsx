import SelectField from './select-field';
import {createRoot} from 'react-dom/client';
import {Banknote, CalendarDays, CarFront, ChevronRight, Clock3, CreditCard, LocateFixed, MapPin, MapPinned, ScanLine, Search, ShieldCheck, SlidersHorizontal, Smartphone, SquareParking, Ticket, TowerControl, X, Zap} from 'lucide-react';
import {useEffect,useState,lazy,Suspense,useMemo,useRef, type FormEvent} from 'react';
import {create} from 'zustand';
import {persist} from 'zustand/middleware';
import {io} from 'socket.io-client';
import {api,Booking,Lot,sol,iso,localInput,displayTime,post,message,nav,destinations} from './shared';
import './style.css';
const MapView=lazy(()=>import('./map'));
const Ops=lazy(()=>import('./ops'));
const PlatformAdmin=lazy(()=>import('./platform-admin'));
interface SpaceQuote { estado?:string; cargaEv?:boolean; id:string; codigo:string; tipo:string; techo:string; ubicacion:string; available:boolean; quote:Lot['quote']&{precioPorHora:number;desglose:string[]} }
const spaceLabel=(s:SpaceQuote)=>s.tipo.toLowerCase()+' '+(s.techo==='CON_TECHO'?'con techo':'sin techo');
const zones=[
  {id:'portal',name:'Nivel 1 • Portal Plaza',match:(s:SpaceQuote)=>!s.cargaEv&&s.ubicacion!=='INTERIOR'},
  {id:'wari',name:'Nivel 2 • Ejecutivo Wari',match:(s:SpaceQuote)=>!s.cargaEv&&s.ubicacion==='INTERIOR'},
  {id:'ev',name:'Zona EV • Carga Rápida',match:(s:SpaceQuote)=>!!s.cargaEv}
];
const navItems=[{name:'Buscar',Icon:MapPinned},{name:'Mi reserva',Icon:Ticket},{name:'Mi carro',Icon:CarFront},{name:'Dueños',Icon:SlidersHorizontal},{name:'Ciudad',Icon:TowerControl},{name:'Administración',Icon:ShieldCheck}];
const payments=[{value:'YAPE',title:'Yape',Icon:Smartphone},{value:'PLIN',title:'Plin',Icon:Smartphone},{value:'CARD',title:'Tarjeta POS',Icon:CreditCard},{value:'CASH',title:'Efectivo',Icon:Banknote}];
function HoldTimer({until}:{until:string}){
  const [now,setNow]=useState(Date.now);
  useEffect(()=>{
    const timeout=window.setInterval(()=>setNow(Date.now()),1000);
    return()=>window.clearInterval(timeout);
  },[]);
  const seconds=Math.max(0,Math.ceil((Date.parse(until)-now)/1000));
  return <span className="hold-timer" aria-label="Tiempo de retención"><Clock3 size={15} strokeWidth={1.75} aria-hidden="true"/>{String(Math.floor(seconds/60)).padStart(2,'0')}:{String(seconds%60).padStart(2,'0')}</span>;
}
function BrandMark(){
  return <svg viewBox="0 0 32 32" fill="none" aria-hidden="true"><path d="M4 9h6v6h4v6h4v-6h4V9h6M4 17h6v6h4v4h4v-4h4v-6h6" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" strokeLinecap="round"/><path d="M16 4v5m-2-2h4" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round"/></svg>;
}
const bayStatus=(s:SpaceQuote)=>s.estado==='MANTENIMIENTO'?'maintenance':s.estado==='OCUPADO'?'occupied':!s.available?'reserved':s.cargaEv?'ev':'free';
const bayLabels:Record<string,string>={maintenance:'Mantenimiento',occupied:'Ocupado',reserved:'Reservado o sin cupo',ev:'Carga EV disponible',free:'Libre'};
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
const clean=(s:string)=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim().replace(/\s+/g,' ');
const filters=['Con espacio','Techada','24 horas','Moto'];
const fallback='Cargando mapa…';
function App(){
  const [view,setView]=useState('Buscar'),[lots,setLots]=useState<Lot[]>([]),[target,setTarget]=useState(destinations[0]),[query,setQuery]=useState(destinations[0].name);
  const [lotQuery,setLotQuery]=useState('');
  const [start,setStart]=useState(''),[duration,setDuration]=useState(1),[max,setMax]=useState(30),[walk,setWalk]=useState(5),[tags,setTags]=useState<string[]>([]);
  const [selected,setSelected]=useState<string>(),[mode,setMode]=useState<'detail'|'checkout'|'monthly'>('detail'),[coupon,setCoupon]=useState('');
  const [showCoupon,setShowCoupon]=useState(false);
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
    const socket=import.meta.env.VITE_WARIPARK_POLLING==='true'?null:io();
    const refresh=()=>setRevision(r=>r+1);
    socket?.on('availability',refresh);
    const timer=window.setInterval(refresh,30000);
    return()=>{socket?.disconnect();window.clearInterval(timer);};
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
  const visible=useMemo(()=>firstLoaded?lots.filter(l=>(lotQuery?clean(l.name).includes(clean(lotQuery)):(l.walking??0)<=walk)&&(l.spaceCount>0||l.quote.totalCents<=max*100)&&(!tags.includes('Con espacio')||l.available>0)&&(!tags.includes('Techada')||l.covered)&&(!tags.includes('24 horas')||l.open24)&&(!tags.includes('Moto')||l.motorcycle)).sort((a,b)=>(a.walking??0)-(b.walking??0)||a.quote.totalCents-b.quote.totalCents):[],[firstLoaded,lots,lotQuery,walk,max,tags]);
  const lot=lots.find(l=>l.id===selected);
  const chosen=spaceData?.spaces.find(s=>s.id===spaceId);
  const price=chosen?.quote??lot?.quote;
  const spaceGroups=spaceData?.spaces.reduce<Record<string,SpaceQuote[]>>((result,s)=>{
    const key=zones.find(zone=>zone.match(s))?.id+'|'+spaceLabel(s)+'|'+s.quote.precioPorHora+'|'+s.quote.totalCents;
    if(s.quote.totalCents<=max*100) (result[key]??=[]).push(s);
    return result;
  },{});
  useEffect(()=>{
    if(!selected)return;
    const ctrl=new AbortController();
    api<NonNullable<typeof spaceData>>('/space-pricing/'+selected+'/spaces?'+new URLSearchParams(dates()),{signal:ctrl.signal}).then(data=>{setSpaceData(data);setSpaceError('');}).catch(e=>{if(!ctrl.signal.aborted)setSpaceError(message(e));});
    return()=>ctrl.abort();
  },[selected,start,duration,revision]);
  const select=(item:Lot)=>{setSelected(item.id);setMode('detail');setCoupon('');setShowCoupon(false);setSpaceId(undefined);setSpaceData(undefined);setSpaceError('');setError('');};
  function search(e:FormEvent){
    e.preventDefault();
    const term=query.trim(), normalized=clean(term);
    if(!term){setSearchError('Escribe un destino o el nombre de una cochera.');return;}
    const coordinates=term.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
    if(coordinates&&(Math.abs(+coordinates[1]+13.16)>=0.25||Math.abs(+coordinates[2]+74.22)>=0.25)){
      setSearchError('Ingresa coordenadas dentro de Ayacucho.');return;
    }
    const match=coordinates?{name:term,lat:+coordinates[1],lng:+coordinates[2]}:
      destinations.find(d=>clean(d.name)===normalized)
      ??(lots.some(l=>clean(l.name)===normalized)?undefined:
        destinations.find(d=>normalized.includes(clean(d.name))||clean(d.name).includes(normalized)));
    if(match)setTarget(match);
    setQuery(match?.name??term);
    setLotQuery(match?'':term);
    setSearchError('');setRemoteError('');setSelected(undefined);setFirstLoaded(false);
    setRevision(r=>r+1);
  }
  async function run<T>(fn:()=>Promise<T>){
    setBusy(true);setError('');
    try{return await fn();}catch(e){setError(message(e));}finally{setBusy(false);}
  }
  async function checkout(e:FormEvent<HTMLFormElement>){
    e.preventDefault();if(!lot)return;
    const fields=new FormData(e.currentTarget);
    const form={...Object.fromEntries(fields),coupon:coupon.trim()||undefined};
    const signature=JSON.stringify({form,start,duration,id:lot.id,spaceId,total:chosen?.quote.totalCents});
    if(pending.current?.signature!==signature)pending.current={signature,requestKey:key(),...dates()};
    const {requestKey,start:from,end}=pending.current;
    await run(async()=>{
      const next=await api<Booking>('/reservations/guest',post({...form,lotId:lot.id,parkingSpaceId:spaceId,expectedTotalCents:chosen?.quote.totalCents,requestKey,start:from,end}));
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
  return <div className="app-frame"><header className="top"><button className="brand" onClick={()=>navTo('Buscar')}><span className="brand-icon"><BrandMark/></span><span>WariPark<small>Huamanga Smart Mobility</small></span></button><nav aria-label="Secciones">{navItems.map(({name,Icon})=><button key={name} aria-current={view===name?'page':undefined} onClick={()=>navTo(name)}><Icon size={17} strokeWidth={1.75} aria-hidden="true"/>{name}</button>)}</nav><span className="city-label"><MapPin size={15} strokeWidth={1.75} aria-hidden="true"/>Ayacucho, Perú</span></header>
  {view==='Buscar'?<main className="shell">
    <section className="intro"><div><div className="eyebrow"><MapPin size={14} strokeWidth={1.75} aria-hidden="true"/> Ayacucho, Perú</div><h1>Estaciona en <em>Huamanga.</em></h1><p>Busca una cochera cerca de tu destino y reserva tu plaza.</p></div><aside className="sensor-badge"><span className="sensor-icon"><ScanLine size={23} strokeWidth={1.75} aria-hidden="true"/></span><div><strong>Disponibilidad por sensor</strong><small>Conteo en entrada y salida</small></div></aside></section>
    <form className="search" onSubmit={search}><label className="destination"><span><MapPin size={14} strokeWidth={1.75} aria-hidden="true"/> Destino</span><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Destino o nombre de cochera" list="destinations" required/><datalist id="destinations">{destinations.map(d=><option key={d.name} value={d.name}/>)}</datalist></label><div className="time-field"><span><CalendarDays size={14} strokeWidth={1.75} aria-hidden="true"/> Cuándo</span><button type="button" onClick={()=>setCalendar(!calendar)}>{start?displayTime(iso(start)):'Ahora'}</button></div><label className="time-field"><span><Clock3 size={14} strokeWidth={1.75} aria-hidden="true"/> Duración</span><SelectField value={duration} onChange={e=>setDuration(+e.target.value)}>{[1,2,3,4,6,8,12,24].map(h=><option key={h} value={h}>{h} {h===1?'hora':'horas'}</option>)}</SelectField></label><button className="primary" type="submit"><Search size={18} strokeWidth={1.75} aria-hidden="true"/> Buscar</button></form>
    {calendar&&<div className="calendar"><button onClick={()=>setStart('')}>Ahora</button><button onClick={()=>{const time=localInput(Date.now()+86400000).slice(0,10);setStart(time+'T09:00');}}>Mañana</button><label>Fecha y hora de Ayacucho <input type="datetime-local" min={localInput(Date.now())} value={start} onChange={e=>setStart(e.target.value)}/></label>{lots.flatMap(l=>l.events).filter((e,i,a)=>a.findIndex(v=>v.name===e.name&&v.start===e.start)===i).map(e=><button key={e.id} onClick={()=>setStart(localInput(new Date(e.start)))}>{e.name}</button>)}</div>}
    {searchError&&<p className="error" role="alert">{searchError}</p>}
    <div className="actions nearby"><button onClick={()=>{
      if(near){setNear(null);setOffers([]);return;}
      if(!navigator.geolocation){setSearchError('Ubicación no disponible');return;}
      navigator.geolocation.getCurrentPosition(({coords})=>{setSearchError('');setNear({lat:coords.latitude,lng:coords.longitude});},()=>setSearchError('El navegador no pudo obtener tu ubicación.'),{timeout:8000});
    }}><LocateFixed size={16} strokeWidth={1.75} aria-hidden="true"/>{near?'Desactivar ofertas cercanas':'Ver ofertas cerca de mí'}</button>{near&&!offers.length&&<small>Sin ofertas cercanas para las próximas 24 h.</small>}</div>
    {offers.map(o=><p key={o.id} className="notice"><button onClick={()=>{const item=lots.find(l=>l.id===o.lot.id);if(item){setStart(+new Date(o.start)>Date.now()?localInput(new Date(o.start)):'');select(item);}}}><strong>30% de descuento · {o.lot.name}</strong> · {displayTime(o.start)} a {displayTime(o.end)}</button></p>)}
    <div className="filters" aria-label="Filtros"><SlidersHorizontal size={17} strokeWidth={1.75} className="filter-icon" aria-hidden="true"/>{filters.map(tag=><button className={tags.includes(tag)?'filter active':'filter'} aria-pressed={tags.includes(tag)} key={tag} onClick={()=>setTags(t=>t.includes(tag)?t.filter(x=>x!==tag):[...t,tag])}>{tag}</button>)}{!lotQuery&&<label className="filter">A pie <SelectField value={walk} onChange={e=>setWalk(+e.target.value)}>{[5,10,15,30].map(x=><option key={x} value={x}>{x} min</option>)}</SelectField></label>}<label className="filter">Hasta <SelectField value={max} onChange={e=>setMax(+e.target.value)}>{[5,10,20,30,60,120,500].map(x=><option key={x} value={x}>S/ {x}</option>)}</SelectField></label></div>
    <section className="explore"><div className="results"><div className="results-title"><div className="eyebrow">{lotQuery?'BÚSQUEDA POR NOMBRE':'CERCA DE TU DESTINO'}</div><h2>{lotQuery||target.name}</h2><p role="status">{firstLoaded?`${visible.length} ${visible.length===1?'cochera':'cocheras'}${lotQuery?'':` · ${walk} min a pie (estimado)`}`:'Cargando cocheras…'}</p></div>{remoteError&&<p className="error" role="alert">{remoteError}<button onClick={()=>setRevision(r=>r+1)}>Reintentar</button></p>}{!remoteError&&firstLoaded&&!visible.length&&<p className="empty">{lotQuery?'No hay cocheras con ese nombre que coincidan con los filtros.':'No hay cocheras que coincidan. Amplía la distancia o cambia los filtros.'}</p>}
    {visible.map(l=><button className="lot" key={l.id} onClick={()=>select(l)}><div className="lot-main"><span className="lot-icon"><SquareParking size={21} strokeWidth={1.75} aria-hidden="true"/></span><div><strong>{l.name}</strong><small>{l.address}{!lotQuery&&` · ${l.walking} min a pie`}</small><span className={'availability '+(l.live?'':'stale')}><span className="dot"/>{l.available} cupos {l.live?'· Sensor activo':'· Sin lectura en vivo'}</span></div></div><div className="price"><b>{l.spaceCount?'Ver tarifas':sol(l.quote.totalCents)}</b><small>{l.spaceCount?'Precio por espacio':'Total con comisión'}</small></div></button>)}</div>
    <div className="map-box"><Suspense fallback={fallback}><MapView lots={visible} target={lotQuery&&visible[0]?visible[0]:target} select={select} selected={selected}/></Suspense><span className="map-label"><MapPin size={15} strokeWidth={1.75} aria-hidden="true"/> {lotQuery&&visible[0]?visible[0].name:target.name}</span></div></section>
    <footer><span>WariPark · Huamanga Smart Mobility</span><span>Tarifas en soles · Comisión incluida · Pagos de demostración</span></footer>
  </main>:<main className="shell secondary">
  {view==='Administración'&&<Suspense fallback="Cargando…"><PlatformAdmin/></Suspense>}
  {(view==='Dueños'||view==='Ciudad')?<Suspense fallback="Cargando…"><Ops city={view==='Ciudad'} revision={revision}/></Suspense>:null}
  {view==='Mi reserva'&&<section className="panel"><div className="eyebrow">PASE DIGITAL</div><h1>Mi reserva</h1>{screenError}
    {monthly&&<details><summary>Pase mensual · Plaza {monthly.space}</summary><p>Vence {displayTime(monthly.end)} · L–V 08:00–18:00</p><QR value={monthly.pass} label="Pase QR mensual"/><code>{monthly.pass}</code></details>}
    <details><summary>Consultar historial de mi cuenta</summary><form className="form" onSubmit={e=>{e.preventDefault();const form=Object.fromEntries(new FormData(e.currentTarget));void run(async()=>setHistory(await api<PastBooking[]>('/accounts/reservations',post(form))));}}><label>Celular<input name="phone" type="tel" required/></label><label>Contraseña<input name="password" type="password" minLength={12} required/></label><button className="primary" disabled={busy}>Consultar</button></form>{history.map(r=><p key={r.id}>{r.lot.name} · {displayTime(r.start)} · {displayTime(r.end)}</p>)}</details>
    {!booking?<p>Busca una cochera para crear tu reserva.</p>:<><div className="booking-heading"><h2>{booking.lot.name}</h2>{booking.plate&&<span className="plate" aria-label={'Placa '+booking.plate}>{booking.plate}</span>}</div>{booking.parkingSpace&&<p>Espacio {booking.parkingSpace.codigo}</p>}<p><span className="mono">{displayTime(booking.start)} — {displayTime(booking.end)}</span> · {({PENDING:'Pendiente de pago',CONFIRMED:'Confirmada',CHECKED_IN:'Ingreso registrado',CANCELLED:'Cancelada',GUARANTEE:'Garantía aplicada'} as Record<string,string>)[booking.status]}</p>
    <dl className="breakdown"><div><dt>Estacionamiento</dt><dd>{sol(booking.baseCents)}</dd></div><div><dt>Comisión</dt><dd>{sol(booking.feeCents)}</dd></div>{booking.discountCents>0&&<div><dt>Cupón</dt><dd>− {sol(booking.discountCents)}</dd></div>}<div><dt>Total</dt><dd>{sol(booking.baseCents+booking.feeCents-booking.discountCents)}</dd></div></dl>
    {booking.priceHistory?.[0]&&<ul className="pricing-steps">{booking.priceHistory[0].reglasAplicadas.desglose.map(step=><li key={step}>{step}</li>)}</ul>}
    {booking.notifications.slice(0,1).map(n=><p className="notice" key={n.id}>{n.body}</p>)}
    {booking.status==='PENDING'&&<><p className="notice">{payments.find(m=>m.value===booking.payments[0].method)?.title} · Pago de demostración</p>{['YAPE','PLIN'].includes(booking.payments[0].method)&&<QR value={'PARKAYACUCHO:SIMULADO:'+booking.payments[0].method+':'+booking.payments[0].id} label="QR de pago simulado"/>}<div className="hold-row"><p>La plaza se mantiene apartada hasta que termine el contador.</p>{booking.holdUntil&&<HoldTimer until={booking.holdUntil}/>}</div><button className="primary" disabled={busy} onClick={()=>action('pay')}>Simular pago</button></>}
    {booking.pass&&pass&&<details><summary>Asociar a mi cuenta</summary><form className="form" onSubmit={e=>{e.preventDefault();const password=new FormData(e.currentTarget).get('password');void run(async()=>{await api('/accounts/claim',post({reservationId:pass.id,password},{'x-reservation-token':pass.token}));setAccount('Reserva asociada al celular de la compra.');});}}><label>Contraseña de cuenta (12 caracteres como mínimo)<input name="password" type="password" minLength={12} maxLength={128} required/></label><button className="primary" disabled={busy}>Guardar en mi cuenta</button>{account&&<p className="notice">{account}</p>}</form></details>}
    {booking.pass&&<><QR value={booking.pass} label="Pase QR de entrada"/><details><summary>Código del pase</summary><code>{booking.pass}</code></details><div className="actions"><button className="primary" disabled={busy||Date.now()>=+new Date(booking.end)} onClick={()=>action('extend')}>Extender 1 hora + S/ 4.00</button>{booking.status==='CHECKED_IN'&&<button onClick={remember}>Guardar ubicación del carro</button>}</div></>}
    {(booking.status==='PENDING'||booking.status==='CONFIRMED')&&<button disabled={busy||booking.status==='CONFIRMED'&&+new Date(booking.start)-Date.now()<600000} onClick={()=>action('cancel')}>Cancelar gratis</button>}
    {(booking.status==='CANCELLED'||booking.status==='GUARANTEE')&&<p>Reembolso simulado: {sol(booking.payments.filter(p=>p.status==='REFUNDED').reduce((a,p)=>a+p.amountCents,0))}</p>}
    {booking.issuedCoupon&&<p className="notice">Cupón S/ 5.00: <strong>{booking.issuedCoupon.code}</strong></p>}
    {booking.alternativeLotId&&<button className="primary" onClick={()=>{const alternative=lots.find(l=>l.id===booking.alternativeLotId);if(alternative){setStart('');select(alternative);setCoupon(booking.issuedCoupon?.code??'');navTo('Buscar');}}}>Ver cochera alternativa</button>}</>}
  </section>}
  {view==='Mi carro'&&<section className="panel"><div className="eyebrow">UBICACIÓN GUARDADA</div><h1>¿Dónde dejé mi carro?</h1>{screenError}{car?<><div className="car-map"><Suspense fallback={fallback}><MapView target={car}/></Suspense></div><div className="actions"><a className="primary" href={nav(car.lat,car.lng)} target="_blank" rel="noreferrer">Ir caminando</a><label className="file">Añadir foto<input type="file" accept="image/*" onChange={e=>photo(e.target.files?.[0])}/></label></div>{car.photo&&<img className="car-photo" alt="Lugar donde estacionaste" src={car.photo}/>}</>:<p>Guarda la ubicación desde tu reserva al registrar el ingreso.</p>}</section>}
  </main>}
  {view==='Buscar'&&lot&&<div className="overlay" onClick={()=>setSelected(undefined)}><section className="dialog" role="dialog" aria-modal="true" aria-label={lot.name} onClick={e=>e.stopPropagation()}><button className="close" onClick={()=>setSelected(undefined)} aria-label="Cerrar"><X size={20} strokeWidth={1.75} aria-hidden="true"/></button><div className="eyebrow">{mode==='checkout'?'RESERVA COMO INVITADO':mode==='monthly'?'PLAN PARA TRABAJADORES':'DETALLE DE COCHERA'}</div><h2>{lot.name}</h2><p>{lot.address} · {lot.walking} min a pie (estimado)</p>{mode!=='checkout'&&screenError}
  {mode==='detail'&&spaceError&&<p className="error" role="alert">{spaceError} <button onClick={()=>setRevision(n=>n+1)}>Reintentar</button></p>}
  {mode==='detail'&&spaceGroups&&zones.map(zone=>{
    const groups=Object.entries(spaceGroups).filter(([key])=>key.startsWith(zone.id+'|'));
    if(!groups.length)return null;
    return <section className="space-zone" key={zone.id}><h3>{zone.id==='ev'&&<Zap size={17} strokeWidth={1.75} aria-hidden="true"/>}{zone.name}</h3>{groups.map(([key,group])=>{
      const first=group[0],available=group.filter(s=>s.available);
      return <section className="space-group" key={key}><div className="space-group-heading"><strong>{spaceLabel(first)}</strong><span className="mono">{sol(Math.round(first.quote.precioPorHora*100))}/hr</span></div><p>{Math.min(available.length,spaceData?.free??0)} libres en este horario</p><div className="bay-grid">{group.map(s=><button className="bay" data-state={bayStatus(s)} key={s.id} disabled={!s.available} onClick={()=>{setSpaceId(s.id);setMode('checkout');}} aria-label={s.available?'Reservar espacio '+s.codigo:s.codigo+' · '+bayLabels[bayStatus(s)]}><strong>{s.codigo}</strong><small>{bayLabels[bayStatus(s)]}</small></button>)}</div></section>;
    })}</section>;
  })}
  {mode==='detail'&&!!spaceData?.spaces.length&&!Object.keys(spaceGroups??{}).length&&<p>Ningún espacio cumple el precio máximo seleccionado.</p>}
  {mode==='detail'&&spaceData?.events.map(event=><p className="notice" key={event.id}>{event.name} · Precio especial activo</p>)}
  {mode!=='monthly'&&price&&(chosen||spaceData?.spaces.length===0)&&<><p><strong>{lot.available} cupos</strong> · {lot.live?'Conteo del sensor actualizado':'Sensor sin lectura en vivo'}</p>{chosen?<><p>Espacio {chosen.codigo} · {duration} h × {sol(Math.round(chosen.quote.precioPorHora*100))}/hora</p><ul className="pricing-steps">{chosen.quote.desglose.map(step=><li key={step}>{step}</li>)}</ul></>:<p>{price.labels.join(' · ')}</p>}{lot.prediction!==null&&<p className="notice">Ocupación típica a esta hora: {lot.prediction}%. {lot.prediction>=80?'Reserva con anticipación.':''}</p>}<dl className="breakdown"><div><dt>Estacionamiento</dt><dd>{sol(price.baseCents)}</dd></div><div><dt>Comisión (12%)</dt><dd>{sol(price.feeCents)}</dd></div><div><dt>Total</dt><dd>{sol(price.totalCents)}</dd></div></dl></>}
  {mode==='detail'&&<><div className="actions">{spaceData?.spaces.length===0&&<button className="primary" disabled={!lot.available} onClick={()=>setMode('checkout')}>Reservar espacio</button>}{lot.monthlyPlan&&<button onClick={()=>setMode('monthly')}>Plan mensual · {sol(lot.monthlyPlan.priceCents)}</button>}</div><a href={nav(lot.lat,lot.lng)} target="_blank" rel="noreferrer">Ver ruta a pie</a></>}
  {mode==='checkout'&&<form onSubmit={checkout} className="form"><label>Celular<input name="phone" type="tel" autoComplete="tel" placeholder="987654321" required/></label><label>Placa<input className="plate" name="plate" placeholder="W4R-892" required/></label><fieldset className="payment-field"><legend>Medio de pago · demostración</legend><div className="payment-grid">{payments.map(({value,title,Icon})=><label key={value}><input type="radio" name="method" value={value} defaultChecked={value==='YAPE'}/><span><Icon size={17} strokeWidth={1.75} aria-hidden="true"/>{title}</span></label>)}</div></fieldset>{(showCoupon||coupon)?<><label>Cupón (opcional)<input name="coupon" autoComplete="off" autoCapitalize="none" spellCheck={false} value={coupon} onChange={e=>setCoupon(e.target.value)}/></label><div className="actions checkout-coupon"><button type="button" onClick={()=>{setCoupon('');setShowCoupon(false);setError('');}}>Quitar cupón</button></div></>:<div className="actions checkout-coupon"><button type="button" onClick={()=>setShowCoupon(true)}>Agregar cupón (opcional)</button></div>}{screenError}<button className="primary" disabled={busy||!!spaceId&&!chosen?.available}>Continuar al pago <ChevronRight size={17} strokeWidth={1.75} aria-hidden="true"/></button></form>}
  {mode==='monthly'&&<form className="form" onSubmit={e=>{e.preventDefault();const data=Object.fromEntries(new FormData(e.currentTarget));void run(async()=>{const m=await api<Monthly>('/monthly/'+lot.id,post(data));saveMonthly(m);setSelected(undefined);navTo('Mi reserva');});}}><p>Lunes a viernes de 8:00 a 18:00 · Espacio asignado · {sol(lot.monthlyPlan?.priceCents??18000)} por 30 días.</p><label>Celular<input name="phone" type="tel" required/></label><label>Placa<input className="plate" name="plate" placeholder="W4R-892" required/></label><button className="primary" disabled={busy}>Contratar plan simulado</button></form>}
  </section></div>}
  </div>;
}
createRoot(document.getElementById('root')!).render(<App/>);
