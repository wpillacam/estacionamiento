import SelectField from './select-field';
import { useState, type FormEvent } from 'react';
import { Building2, CalendarClock, Clipboard, KeyRound, LogOut, Plus, UsersRound, Wallet } from 'lucide-react';
import { api, displayTime, iso, localInput, message, post, sol } from './shared';

type Subscription={plan:string;status:string;monthlyCents:number;startsAt:string;renewsAt:string|null};
type Site={id:string;name:string;address:string;lat:number;lng:number;capacity:number;baseCents:number;covered:boolean;open24:boolean;motorcycle:boolean;published:boolean;openHour:number;closeHour:number};
type Client={id:string;name:string;email:string|null;enabled:boolean;owner:{phone:string;lots:Site[]};subscription:Subscription|null};
type Dashboard={clients:Client[];reservations:number;bookingCents:number};
const statuses:Record<string,string>={TRIAL:'En prueba',ACTIVE:'Activa',PAST_DUE:'Vencida',CANCELLED:'Cancelada'};
const today=()=>localInput(Date.now()).slice(0,10);
const day=(value:string)=>localInput(new Date(value)).slice(0,10);

export default function PlatformAdmin(){
  const [credential,setCredential]=useState('');
  const [data,setData]=useState<Dashboard>();
  const [selected,setSelected]=useState('');
  const [adding,setAdding]=useState(false);
  const [editingLot,setEditingLot]=useState<Site|null>();
  const [generated,setGenerated]=useState('');
  const [query,setQuery]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const headers={'x-platform-key':credential};
  const current=data?.clients.find(c=>c.id===selected);
  const visible=data?.clients.filter(c=>[c.name,c.email??'',c.owner.phone,...c.owner.lots.map(l=>l.name)].some(value=>value.toLocaleLowerCase('es-PE').includes(query.trim().toLocaleLowerCase('es-PE'))))??[];
  const active=data?.clients.filter(c=>c.subscription?.status==='ACTIVE')??[];
  const sites=data?.clients.flatMap(c=>c.owner.lots)??[];
  async function run(action:()=>Promise<void>){
    setBusy(true);setError('');setNotice('');
    try{await action();}catch(e){setError(message(e));}finally{setBusy(false);}
  }
  async function refresh(){setData(await api<Dashboard>('/platform',{headers}));}
  function select(id:string){setSelected(id);setAdding(false);setEditingLot(undefined);setGenerated('');setError('');}
  function logout(){setData(undefined);setCredential('');setSelected('');setEditingLot(undefined);setGenerated('');setNotice('');setError('');setAdding(false);}
  function submit(event:FormEvent<HTMLFormElement>,form:string){
    event.preventDefault();
    const values=new FormData(event.currentTarget);
    const value=(field:string)=>String(values.get(field)??'');
    const has=(field:string)=>values.has(field);
    const number=(field:string)=>Number(value(field));
    const cents=(field:string)=>Math.round(number(field)*100);
    const route='/platform/clients';
    void run(async()=>{
      if(form==='new'){
        const created=await api<{client:Client;accessKey:string}>(route,post({name:value('name'),email:value('email')||null,phone:value('phone')},headers));
        select(created.client.id);setGenerated(created.accessKey);setNotice('Cliente creado.');
      }else{
        if(!current)return;
        const base=route+'/'+current.id;
        if(form==='profile')await api(base+'/profile',post({name:value('name'),email:value('email')||null,enabled:has('enabled')},headers));
        if(form==='subscription')await api(base+'/subscription',post({plan:value('plan'),status:value('status'),monthlyCents:cents('monthly'),startsAt:iso(value('start')+'T00:00'),renewsAt:value('renew')?iso(value('renew')+'T00:00'):null},headers));
        if(form==='lot'){
          await api(base+'/lots',post({lotId:editingLot?.id,name:value('name'),address:value('address'),lat:number('lat'),lng:number('lng'),capacity:number('capacity'),baseCents:cents('base'),covered:has('covered'),open24:has('open24'),motorcycle:has('motorcycle'),published:has('published'),openHour:number('open'),closeHour:number('close')},headers));
          setEditingLot(undefined);
        }
        setNotice('Cambios guardados.');
      }
      await refresh();
    });
  }
  function rotate(){
    if(!current)return;
    void run(async()=>{
      const result=await api<{accessKey:string}>('/platform/clients/'+current.id+'/access',post({},headers));
      setGenerated(result.accessKey);setNotice('Clave renovada. La anterior dejó de funcionar.');
    });
  }
  return <section className="platform">
    <header className="platform-head"><div><div className="eyebrow">Operación de WariPark</div><h1>Administración</h1><p>Clientes, cocheras y suscripciones comerciales.</p></div>
      {data&&<button className="platform-button" onClick={logout} disabled={busy}><LogOut size={17} strokeWidth={1.75}/> Salir</button>}
    </header>
    {error&&<p className="error" role="alert">{error}</p>}
    {notice&&<p className="notice" role="status">{notice}</p>}
    {!data?<form className="platform-card form platform-login" onSubmit={e=>{e.preventDefault();void run(refresh);}}>
      <h2><KeyRound size={20} strokeWidth={1.75}/> Acceso de administración</h2>
      <label>Clave de plataforma<input type="password" required autoComplete="current-password" maxLength={256} value={credential} onChange={e=>setCredential(e.target.value)}/></label>
      <button className="primary" disabled={busy}>{busy?'Verificando…':'Ingresar'}</button>
    </form>:<>
      <div className="platform-metrics">
        <div className="platform-card"><UsersRound size={21} strokeWidth={1.75}/><strong>{data.clients.length}</strong><span>Clientes</span></div>
        <div className="platform-card"><Building2 size={21} strokeWidth={1.75}/><strong>{sites.filter(l=>l.published).length}<small> / {sites.length}</small></strong><span>Cocheras publicadas</span></div>
        <div className="platform-card"><CalendarClock size={21} strokeWidth={1.75}/><strong>{active.length}</strong><span>Suscripciones activas</span></div>
        <div className="platform-card"><Wallet size={21} strokeWidth={1.75}/><strong>{sol(active.reduce((sum,c)=>sum+(c.subscription?.monthlyCents??0),0))}</strong><span>Cuotas mensuales pactadas</span></div>
      </div>
      <p className="platform-activity"><b className="mono">{data.reservations}</b> reservas con inicio en los últimos 30 días · <b className="mono">{sol(data.bookingCents)}</b> en pagos de reservas simulados en ese período.</p>
      <div className="platform-layout">
        <aside className="platform-card platform-directory">
          <div className="platform-section-head"><h2>Clientes</h2><button className="platform-button" onClick={()=>{select('');setAdding(true);}}><Plus size={16} strokeWidth={1.75}/> Nuevo</button></div>
          <label className="form">Buscar cliente<input type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Nombre, celular o cochera"/></label>
          {visible.length===0&&<p>{data.clients.length?'Sin coincidencias.':'Crea el primer cliente para empezar.'}</p>}
          {visible.map(client=><button className="platform-client" key={client.id} aria-pressed={current?.id===client.id} onClick={()=>select(client.id)}><strong>{client.name}</strong><span>{client.owner.lots.length} {client.owner.lots.length===1?'cochera':'cocheras'} · {client.subscription?statuses[client.subscription.status]:'Sin suscripción'}</span></button>)}
        </aside>
        <div className="platform-detail">
          {adding&&<form className="platform-card form" onSubmit={e=>submit(e,'new')}>
            <h2>Nuevo cliente</h2>
            <label>Nombre comercial<input name="name" minLength={2} maxLength={100} required autoComplete="organization"/></label>
            <label>Celular del dueño<input name="phone" type="tel" placeholder="987654321" required/></label>
            <label>Correo de contacto (opcional)<input name="email" type="email" maxLength={150}/></label>
            <div className="actions"><button className="primary" disabled={busy}>Crear cliente</button><button type="button" onClick={()=>setAdding(false)}>Cancelar</button></div>
          </form>}
          {!current&&!adding&&<div className="platform-card"><h2>Selecciona un cliente</h2><p>Administra el perfil, los locales, las cuotas y el acceso al panel Dueños.</p></div>}
          {current&&<>
            <section className="platform-card">
              <div className="platform-section-head"><div><h2>{current.name}</h2><p>Celular <span className="mono">{current.owner.phone}</span></p></div><span className={'platform-badge '+(current.enabled?'enabled':'')}>{current.enabled?'Acceso activo':'Acceso suspendido'}</span></div>
              {generated&&<div className="notice"><strong>Clave del panel Dueños</strong><p>Compártela por un canal seguro. Solo aparece al crearla o renovarla.</p><code className="platform-secret">{generated}</code><div className="actions"><button type="button" onClick={()=>void navigator.clipboard.writeText(generated).then(()=>setNotice('Clave copiada.')).catch(()=>setError('Copia la clave de forma manual.'))}><Clipboard size={15} strokeWidth={1.75}/> Copiar</button><button type="button" onClick={()=>setGenerated('')}>Ocultar</button></div></div>}
              <details className="platform-details"><summary>Perfil y acceso</summary><form key={current.id} className="form price-grid" onSubmit={e=>submit(e,'profile')}>
                <label>Nombre comercial<input name="name" minLength={2} maxLength={100} defaultValue={current.name} required/></label>
                <label>Correo (opcional)<input name="email" type="email" defaultValue={current.email??''}/></label>
                <label className="inline"><input name="enabled" type="checkbox" defaultChecked={current.enabled}/> Acceso habilitado</label>
                <div className="actions form-submit-row"><button className="primary" disabled={busy}>Guardar perfil</button></div>
              </form><details className="platform-details"><summary>Renovar clave de Dueños</summary><p>La clave anterior dejará de funcionar al confirmar.</p><button className="platform-button" disabled={busy} onClick={rotate}>Confirmar renovación</button></details></details>
            </section>
            <section className="platform-card">
              <div className="platform-section-head"><h2>Suscripción comercial</h2><span className="platform-badge">{current.subscription?statuses[current.subscription.status]:'Sin suscripción'}</span></div>
              <form key={current.id} className="form price-grid" onSubmit={e=>submit(e,'subscription')}>
                <label>Plan<input name="plan" required minLength={2} maxLength={70} defaultValue={current.subscription?.plan??'Piloto Ayacucho'}/></label>
                <label>Estado<SelectField name="status" defaultValue={current.subscription?.status??'TRIAL'}>{Object.entries(statuses).map(([key,title])=><option key={key} value={key}>{title}</option>)}</SelectField></label>
                <label>Cuota mensual · S/<input name="monthly" type="number" min="0" max="100000" step=".01" required defaultValue={(current.subscription?.monthlyCents??5900)/100}/></label>
                <label>Inicio<input name="start" type="date" required defaultValue={current.subscription?day(current.subscription.startsAt):today()}/></label>
                <label>Renovación<input name="renew" type="date" defaultValue={current.subscription?.renewsAt?day(current.subscription.renewsAt):''}/></label>
                <div className="actions form-submit-row"><button className="primary" disabled={busy}>Guardar suscripción</button></div>
              </form>
              <p>Registro comercial manual. {current.subscription?.renewsAt&&'Renovación '+displayTime(current.subscription.renewsAt)+'.'}</p>
            </section>
            <section className="platform-card">
              <div className="platform-section-head"><h2>Cocheras</h2><button className="platform-button" onClick={()=>setEditingLot(null)}><Plus size={16} strokeWidth={1.75}/> Agregar</button></div>
              {current.owner.lots.length===0&&<p>Este cliente aún no tiene cocheras.</p>}
              {current.owner.lots.map(lot=><div className="platform-lot" key={lot.id}><div><strong>{lot.name}</strong><p>{lot.address} · {lot.capacity} plazas · {lot.published?'Publicada':'Borrador'}</p></div><button className="platform-button" onClick={()=>setEditingLot(lot)}>Editar</button></div>)}
              {editingLot!==undefined&&<form key={editingLot?.id??'new'} className="form price-grid" onSubmit={e=>submit(e,'lot')}>
                <label>Nombre<input name="name" minLength={2} maxLength={100} required defaultValue={editingLot?.name}/></label>
                <label>Dirección<input name="address" minLength={3} maxLength={180} required defaultValue={editingLot?.address}/></label>
                <label>Latitud<input name="lat" type="number" min="-90" max="90" step="any" required defaultValue={editingLot?.lat} placeholder="-13.16079"/></label>
                <label>Longitud<input name="lng" type="number" min="-180" max="180" step="any" required defaultValue={editingLot?.lng} placeholder="-74.22606"/></label>
                <label>Capacidad<input name="capacity" type="number" min="1" max="2000" required defaultValue={editingLot?.capacity}/></label>
                <label>Tarifa base · S/<input name="base" type="number" min="0" max="1000" step=".01" required defaultValue={(editingLot?.baseCents??500)/100}/></label>
                <label>Apertura (hora Ayacucho)<input name="open" type="number" min="0" max="23" required defaultValue={editingLot?.openHour??7}/></label>
                <label>Cierre (hora Ayacucho)<input name="close" type="number" min="1" max="24" required defaultValue={editingLot?.closeHour??22}/></label>
                <label className="inline"><input name="open24" type="checkbox" defaultChecked={editingLot?.open24??true}/> Abierta 24 horas</label>
                <label className="inline"><input name="covered" type="checkbox" defaultChecked={editingLot?.covered}/> Con techo</label>
                <label className="inline"><input name="motorcycle" type="checkbox" defaultChecked={editingLot?.motorcycle??true}/> Admite motos</label>
                <label className="inline"><input name="published" type="checkbox" defaultChecked={editingLot?.published}/> Visible en el catálogo</label>
                <div className="actions form-submit-row"><button className="primary" disabled={busy}>Guardar cochera</button><button type="button" onClick={()=>setEditingLot(undefined)}>Cancelar</button></div>
              </form>}
            </section>
          </>}
        </div>
      </div>
    </>}
  </section>;
}
