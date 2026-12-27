type Paged<T> = {data:T[];meta:{total:number;totalPages:number}};

/// Reads every page of a list for a file, starting again if an entry was made
/// meanwhile: pages read before and after it would not add up to one list.
export async function wholeList<T>(load:(page:number)=>Promise<Paged<T>>):Promise<T[]> {
  for (let attempt=0;attempt<4;attempt++) {
    const pages:Paged<T>[]=[];
    let steady=true;
    do {
      const next=await load(pages.length+1);
      pages.push(next);
      steady=next.meta.total===pages[0].meta.total;
    } while (steady&&pages.length<pages[0].meta.totalPages);
    // A changed figure can leave the count alone, so read again and compare:
    // all of a short list, the first page of a long one.
    const again=pages.length===1?0:pages.length<=10?pages.length:1;
    for (let p=0;steady&&p<again;p++) steady=JSON.stringify(await load(p+1))===JSON.stringify(pages[p]);
    const rows=pages.flatMap(p=>p.data);
    if (steady&&rows.length===pages[0].meta.total) return rows;
  }
  throw new Error('Entries are being made while this file is prepared. Try again in a moment.');
}
