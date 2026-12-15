export const deliveryLabels = { pending: '未发货', shipped: '已发货', received: '已收货' };
export const paymentMethods = ['银行转账', '微信', '支付宝', '现金', '其他'];
export const maxFileSize = 10 * 1024 * 1024;
export const contractExtensions = '.pdf,.doc,.docx,.xls,.xlsx,.png,.jpg,.jpeg,.webp';
const orderPayments = {
  add: 'add-payment', void: 'void-payment', name: '回款', date: '到账日期', method: '收款方式', limit: '当前待收尾款',
};
const supplierPayments = {
  add: 'add-supplier-payment', void: 'void-supplier-payment', name: '付款', date: '付款日期', method: '付款方式', limit: '当前待付金额',
};
const purchaseCommands = new Set(['save-purchase', 'delete-purchase', 'add-supplier-payment', 'void-supplier-payment']);
const maxOrderFen = 100_000_000_000;
const formatter = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dayFormatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' });

export class LedgerError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export function todayChina(now = new Date()) {
  return dayFormatter.format(now);
}

export function shiftDay(day, days) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function money(fen) {
  return formatter.format(fen / 100);
}

export function searchKey(value) { return (value ?? '').normalize('NFKC').trim().toLowerCase(); }

export function parseYuan(input) {
  const value = String(input ?? '').trim().replaceAll('，', ',');
  if (!/^(?:\d{1,10}|\d{1,3}(?:,\d{3}){1,3})(?:\.\d{1,2})?$/.test(value)) return null;
  const [yuan, cents = ''] = value.replaceAll(',', '').split('.');
  const fen = Number(yuan) * 100 + Number(cents.padEnd(2, '0'));
  return fen > 0 && fen <= maxOrderFen ? fen : null;
}

export function uid() {
  return [...crypto.getRandomValues(new Uint8Array(16))].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

function requireValue(condition, message, status) {
  if (!condition) throw new LedgerError(message, status);
}

function identifier(value) {
  requireValue(typeof value === 'string' && /^[a-zA-Z0-9-]{8,64}$/.test(value), '记录标识无效。');
  return value;
}

function field(value, label, max, required = true) {
  const text = typeof value === 'string' ? value.trim() : '';
  requireValue(!required || text.length, `请填写${label}。`);
  requireValue(text.length <= max, `${label}最多可填写 ${max} 个字符。`);
  return text;
}

function dateField(value, label, required = true) {
  if (!required && !value) return '';
  requireValue(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && value >= '1900-01-01' && value <= '2199-12-31', `请选择有效的${label}。`);
  const parsed = new Date(`${value}T00:00:00Z`);
  requireValue(Number.isFinite(+parsed) && parsed.toISOString().slice(0, 10) === value, `请选择有效的${label}。`);
  return value;
}

function amountField(value, label) {
  requireValue(Number.isSafeInteger(value) && value > 0 && value <= maxOrderFen, `请填写有效的${label}，精确到分。`);
  return value;
}

export function contractMeta(file) {
  const name = field(file?.name, '合同文件名', 180);
  const extension = name.slice(name.lastIndexOf('.')).toLowerCase();
  requireValue(!/[\x00-\x1f\x7f/\\]/.test(name) && contractExtensions.split(',').includes(extension), '合同文件支持 PDF、Word、Excel 和常用图片。');
  requireValue(file.size > 0 && file.size <= maxFileSize, '合同文件大小须在 10 MB 以内。');
  return { name, size: file.size };
}

export function totals(record) {
  const paid = record.payments.reduce((sum, payment) => sum + (payment.voidedAt ? 0 : payment.amount), 0);
  const balance = record.total - paid;
  return { paid, balance, complete: record.delivery === 'received' && balance === 0 };
}

export function summarize(records) {
  const result = { total: 0, paid: 0, balance: 0, unpaid: 0 };
  for (const record of records) {
    const { paid, balance } = totals(record);
    result.total += record.total;
    result.paid += paid;
    result.balance += balance;
    result.unpaid += Number(balance > 0);
  }
  return result;
}

export function nextNumber(records, today, code = 'SW') {
  const prefix = `${code}-${today.slice(0, 4)}-`;
  let largest = 0;
  for (const { number } of records) {
    const suffix = number.slice(prefix.length);
    if (number.startsWith(prefix) && /^\d{1,6}$/.test(suffix)) largest = Math.max(largest, Number(suffix));
  }
  return `${prefix}${String(largest + 1).padStart(3, '0')}`;
}

export function applyChange(orders, command, { actor, file = null, now = new Date() }) {
  requireValue(command && typeof command === 'object' && !Array.isArray(command), '这次操作无法读取。');
  const id = identifier(command.orderId);
  const existing = orders.find(order => order.id === id);
  const today = todayChina(now);
  const timestamp = now.toISOString();

  if (command.type === 'save-order') {
    if (existing && command.version == null && existing.createdBy === actor) return { orders, fileChange: null };
    requireValue(existing ? command.version === existing.version : command.version == null, '这项业务已更新，请重新打开后编辑。', 409);
    const number = field(command.number, '业务编号', 40);
    requireValue(!orders.some(order => order.id !== id && order.number.toUpperCase() === number.toUpperCase()), '这个业务编号已存在，请使用另一个编号。', 409);
    const total = amountField(command.total, '合同总金额');
    requireValue(!existing || totals(existing).paid <= total, '合同总金额不能低于已登记的有效回款。', 409);
    requireValue(Object.hasOwn(deliveryLabels, command.delivery), '请选择交付状态。');
    const shippedOn = command.delivery === 'pending' ? '' : dateField(command.shippedOn, '实际发货日期', false);
    const receivedOn = command.delivery === 'received' ? dateField(command.receivedOn, '实际收货日期', false) : '';
    requireValue(shippedOn <= today && receivedOn <= today, '实际发货或收货日期不能晚于今天。');
    requireValue(!shippedOn || !receivedOn || receivedOn >= shippedOn, '实际收货日期不能早于实际发货日期。');
    const contract = file ? { ...file, id: identifier(command.fileId) } : command.removeContract === true ? null : existing?.contract ?? null;
    const order = {
      id, number, total, contract, shippedOn, receivedOn,
      customer: field(command.customer, '客户姓名或公司', 100),
      contact: field(command.contact, '联系方式', 120, false),
      product: field(command.product, '产品名称', 140),
      dueOn: dateField(command.dueOn, '交货截止日期'),
      delivery: command.delivery,
      note: field(command.note, '业务备注', 1500, false),
      payments: existing?.payments ?? [],
      version: (existing?.version ?? 0) + 1,
      createdAt: existing?.createdAt ?? timestamp,
      createdBy: existing?.createdBy ?? actor,
      updatedAt: timestamp,
    };
    const fileChange = file || (command.removeContract === true && existing?.contract) ? { orderId: id, contract } : null;
    return { orders: existing ? orders.map(item => item.id === id ? order : item) : [order, ...orders], fileChange };
  }

  requireValue(!file, '请在业务编辑中上传合同。');
  requireValue(existing, '没有找到这项业务。', 404);
  if (command.type === 'delete-order') {
    requireValue(existing.version === command.version, '这笔订单已更新，请重新打开核对后再删除。', 409);
    return { orders: orders.filter(order => order.id !== id), fileChange: { orderId: id, contract: null } };
  }
  const payments = changePayments(existing, command, { actor, today, timestamp }, orderPayments);
  return { orders: replacePayments(orders, existing, payments, timestamp), fileChange: null };
}

function changePayments(record, command, { actor, today, timestamp }, terms) {
  const paymentId = identifier(command.paymentId);
  const previous = record.payments.find(payment => payment.id === paymentId);

  if (command.type === terms.add) {
    const amount = amountField(command.amount, `${terms.name}金额`);
    const date = dateField(command.date, terms.date);
    requireValue(date <= today, `${terms.date}不能晚于今天。`);
    requireValue(paymentMethods.includes(command.method), `请选择${terms.method}。`);
    const note = field(command.note, `${terms.name}备注`, 500, false);
    if (previous) {
      requireValue(previous.amount === amount && previous.date === date && previous.method === command.method && previous.note === note,
        `这笔${terms.name}已经保存，请刷新后查看。`, 409);
      return record.payments;
    }
    requireValue(amount <= totals(record).balance, `${terms.name}金额不能超过${terms.limit}，请核对后再登记。`, 409);
    return [...record.payments, { id: paymentId, amount, date, method: command.method, note, createdAt: timestamp, createdBy: actor }];
  }

  if (command.type === terms.void) {
    requireValue(previous, `没有找到这笔${terms.name}。`, 404);
    if (previous.voidedAt) return record.payments;
    const voidReason = field(command.reason, '作废原因', 200);
    return record.payments.map(payment => payment.id === paymentId ? { ...payment, voidReason, voidedAt: timestamp, voidedBy: actor } : payment);
  }

  throw new LedgerError('无法识别这次操作。');
}

function replacePayments(records, existing, payments, timestamp) {
  if (payments === existing.payments) return records;
  return records.map(record => record.id === existing.id ? { ...record, payments, version: record.version + 1, updatedAt: timestamp } : record);
}

function purchaseFields(record, today) {
  const purchasedOn = dateField(record.purchasedOn, '采购日期');
  requireValue(purchasedOn <= today, '采购日期不能晚于今天。');
  return {
    supplier: field(record.supplier, '供应商名称', 100),
    material: field(record.material, '原材料名称', 140),
    purchasedOn,
    total: amountField(record.total, '采购金额'),
    note: field(record.note, '采购备注', 1500, false),
  };
}

function changePurchases(purchases, command, { actor, now = new Date() }) {
  const id = identifier(command.purchaseId);
  const existing = purchases.find(purchase => purchase.id === id);
  const today = todayChina(now);
  const timestamp = now.toISOString();

  if (command.type === 'save-purchase') {
    if (existing && command.version == null && existing.createdBy === actor) return purchases;
    requireValue(existing ? command.version === existing.version : command.version == null, '这笔采购已更新，请重新打开后编辑。', 409);
    const fields = purchaseFields(command, today);
    requireValue(!existing || totals(existing).paid <= fields.total, '采购金额不能低于已登记的有效付款。', 409);
    const purchase = {
      ...fields,
      id,
      number: existing?.number ?? nextNumber(purchases, today, 'CG'),
      payments: existing?.payments ?? [],
      version: (existing?.version ?? 0) + 1,
      createdAt: existing?.createdAt ?? timestamp,
      createdBy: existing?.createdBy ?? actor,
      updatedAt: timestamp,
    };
    return existing ? purchases.map(item => item.id === id ? purchase : item) : [purchase, ...purchases];
  }

  requireValue(existing, '没有找到这笔采购。', 404);
  if (command.type === 'delete-purchase') {
    requireValue(existing.version === command.version, '这笔采购已更新，请重新打开核对后再删除。', 409);
    return purchases.filter(purchase => purchase.id !== id);
  }
  const payments = changePayments(existing, command, { actor, today, timestamp }, supplierPayments);
  return replacePayments(purchases, existing, payments, timestamp);
}

export function applyLedgerChange({ orders, purchases }, command, context) {
  if (purchaseCommands.has(command?.type)) {
    requireValue(!context.file, '请在客户业务编辑中上传合同。');
    return { orders, purchases: changePurchases(purchases, command, context), fileChange: null };
  }

  return { ...applyChange(orders, command, context), purchases };
}

export function supplierBalances(purchases) {
  const balances = new Map();
  for (const purchase of purchases) {
    const { balance } = totals(purchase);
    if (balance <= 0) continue;
    const key = searchKey(purchase.supplier);
    const supplier = balances.get(key);
    if (supplier) supplier.balance += balance;
    else balances.set(key, { name: purchase.supplier, balance });
  }
  return [...balances.values()].sort((a, b) => b.balance - a.balance || a.name.localeCompare(b.name, 'zh-CN'));
}

function timestamp(value) {
  requireValue(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) && Number.isFinite(Date.parse(value)), '备份里有无效的登记时间。');
  return value;
}

function restorePayments(items, terms) {
  const ids = new Set();
  return items.map(item => {
    requireValue(item && paymentMethods.includes(item.method), `备份里有无效的${terms.name}记录。`);
    const id = identifier(item.id);
    requireValue(!ids.has(id), `备份里有重复的${terms.name}。`);
    ids.add(id);
    const payment = {
      id, amount: amountField(item.amount, `${terms.name}金额`), date: dateField(item.date, terms.date), method: item.method,
      note: field(item.note, `${terms.name}备注`, 500, false), createdAt: timestamp(item.createdAt), createdBy: field(item.createdBy, '登记人', 100),
    };
    if (item.voidedAt) {
      payment.voidedAt = timestamp(item.voidedAt);
      payment.voidReason = field(item.voidReason, '作废原因', 200);
      payment.voidedBy = field(item.voidedBy, '作废人', 100);
    }
    return payment;
  });
}

export function restoreOrders(source) {
  requireValue(Array.isArray(source), '备份里没有有效的业务列表。');
  const ids = new Set();
  const numbers = new Set();
  return source.map(record => {
    requireValue(record && Array.isArray(record.payments) && Number.isSafeInteger(record.version) && record.version >= 1, '备份里有无效的业务记录。');
    const id = identifier(record.id);
    const actor = field(record.createdBy, '登记人', 100);
    const meta = record.contract == null ? null : contractMeta(record.contract);
    const { orders: [order] } = applyChange([], { ...record, type: 'save-order', version: undefined, orderId: id, fileId: record.contract?.id }, { actor, file: meta });
    const number = order.number.toUpperCase();
    requireValue(!ids.has(id) && !numbers.has(number), '备份里有重复的业务。');
    ids.add(id);
    numbers.add(number);
    order.payments = restorePayments(record.payments, orderPayments);
    requireValue(totals(order).balance >= 0, '备份里的累计回款超出合同金额。');
    return { ...order, version: record.version, createdAt: timestamp(record.createdAt), updatedAt: timestamp(record.updatedAt) };
  });
}

export function restorePurchases(source) {
  requireValue(Array.isArray(source), '备份里没有有效的采购列表。');
  const ids = new Set();
  const numbers = new Set();
  const today = todayChina();
  return source.map(record => {
    requireValue(record && Array.isArray(record.payments) && Number.isSafeInteger(record.version) && record.version >= 1, '备份里有无效的采购记录。');
    const id = identifier(record.id);
    const number = field(record.number, '采购编号', 40);
    const normalizedNumber = number.toUpperCase();
    requireValue(!ids.has(id) && !numbers.has(normalizedNumber), '备份里有重复的采购。');
    ids.add(id);
    numbers.add(normalizedNumber);
    const purchase = {
      ...purchaseFields(record, today),
      id,
      number,
      payments: restorePayments(record.payments, supplierPayments),
      version: record.version,
      createdAt: timestamp(record.createdAt),
      createdBy: field(record.createdBy, '登记人', 100),
      updatedAt: timestamp(record.updatedAt),
    };
    requireValue(totals(purchase).balance >= 0, '备份里的累计付款超出采购金额。');
    return purchase;
  });
}

export function demoOrders(today = todayChina()) {
  const examples = [
    ['华辰金属制品', '304 不锈钢丝网', 98000, 2, 'pending', [[30000, -3, 12], [18000, -1, 21]]],
    ['远拓建设工程', '道路护栏网', 76000, -3, 'shipped', [[30000, -2, 9], [20000, 0, 3]]],
    ['瑞丰建材', '镀锌电焊网', 64500, -4, 'received', [[24000, -4, 12], [16500, -2, 27], [24000, 0, 4]]],
    ['恒安环保', '不锈钢过滤网', 58000, -12, 'received', [[20000, -5, 20], [18000, -1, 8], [10000, 0, 2]]],
    ['嘉禾仓储', '仓库隔离护栏', 52000, 6, 'pending', [[20000, -3, 24]]],
    ['东越装饰工程', '金属冲孔网', 48000, -20, 'received', [[18000, -1, 17], [30000, 0, 1]]],
    ['海川工程', '镀锌勾花网', 38500, -27, 'received', [[10000, -4, 6], [10000, -2, 16]]],
    ['联盛园林', '园林围栏网', 28000, -34, 'received', [[16000, -3, 5], [12000, -1, 28]]],
  ];
  const paymentDay = (offset, day) => {
    const month = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
    month.setUTCMonth(month.getUTCMonth() + offset);
    return shiftDay(month.toISOString().slice(0, 10), (offset === 0 ? Math.min(Number(today.slice(8)), day) : day) - 1);
  };
  return examples.map(([customer, product, yuan, due, delivery, entries], index) => {
    const suffix = String(8 - index).padStart(3, '0');
    const createdAt = `${shiftDay(today, -index - 35)}T02:00:00.000Z`;
    return {
      id: `demo-order-${suffix}`, number: `SW-${today.slice(0, 4)}-${suffix}`, customer, product,
      contact: '示例联系人', total: yuan * 100, dueOn: shiftDay(today, due), delivery,
      shippedOn: delivery === 'pending' ? '' : shiftDay(today, due - 3),
      receivedOn: delivery === 'received' ? shiftDay(today, due - 1) : '',
      note: '', contract: null, version: 1, createdAt, updatedAt: createdAt, createdBy: '演示用户',
      payments: entries.map(([amount, offset, day], paymentIndex) => {
        const date = paymentDay(offset, day);
        return { id: `demo-payment-${suffix}-${paymentIndex}`, amount: amount * 100, date,
          method: paymentIndex % 2 ? '银行转账' : index % 3 === 0 ? '银行转账' : '微信',
          note: paymentIndex === 0 ? '首笔款' : '', createdAt: `${date}T03:00:00.000Z`, createdBy: '演示用户' };
      }),
    };
  });
}

export function demoPurchases(today = todayChina()) {
  const examples = [
    ['嘉禾线材', '304 不锈钢丝', 36000, -5, [[12000, -5], [8000, -2]]],
    ['宏达金属材料', '冷拔低碳钢丝', 18000, -12, [[8000, -12]]],
    ['嘉禾线材', '镀锌铁丝', 9600, -18, [[4000, -15]]],
    ['鑫源建材', '钢板', 7200, -25, [[7200, -20]]],
  ];
  return examples.map(([supplier, material, yuan, day, entries], index) => {
    const suffix = String(examples.length - index).padStart(3, '0');
    const purchasedOn = shiftDay(today, day);
    const createdAt = `${purchasedOn}T02:00:00.000Z`;
    return {
      id: `demo-purchase-${suffix}`, number: `CG-${today.slice(0, 4)}-${suffix}`,
      supplier, material, purchasedOn, total: yuan * 100, note: '', version: 1, createdAt, updatedAt: createdAt, createdBy: '演示用户',
      payments: entries.map(([amount, offset], paymentIndex) => {
        const date = shiftDay(today, offset);
        return { id: `demo-supplier-payment-${suffix}-${paymentIndex}`, amount: amount * 100, date,
          method: '银行转账', note: '', createdAt: `${date}T03:00:00.000Z`, createdBy: '演示用户' };
      }),
    };
  });
}
