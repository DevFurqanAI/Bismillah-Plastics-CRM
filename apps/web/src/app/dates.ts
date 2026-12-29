/// How dates are shown, here and in the phone app (`BusinessDate`): "01 Jan 2027".
/// ISO dates are only for the server, addresses and file names.
const months=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

export function showDay(value:string) {
  const [,year,month,day]=/^(\d{4})-(\d{2})-(\d{2})/.exec(value)??[];
  return months[Number(month)-1]?`${day} ${months[Number(month)-1]} ${year}`:value;
}
/// "01 Jan 2027, 14:05" in Pakistan, which has no daylight saving.
export function showMoment(value:string) {
  const at=Date.parse(value);
  if(Number.isNaN(at))return value;
  const local=new Date(at+5*3600000).toISOString();
  return showDay(local)+', '+local.slice(11,16);
}
/// Reads a typed "1 Jan 2027", "01/01/2027" with the day first, or an ISO date.
export function readDay(typed:string):string|undefined {
  const text=typed.trim(),iso=/^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  const [,d,m,y]=iso?[,iso[3],iso[2],iso[1]]:/^(\d{1,2})[\s/.-]+([a-z]{3,}|\d{1,2})[\s/.,-]+(\d{4})$/i.exec(text)??[];
  if(!d||!m||!y)return undefined;
  const month=/^\d/.test(m)?Number(m):months.findIndex(name=>name.toLowerCase()===m.slice(0,3).toLowerCase())+1;
  const day=new Date(Date.UTC(Number(y),month-1,Number(d)));
  // 31 Feb would otherwise become a day in March.
  return month>=1&&month<=12&&day.getUTCMonth()===month-1?day.toISOString().slice(0,10):undefined;
}
