export const paymentMethods = ['Cash', 'Bank Transfer', 'Online Transfer', 'Easypaisa', 'JazzCash'];

const labels = { cash: 'Cash', bank: 'Bank Transfer', online: 'Online Payments', other: 'Other / Unclassified' };
const order = Object.keys(labels);
export function getPaymentChannel(method){
  const normalized = String(method ?? '').trim().toLowerCase().replace(/[\s_-]+/g, ' ');
  if (normalized === 'cash') return 'cash';
  if (normalized === 'bank transfer' || normalized === 'bank') return 'bank';
  if (['online transfer','online','online payment','easypaisa','easy paisa','jazzcash','jazz cash','mobile wallet','mobile transfer'].includes(normalized)) return 'online';
  return 'other';
}
export function summarizePaymentChannels(payments = [], expenses = []){
  const cents = (value) => Number.isFinite(Number(value)) ? Math.round(Number(value) * 100) : 0;
  const bins = Object.fromEntries(order.map((key) => [key, { collected: 0, refunded: 0, spent: 0, count: 0 }]));
  for (const payment of payments){
    const bin = bins[getPaymentChannel(payment.method)];
    const amount = cents(payment.amount);
    if (amount < 0) bin.refunded += -amount;
    else { bin.collected += amount; bin.count += 1; }
  }
  for (const expense of expenses) bins[getPaymentChannel(expense.paymentMethod)].spent += cents(expense.amount);
  const totalIn = order.reduce((n,key) => n + bins[key].collected, 0);
  const totalOut = order.reduce((n,key) => n + bins[key].spent, 0);
  const refunded = order.reduce((n,key) => n + bins[key].refunded, 0);
  return {
    collected: (totalIn - refunded) / 100, grossCollected: totalIn / 100, refunded: refunded / 100, spent: totalOut / 100, movement: (totalIn - refunded - totalOut) / 100,
    channels: order.filter((key) => key !== 'other' || bins[key].count || bins[key].spent || bins[key].refunded).map((key) => ({
      key, label: labels[key], count: bins[key].count, collected: bins[key].collected / 100,
      refunded: bins[key].refunded / 100, spent: bins[key].spent / 100, movement: (bins[key].collected - bins[key].refunded - bins[key].spent) / 100,
    })),
  };
}

