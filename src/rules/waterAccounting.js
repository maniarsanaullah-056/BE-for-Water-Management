const businessDate = new Intl.DateTimeFormat('en-CA', { timeZone:'Asia/Karachi', year:'numeric', month:'2-digit', day:'2-digit' });
export function waterBusinessDay(value = new Date()) {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value))) return value;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const parts = Object.fromEntries(businessDate.formatToParts(date).map(({type,value:part})=>[type,part]));
  return [parts.year,parts.month,parts.day].join('-');
}
export function completionError(scheduled, now = new Date()) {
  const date = waterBusinessDay(scheduled);
  if (!date) return 'Enter a valid delivery date before marking it Delivered.';
  if (date > waterBusinessDay(now)) return 'This delivery cannot be completed before ' + date + ' (Pakistan time).';
  return '';
}
export const moneyRounded = (value) => Math.round((Number(value) || 0) * 100) / 100;
export const availableCredit = (balance) => Math.max(0, -moneyRounded(balance));
export function applyCustomerCredit(total, balance) {
  const gross = Math.max(0, moneyRounded(total));
  const creditApplied = Math.min(gross, availableCredit(balance));
  return { creditApplied, amountDueAfterCredit: moneyRounded(gross - creditApplied) };
}
export function refundAmountError(value, balance) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0 || Math.abs(n * 100 - Math.round(n * 100)) > 0.000001) return 'Enter a positive refund amount with up to two decimals.';
  if (moneyRounded(n) > availableCredit(balance)) return 'Refund exceeds the available customer credit.';
  return '';
}


