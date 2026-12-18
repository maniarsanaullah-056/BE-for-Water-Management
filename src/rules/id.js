export const uid = (prefix = 'id') => {
  const rand = Math.random().toString(36).slice(2, 8);
  const time = Date.now().toString(36).slice(-6);
  return `${prefix}_${time}${rand}`;
};

export const nextSequenceId = (prefix, items, pad = 4) => {
  let max = 0;
  for (const item of items || []) {
    const raw = String(item.id || '');
    const match = raw.match(/(\d+)$/);
    if (match) max = Math.max(max, parseInt(match[1], 10));
  }
  return `${prefix}-${String(max + 1).padStart(pad, '0')}`;
};

export const isPaymentReference = (value) => /^\d{4}$/.test(String(value ?? ""));

export function createPaymentReference(payments = [], history = []) {
  const used = new Set([...payments.map((p) => String(p.reference ?? "")), ...(Array.isArray(history) ? history.map(String) : [])]);
  for (let offset = 0; offset < 10000; offset += 1) {
    const code = String((1000 + offset) % 10000).padStart(4, "0");
    if (!used.has(code)) return code;
  }
  return "";
}

