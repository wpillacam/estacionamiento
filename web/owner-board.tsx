import {useEffect,useMemo,useRef,useState,type FormEvent} from 'react';
import {CalendarDays,Plus,RefreshCw} from 'lucide-react';
import SelectField from './select-field';
import {api,displayTime,iso,localInput,message,post} from './shared';

type Booking={id:string;parkingSpaceId:string|null;plate:string;start:string;end:string;status:'PENDING'|'CONFIRMED'|'CHECKED_IN'};
type Space={id:string;codigo:string;estado:'LIBRE'|'RESERVADO'|'OCUPADO'|'MANTENIMIENTO'};
type Board={
  from:string;to:string;now:string;spaces:Space[];bookings:Booking[];capacity:number;
  monthlySpots:number;sensorLive:boolean;physicalCount:number;openHour:number;closeHour:number;
  current:{free:number;reserved:number;checkedIn:number}|null;
};
const hour=3_600_000;
const today=()=>localInput(Date.now()).slice(0,10);
const clock=(value:string)=>localInput(new Date(value)).slice(11);
const hourLabel=(value:number)=>String(value).padStart(2,'0')+':00';
const stateLabel={LIBRE:'Libre',RESERVADO:'Reservada',OCUPADO:'Ocupada',MANTENIMIENTO:'Mantenimiento'};
const bookingLabel={PENDING:'Pendiente de pago',CONFIRMED:'Reservada',CHECKED_IN:'Ocupada'};
const bookingState=(booking:Booking)=>booking.status==='CHECKED_IN'?'OCUPADO':'RESERVADO';

export default function OwnerBoard({id,access,revision,onChange,onConfigure}:{
  id:string;access:string;revision:number;onChange:()=>void;onConfigure:()=>void
}){
  const [day,setDay]=useState(today),[board,setBoard]=useState<Board>(),[refresh,setRefresh]=useState(0);
  const [manual,setManual]=useState<{spaceId:string;start:string;end:string}>(),[selected,setSelected]=useState('');
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const [loadError,setLoadError]=useState('');
  const request=useRef<{signature:string;key:string}|null>(null);
  const timeline=useRef<HTMLDivElement>(null);
  const base='/ops/owner/'+id;

  useEffect(()=>{
    const controller=new AbortController();
    api<Board>(base+'/board?'+new URLSearchParams({day}),{headers:{'x-ops-key':access},signal:controller.signal})
      .then(data=>{if(!controller.signal.aborted){setBoard(data);setLoadError('');}})
      .catch(e=>{if(!controller.signal.aborted)setLoadError(message(e));});
    return()=>controller.abort();
  },[base,access,day,revision,refresh]);

  function chooseDay(value:string){
    if(!value||value===day)return;
    setBoard(undefined);setSelected('');setManual(undefined);setNotice('');setError('');setLoadError('');setDay(value);
  }
  function openManual(spaceId=''){
    const start=day===today()?Math.ceil(Date.now()/60_000)*60_000:+new Date(iso(day+'T'+hourLabel(board?.openHour??0)));
    setNotice('');setError('');setSelected('');
    request.current=null;
    setManual({spaceId,start:localInput(start),end:localInput(start+hour)});
  }
  async function mutate(action:string,body:unknown,success:string){
    setBusy(true);setError('');setNotice('');
    try{
      await api(base+'/'+action,post(body,{'x-ops-key':access}));
      setManual(undefined);setNotice(success);onChange();
    }catch(e){setError(message(e));}finally{setBusy(false);}
  }
  function create(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const fields=new FormData(event.currentTarget);
    const value=(name:string)=>String(fields.get(name)??'');
    const body={parkingSpaceId:value('space')||undefined,plate:value('plate'),phone:value('phone'),start:iso(value('start')),end:iso(value('end'))};
    const signature=JSON.stringify(body);
    if(request.current?.signature!==signature)request.current={signature,key:crypto.randomUUID()};
    void mutate('manual-booking',{...body,requestKey:request.current.key},'Reserva manual registrada. Puedes registrar el ingreso cuando llegue el vehículo.');
  }
  const detail=board?.bookings.find(booking=>booking.id===selected);
  const start=board?+new Date(board.from):0,end=board?+new Date(board.to):0;
  const current=board?+new Date(board.now):0;
  const nowMark=board?.current?(current-start)/(end-start)*100:null;
  const bySpace=useMemo(()=>{
    const groups=new Map<string|null,Booking[]>();
    for(const booking of board?.bookings??[]){
      const entries=groups.get(booking.parkingSpaceId)??[];
      entries.push(booking);
      groups.set(booking.parkingSpaceId,entries);
    }
    return groups;
  },[board]);
  const unassigned=bySpace.get(null)??[];
  const openSpaces=board?.spaces.filter(space=>space.estado==='LIBRE')??[];

  return <section className="owner-board" aria-label="Tablero de aforo">
    <div className="board-head">
      <div><h3>Tablero de aforo</h3><p>Reservas y ocupación por plaza · Hora de Ayacucho</p></div>
      <div className="actions">
        <label className="board-date"><CalendarDays aria-hidden="true" size={16}/><span>Fecha</span><input type="date" disabled={busy} value={day} onChange={event=>chooseDay(event.target.value)}/></label>
        <button type="button" onClick={()=>setRefresh(value=>value+1)}><RefreshCw aria-hidden="true" size={15}/> Actualizar tablero</button>
        <button type="button" className="primary" disabled={!board||busy||day<today()||!!board.spaces.length&&!openSpaces.length} onClick={()=>openManual()}><Plus aria-hidden="true" size={16}/> Nueva reserva manual</button>
      </div>
    </div>
    {notice&&<p className="notice" role="status">{notice}</p>}
    {error&&<p className="error" role="alert">{error}</p>}
    {loadError&&<p className="error" role="alert">{loadError}</p>}
    {!board&&!loadError&&<p role="status">Cargando tablero…</p>}
    {board&&<>
      <div className="board-summary">
        <span>Capacidad <b>{board.capacity}</b></span>
        {board.current&&<>
          <span data-state="LIBRE">Libres para reservar <b>{board.current.free}</b></span>
          <span data-state="RESERVADO">Reservadas ahora <b>{board.current.reserved}</b></span>
          <span data-state="OCUPADO">Ingresos vigentes <b>{board.current.checkedIn}</b></span>
          <span>{board.sensorLive?'Vehículos según sensor':'Último conteo registrado'} <b>{board.physicalCount}</b></span>
        </>}
      </div>
      <div className="board-legend">
        <span data-state="LIBRE">Libre</span><span data-state="RESERVADO">Reservada o retenida</span><span data-state="OCUPADO">Ocupada</span><span data-state="MANTENIMIENTO">Mantenimiento</span>
      </div>
      <p className="board-note">Horario {hourLabel(board.openHour)}–{hourLabel(board.closeHour)}. El sensor cuenta vehículos del local. El color de una plaza se basa en su reserva o su estado registrado.{board.monthlySpots>0&&' Plazas dedicadas al plan mensual: '+board.monthlySpots+'.'}</p>
      {manual&&<form className="form price-grid board-manual" onSubmit={create}>
        <h4>Nueva reserva manual</h4>
        {board.spaces.length>0&&<label>Plaza<SelectField name="space" defaultValue={manual.spaceId} required>
          <option value="">Seleccionar plaza</option>{openSpaces.map(space=><option key={space.id} value={space.id}>{space.codigo}</option>)}
        </SelectField></label>}
        <label>Placa<input name="plate" className="plate" placeholder="W4R-892" required maxLength={8}/></label>
        <label>Celular del conductor<input name="phone" type="tel" required placeholder="987654321"/></label>
        <label>Inicio (Ayacucho)<input name="start" type="datetime-local" defaultValue={manual.start} required/></label>
        <label>Fin (Ayacucho)<input name="end" type="datetime-local" defaultValue={manual.end} required/></label>
        <p>La reserva queda confirmada por el operador. El cobro se gestiona en el local.</p>
        <div className="actions form-submit-row"><button className="primary" disabled={busy}>Guardar reserva</button><button type="button" disabled={busy} onClick={()=>setManual(undefined)}>Cancelar</button></div>
      </form>}
      {detail&&<div className="board-detail">
        <div><strong className="plate">{detail.plate}</strong><p>{bookingLabel[detail.status]} · {displayTime(detail.start)} a {displayTime(detail.end)}</p></div>
        <div className="actions">
          {detail.status==='CONFIRMED'&&<button type="button" className="primary" disabled={busy||current<+new Date(detail.start)-600_000||current>=+new Date(detail.end)} onClick={()=>void mutate('check-in',{reservationId:detail.id},'Ingreso registrado.')}>Registrar ingreso</button>}
          <button type="button" onClick={()=>setSelected('')}>Cerrar detalle</button>
        </div>
      </div>}
      {board.spaces.length>0?<><div className="actions">{nowMark!==null&&<button type="button" onClick={()=>{
        const node=timeline.current;
        const track=node?.querySelector('.board-track');
        if(node&&track)node.scrollLeft=track.clientWidth*nowMark/100-70;
      }}>Ir a la hora actual</button>}</div><div ref={timeline} className="board-scroll" tabIndex={0} role="region" aria-label="Horario de las plazas. Desplázate horizontalmente para ver el día completo.">
        <div className="board-grid">
          <div className="board-row board-hours"><strong>Plaza / estado</strong><div>{Array.from({length:24},(_,h)=><span key={h}>{hourLabel(h)}</span>)}</div></div>
          {board.spaces.map(space=>{
            const bookings=bySpace.get(space.id)??[];
            const active=bookings.find(booking=>+new Date(booking.start)-(booking.status==='CHECKED_IN'?600_000:0)<=current&&+new Date(booking.end)>current);
            const state=space.estado==='OCUPADO'||space.estado==='MANTENIMIENTO'?space.estado:active?bookingState(active):space.estado;
            return <div className="board-row" key={space.id}>
              <div><strong>{space.codigo}</strong>{board.current&&<small data-state={state}>{stateLabel[state]}</small>}</div>
              <div className="board-track" data-state={space.estado}>
                {nowMark!==null&&<span className="board-now" style={{left:nowMark+'%'}} aria-hidden="true"/>}
                {bookings.map(booking=>{
                  const offset=(Math.max(start,+new Date(booking.start))-start)/(end-start)*100;
                  const width=(Math.min(end,+new Date(booking.end))-Math.max(start,+new Date(booking.start)))/(end-start)*100;
                  const label=bookingLabel[booking.status]+' · '+booking.plate+' · '+clock(booking.start)+' a '+clock(booking.end);
                  return <button type="button" className="board-block" data-state={bookingState(booking)} aria-label={label} title={label}
                    style={{left:offset+'%',width:width+'%'}} key={booking.id} onClick={()=>{setSelected(booking.id);setManual(undefined);}}>
                    <strong>{booking.plate}</strong><small>{clock(booking.start)}–{clock(booking.end)}</small>
                  </button>;
                })}
              </div>
            </div>;
          })}
        </div>
      </div></>:<div className="notice">Esta cochera aún opera por cupos generales. <button type="button" onClick={onConfigure}>Configurar plazas</button> para ver la ocupación individual.</div>}
      {unassigned.length>0&&<div className="board-unassigned">
        <h4>Reservas sin plaza asignada</h4>
        <div className="actions">{unassigned.map(booking=><button key={booking.id} type="button" data-state={bookingState(booking)} onClick={()=>{setSelected(booking.id);setManual(undefined);}}>{booking.plate} · {clock(booking.start)}–{clock(booking.end)} · {bookingLabel[booking.status]}</button>)}</div>
      </div>}
    </>}
  </section>;
}
