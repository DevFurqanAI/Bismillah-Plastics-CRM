export const BUSINESS_TIMEZONE = 'Asia/Karachi';
export function parseBusinessDate(value: string): string {
  if (typeof value !== 'string' || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value) || value.startsWith('0000')) throw new RangeError('Invalid business date');
  const instant = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(instant.getTime()) || instant.toISOString().slice(0, 10) !== value) throw new RangeError('Invalid business date');
  return value;
}
export function businessDateAt(instant: Date): string {
  if (!Number.isFinite(instant.getTime())) throw new RangeError('Invalid timestamp');
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: BUSINESS_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(instant);
  const get = (type: string) => parts.find(part => part.type === type)?.value ?? '';
  return parseBusinessDate(`${get('year').padStart(4,'0')}-${get('month')}-${get('day')}`);
}
