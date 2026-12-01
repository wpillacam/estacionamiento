import SelectField from './select-field';
import {useEffect,useState,type FormEvent} from 'react';
import {api,displayTime,iso,localInput,message,post,sol} from './shared';

const types=['AUTO','MOTO','CAMIONETA','DISCAPACITADO'];
const roofs=['CON_TECHO','SIN_TECHO'];
const locations=['INTERIOR','EXTERIOR'];
const modes=['FIJO_POR_HORA','PORCENTAJE','MONTO_EXTRA'];
const days=['LUN','MAR','MIE','JUE','VIE','SAB','DOM'];
type Space={id:string;codigo:string;tipo:string;techo:string;ubicacion:string;estado:string;cargaEv:boolean;precioHoraOverride:string|null};
type Rule={id:string;nombre:string;prioridad:number;aplicaA_tipo:string|null;aplicaA_techo:string|null;aplicaA_ubicacion:string|null;tipoPrecio:string;valor:string;horarioInicio:string|null;horarioFin:string|null;diasSemana:string[];fechaInicio:string|null;fechaFin:string|null;estaActiva:boolean};
type Event={id:string;name:string;start:string;end:string;multiplicador:string;estaActivo:boolean};
type Quote={precioPorHora:number;precioTotal:number;desglose:string[];totalCents:number};
type Manage={lot:{baseCents:number;precioBaseAuto:string|null;precioBaseMoto:string|null;precioMinimoReserva:string|null;precioDiaCompleto:string|null;precioMensual:string|null;pricingRules:Rule[];spaces:Space[];events:Event[]};audit:{id:string;createdAt:string;precioFinalHora:string;totalCobrado:string;parkingSpace:{codigo:string};reglasAplicadas:{desglose:string[]};reservation:{status:string;payments:{status:string;amountCents:number}[]}}[]};
const flags=[['precioBaseAuto','Base auto'],['precioBaseMoto','Base moto'],['precioMinimoReserva','Mínimo por hora'],['precioDiaCompleto','Precio día completo (referencia)'],['precioMensual','Precio mensual (referencia)']] as const;
const choices=(values:string[],any=false)=> <>{any&&<option value="">Cualquiera</option>}{values.map(v=><option key={v} value={v}>{v.replaceAll('_',' ')}</option>)}</>;

export default function OwnerPrices({id,access,revision}:{id:string;access:string;revision:number}){
  const base='/space-pricing/'+id;
  const [data,setData]=useState<Manage>(),[version,update]=useState(0),[error,setError]=useState(''),[status,setStatus]=useState(''),[busy,setBusy]=useState(false),[audit,setAudit]=useState(false);
  const [rule,setRule]=useState<Rule|null>(),[space,setSpace]=useState<Space|null>(),[quote,setQuote]=useState<Quote>();
  useEffect(()=>{
    const controller=new AbortController();
    api<Manage>(base+'/manage?history='+audit,{headers:{'x-ops-key':access},signal:controller.signal}).then(setData).catch(e=>{if(!controller.signal.aborted)setError(message(e));});
    return()=>controller.abort();
  },[base,access,revision,version,audit]);
  async function save(action:string,body:unknown,done?:()=>void){
    setError('');setStatus('');setBusy(true);
    try{await api(base+'/manage/'+action,post(body,{'x-ops-key':access}));setStatus('Cambios guardados.');update(n=>n+1);done?.();}
    catch(e){setError(message(e));}finally{setBusy(false);}
  }
  function submit(e:FormEvent<HTMLFormElement>,action:string){
    e.preventDefault();
    const f=new FormData(e.currentTarget), str=(k:string)=>String(f.get(k)??''), nullable=(k:string)=>str(k)||null, num=(k:string)=>Number(str(k)), optionalNum=(k:string)=>str(k)?num(k):null, dt=(k:string)=>str(k)?iso(str(k)):null;
    if(action==='prices'){void save(action,{baseCents:Math.round(num('tarifaGeneral')*100),...Object.fromEntries(flags.map(([k],i)=>[k,i<3?num(k):optionalNum(k)]))});return;}
    if(action==='space'){void save(action,{id:space?.id,codigo:str('codigo'),tipo:str('tipo'),techo:str('techo'),ubicacion:str('ubicacion'),estado:str('estado'),cargaEv:f.has('cargaEv'),precioHoraOverride:optionalNum('precioHoraOverride')},()=>setSpace(undefined));return;}
    if(action==='rule'){void save(action,{id:rule?.id,nombre:str('nombre'),prioridad:num('prioridad'),aplicaA_tipo:nullable('tipo'),aplicaA_techo:nullable('techo'),aplicaA_ubicacion:nullable('ubicacion'),tipoPrecio:str('tipoPrecio'),valor:num('valor'),horarioInicio:nullable('horarioInicio'),horarioFin:nullable('horarioFin'),diasSemana:f.getAll('dias'),fechaInicio:dt('inicio'),fechaFin:dt('fin'),estaActiva:rule?.estaActiva??true},()=>setRule(undefined));return;}
    void save(action,{nombreEvento:str('nombre'),fechaInicio:dt('inicio'),fechaFin:dt('fin'),multiplicador:num('multiplicador')});
  }
  async function simulate(e:FormEvent<HTMLFormElement>){
    e.preventDefault();setError('');setQuote(undefined);
    const f=new FormData(e.currentTarget);
    try{setQuote(await api<Quote>(base+'/quote?'+new URLSearchParams({parkingSpaceId:String(f.get('space')),fechaInicio:iso(String(f.get('inicio'))),duracionHoras:String(f.get('hours'))})));}
    catch(e){setError(message(e));}
  }
  const lot=data?.lot;
  return <section className="owner-prices" aria-label="Precios y tarifas">
    {error&&<p className="error" role="alert">{error}</p>}{status&&<p className="notice" role="status">{status}</p>}
    {!lot&&!error&&<p role="status">Cargando tarifas…</p>}{lot&&<>
    <details><summary>Plantillas rápidas</summary><div className="actions">{[['basic','Básica Ayacucho'],['premium','Centro Premium'],['moto','Solo Motos']].map(([template,label])=><button key={template} disabled={busy} onClick={()=>void save('template',{template})}>{label}</button>)}</div></details>
    <div><h3>Tarifas base</h3><form key={version} className="form price-grid" onSubmit={e=>submit(e,'prices')}><label>Tarifa general por hora · S/<input name="tarifaGeneral" type="number" min="0" max="1000" step=".01" required defaultValue={lot.baseCents/100}/></label>{flags.map(([name,label],i)=><label key={name}>{label} · S/<input name={name} type="number" min="0" max="100000" step=".01" required={i<3} defaultValue={lot[name]??(i<2?lot.baseCents/100:i===2?0:undefined)}/></label>)}<div className="actions form-submit-row"><button className="primary" disabled={busy}>Guardar tarifas</button></div></form></div>
    <h3>Espacios</h3><div className="bay-grid">{lot.spaces.map(s=><button className="bay" data-state={s.estado==='MANTENIMIENTO'?'maintenance':s.estado==='OCUPADO'?'occupied':s.estado==='RESERVADO'?'reserved':s.cargaEv?'ev':'free'} key={s.id} onClick={()=>setSpace(s)}><strong>{s.codigo}</strong><small>{s.estado.toLowerCase()}{s.cargaEv?' · EV':''}</small>{s.precioHoraOverride!==null&&<small className="mono">{sol(Math.round(Number(s.precioHoraOverride)*100))}/hr</small>}</button>)}</div><div className="actions"><button onClick={()=>setSpace(null)}>Agregar espacio</button></div>
    {space!==undefined&&<form key={space?.id??'new'} className="form price-grid" onSubmit={e=>submit(e,'space')}>
      <label>Código<input name="codigo" required maxLength={30} defaultValue={space?.codigo}/></label>
      <label>Tipo<SelectField name="tipo" defaultValue={space?.tipo}>{choices(types)}</SelectField></label>
      <label>Techo<SelectField name="techo" defaultValue={space?.techo}>{choices(roofs)}</SelectField></label>
      <label>Ubicación<SelectField name="ubicacion" defaultValue={space?.ubicacion}>{choices(locations)}</SelectField></label>
      <label>Estado manual<SelectField name="estado" defaultValue={space?.estado}>{choices(['LIBRE','OCUPADO','RESERVADO','MANTENIMIENTO'])}</SelectField></label>
      <label className="inline"><input type="checkbox" name="cargaEv" defaultChecked={space?.cargaEv}/> Carga EV</label>
      <label>Precio individual por hora · S/<input name="precioHoraOverride" type="number" min="0" step=".01" placeholder="Usar reglas" defaultValue={space?.precioHoraOverride??''}/></label>
      <div className="actions form-submit-row"><button className="primary" disabled={busy}>Guardar espacio</button><button type="button" onClick={()=>setSpace(undefined)}>Cerrar</button></div>
    </form>}
    <h3>Reglas</h3>
    {lot.pricingRules.map(r=><div className="actions" key={r.id}><label className="inline"><input type="checkbox" role="switch" checked={r.estaActiva} disabled={busy} onChange={e=>void save('toggle',{id:r.id,estaActiva:e.target.checked})}/> {r.nombre}</label><small>{r.tipoPrecio.replaceAll('_',' ')} · {r.valor} · prioridad {r.prioridad}</small><button onClick={()=>setRule(r)}>Editar</button></div>)}
    <div className="actions"><button onClick={()=>setRule(null)}>Nueva regla</button></div>
    {rule!==undefined&&<form key={rule?.id??'new'} className="form price-grid" onSubmit={e=>submit(e,'rule')}>
      <label>Nombre<input name="nombre" required maxLength={80} defaultValue={rule?.nombre}/></label>
      <label>Prioridad<input name="prioridad" type="number" min="0" max="1000" required defaultValue={rule?.prioridad??50}/></label>
      <label>Tipo de espacio<SelectField name="tipo" defaultValue={rule?.aplicaA_tipo??''}>{choices(types,true)}</SelectField></label>
      <label>Techo<SelectField name="techo" defaultValue={rule?.aplicaA_techo??''}>{choices(roofs,true)}</SelectField></label>
      <label>Ubicación<SelectField name="ubicacion" defaultValue={rule?.aplicaA_ubicacion??''}>{choices(locations,true)}</SelectField></label>
      <label>Cálculo<SelectField name="tipoPrecio" defaultValue={rule?.tipoPrecio}>{choices(modes)}</SelectField></label>
      <label>Valor · S/ o %<input name="valor" type="number" step=".01" required defaultValue={rule?.valor}/></label>
      <label>Hora inicial (Ayacucho)<input name="horarioInicio" type="time" defaultValue={rule?.horarioInicio??''}/></label>
      <label>Hora final (Ayacucho)<input name="horarioFin" type="time" defaultValue={rule?.horarioFin??''}/></label>
      <label>Fecha inicial opcional<input name="inicio" type="datetime-local" defaultValue={rule?.fechaInicio?localInput(new Date(rule.fechaInicio)):''}/></label>
      <label>Fecha final opcional<input name="fin" type="datetime-local" defaultValue={rule?.fechaFin?localInput(new Date(rule.fechaFin)):''}/></label>
      <fieldset className="actions"><legend>Días (vacío para todos)</legend>{days.map(d=><label className="inline" key={d}><input type="checkbox" name="dias" value={d} defaultChecked={rule?.diasSemana.includes(d)}/>{d}</label>)}</fieldset>
      <div className="actions form-submit-row"><button className="primary" disabled={busy}>Guardar regla</button><button type="button" onClick={()=>setRule(undefined)}>Cerrar</button></div>
    </form>}
    <h3>Eventos</h3>
    {lot.events.map(event=><div className="actions" key={event.id}><label><input type="checkbox" role="switch" checked={event.estaActivo} disabled={busy} onChange={e=>void save('event-toggle',{id:event.id,estaActivo:e.target.checked})}/> {event.name} ×{event.multiplicador}</label><small>{displayTime(event.start)} — {displayTime(event.end)}</small></div>)}
    <details><summary>Crear evento</summary><form className="form price-grid" onSubmit={e=>submit(e,'event')}>
      <label>Nombre<input name="nombre" placeholder="Semana Santa" required/></label>
      <label>Inicio (Ayacucho)<input name="inicio" type="datetime-local" required/></label><label>Fin (Ayacucho)<input name="fin" type="datetime-local" required/></label>
      <label>Multiplicador<SelectField name="multiplicador"><option value="2">Cobrar el doble</option><option value="1.5">Cobrar +50 %</option></SelectField></label>
      <div className="actions form-submit-row"><button className="primary" disabled={busy}>Crear evento</button></div>
    </form></details>
    <details><summary>Simular precio</summary>{lot.spaces.length?<form className="form price-grid" onSubmit={e=>void simulate(e)}>
      <label>Espacio<SelectField name="space">{lot.spaces.map(s=><option value={s.id} key={s.id}>{s.codigo} · {s.tipo.toLowerCase()} · {s.techo.replaceAll('_',' ').toLowerCase()}</option>)}</SelectField></label>
      <label>Inicio (Ayacucho)<input name="inicio" type="datetime-local" required defaultValue={localInput(Date.now()+86400000).slice(0,10)+'T08:00'}/></label>
      <label>Horas<input name="hours" type="number" min="1" max="24" defaultValue="2" required/></label><div className="actions form-submit-row"><button className="primary">Calcular</button></div>
    </form>:<p>Agrega un espacio para simular su tarifa.</p>}
    {quote&&<><p className="notice">Estacionamiento {sol(quote.precioTotal*100)} · Total con comisión {sol(quote.totalCents)}</p><ul className="pricing-steps">{quote.desglose.map(step=><li key={step}>{step}</li>)}</ul></>}</details>
    <details onToggle={e=>setAudit(e.currentTarget.open)}><summary>Historial de precios</summary>{!data.audit.length&&<p>Sin reservas por espacio registradas.</p>}
      {data.audit.map(a=><article className="space-group" key={a.id}><strong>{a.parkingSpace.codigo} · {displayTime(a.createdAt)}</strong><p>{sol(Number(a.precioFinalHora)*100)}/hora · Total registrado {sol(Number(a.totalCobrado)*100)} · Pagado {sol(a.reservation.payments.filter(p=>p.status==='PAID').reduce((sum,p)=>sum+p.amountCents,0))}</p><ul className="pricing-steps">{a.reglasAplicadas.desglose.map(step=><li key={step}>{step}</li>)}</ul></article>)}
    </details></>}
  </section>;
}
