import {nextSequenceId as candidateId, createPaymentReference, isPaymentReference} from './rules/id.js';
import {calcDeliveryAmount, calcLitres, getCustomerBalance} from './rules/calculations.js';
import {applyCustomerCredit,completionError,moneyRounded,refundAmountError,waterBusinessDay} from './rules/waterAccounting.js';
import {paymentMethods} from './rules/paymentChannels.js';

// Business operations use the frontend rules on a locked database snapshot.
export function createEngine(data) {
  const setSlice = (key, updater) => {data[key]=typeof updater==='function'?updater(data[key]):updater;};
  const setData = updater => Object.assign(data, updater(data));
  const nextSequenceId = (prefix, items, pad) => {
    const next=Number(candidateId(prefix,items,pad).split('-').at(-1));
    const n=Math.max(next,(data.settings.counters?.[prefix] ?? 0)+1);
    data.settings.counters={...data.settings.counters,[prefix]:n};
    return prefix+'-'+String(n).padStart(pad,'0');
  };
  const pushNotification = (note) => {
    const n = { id: nextSequenceId('NTF', data.notifications, 4), date: new Date().toISOString(), read: false, ...note };
    setSlice('notifications', (prev) => [n, ...prev].slice(0, 50));
  };

  // ---------- Customers ----------
  const addCustomer = (payload) => {
    const customer = {
      ...payload,
      id: nextSequenceId('CUS', data.customers, 4),
      openingBalance: Number(payload.openingBalance || 0),
      createdAt: new Date().toISOString(),
    };
    setSlice('customers', (prev) => [customer, ...prev]);
    pushNotification({ type: 'success', title: 'Customer added', message: `${customer.name} was added to the system.` });
    return customer;
  };

  const updateCustomer = (id, payload) => {
    setSlice('customers', (prev) => prev.map((c) => (c.id === id ? { ...c, ...payload, id } : c)));
  };

  const deleteCustomer = (id) => {
    const hasDeliveries = data.deliveries.some((d) => d.customerId === id);
    const hasPayments = data.payments.some((p) => p.customerId === id);
    if (hasDeliveries || hasPayments) {
      return { ok: false, message: 'Cannot delete a customer with delivery or payment records. Mark them as Inactive instead.' };
    }
    setSlice('customers', (prev) => prev.filter((c) => c.id !== id));
    return { ok: true };
  };

  // ---------- Riders ----------
  const addRider = (payload) => {
    const rider = { ...payload, id: nextSequenceId('RDR', data.riders, 4), createdAt: new Date().toISOString() };
    setSlice('riders', (prev) => [rider, ...prev]);
    pushNotification({ type: 'success', title: 'Rider added', message: `${rider.name} was added.` });
    return rider;
  };
  const updateRider = (id, payload) => {
    setSlice('riders', (prev) => prev.map((r) => (r.id === id ? { ...r, ...payload, id } : r)));
  };
  const deleteRider = (id) => {
    const hasDeliveries = data.deliveries.some((d) => d.riderId === id);
    const hasCollections = data.payments.some((p) => p.receivedByRiderId === id);
    if (hasDeliveries || hasCollections) return { ok: false, message: 'Cannot delete a rider with delivery or payment history. Mark as Inactive instead.' };
    setSlice('riders', (prev) => prev.filter((r) => r.id !== id));
    return { ok: true };
  };

  // ---------- Inventory helpers ----------
  const addStockMovement = (movement) => {
    const record = {
      id: movement.id || `STM-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      date: movement.date || new Date().toISOString(),
      ...movement,
    };
    setSlice('stockMovements', (prev) => [record, ...prev]);
    return record;
  };

  // ---------- Deliveries ----------
  const buildDeliveryRecord = (payload, existingId = null) => {
    const settings = data.settings;
    const price19 = Number(payload.price19 ?? settings.price19 ?? 350);
    const price12 = Number(payload.price12 ?? settings.price12 ?? 220);
    const qty19 = Number(payload.qty19 || 0);
    const qty12 = Number(payload.qty12 || 0);
    const emptyReturn19 = Number(payload.emptyReturn19 || 0);
    const emptyReturn12 = Number(payload.emptyReturn12 || 0);
    const deliveryCharges = Number(payload.deliveryCharges || 0);
    const additionalCharges = Number(payload.additionalCharges || 0);
    const totalLitres = calcLitres(qty19, qty12);
    const totalAmount = moneyRounded(calcDeliveryAmount({ qty19, qty12, price19, price12, deliveryCharges, additionalCharges }));
    return {
      ...payload,
      id: existingId || nextSequenceId('DLV', data.deliveries, 4),
      qty19, qty12, emptyReturn19, emptyReturn12,
      price19, price12, deliveryCharges, additionalCharges,
      totalLitres, totalAmount,
    };
  };

  const moveDelivery = (payload, existing = null, pickup = null) => {
    const next = payload ? buildDeliveryRecord(payload, existing?.id) : null;
    if (next) next.createdAt = existing?.createdAt || new Date().toISOString();
    if (next?.status === 'Delivered' && existing?.status !== 'Delivered') {
      const dateError = completionError(next.date);
      if (dateError) return { ok: false, message: dateError };
      const customer = pickup?.customer || data.customers.find((c) => c.id === next.customerId);
      const balance = customer ? getCustomerBalance(customer, data.deliveries, data.payments) : 0;
      Object.assign(next, applyCustomerCredit(next.totalAmount, balance), { deliveredAt: new Date().toISOString() });
    }
    const reserved = (d) => ['Assigned', 'In Progress'].includes(d?.status);
    const completed = (d) => d?.status === 'Delivered';
    const consumes = (d) => reserved(d) || completed(d);
    const inventory = data.inventory.map((item) => ({ ...item }));
    const now = new Date().toISOString();
    const movements = [];
    const log = (size, type, quantity) => {
      if (quantity <= 0) return;
      const record = next || existing;
      movements.push({ id: crypto.randomUUID(), date: now, canSize: size, type, quantity, reference: record.id,
        relatedName: pickup?.customer?.name || getCustomerName(record.customerId), notes: (pickup ? 'Customer pickup: ' : 'Delivery: ') + (existing ? (next ? existing.status + ' to ' + next.status : 'deleted') : next.status) });
    };
    for (const [size, qty, ret] of [['19L', 'qty19', 'emptyReturn19'], ['12L', 'qty12', 'emptyReturn12']]) {
      const oldCount = Number(existing?.[qty] || 0);
      const newCount = Number(next?.[qty] || 0);
      const oldReturn = completed(existing) ? Number(existing[ret] || 0) : 0;
      const newReturn = completed(next) ? Number(next[ret] || 0) : 0;
      if (![oldCount,newCount,oldReturn,newReturn].every((n) => Number.isSafeInteger(n) && n >= 0)) {
        return { ok: false, message: 'Can quantities must be non-negative whole numbers.' };
      }
      if (newReturn > 0 && (next.customerId !== existing?.customerId || newReturn > oldReturn || newCount < oldCount)) {
        const held = data.deliveries.filter((d) => d.id !== existing?.id && d.customerId === next.customerId && completed(d))
          .reduce((n, d) => n + Number(d[qty] || 0) - Number(d[ret] || 0), 0);
        if (newReturn > Math.max(0, held) + newCount) {
          return { ok: false, message: 'Returned ' + size + ' cans exceed this customer’s outstanding cans plus this delivery.' };
        }
      }
      const fullChange = (consumes(existing) ? oldCount : 0) - (consumes(next) ? newCount : 0);
      const riderChange = (reserved(next) ? newCount : 0) - (reserved(existing) ? oldCount : 0);
      const emptyChange = newReturn - oldReturn;
      if (!fullChange && !riderChange && !emptyChange) continue;
      const item = inventory.find((row) => row.size === size);
      if (!item || Number(item.fullAvailable) + fullChange < 0 || Number(item.withRiders) + riderChange < 0 || Number(item.emptyAvailable) + emptyChange < 0) {
        return { ok: false, message: 'Not enough ' + size + ' stock to make this delivery change. Check inventory first.' };
      }
      item.fullAvailable = Number(item.fullAvailable) + fullChange;
      item.withRiders = Number(item.withRiders) + riderChange;
      item.emptyAvailable = Number(item.emptyAvailable) + emptyChange;
      const deliveredChange = (completed(next) ? newCount : 0) - (completed(existing) ? oldCount : 0);
      log(size, 'Assigned To Rider', riderChange - Math.max(0, -deliveredChange));
      log(size, 'Returned From Rider', -riderChange - Math.max(0, deliveredChange));
      log(size, 'Full Sent Out', deliveredChange);
      log(size, 'Delivery Dispatch Reversed', -deliveredChange);
      log(size, 'Empty Returned', emptyChange);
      log(size, 'Empty Return Reversed', -emptyChange);
    }
    const deliveries = existing
      ? (next ? data.deliveries.map((d) => d.id === existing.id ? next : d) : data.deliveries.filter((d) => d.id !== existing.id))
      : [next, ...data.deliveries];
    setData((prev) => ({ ...prev, inventory, deliveries, stockMovements: [...movements, ...prev.stockMovements],
      customers: pickup?.customer ? [pickup.customer, ...prev.customers] : prev.customers,
      payments: pickup?.payment ? [{ ...pickup.payment, pickupId: next.id, reference: pickup.voided ? next.id + '-VOID' : next.id }, ...prev.payments] : prev.payments,
      expenses: pickup?.expense ? [{ ...pickup.expense, pickupId: next.id, receiptRef: pickup.voided ? next.id + '-VOID' : next.id }, ...prev.expenses] : prev.expenses,
    }));
    pushNotification({
      type: next ? 'info' : 'warning',
      title: pickup?.voided ? 'Customer pickup voided' : pickup ? 'Customer pickup recorded' : existing ? (next ? 'Delivery updated' : 'Delivery deleted') : 'Delivery created',
      message: (next || existing).id + (next ? ' for ' + (pickup?.customer?.name || getCustomerName(next.customerId)) : ' was removed.'),
    });
    return { ok: true, delivery: next };
  };

  const recordPickup = (form) => {
    const error = (message) => ({ ok: false, message });
    const received = Number(form.receivedAmount || 0);
    const cost = Number(form.directCost || 0);
    const qty19 = Number(form.qty19 || 0), qty12 = Number(form.qty12 || 0);
    const emptyReturn19 = Number(form.emptyReturn19 || 0), emptyReturn12 = Number(form.emptyReturn12 || 0);
    if (![qty19, qty12, emptyReturn19, emptyReturn12].every((n) => Number.isSafeInteger(n) && n >= 0) || qty19 + qty12 + emptyReturn19 + emptyReturn12 === 0) return error("Enter whole cans handed over or returned.");
    if (qty19 + qty12 === 0 && received > 0) return error("Record payment separately for a return-only visit.");
    if (![received,cost].every((n) => Number.isFinite(n) && n >= 0 && Number.isSafeInteger(Math.round(n * 100)) && Math.abs(n * 100 - Math.round(n * 100)) < 0.000001)) return error("Enter valid non-negative amounts with at most two decimals.");
    if (received > 0 && !paymentMethods.includes(form.method)) return error("Choose a payment method.");
    if (cost > 0 && !paymentMethods.includes(form.costMethod)) return error("Choose how the pickup cost was paid.");
    const arrival = new Date(form.arrivedAt), handover = new Date(form.handedOverAt);
    if (!form.arrivedAt || !form.handedOverAt || !Number.isFinite(+arrival) || !Number.isFinite(+handover) || arrival > handover || handover.getTime() > Date.now()) return error("Enter valid times: arrival must be before or at handover, and handover cannot be in the future.");
    const now = new Date().toISOString();
    const name = String(form.newCustomerName || "").trim();
    const blank = form.customerId === "__new__";
    if (blank && !name) return error("Enter the walk-in customer name.");
    const newCustomer = blank ? { id: nextSequenceId("CUS", data.customers, 4), name, phone: String(form.newCustomerPhone || "").trim(), address: "", area: "Walk-in", status: "Active", registrationDate: waterBusinessDay(arrival), notes: "", openingBalance: 0, createdAt: now } : null;
    const customer = newCustomer || data.customers.find((c) => c.id === form.customerId && c.status === "Active");
    if (!customer) return error("Choose an active customer or add a walk-in customer.");
    const price19 = Number(data.settings.price19 ?? 350), price12 = Number(data.settings.price12 ?? 220);
    if (![price19, price12].every((n) => Number.isFinite(n) && n >= 0)) return error("Check the can prices in Settings before recording a pickup.");
    const date = handover.toISOString(), day = waterBusinessDay(handover);
    return moveDelivery({ fulfillment: "Pickup", customerId: customer.id, riderId: "", arrivedAt: arrival.toISOString(), handedOverAt: date, date,
      status: "Delivered", qty19, qty12, price19, price12, emptyReturn19, emptyReturn12, deliveryCharges: 0, additionalCharges: 0, notes: String(form.notes || "").trim() }, null, {
        customer: newCustomer,
        payment: received > 0 ? { id: nextSequenceId("PMT", data.payments, 4), customerId: customer.id, amount: received, date: day, method: form.method, receivedBy: "Admin", receivedByRiderId: "", notes: "Counter pickup", createdAt: now } : null,
        expense: cost > 0 ? { id: nextSequenceId("EXP", data.expenses, 4), title: "Customer pickup cost", category: "Other Expenses", paymentMethod: form.costMethod, amount: cost, date: day, description: "Direct cost recorded at handover", createdAt: now } : null,
      });
  };

  const voidPickup = (id, reason, paymentReturned) => {
    const current = data.deliveries.find((d) => d.id === id && d.fulfillment === 'Pickup');
    if (!current || current.status !== 'Delivered') return { ok: false, message: 'Only an active pickup can be voided.' };
    if (waterBusinessDay(current.date) !== waterBusinessDay()) return { ok: false, message: 'Only same-day pickups can be voided here. Keep the original record for a later adjustment.' };
    const why = String(reason || '').trim();
    if (!why) return { ok: false, message: 'Enter a reason for the void.' };
    const receipt = data.payments.find((p) => p.pickupId === id && p.amount > 0);
    const cost = data.expenses.find((e) => e.pickupId === id && e.amount > 0);
    if (receipt && !paymentReturned) return { ok: false, message: 'Confirm the received money was returned before recording a paid pickup void.' };
    const later = (r) => r.customerId === current.customerId && Date.parse(r.createdAt || r.date) > Date.parse(current.createdAt || current.date);
    if (data.deliveries.some((d) => d.id !== id && d.status === 'Delivered' && later(d)) || data.payments.some((p) => Number(p.amount) < 0 && later(p))) {
      return { ok: false, message: 'This account has newer deliveries or refunds. Review them before reversing this pickup.' };
    }
    const now = new Date().toISOString(), date = waterBusinessDay(now);
    return moveDelivery({ ...current, status: 'Cancelled', voidedAt: now, voidReason: why }, current, {
      voided: true,
      payment: receipt ? { ...receipt, id: nextSequenceId('PMT', data.payments, 4), amount: -moneyRounded(receipt.amount), date, kind: 'Pickup void refund', reversalOf: receipt.id, notes: why, createdAt: now } : null,
      expense: cost ? { ...cost, id: nextSequenceId('EXP', data.expenses, 4), title: 'Pickup cost reversal', amount: -moneyRounded(cost.amount), date, reversalOf: cost.id, description: why, createdAt: now } : null,
    });
  };

  const addDelivery = (payload) => moveDelivery(payload);
  const updateDelivery = (id, payload) => {
    const current = data.deliveries.find((d) => d.id === id);
    if (current?.status === 'Delivered') return { ok: false, message: 'Completed deliveries are locked. Their status cannot be changed.' };
    if (current?.fulfillment === "Pickup") return { ok: false, message: "Counter pickups cannot be changed from the delivery screen." };
    return current ? moveDelivery({ ...current, ...payload }, current) : { ok: false, message: 'Delivery not found.' };
  };
  const updateDeliveryStatus = (id, status) => updateDelivery(id, { status });
  const deleteDelivery = (id) => {
    const current = data.deliveries.find((d) => d.id === id);
    if (current?.status === 'Delivered') return { ok: false, message: 'Completed delivery history cannot be deleted.' };
    if (current?.fulfillment === "Pickup") return { ok: false, message: "Counter pickup history cannot be deleted from the delivery screen." };
    return current ? moveDelivery(null, current) : { ok: false, message: 'Delivery not found.' };
  };
  const getCustomerName = (id) => data.customers.find((c) => c.id === id)?.name || 'Unknown';

  // ---------- Payments ----------
  const addPayment = (payload) => {
    const history = Array.isArray(data.settings.paymentReferenceHistory) ? data.settings.paymentReferenceHistory : [];
    const requested = String(payload.reference ?? '');
    const isUsed = history.includes(requested) || data.payments.some((p) => String(p.reference ?? '') === requested);
    const reference = isPaymentReference(requested) && !isUsed ? requested : createPaymentReference(data.payments, history);
    if (!reference) return null;
    const payment = {
      ...payload,
      id: nextSequenceId('PMT', data.payments, 4),
      reference,
      amount: Number(payload.amount || 0),
      createdAt: new Date().toISOString(),
    };
    setData((prev) => ({ ...prev, payments: [payment, ...prev.payments], settings: { ...prev.settings, paymentReferenceHistory: [...history, reference] } }));
    pushNotification({ type: 'success', title: payment.kind === 'Refund' ? 'Refund recorded' : 'Payment recorded', message: `Payment ${payment.id} recorded for ${getCustomerName(payment.customerId)}.` });
    return payment;
  };
  const recordRefund = ({ customerId, amount, method, notes }) => {
    const customer = data.customers.find((c) => c.id === customerId);
    if (!customer) return { ok: false, message: 'Select a customer.' };
    if (!paymentMethods.includes(method)) return { ok: false, message: 'Choose the refund payment method.' };
    const error = refundAmountError(amount, getCustomerBalance(customer, data.deliveries, data.payments));
    if (error) return { ok: false, message: error };
    const payment = addPayment({ customerId, amount: -moneyRounded(amount), method, notes: String(notes || '').trim(), date: waterBusinessDay(), receivedBy: 'Admin', receivedByRiderId: '', kind: 'Refund' });
    return payment ? { ok: true, payment } : { ok: false, message: 'All four-digit references have been used.' };
  };
  const updatePayment = (id, payload) => {
    if (data.payments.some((p) => p.id === id && (p.pickupId || p.kind))) return;
    setSlice('payments', (prev) => prev.map((p) => (p.id === id ? { ...p, ...payload, id, reference: p.reference, amount: Number(payload.amount || 0) } : p)));
  };
  const deletePayment = (id) => {
    const p = data.payments.find((x) => x.id === id);
    if (p?.pickupId || p?.kind) return;
    setSlice('payments', (prev) => prev.filter((x) => x.id !== id));
    if (p) pushNotification({ type: 'warning', title: 'Payment deleted', message: `Payment ${p.id} was removed and balance will recalculate.` });
  };

  // ---------- Expenses ----------
  const addExpense = (payload) => {
    const expense = { ...payload, id: nextSequenceId('EXP', data.expenses, 4), amount: Number(payload.amount || 0), createdAt: new Date().toISOString() };
    setSlice('expenses', (prev) => [expense, ...prev]);
    return expense;
  };
  const updateExpense = (id, payload) => {
    if (data.expenses.some((e) => e.id === id && e.pickupId)) return;
    setSlice('expenses', (prev) => prev.map((e) => (e.id === id ? { ...e, ...payload, id, amount: Number(payload.amount || 0) } : e)));
  };
  const deleteExpense = (id) => {
    if (data.expenses.some((e) => e.id === id && e.pickupId)) return;
    setSlice('expenses', (prev) => prev.filter((e) => e.id !== id));
  };

  // ---------- Inventory manual adjustments ----------
  const adjustInventory = ({ size, field, delta, reason, reference, relatedName }) => {
    setSlice('inventory', (prev) => prev.map((item) => {
      if (item.size !== size) return item;
      const next = { ...item };
      next[field] = Math.max(0, Number(next[field] || 0) + Number(delta || 0));
      return next;
    }));
    addStockMovement({
      date: new Date().toISOString(),
      canSize: size,
      type: reason,
      quantity: Math.abs(Number(delta || 0)),
      reference: reference || '',
      relatedName: relatedName || 'Warehouse',
      notes: reason,
    });
  };

  const recordStockMovement = (payload) => {
    // apply to inventory based on type
    const { canSize, type, quantity } = payload;
    const qty = Number(quantity || 0);
    const item = data.inventory.find((row) => row.size === canSize);
    if (!item || !Number.isSafeInteger(qty) || qty <= 0) return { ok: false, message: 'Enter a valid whole can quantity.' };
    const availableField = {
      Damaged: payload.source === 'full' ? 'fullAvailable' : 'emptyAvailable',
      Missing: payload.source === 'full' ? 'fullAvailable' : 'emptyAvailable',
      Recovered: 'damaged',
      'Full Sent Out': 'fullAvailable',
      'Assigned To Rider': 'fullAvailable',
      'Returned From Rider': 'withRiders',
    }[type];
    if (availableField && qty > Number(item[availableField])) {
      return { ok: false, message: 'Not enough cans in the selected stock category.' };
    }
    setSlice('inventory', (prev) => prev.map((item) => {
      if (item.size !== canSize) return item;
      const next = { ...item };
      switch (type) {
        case 'Stock Added':
          next.totalFull += qty;
          next.fullAvailable += qty;
          break;
        case 'Empty Added':
          next.totalEmpty += qty;
          next.emptyAvailable += qty;
          break;
        case 'Damaged':
          // damaged from full or empty? assume from empty available by default, configurable via payload.source
          if (payload.source === 'full') {
            next.fullAvailable = Math.max(0, next.fullAvailable - qty);
          } else {
            next.emptyAvailable = Math.max(0, next.emptyAvailable - qty);
          }
          next.damaged += qty;
          break;
        case 'Missing':
          if (payload.source === 'full') {
            next.fullAvailable = Math.max(0, next.fullAvailable - qty);
          } else {
            next.emptyAvailable = Math.max(0, next.emptyAvailable - qty);
          }
          next.missing += qty;
          break;
        case 'Recovered':
          next.damaged = Math.max(0, next.damaged - qty);
          next.emptyAvailable += qty;
          break;
        case 'Full Sent Out':
          next.fullAvailable = Math.max(0, next.fullAvailable - qty);
          break;
        case 'Empty Returned':
          next.emptyAvailable += qty;
          break;
        case 'Assigned To Rider':
          next.fullAvailable = Math.max(0, next.fullAvailable - qty);
          next.withRiders += qty;
          break;
        case 'Returned From Rider':
          next.withRiders = Math.max(0, next.withRiders - qty);
          next.fullAvailable += qty;
          break;
        default:
          break;
      }
      return next;
    }));
    addStockMovement({ ...payload, quantity: qty, date: payload.date || new Date().toISOString() });
    return { ok: true };
  };


  const updateSettings = patch => setSlice('settings',prev=>({...prev,...patch}));
  const markAllNotificationsRead = () => setSlice('notifications',prev=>prev.map(n=>({...n,read:true})));
  return {addCustomer,updateCustomer,deleteCustomer,addRider,updateRider,deleteRider,addDelivery,updateDelivery,updateDeliveryStatus,deleteDelivery,recordPickup,voidPickup,addPayment,updatePayment,deletePayment,recordRefund,addExpense,updateExpense,deleteExpense,recordStockMovement,updateSettings,markAllNotificationsRead};
}
