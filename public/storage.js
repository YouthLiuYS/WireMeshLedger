import { applyLedgerChange, contractMeta, demoOrders, demoPurchases, LedgerError, restoreOrders, restorePurchases, todayChina } from './domain.js';

function result(request) {
  return new Promise((resolve, reject) => {
    request.addEventListener('success', () => resolve(request.result), { once: true });
    request.addEventListener('error', () => reject(request.error), { once: true });
  });
}

function finished(transaction) {
  return new Promise((resolve, reject) => {
    transaction.addEventListener('complete', resolve, { once: true });
    transaction.addEventListener('abort', () => reject(transaction.error ?? new Error('本机保存中断。')), { once: true });
  });
}

async function base64(blob) {
  const reader = new FileReader();
  return new Promise((resolve, reject) => {
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function readBackup(file) {
  let backup;
  try { backup = JSON.parse(await file.text()); }
  catch { throw new LedgerError('无法读取备份文件。'); }
  if (backup?.format !== 'wiremesh-ledger' || ![1, 2].includes(backup.version) || !Array.isArray(backup.contracts)) {
    throw new LedgerError('请选择丝网账本导出的备份文件。');
  }
  const orders = restoreOrders(backup.orders);
  const purchases = backup.version === 2 ? restorePurchases(backup.purchases) : [];
  const packed = new Map(backup.contracts.map(contract => [contract?.id, contract?.data]));
  const contracts = new Map();
  for (const order of orders) {
    if (!order.contract) continue;
    const data = packed.get(order.contract.id);
    try {
      if (typeof data !== 'string' || data.length !== Math.ceil(order.contract.size / 3) * 4) throw new Error();
      const bytes = Uint8Array.from(atob(data), character => character.charCodeAt(0));
      if (bytes.length !== order.contract.size) throw new Error();
      contracts.set(order.id, { id: order.contract.id, blob: new Blob([bytes]) });
    } catch { throw new LedgerError(`业务 ${order.number} 的合同文件无法恢复。`); }
  }
  return { orders, purchases, contracts };
}

function createBrowserStore(demo) {
  let connection;
  const actor = demo ? '演示用户' : '记账人';
  const initialOrders = () => demo ? demoOrders() : [];
  const initialPurchases = () => demo ? demoPurchases() : [];

  function open() {
    if (!connection) {
      const request = indexedDB.open(demo ? 'wiremesh-ledger-demo' : 'wiremesh-ledger-local', 1);
      request.addEventListener('upgradeneeded', () => {
        request.result.createObjectStore('ledger');
        request.result.createObjectStore('contracts');
      });
      connection = result(request).catch(error => { connection = null; throw error; });
    }
    return connection;
  }

  return {
    async load() {
      const database = await open();
      const transaction = database.transaction('ledger', 'readwrite');
      const done = finished(transaction);
      const store = transaction.objectStore('ledger');
      let [orders, purchases] = await Promise.all([result(store.get('orders')), result(store.get('purchases'))]);
      if (!orders) {
        orders = initialOrders();
        store.put(orders, 'orders');
      }
      if (!purchases) {
        purchases = initialPurchases();
        store.put(purchases, 'purchases');
      }
      await done;
      return { orders, purchases };
    },

    async submit(command, file) {
      const meta = file ? contractMeta(file) : null;
      const database = await open();
      const transaction = database.transaction(['ledger', 'contracts'], 'readwrite');
      const done = finished(transaction);
      try {
        const store = transaction.objectStore('ledger');
        const [existingOrders, existingPurchases] = await Promise.all([result(store.get('orders')), result(store.get('purchases'))]);
        const current = { orders: existingOrders ?? initialOrders(), purchases: existingPurchases ?? initialPurchases() };
        const { orders, purchases, fileChange } = applyLedgerChange(current, command, { actor, file: meta });
        if (orders !== existingOrders) store.put(orders, 'orders');
        if (purchases !== existingPurchases) store.put(purchases, 'purchases');
        if (fileChange) {
          const contracts = transaction.objectStore('contracts');
          if (fileChange.contract) contracts.put({ id: fileChange.contract.id, blob: file }, fileChange.orderId);
          else contracts.delete(fileChange.orderId);
        }
        await done;
        return { orders, purchases };
      } catch (error) {
        try { transaction.abort(); } catch { /* The browser has already closed the transaction. */ }
        await done.catch(() => {});
        throw error;
      }
    },

    async download(order) {
      const database = await open();
      const record = await result(database.transaction('contracts').objectStore('contracts').get(order.id));
      if (record?.id !== order.contract.id) throw new LedgerError('该合同已更新，请刷新后再下载。', 404);
      downloadBlob(record.blob, order.contract.name);
    },

    async backup() {
      const database = await open();
      const transaction = database.transaction(['ledger', 'contracts']);
      const done = finished(transaction);
      const ledger = transaction.objectStore('ledger');
      const [orders, purchases, files] = await Promise.all([
        result(ledger.get('orders')), result(ledger.get('purchases')), result(transaction.objectStore('contracts').getAll()), done,
      ]);
      const byId = new Map(files.map(file => [file.id, file.blob]));
      const contracts = [];
      for (const order of orders ?? []) {
        if (!order.contract) continue;
        const blob = byId.get(order.contract.id);
        if (blob?.size !== order.contract.size) throw new LedgerError(`业务 ${order.number} 的合同文件无法备份。`);
        contracts.push({ id: order.contract.id, data: await base64(blob) });
      }
      const content = JSON.stringify({ format: 'wiremesh-ledger', version: 2, orders: orders ?? [], purchases: purchases ?? [], contracts });
      downloadBlob(new Blob([content], { type: 'application/json' }), `丝网账本备份-${todayChina()}.json`);
    },

    async restore(file) {
      const backup = await readBackup(file);
      const database = await open();
      const transaction = database.transaction(['ledger', 'contracts'], 'readwrite');
      const done = finished(transaction);
      try {
        const ledger = transaction.objectStore('ledger');
        const [orders, purchases] = await Promise.all([result(ledger.get('orders')), result(ledger.get('purchases'))]);
        if (orders?.length || purchases?.length) throw new LedgerError('请在空账本中导入备份，现有记录会保留。', 409);
        ledger.put(backup.orders, 'orders');
        ledger.put(backup.purchases, 'purchases');
        const contracts = transaction.objectStore('contracts');
        for (const [id, record] of backup.contracts) contracts.put(record, id);
        await done;
        return { orders: backup.orders, purchases: backup.purchases };
      } catch (error) {
        try { transaction.abort(); } catch { /* The transaction may already be closed. */ }
        await done.catch(() => {});
        throw error;
      }
    },
  };
}

function createPreviewStore() {
  let state = { orders: demoOrders(), purchases: demoPurchases() };
  const contracts = new Map();
  return {
    async load() { return state; },
    async submit(command, file) {
      const { orders, purchases, fileChange } = applyLedgerChange(state, command, { actor: '演示用户', file: file ? contractMeta(file) : null });
      state = { orders, purchases };
      if (fileChange?.contract) contracts.set(fileChange.orderId, file);
      else if (fileChange) contracts.delete(fileChange.orderId);
      return state;
    },
    async download(order) { downloadBlob(contracts.get(order.id), order.contract.name); },
  };
}

async function api(path, options = {}) {
  let response;
  try {
    response = await fetch(`/api/${path}`, { ...options, cache: 'no-store' });
  } catch {
    throw new LedgerError('暂时无法连接账本，请检查网络后重试。', 503);
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new LedgerError(body?.error ?? '账本暂时不可用，请稍后重试。', response.status);
  }
  return response;
}

function createPrivateStore() {
  const json = value => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) });
  return {
    async load() { return (await api('state')).json(); },
    async login(values) { return (await api('login', json(values))).json(); },
    async logout() { await api('logout', json({})); },
    async submit(command, file) {
      if (!file) return (await api('changes', json(command))).json();
      contractMeta(file);
      const body = new FormData();
      body.set('command', JSON.stringify(command));
      body.set('contract', file);
      return (await api('changes', { method: 'POST', body })).json();
    },
    async download(order) {
      const response = await api(`contracts/${encodeURIComponent(order.id)}/${encodeURIComponent(order.contract.id)}`);
      downloadBlob(await response.blob(), order.contract.name);
    },
  };
}

function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function createStore(mode) {
  if (mode === 'private') return createPrivateStore();
  return mode === 'preview' ? createPreviewStore() : createBrowserStore(mode === 'demo');
}
