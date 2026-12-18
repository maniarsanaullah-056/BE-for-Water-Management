import dayjs from 'dayjs';

export const calcLitres = (qty19 = 0, qty12 = 0) => Number(qty19 || 0) * 19 + Number(qty12 || 0) * 12;

export const calcDeliveryAmount = ({
  qty19 = 0,
  qty12 = 0,
  price19 = 0,
  price12 = 0,
  deliveryCharges = 0,
  additionalCharges = 0,
}) =>
  Number(qty19 || 0) * Number(price19 || 0) +
  Number(qty12 || 0) * Number(price12 || 0) +
  Number(deliveryCharges || 0) +
  Number(additionalCharges || 0);

export const isCompletedDelivery = (d) => d?.status === 'Delivered';
export const isCancelledDelivery = (d) => d?.status === 'Cancelled';

export const getCompletedDeliveries = (deliveries = []) => deliveries.filter(isCompletedDelivery);

export const sum = (arr, fn) => arr.reduce((acc, item) => acc + Number(fn(item) || 0), 0);

export const computeDeliveryRevenue = (delivery) => {
  if (!isCompletedDelivery(delivery)) return 0;
  return Number(delivery.totalAmount || 0);
};

export const getCustomerBilled = (customerId, deliveries) =>
  sum(
    deliveries.filter((d) => d.customerId === customerId && isCompletedDelivery(d)),
    (d) => d.totalAmount
  );

export const getCustomerPaid = (customerId, payments) =>
  sum(payments.filter((p) => p.customerId === customerId), (p) => p.amount);

export const getCustomerBalance = (customer, deliveries, payments) => {
  const opening = Number(customer.openingBalance || 0);
  const billed = getCustomerBilled(customer.id, deliveries);
  const paid = getCustomerPaid(customer.id, payments);
  return opening + billed - paid;
};

export const getCustomerCanStats = (customerId, deliveries) => {
  const completed = deliveries.filter((d) => d.customerId === customerId && isCompletedDelivery(d));
  return {
    delivered19: sum(completed, (d) => d.qty19),
    delivered12: sum(completed, (d) => d.qty12),
    returned19: sum(completed, (d) => d.emptyReturn19),
    returned12: sum(completed, (d) => d.emptyReturn12),
    outstanding19: sum(completed, (d) => Number(d.qty19 || 0) - Number(d.emptyReturn19 || 0)),
    outstanding12: sum(completed, (d) => Number(d.qty12 || 0) - Number(d.emptyReturn12 || 0)),
    totalLitres: sum(completed, (d) => d.totalLitres),
  };
};

export const getRiderStats = (riderId, deliveries, payments) => {
  const riderDeliveries = deliveries.filter((d) => d.riderId === riderId);
  const completed = riderDeliveries.filter(isCompletedDelivery);
  const assigned = riderDeliveries.filter((d) => ['Assigned', 'In Progress', 'Pending'].includes(d.status));
  // cash collected: payments received by rider for delivered orders (we track by receivedByRiderId)
  const cashCollected = sum(payments.filter((p) => p.receivedByRiderId === riderId), (p) => p.amount);
  return {
    assignedCount: assigned.length,
    completedCount: completed.length,
    totalDeliveries: riderDeliveries.length,
    delivered19: sum(completed, (d) => d.qty19),
    delivered12: sum(completed, (d) => d.qty12),
    emptyCollected19: sum(completed, (d) => d.emptyReturn19),
    emptyCollected12: sum(completed, (d) => d.emptyReturn12),
    cashCollected,
  };
};

export const getInventorySnapshot = (inventory, deliveries) => {
  // Inventory is stored as source of truth for stock counts.
  // We also compute customer/rider holdings from completed deliveries for display consistency.
  const completed = getCompletedDeliveries(deliveries);
  const withCustomers19 = sum(completed, (d) => Number(d.qty19 || 0) - Number(d.emptyReturn19 || 0));
  const withCustomers12 = sum(completed, (d) => Number(d.qty12 || 0) - Number(d.emptyReturn12 || 0));

  const find = (size) => inventory.find((i) => i.size === size) || {};
  const i19 = find('19L');
  const i12 = find('12L');

  return {
    '19L': {
      size: '19L',
      totalFull: Number(i19.totalFull || 0),
      totalEmpty: Number(i19.totalEmpty || 0),
      fullAvailable: Number(i19.fullAvailable || 0),
      emptyAvailable: Number(i19.emptyAvailable || 0),
      withCustomers: Math.max(0, withCustomers19),
      withRiders: Number(i19.withRiders || 0),
      damaged: Number(i19.damaged || 0),
      missing: Number(i19.missing || 0),
    },
    '12L': {
      size: '12L',
      totalFull: Number(i12.totalFull || 0),
      totalEmpty: Number(i12.totalEmpty || 0),
      fullAvailable: Number(i12.fullAvailable || 0),
      emptyAvailable: Number(i12.emptyAvailable || 0),
      withCustomers: Math.max(0, withCustomers12),
      withRiders: Number(i12.withRiders || 0),
      damaged: Number(i12.damaged || 0),
      missing: Number(i12.missing || 0),
    },
  };
};

export const getMonthlyRevenue = (deliveries, range) => {
  return sum(
    deliveries.filter((d) => isCompletedDelivery(d) && inRange(d.date, range)),
    (d) => d.totalAmount
  );
};

export const getMonthlyExpenses = (expenses, range) => sum(expenses.filter((e) => inRange(e.date, range)), (e) => e.amount);

export const inRange = (value, range) => {
  if (!range || (!range.start && !range.end)) return true;
  const d = dayjs(value);
  if (!d.isValid()) return false;
  const s = range.start ? dayjs(range.start).startOf('day') : null;
  const e = range.end ? dayjs(range.end).endOf('day') : null;
  if (s && e) return d.isBetween(s, e, null, '[]');
  if (s) return d.isSame(s, 'day') || d.isAfter(s);
  if (e) return d.isSame(e, 'day') || d.isBefore(e);
  return true;
};

export const computeDashboardStats = (data, range) => {
  const { customers, riders, deliveries, payments, expenses } = data;
  const completed = deliveries.filter((d) => isCompletedDelivery(d) && inRange(d.date, range));
  const allCompleted = deliveries.filter(isCompletedDelivery);
  const paymentsInRange = payments.filter((p) => inRange(p.date, range));
  const expensesInRange = expenses.filter((e) => inRange(e.date, range));

  const totalRevenue = sum(completed, (d) => d.totalAmount);
  const totalCollection = sum(paymentsInRange, (p) => p.amount);
  const totalExpenses = sum(expensesInRange, (e) => e.amount);

  // Outstanding across all customers (overall business receivable)
  const outstanding = customers.reduce((acc, c) => {
    const bal = getCustomerBalance(c, deliveries, payments);
    return acc + (bal > 0 ? bal : 0);
  }, 0);

  return {
    totalCustomers: customers.filter((c) => c.status === 'Active').length,
    activeRiders: riders.filter((r) => r.status === 'Active').length,
    deliveriesCount: completed.length,
    delivered19: sum(completed, (d) => d.qty19),
    delivered12: sum(completed, (d) => d.qty12),
    emptyReturned19: sum(completed, (d) => d.emptyReturn19),
    emptyReturned12: sum(completed, (d) => d.emptyReturn12),
    totalLitres: sum(completed, (d) => d.totalLitres),
    collection: totalCollection,
    outstanding,
    revenue: totalRevenue,
    expenses: totalExpenses,
    netProfit: totalRevenue - totalExpenses,
    // also useful
    allTimeRevenue: sum(allCompleted, (d) => d.totalAmount),
  };
};

