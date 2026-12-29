import { useListState } from '../../app/list-state';
import { DateFilter,FilterBar,SearchInput,VariantFilter } from '../../components/Filters';
import { ActionLink } from '../../app/record-navigation';
import { useState, type ReactNode } from 'react';
import { ArrowDownLeft, ArrowRight, ArrowUpRight, Boxes, CircleDollarSign, Factory, Landmark, Receipt, ShoppingCart, Wallet } from 'lucide-react';
import { Notice, PageHeader, Panel, Status } from '../../components/ui';
import { dayBefore, todayKarachi } from '../sales/sales-model';
import { page, query, resource } from './api';
import { apiQuery, breakdownGroup, breakdownOrder, productVariant, businessDate, reportPeriod } from '../../app/query-contract';
import { measure, type Unit } from '../materials/material-model';
import { wholeList } from '../../app/whole-list';
import { Bars, Columns, Donut, chartInk, TrendArea, type Step } from './Charts';
import { Document, Pager, PrintButton, Result, Table, ExportButtons, exportRows, type ExportFormat, labelKind, money, useLoad } from './shared';
import { showDay } from '../../app/dates';

type Trend = {date:string;sales:string;purchases:string;expenses:string;production:string};
type Point = Trend&{cogs:string|null;inventoryLoss:string|null;net:string|null};
type Series = {step:Step;points:Point[]};
type Summary = {
  asOf:string;
  financial:{sales:string;returns:string;discounts:string;purchases:string;expenses:string;billedExpenses:string;cogs:string|null;gross:string|null;net:string|null;
    inventoryLoss:string|null;inventoryLossKnown:string;uncostedLosses:number};
  positions:{receivable:string;payable:string;customerCredits:string;supplierAdvances:string;customerUnallocated:string;supplierUnallocated:string;cash:string;bank:string;invoiceCount:number;billCount:number};
  stock:{quantity:string;tracked:number;low:number;valuation:string|null};
  lowStock:{id:string;name:string;quantity:number;threshold:number}[];
  lowMaterials:{id:string;name:string;unit:Unit;quantity:string;threshold:string}[];
  trend:Trend[];series:Series;expenses:{label:string;amount:string}[];cashFlow:{label:string;amount:string}[];
};
type Period = 'today'|'yesterday'|'week'|'month'|'year'|'custom';
const periods: {id:Period;name:string}[]=[{id:'today',name:'Today'},{id:'yesterday',name:'Yesterday'},{id:'week',name:'This week'},{id:'month',name:'This month'},
  {id:'year',name:'This year'},{id:'custom',name:'Custom'}];
function startDate(period:Period,today:string) {
  if(period==='today')return today;
  if(period==='month')return today.slice(0,7)+'-01';
  if(period==='year')return today.slice(0,4)+'-01-01';
  const date=new Date(today+'T00:00:00Z');
  date.setUTCDate(date.getUTCDate()-((date.getUTCDay()+6)%7));
  return date.toISOString().slice(0,10);
}
function usePeriod() {
  const [{period:selected,from,to},set]=useListState({period:'month',from:'',to:''},{period:reportPeriod,from:businessDate,to:businessDate});
  const period=periods.find(p=>p.id===selected)?.id??'month';
  const today=todayKarachi();
  const range=period==='custom'?{from,to}:period==='yesterday'?{from:dayBefore(today),to:dayBefore(today)}:{from:startDate(period,today),to:today};
  const filters=<div className="period-controls"><div role="group" aria-label="Reporting period" className="period-buttons">
    {periods.map(p=><button key={p.id} type="button" aria-pressed={p.id===period} onClick={()=>set({period:p.id})}>{p.name}</button>)}
  </div>{period==='custom'&&<DateFilter from={from} to={to} onChange={(from,to)=>set({from,to})}/>}</div>;

  return {range,filters};
}
function useSummary(range:{from:string;to:string}) {
  return useLoad(s=>resource<Summary>('/erp/reports/summary'+apiQuery('/erp/reports/summary',range),'GET',undefined,s),range.from+'/'+range.to);
}
function Sparkline({data,label}:{data:number[];label:string}) {
  if(data.length<2)return null;
  const max=Math.max(...data),min=Math.min(...data);
  const points=data.map((n,i)=>`${3+i*114/(data.length-1)},${30-(n-min)*26/(max-min||1)}`).join(' ');
  return <svg className="metric-spark" viewBox="0 0 120 36" role="img" aria-label={label+' over the selected period'}>
    <polyline points={points} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round"/>
  </svg>;
}
function Metric({label,value,icon,detail,tone='green',href,series}: {label:string;value:string;icon:ReactNode;detail?:string;
  tone?:'green'|'amber'|'blue'|'violet';href?:string;series?:number[]}) {
  return <article className={'metric-card metric-'+tone}><div className="metric-top"><span>{href?<ActionLink variant="ghost" size="sm" to={href}>{label}<ArrowRight size={13}/></ActionLink>:label}</span>
    <span className={'metric-icon '+tone}>{icon}</span></div>
    <div className="metric-figure"><strong>{value}</strong>{series&&<Sparkline data={series} label={label}/>}</div>
    {detail&&<span className="metric-detail">{detail}</span>}</article>;
}
const units=(value:string)=>BigInt(value).toLocaleString('en-PK')+' units';
const trends={sales:'Net sales',purchases:'Purchases',expenses:'Operating expenses',production:'Production'} as const;
type TrendKey=keyof typeof trends;
function TrendPanel({series}:{series:Series}) {
  const [{series:selected},set]=useListState({series:'sales'});
  const metric:TrendKey=selected in trends?selected as TrendKey:'sales';
  const total=metric==='production'?units:money;
  return <Panel title="Business trends"><div className="chart-options" role="group" aria-label="Chart series">
    {(Object.keys(trends) as TrendKey[]).map(key=><button type="button" aria-pressed={key===metric} key={key} onClick={()=>set({series:key})}>{key==='expenses'?'Expenses':labelKind(key)}</button>)}
  </div><TrendArea step={series.step} format={total} empty="Sales, purchases, expenses and production will appear here after posting."
    series={{label:trends[metric],color:chartInk[metric]}} points={series.points.map(p=>({date:p.date,values:[p[metric]]}))}/></Panel>;
}
function ProfitPanel({series}:{series:Series}) {
  return <Panel title={'Net profit estimate by '+series.step}><Columns step={series.step} format={money} bySign empty="Profit will appear here after sales are posted."
    stacks={[[{label:'Net profit',color:chartInk.profit}]]} points={series.points.map(p=>({date:p.date,values:[p.net]}))}/></Panel>;
}
function SalesCostPanel({series}:{series:Series}) {
  return <Panel title={'Sales against costs by '+series.step}><Columns step={series.step} format={money} empty="Sales and costs will appear here after posting."
    stacks={[[{label:'Net sales',color:chartInk.sales}],[{label:'Cost of goods sold',color:chartInk.cogs},{label:'Operating expenses',color:chartInk.expenses},{label:'Inventory loss',color:chartInk.loss}]]}
    points={series.points.map(p=>({date:p.date,values:[p.sales,p.cogs,p.expenses,p.inventoryLoss]}))}/></Panel>;
}
function MoneyMovedPanel({series}:{series:Series}) {
  return <Panel title={'Sales, purchases and expenses by '+series.step}><Columns step={series.step} format={money} empty="Sales, purchases and expenses will appear here after posting."
    stacks={[[{label:'Net sales',color:chartInk.sales}],[{label:'Purchases',color:chartInk.purchases}],[{label:'Operating expenses',color:chartInk.expenses}]]}
    points={series.points.map(p=>({date:p.date,values:[p.sales,p.purchases,p.expenses]}))}/></Panel>;
}
function CostMixPanel({financial:f}:{financial:Summary['financial']}) {
  return <Panel title="Where the costs went">{f.cogs===null||f.inventoryLoss===null
    ?<div className="chart-empty"><Receipt size={24}/><p>Unavailable while a sale or a stock loss in this period has no recorded cost.</p></div>
    :<Donut format={money} total="Total costs" empty="No costs in this period." slices={[{label:'Cost of goods sold',value:f.cogs,color:chartInk.cogs},
      {label:'Operating expenses',value:f.expenses,color:chartInk.expenses},{label:'Inventory loss',value:f.inventoryLoss,color:chartInk.loss}]}/>}</Panel>;
}
function ExpensePanel({rows}:{rows:Summary['expenses']}) {
  return <Panel title="Expenses by category"><Bars rows={rows} format={money} color={chartInk.expenses} first={6} empty="No expense entries for this period."/></Panel>;
}
function CashFlowPanel({rows}:{rows:Summary['cashFlow']}) {
  return <Panel title="Money in and out"><Bars rows={rows.map(r=>({...r,label:labelKind(r.label)}))} format={money} empty="No money moved in this period."/></Panel>;
}

export function Dashboard() {
  const {range,filters}=usePeriod();
  const load=useSummary(range);
  return <section className="dashboard"><PageHeader title="Overview" description="Sales, cash and factory operations" actions={<ActionLink variant="primary" to="/sales/new">New invoice <ArrowRight size={16}/></ActionLink>}/>
    {filters}
    <Result load={load}>{({asOf,financial:f,positions:p,stock:s,lowStock,lowMaterials,trend,series,expenses,cashFlow})=><>
      <article className="finance-hero">
        <header><span><CircleDollarSign size={17}/> Net profit estimate</span><ActionLink size="sm" to={'/profit-loss'+query({period:'custom',...range})}>Profit &amp; loss <ArrowRight size={14}/></ActionLink></header>
        <strong className={f.net?.startsWith('-')?'bad':undefined}>{money(f.net)}</strong>
        <p>{f.net===null?f.cogs===null?'A posted sale is missing a unit cost for this period.':'Damaged stock in this period has no recorded cost.':'Based on standard unit costs at the time of posting.'}</p>
        <dl><div><dt>Net sales</dt><dd>{money(f.sales)}</dd></div><div><dt>Estimated cost of goods sold</dt><dd>{money(f.cogs)}</dd></div>
          <div><dt>Estimated inventory loss</dt><dd>{money(f.inventoryLoss)}</dd></div>
          <div><dt>Operating expenses</dt><dd>{money(f.expenses)}</dd></div></dl>
      </article>
      <div className="metric-grid metric-overview">
        <Metric label="Net sales" value={money(f.sales)} icon={<ArrowUpRight size={18}/>} href={'/sales'+query(range)} series={trend.map(row=>Number(row.sales))}/>
        <Metric label="Purchases" value={money(f.purchases)} icon={<ShoppingCart size={18}/>} tone="blue" href={'/purchases'+query(range)} series={trend.map(row=>Number(row.purchases))}/>
        <Metric label="Operating expenses" value={money(f.expenses)} icon={<ArrowDownLeft size={18}/>} tone="amber" href={'/expenses'+query(range)} series={trend.map(row=>Number(row.expenses))}/>
      </div>
      <div className="dashboard-charts"><TrendPanel series={series}/><ExpensePanel rows={expenses}/></div>
      <div className="dashboard-charts"><ProfitPanel series={series}/><CashFlowPanel rows={cashFlow}/></div>
      <p>Balances and stock at close of {showDay(asOf)}.</p>
      <div className="metric-grid">
        <Metric href="/reports?group=customer-balances" label="Customer receivables" value={money(p.receivable)} icon={<Receipt size={18}/>} detail={p.invoiceCount+' outstanding invoices'}/>
        <Metric href="/reports?group=supplier-balances" label="Supplier payables" value={money(p.payable)} icon={<ShoppingCart size={18}/>} tone="amber" detail={p.billCount+' outstanding bills'}/>
        <Metric label="Cash balance" value={money(p.cash)} icon={<Wallet size={18}/>} tone="green"/>
        <Metric label="Bank balance" value={money(p.bank)} icon={<Landmark size={18}/>} tone="blue"/>
      </div>
      <div className="dashboard-charts">
        <Panel title="Factory operations"><div className="operation-metrics">
          <Metric label="Units produced" value={trend.reduce((sum,r)=>sum+BigInt(r.production),0n).toLocaleString('en-PK')} icon={<Factory size={18}/>} detail="Selected period"/>
          <Metric label="Units on hand" value={BigInt(s.quantity).toLocaleString('en-PK')} icon={<Boxes size={18}/>} tone="blue" detail={s.tracked+' tracked products'}/>
        </div><div className="checks"><div><span>Stock valuation estimate</span><strong>{money(s.valuation)}</strong></div><div><span>Gross profit estimate</span><strong>{money(f.gross)}</strong></div></div></Panel>
        <Panel title="Low stock"><Status tone={s.low?'warning':'success'}>{s.low} products below or at threshold</Status>
          {lowStock.length?<Table rows={lowStock} rowHref={r=>'/products/'+r.id} columns={[{key:'name',label:'Product',render:r=>r.name},
            {key:'qty',label:'On hand',render:r=>r.quantity},{key:'threshold',label:'Threshold',render:r=>r.threshold}]}/>
            :<p>Products appear here when their recorded quantity reaches a configured threshold.</p>}
          {lowMaterials.length>0&&<><h2>Materials</h2><Table rows={lowMaterials} rowHref={r=>'/materials/'+r.id} columns={[{key:'name',label:'Material',render:r=>r.name},
            {key:'qty',label:'On hand',render:r=>measure(r.quantity,r.unit)},{key:'threshold',label:'Threshold',render:r=>measure(r.threshold,r.unit)}]}/></>}
        </Panel>
      </div>
    </>}</Result>
  </section>;
}

function FinanceResults({summary,profit}: {summary:Summary;profit:boolean}) {
  const f=summary.financial;
  const p=summary.positions;
  const fields=profit?[['Net sales',f.sales],['Sales returns',f.returns],['Discounts, net of returns',f.discounts],
    ['Estimated cost of goods sold',f.cogs],['Estimated gross profit',f.gross],['Estimated inventory loss',f.inventoryLoss],['Operating expenses',f.expenses],['Estimated net profit',f.net]]
    :[['Net sales',f.sales],['Net purchases',f.purchases],['Operating expenses',f.expenses],['Customer receivables',p.receivable],
      ['Customers in credit',p.customerCredits],['Supplier payables',p.payable],['Suppliers in advance',p.supplierAdvances],['Customer payments and credits not allocated',p.customerUnallocated],
      ['Supplier payments and credits not allocated',p.supplierUnallocated],['Cash',p.cash],['Bank',p.bank],
      ['Stock valuation estimate',summary.stock.valuation]];
  return <><dl className="checks">{fields.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{money(value)}</dd></div>)}</dl>
    {profit&&<p>Estimated cost uses the direct standard unit cost saved when each invoice was issued. {f.cogs===null?'Cost and profit are unavailable because at least one sale or return in the period lacks a recorded cost.':''}</p>}
    {profit&&<p>This is an estimate from standard costs entered by hand, not an actual cost of production. Materials bought are not an expense here: they are counted once, through the standard cost of what is sold.
      {Number(f.billedExpenses)!==0?' Operating expenses include '+money(f.billedExpenses)+' of services and supplies on purchase bills.':''}</p>}
    {profit&&<p>Inventory loss is stock recorded as damaged, and returned goods that could not be resold, at the standard cost on that day. It is not part of cost of goods sold, so do not enter it again as an expense. Stock adjustments are not included.
      {f.uncostedLosses>0?' '+f.uncostedLosses+(f.uncostedLosses===1?' loss has':' losses have')+' no recorded cost, so the loss and net profit are unavailable; the known part is '+money(f.inventoryLossKnown)+'. Open the entry under Damaged stock to supply its cost.':''}</p>}
    {!profit&&<><p>Receivables, payables, cash, bank and stock are at close of {showDay(summary.asOf)}. Stock is valued at today’s standard unit costs.</p><h2>Cash flow by posting type</h2><Table rows={summary.cashFlow.map(r=>({...r,id:r.label}))} columns={[
      {key:'category',label:'Posting',render:r=>labelKind(r.label)},{key:'amount',label:'Net amount',render:r=>money(r.amount)},
    ]}/></>}
  </>;
}
const groups=[
  ['customer-sales','Sales by customer'],['product-sales','Sales by product'],['supplier-purchases','Purchases by supplier'],
  ['product-production','Production by product'],['employee-production','Production by employee'],
  ['customer-balances','Customer balances'],['supplier-balances','Supplier balances'],
] as const;
type Group = typeof groups[number][0];
type ReportRow={id:string;name:string;amount:string;net:string|null};
function ReportBreakdown({range}: {range:{from:string;to:string}}) {
  const [{group:selected,search,variant,order,reportPage:number,reportSize:size},set]=useListState({group:'customer-sales',search:'',variant:'',order:'value',reportPage:1,reportSize:20},
    {group:breakdownGroup,order:breakdownOrder,variant:productVariant});
  const group=groups.find(g=>g[0]===selected)?.[0]??'customer-sales';
  const [busy,setBusy]=useState(false),[error,setError]=useState(false);
  function destination(row:ReportRow) {
    if(group==='product-sales')return '/products/'+row.id;
    if(group==='customer-sales')return '/sales'+query({party:row.id,...range});
    if(group==='supplier-purchases')return '/purchases'+query({party:row.id,...range});
    if(group==='product-production')return '/production'+query({product:row.id,...range});
    if(group==='employee-production')return '/production'+query({employee:row.id,...range});
    return (group==='customer-balances'?'/customer-ledgers':'/supplier-ledgers')+query({party:row.id,to:range.to});
  }
  const filter={group,search,order,...(group.startsWith('product-')?{variant}:{}),...range};
  const path='/erp/reports/breakdown';
  const load=useLoad(s=>page<ReportRow>(path+apiQuery('/erp/reports/breakdown',{...filter,page:number,pageSize:size}),s),JSON.stringify([filter,number,size]));
  const quantity=group.includes('production'),products=group==='product-sales';
  async function download(format:ExportFormat) {
    setBusy(true);setError(false);
    try{
      const rows=await wholeList(p=>page<ReportRow>(path+apiQuery('/erp/reports/breakdown',{...filter,page:p,pageSize:100})));
      await exportRows(format,group,['Name',quantity?'Quantity':products?'Gross (PKR)':'Amount (PKR)',...(products?['Net (PKR)']:[])],rows.map(r=>[r.name,r.amount,...(products?[r.net]:[])]));
    }catch{setError(true);}finally{setBusy(false);}
  }
  return <Panel title="Business breakdowns"><FilterBar active={!!search||!!variant||order!=='value'} onClear={()=>set({search:'',variant:'',order:'value',reportPage:1})}>
    <label className="ui-field">Report<select value={group} onChange={e=>set({group:e.target.value,reportPage:1})}>
      {groups.map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
    <SearchInput label="Search name" value={search} onChange={search=>set({search,reportPage:1})}/>
    {group.startsWith('product-')&&<VariantFilter value={variant} onChange={variant=>set({variant,reportPage:1})}/>}
    <label className="ui-field">Sort by<select value={order} onChange={e=>set({order:e.target.value,reportPage:1})}>
      <option value="value">Highest value</option><option value="name">Name</option></select></label>
    <ExportButtons disabled={!load.data?.meta.total} busy={busy} download={format=>void download(format)}/>
  </FilterBar>
    {products&&<p>Gross is before invoice discounts and charges. Net shares those across each invoice’s products and matches total sales.</p>}
    {group.endsWith('balances')&&<p>Balances include all entries through the end date.</p>}
    {error&&<Notice tone="danger">Could not export the report.</Notice>}
    <Result load={load}>{result=><>{order==='value'&&number===1&&result.data.length>1&&<div className="report-chart">
      <h3>{result.meta.total>10?'Top 10':'All '+result.data.length}{products?', gross':''}</h3>
      <Bars rows={result.data.slice(0,10).map(r=>({label:r.name,amount:r.amount}))} format={quantity?units:money} color={chartInk[quantity?'production':group==='supplier-purchases'||group==='supplier-balances'?'purchases':'sales']} empty=""/></div>}
      <Table rows={result.data} rowHref={destination} filtered={!!search||!!variant}
      emptyTitle="Nothing to report" emptyDescription="No posted records fall in the selected period for this breakdown."
      columns={[{key:'name',label:'Name',render:r=>r.name},
      {key:'value',label:quantity?'Quantity':products?'Gross':'Value',render:r=>quantity?r.amount:money(r.amount)},
      ...(products?[{key:'net',label:'Net',render:(r:ReportRow)=>money(r.net)}]:[])]}/>
      <Pager meta={result.meta} change={(reportPage,reportSize)=>set({reportPage,reportSize})}/></>}</Result>
  </Panel>;
}

export function Reports({profit=false}: {profit?:boolean}) {
  const {range,filters}=usePeriod();
  const load=useSummary(range);
  const heading=profit?'Profit & loss':'Reports';
  return <section><PageHeader title={heading} actions={load.data&&<PrintButton label="Print or save as PDF"/>}/>
    {filters}
    {load.data&&(profit?<>
      <div className="dashboard-charts"><SalesCostPanel series={load.data.series}/><CostMixPanel financial={load.data.financial}/></div>
      <div className="dashboard-charts"><ProfitPanel series={load.data.series}/><ExpensePanel rows={load.data.expenses}/></div>
    </>:<div className="dashboard-charts"><MoneyMovedPanel series={load.data.series}/><CashFlowPanel rows={load.data.cashFlow}/></div>)}
    <Result load={load}>{summary=><Document title={profit?heading:'Financial and cash flow summary'}>
      <p>{range.from?showDay(range.from):'First transaction'} to {range.to?showDay(range.to):'today'} · PKR</p><FinanceResults summary={summary} profit={profit}/>
    </Document>}</Result>
    {!profit&&<>
      <ReportBreakdown key={range.from+'/'+range.to} range={range}/>
      <Panel title="Operational records"><div className="report-links">
        {[
          ['/sales','Sales invoices'],['/sales/receipts','Invoice receipts'],['/customer-payments','General customer payments'],
          ['/purchases','Purchase bills'],['/supplier-payments','Supplier payments'],['/sales-returns','Sales returns'],['/purchase-returns','Purchase returns'],
          ['/customer-refunds','Customer refunds'],['/supplier-refunds','Supplier refunds'],['/damaged-stock','Damaged stock'],['/finished-stock','Inventory and movements'],['/materials/report','Material stock report'],['/recycling','Recycling'],
          ['/production','Production records'],['/expenses','Expense records'],['/accounts','Account statements'],
        ].map(([href,label])=><ActionLink key={href} to={href}>{label}<ArrowRight size={15}/></ActionLink>)}
      </div></Panel>
    </>}
  </section>;
}
