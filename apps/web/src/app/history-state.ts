export type Origin = {key:string;path:string;index:number};

export function returnDistance(origin:Origin|undefined, verified:Origin|undefined, currentIndex:number) {
  if (!origin || !verified || origin.key!==verified.key || origin.path!==verified.path ||
      origin.index!==verified.index || !Number.isSafeInteger(currentIndex) || !Number.isSafeInteger(verified.index)) return 0;
  const distance=currentIndex-verified.index;
  return distance>0&&distance<=20?distance:0;
}
