import {useEffect,useRef} from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {Lot,sol} from './shared';
type Point={lat:number;lng:number};
export type Heat=Point & {id:string;name:string;occupancy:number;hour:number;samples:number};
export default function MapView({lots=[],target,select,heat,selected}:{lots?:Lot[];target:Point;select?:(lot:Lot)=>void;heat?:Heat[];selected?:string}){
  const root=useRef<HTMLDivElement>(null), map=useRef<L.Map|null>(null), layer=useRef<L.LayerGroup|null>(null);
  useEffect(()=>{
    if(!root.current)return;
    const instance=L.map(root.current,{scrollWheelZoom:false,zoomControl:false});
    L.control.zoom({position:'bottomright'}).addTo(instance);
    instance.getPane('tilePane')?.classList.add('basalt-tiles');
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'}).addTo(instance);
    map.current=instance;layer.current=L.layerGroup().addTo(instance);
    const observer=new ResizeObserver(()=>instance.invalidateSize());
    observer.observe(root.current);
    return ()=>{observer.disconnect();instance.remove();map.current=null;layer.current=null;};
  },[]);
  useEffect(()=>{map.current?.setView([target.lat,target.lng],16);},[target.lat,target.lng]);
  useEffect(()=>{
    const group=layer.current;
    if(!group)return;
    group.clearLayers();
    if(heat){
      heat.forEach(row=>{
        const content=document.createElement('span');content.textContent=row.name+' · '+Math.round(row.occupancy*100)+'%';
        L.circle([row.lat,row.lng],{radius:50+row.occupancy*60,color:row.occupancy>0.75?'#F43F5E':row.occupancy>0.45?'#F59E0B':'#10B981',fillOpacity:0.43}).bindTooltip(content).addTo(group);
      });
      return;
    }
    L.circleMarker([target.lat,target.lng],{radius:7,color:'#09080A',fillColor:'#F59E0B',fillOpacity:1,weight:3}).bindTooltip('Destino').addTo(group);
    lots.forEach(l=>{
      const label=document.createElement('span');label.textContent=l.spaceCount?'Tarifas':sol(l.quote.totalCents);
      L.marker([l.lat,l.lng],{title:l.name,icon:L.divIcon({className:'pin '+(l.id===selected?'pin-selected':l.available?'pin-free':'pin-full'),html:label,iconSize:[74,35],iconAnchor:[37,32]})}).on('click',()=>select?.(l)).addTo(group);
    });
  },[lots,target,select,heat,selected]);
  return <div ref={root} className="map" aria-label="Mapa interactivo de Ayacucho"/>;
}
