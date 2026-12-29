import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { showDay } from '../../app/dates';

/// Charts drawn as plain SVG. Amounts arrive as exact decimal strings and are
/// printed from those strings; numbers are only used to place marks. A null is
/// a figure the server could not work out: it is a gap, and never zero.
export type Step='day'|'month';
type Value=string|null;
type Point={date:string;values:Value[]};
type Mark={label:string;color:string};
type Format=(value:string)=>string;

/// One colour per thing, everywhere. Neighbours were checked for colour blindness.
export const chartInk={sales:'#1f8f55',profit:'#1f8f55',production:'#2f6fd0',purchases:'#2f6fd0',cogs:'#2f6fd0',expenses:'#e07b1a',loss:'#8a63d2',negative:'#c0392f'} as const;
/// "01 Dec 2026" or "Dec 2026"; the axis leaves the year of a day out.
const stepLabel=(date:string,step:Step)=>step==='day'?showDay(date):showDay(date).slice(3);
const compact=new Intl.NumberFormat('en',{notation:'compact',maximumFractionDigits:1});
const shown=(value:Value,format:Format)=>value===null?'Unavailable':format(value);

const height=230,top=12,bottom=26,left=48,right=10;
/// Round steps that cover the data, always including zero.
export function axisTicks(low:number,high:number) {
  const span=Math.max(high,0)-Math.min(low,0)||1,rough=span/4,power=10**Math.floor(Math.log10(rough));
  const size=[1,2,2.5,5,10].map(n=>n*power).find(n=>n>=rough)??10*power;
  const from=Math.floor(Math.min(low,0)/size),to=Math.max(Math.ceil(Math.max(high,0)/size),from+1);
  return Array.from({length:to-from+1},(_,i)=>(from+i)*size);
}
function useWidth() {
  const ref=useRef<HTMLDivElement>(null);
  const [width,setWidth]=useState(0);
  useLayoutEffect(()=>{
    const element=ref.current;if(!element)return;
    setWidth(element.clientWidth);
    const observer=new ResizeObserver(([entry])=>setWidth(entry.contentRect.width));
    observer.observe(element);return()=>observer.disconnect();
  },[]);
  return [ref,width] as const;
}
function Empty({text}:{text:string}) {return <div className="chart-empty"><p>{text}</p></div>;}

/// Axes, the readout under the pointer or arrow keys, and the same figures as a table.
function Plot({points,marks,step,format,low,high,empty,inkOf,draw}:{points:Point[];marks:Mark[];step:Step;format:Format;low:number;high:number;empty:string;
  inkOf?:(mark:Mark,value:Value)=>string;draw:(at:{x:(i:number)=>number;y:(n:number)=>number;band:number;active:number|undefined})=>ReactNode}) {
  const [ref,width]=useWidth();
  const [chosen,setActive]=useState<number>();
  const count=points.length;
  if(!points.some(p=>p.values.some(v=>v===null||Number(v)!==0)))return <Empty text={empty}/>;
  const active=chosen!==undefined&&chosen<count?chosen:undefined;
  const ticks=axisTicks(low,high),min=ticks[0],max=ticks[ticks.length-1],band=Math.max(0,width-left-right)/count;
  const x=(i:number)=>left+band*(i+.5),y=(n:number)=>top+(height-top-bottom)*(1-(n-min)/(max-min));
  const every=Math.max(1,Math.ceil(count/Math.max(1,Math.floor((width-left-right)/58))));
  function point(event:PointerEvent<HTMLDivElement>) {
    const i=Math.floor((event.clientX-event.currentTarget.getBoundingClientRect().left-left)/band);
    setActive(Math.max(0,Math.min(count-1,i)));
  }
  function key(event:KeyboardEvent) {
    const move=event.key==='ArrowRight'?1:event.key==='ArrowLeft'?-1:0;
    if(event.key==='Escape')setActive(undefined);
    if(!move)return;
    event.preventDefault();setActive(Math.max(0,Math.min(count-1,active===undefined?(move>0?0:count-1):active+move)));
  }
  const ink=(mark:Mark,value:Value)=>inkOf?.(mark,value)??mark.color;
  return <><div ref={ref} className="chart" tabIndex={0} role="group" aria-label={marks.map(m=>m.label).join(', ')+' by '+step+'. Use the arrow keys to read each '+step+'.'}
    onPointerMove={point} onPointerDown={point} onPointerLeave={()=>setActive(undefined)} onBlur={()=>setActive(undefined)} onKeyDown={key}>
    <svg width={width} height={height} aria-hidden="true">
      {width>0&&<>{ticks.map(t=><g key={t}><line className={t===0?'chart-zero':'chart-grid'} x1={left} x2={width-right} y1={y(t)} y2={y(t)}/>
        <text x={left-7} y={y(t)+4} textAnchor="end">{compact.format(t)}</text></g>)}
      {points.map((p,i)=>i%every===0&&<text key={p.date} x={x(i)} y={height-7} textAnchor="middle">{step==='day'?stepLabel(p.date,step).slice(0,6):stepLabel(p.date,step)}</text>)}
      {draw({x,y,band,active})}</>}
    </svg>
    <div aria-live="polite">{active!==undefined&&<div className="chart-tip" style={x(active)>width/2?{right:width-x(active)+12}:{left:x(active)+12}}>
      <strong>{stepLabel(points[active].date,step)}</strong>
      {marks.map((m,k)=><div key={m.label}><span className="chart-key" style={{background:ink(m,points[active].values[k])}}/>{m.label}<b>{shown(points[active].values[k],format)}</b></div>)}
    </div>}</div>
  </div>
  {marks.length>1&&<div className="chart-legend">{marks.map(m=><span key={m.label}><i className="chart-key" style={{background:m.color}}/>{m.label}</span>)}</div>}
  <details className="chart-figures"><summary>Show figures</summary><div><table><thead><tr><th>{step==='day'?'Day':'Month'}</th>{marks.map(m=><th key={m.label}>{m.label}</th>)}</tr></thead>
    <tbody>{points.map(p=><tr key={p.date}><td>{stepLabel(p.date,step)}</td>{marks.map((m,k)=><td key={m.label}>{shown(p.values[k],format)}</td>)}</tr>)}</tbody></table></div></details></>;
}

export function TrendArea({points,series,step,format,empty}:{points:Point[];series:Mark;step:Step;format:Format;empty:string}) {
  const values=points.map(p=>Number(p.values[0]??0));
  return <Plot points={points} marks={[series]} step={step} format={format} empty={empty} low={Math.min(0,...values)} high={Math.max(0,...values)} draw={({x,y,active})=>{
    const line=values.map((v,i)=>(i?'L':'M')+x(i).toFixed(1)+','+y(v).toFixed(1)).join(' '),dot=active??(values.length===1?0:undefined);
    return <><path d={`${line} L${x(values.length-1)},${y(0)} L${x(0)},${y(0)} Z`} fill={series.color} opacity=".12"/>
      <path d={line} fill="none" stroke={series.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round"/>
      {active!==undefined&&<line className="chart-zero" x1={x(active)} x2={x(active)} y1={top} y2={height-bottom}/>}
      {dot!==undefined&&<circle cx={x(dot)} cy={y(values[dot])} r="5" fill={series.color} stroke="#fff" strokeWidth="2"/>}</>;
  }}/>;
}

/// A bar with its far end rounded and its base square.
function barPath(x:number,width:number,base:number,end:number) {
  const r=Math.min(4,width/2,Math.abs(end-base)),d=end<base?r:-r;
  return `M${x},${base} V${end+d} Q${x},${end} ${x+r},${end} H${x+width-r} Q${x+width},${end} ${x+width},${end+d} V${base} Z`;
}
/// Bars side by side per step. Each entry of `stacks` is one bar, made of its parts;
/// `values` lists those parts in the same order. `bySign` turns losses red.
export function Columns({points,stacks,step,format,empty,bySign=false}:{points:Point[];stacks:Mark[][];step:Step;format:Format;empty:string;bySign?:boolean}) {
  const marks=stacks.flat();
  const inkOf=(mark:Mark,value:Value)=>bySign&&Number(value??0)<0?chartInk.negative:mark.color;
  /// From and to of every part. What falls below zero stacks downwards.
  const bars=points.map(p=>{
    let k=0;
    return stacks.map(stack=>{
      let up=0,down=0;
      return stack.map(mark=>{
        const value=p.values[k++],n=Number(value??0),from=n<0?down:up,to=from+n;
        if(n<0)down=to;else up=to;
        return {from,to,ink:inkOf(mark,value)};
      });
    });
  });
  const ends=bars.flat(2).map(b=>b.to);
  return <Plot points={points} marks={marks} step={step} format={format} empty={empty} inkOf={inkOf} low={Math.min(0,...ends)} high={Math.max(0,...ends)} draw={({x,y,band,active})=>{
    const gap=band>14?2:1,width=Math.max(1,Math.min(24,(band*.76-gap*(stacks.length-1))/stacks.length)),whole=width*stacks.length+gap*(stacks.length-1);
    return bars.map((group,i)=><g key={points[i].date} opacity={active===undefined||active===i?1:.45}>{group.map((stack,s)=>stack.map(({from,to,ink},k)=>{
      const base=y(from),end=y(to),seam=from!==0&&Math.abs(end-base)>3?(end<base?-1.5:1.5):0;
      if(from===to)return null;
      const at=x(i)-whole/2+s*(width+gap),outer=!stack.slice(k+1).some(b=>b.from!==b.to);
      return outer?<path key={k} d={barPath(at,width,base+seam,end)} fill={ink}/>
        :<rect key={k} x={at} width={width} y={Math.min(base+seam,end)} height={Math.abs(end-base-seam)} fill={ink}/>;
    }))}</g>);
  }}/>;
}

/// Shares of one whole. Only for a few parts that cannot be negative.
export function Donut({slices,format,total,empty}:{slices:(Mark&{value:string})[];format:Format;total:string;empty:string}) {
  // Whole paisa, so the printed total is exact.
  const paisa=(value:string)=>{const [whole,part='']=value.replace('-','').split('.');return BigInt(whole+part.padEnd(2,'0').slice(0,2))*(value.startsWith('-')?-1n:1n);};
  const parts=slices.map(s=>({...s,n:paisa(s.value)})),sum=parts.reduce((a,p)=>a+p.n,0n);
  if(sum<=0n||parts.some(p=>p.n<0n))return <Empty text={empty}/>;
  const digits=sum.toString().padStart(3,'0'),radius=74,around=2*Math.PI*radius;
  let before=0;
  return <div className="chart-donut"><figure><svg width="180" height="180" viewBox="0 0 180 180" aria-hidden="true">{parts.map(p=>{
    const share=Number(p.n)/Number(sum),length=share*around,start=before;before+=length;
    return share>0&&<circle key={p.label} cx="90" cy="90" r={radius} fill="none" stroke={p.color} strokeWidth="22" transform="rotate(-90 90 90)"
      strokeDasharray={`${Math.max(.5,length-(share<1?2:0))} ${around}`} strokeDashoffset={-start}/>;
  })}</svg><figcaption>{total}<strong>{format(digits.slice(0,-2)+'.'+digits.slice(-2))}</strong></figcaption></figure>
    <ul>{parts.map(p=><li key={p.label}><span className="chart-key" style={{background:p.color}}/><span>{p.label}</span><strong>{(Number(p.n)/Number(sum)*100).toFixed(1)}%</strong><small>{format(p.value)}</small></li>)}</ul></div>;
}

/// Named amounts as bars from one zero line. Below zero runs to the left.
/// Rows past `first` are folded away, on the same scale.
export function Bars({rows,format,empty,color=chartInk.sales,first=rows.length}:{rows:{label:string;amount:string}[];format:Format;empty:string;color?:string;first?:number}) {
  if(!rows.length)return <Empty text={empty}/>;
  const values=rows.map(r=>Number(r.amount)),low=Math.min(0,...values),span=Math.max(0,...values)-low||1,zero=-low/span*100;
  const bar=(r:{label:string;amount:string})=>{
    const n=Number(r.amount),size=Math.abs(n)/span*100;
    return <div key={r.label}><div><span>{r.label}</span><strong>{format(r.amount)}</strong></div>
      <span className="chart-track" aria-hidden="true"><i className={n<0?'negative':undefined} style={{left:(n<0?zero-size:zero)+'%',width:size+'%',background:n<0?chartInk.negative:color}}/>{low<0&&<u style={{left:zero+'%'}}/>}</span></div>;
  };
  const folded=rows.slice(first);
  return <><div className="chart-bars">{rows.slice(0,first).map(bar)}</div>
    {folded.length>0&&<details className="chart-figures"><summary>Show {folded.length} more</summary><div className="chart-bars">{folded.map(bar)}</div></details>}</>;
}
