import { contractExtensions, deliveryLabels, money, nextNumber, parseYuan, searchKey, summarize, supplierBalances, todayChina, totals, uid } from './domain.js';
import { createStore } from './storage.js';
import { icon } from './icons.js';

const mode = document.documentElement.dataset.mode;
const desktop = document.documentElement.dataset.desktop === 'true';
const desktopUpdates = desktop ? window.ledgerUpdates : null;
const standaloneDemo = document.documentElement.dataset.preview === 'offline';
const store = createStore(standaloneDemo ? 'preview' : mode);
const app = document.getElementById('app');
const dialog = document.getElementById('dialog');
const announcement = document.getElementById('announcement');
const pageSize = 24;
const views = {
  orders: {
    label: '客户订单', name: '业务', title: '业务台账', search: '搜索客户、编号或产品',
    filters: [['all', '全部'], ['delivery', '待交付'], ['unpaid', '待收款'], ['complete', '已完成']],
    displayLabels: { records: '按业务', groups: '按客户' }, groupField: 'customer',
    groupLabel: '客户', recordLabel: '订单', balanceLabel: '待收尾款', settledLabel: '尾款已结清',
    filter: 'all', query: '', display: 'records', limit: pageSize,
  },
  purchases: {
    label: '原材料采购', name: '采购', title: '采购台账', search: '搜索供应商、原料或编号',
    filters: [['all', '全部'], ['unpaid', '待付款'], ['complete', '已结清']],
    displayLabels: { records: '按采购', groups: '按供应商' }, groupField: 'supplier',
    groupLabel: '供应商', recordLabel: '采购', balanceLabel: '待付货款', settledLabel: '货款已结清',
    filter: 'all', query: '', display: 'records', limit: pageSize,
  },
};
let ledger = { orders: [], purchases: [] };
let activeView = 'orders';
let selectedGroup;
let opened = false;
let busy = false;
let refreshing = false;
let revision = 0;
let modal;
let opener;
let noticeTimer;

function text(value) {
  const escapes = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(value ?? '').replace(/[&<>"']/g, character => escapes[character]);
}

function dateText(date, full = true) {
  const [year, month, day] = date.split('-');
  return `${full || year !== todayChina().slice(0, 4) ? `${year}年` : ''}${Number(month)}月${Number(day)}日`;
}

function currency(value) { return `<span class="number">¥${money(value).replaceAll(',', ',<wbr>')}</span>`; }

function brand() {
  return `<div class="brand"><span class="brand-mark">${icon('mark', 38)}</span><span>丝网账本</span>
    ${mode === 'demo' ? '<span class="demo-tag">演示</span>' : ''}</div>`;
}

function button(action, label, options = {}) {
  const { style = 'secondary', symbol, id } = options;
  return `<button class="button ${style}" type="button" data-action="${action}" ${id ? `data-id="${id}"` : ''}>${symbol ? icon(symbol) : ''}<span>${label}</span></button>`;
}

function newButton() { return button('new', `新建${views[activeView].name}`, { style: 'primary', symbol: 'plus' }); }

function renderShell() {
  opened = true;
  const view = views[activeView];
  app.innerHTML = `<header class="topbar"><div class="topbar-inner">
    ${brand()}<div class="topbar-actions">
      ${mode === 'local' ? button('backup', '备份', { symbol: 'download' }) : ''}
      ${mode === 'private' ? button('logout', '退出', { symbol: 'logout' }) : ''}
      ${newButton()}
    </div>
  </div></header>
  <div id="sync-status" class="sync-status" role="status" hidden></div>
  <main class="content" id="main" tabindex="-1">
    <nav class="ledger-nav" aria-label="账本栏目">
      ${Object.entries(views).map(([id, item]) => `<button class="ledger-tab" type="button" data-action="switch-ledger"
        data-view="${id}" aria-pressed="${id === activeView}">${icon(id, 21)}${item.label}</button>`).join('')}
    </nav>
    <div class="page-title"><h1>${view.title}</h1><span class="ledger-label">${mode === 'local' ? '保存在此设备' : '人民币 · CNY'}</span></div>
    <section class="summary" id="summary" aria-label="账款汇总"></section>
    ${activeView === 'purchases' ? `<details id="supplier-balances" class="supplier-balances" open hidden>
      <summary>各供应商欠款 <span id="supplier-count"></span></summary>
      <ul class="supplier-list" id="supplier-list"></ul>
    </details>` : ''}
    <section class="orders" aria-label="${view.name}列表">
      <div class="toolbar">
        <div class="filters ${activeView === 'purchases' ? 'filters-purchases' : ''}" id="filters" aria-label="筛选${view.name}"></div>
        <div class="filters order-display" role="group" aria-label="${view.recordLabel}显示方式">
          ${Object.entries(view.displayLabels).map(([id, label]) => `<button class="filter" type="button" data-action="display-records"
            data-display="${id}" aria-pressed="${id === view.display}">${label}</button>`).join('')}
        </div>
        <label class="search">${icon('search', 20)}<span class="sr-only">${view.search}</span>
          <input id="query" type="search" value="${text(view.query)}" placeholder="${view.search}" autocomplete="off"></label>
      </div>
      <div id="orders"></div>
    </section>
  </main>`;
  renderLedger();
}

function renderLedger() {
  const purchasing = activeView === 'purchases';
  const summary = summarize(ledger[activeView]);
  document.getElementById('summary').innerHTML = `
    <div class="hero ${purchasing ? 'hero-payables' : ''}">
      <div class="hero-label"><span class="hero-icon">${icon(purchasing ? 'pay' : 'receive', 22)}</span>${purchasing ? '还欠供应商' : '待收尾款'}</div>
      <div class="hero-total">${currency(summary.balance)}</div>
      <span class="hero-caption">${summary.unpaid} 笔${views[activeView].name}未结清</span>
    </div>
    <div class="summary-side">
      <div class="summary-stat"><span>${purchasing ? '采购总额' : '合同总额'}</span><strong>${currency(summary.total)}</strong></div>
      <div class="summary-stat"><span>${purchasing ? '累计付款' : '累计回款'}</span><strong>${currency(summary.paid)}</strong></div>
      ${purchasing ? '' : `<button type="button" class="payables-link" data-action="switch-ledger" data-view="purchases">
        <span>还欠供应商</span><strong>${currency(summarize(ledger.purchases).balance)}</strong>${icon('chevron', 18)}</button>`}
    </div>`;
  if (purchasing) {
    const balances = supplierBalances(ledger.purchases);
    document.getElementById('supplier-balances').hidden = !balances.length;
    document.getElementById('supplier-count').textContent = `${balances.length} 家`;
    document.getElementById('supplier-list').innerHTML = balances.map(supplier => `<li>
      <span>${text(supplier.name)}</span><strong>${currency(supplier.balance)}</strong></li>`).join('');
  }
  const view = views[activeView];
  document.getElementById('filters').innerHTML = view.filters.map(([id, label]) => `<button class="filter" type="button"
    data-action="filter" data-filter="${id}" aria-pressed="${id === view.filter}">${label}</button>`).join('');
  renderRecords();
}

function badge(label, tone) { return `<span class="badge ${tone}"><i aria-hidden="true"></i>${label}</span>`; }

function shippingBadge(order) {
  return badge(deliveryLabels[order.delivery], { pending: 'sand', shipped: 'blue', received: 'green' }[order.delivery]);
}

function orderCard(order, withinCustomer = false) {
  const { balance, complete } = totals(order);
  const overdue = order.delivery !== 'received' && order.dueOn < todayChina();
  const due = order.delivery === 'received' ? '' : `<span class="due ${overdue ? 'overdue' : ''}">
    ${dateText(order.dueOn, false)}${overdue ? ' · 已逾期' : '截止'}</span>`;
  return `<button type="button" class="order-card" data-action="detail" data-id="${order.id}">
    <span class="order-top"><span class="identity"><strong>${text(withinCustomer ? order.product : order.customer)}</strong>
      <small>${withinCustomer ? '' : `<span>${text(order.product)}</span> `}<span class="order-number">${text(order.number)}</span></small></span>${icon('chevron', 20)}</span>
    <span class="order-bottom"><span class="delivery">${shippingBadge(order)}${due}</span>
      <span class="balance ${balance ? 'unpaid' : 'settled'}">
        ${balance ? `<small>待收尾款</small><strong>${currency(balance)}</strong>` : `<strong>${complete ? '已结清 · 已完成' : '已结清'}</strong>`}
      </span>
    </span>
  </button>`;
}

function orderStage(order) {
  if (order.delivery !== 'received') return 'delivery';
  return totals(order).complete ? 'complete' : 'unpaid';
}

function groupRecords(records, field) {
  const groups = new Map();
  for (const record of records) {
    const name = record[field];
    const key = searchKey(name);
    let group = groups.get(key);
    if (!group) {
      group = { key, name, count: 0, balance: 0 };
      groups.set(key, group);
    }
    group.count += 1;
    group.balance += totals(record).balance;
  }
  return [...groups.values()];
}

function groupCard(group, view) {
  return `<button type="button" class="order-card group-card" data-action="group-records" data-group="${text(group.key)}">
    <span class="order-top"><span class="identity"><strong>${text(group.name)}</strong></span>${icon('chevron', 20)}</span>
    <span class="order-bottom">
      <span class="muted">${group.count} 笔${view.recordLabel}</span>
      <span class="balance ${group.balance ? 'unpaid' : 'settled'}">
        ${group.balance ? `<small>${view.balanceLabel}</small><strong>${currency(group.balance)}</strong>` : `<strong>${view.settledLabel}</strong>`}
      </span>
    </span>
  </button>`;
}

function purchaseCard(purchase, withinSupplier = false) {
  const { balance } = totals(purchase);
  return `<button type="button" class="order-card" data-action="detail" data-id="${purchase.id}">
    <span class="order-top"><span class="identity"><strong>${text(withinSupplier ? purchase.material : purchase.supplier)}</strong>
      <small>${withinSupplier ? '' : `<span>${text(purchase.material)}</span> `}<span class="order-number">${text(purchase.number)}</span></small></span>${icon('chevron', 20)}</span>
    <span class="order-bottom"><span class="purchase-card-meta">
      <small class="due">${dateText(purchase.purchasedOn, false)}采购</small><small>采购金额 ${currency(purchase.total)}</small></span>
      <span class="balance ${balance ? 'unpaid' : 'settled'}">
        ${balance ? `<small>待付货款</small><strong>${currency(balance)}</strong>` : `<strong>${badge('已结清', 'green')}</strong>`}
      </span></span>
  </button>`;
}

function matchingRecords(records, view, purchasing = false) {
  const needle = searchKey(view.query);
  return records.filter(record => {
    if (view.filter !== 'all') {
      const stage = purchasing ? (totals(record).balance > 0 ? 'unpaid' : 'complete') : orderStage(record);
      if (stage !== view.filter) return false;
    }
    if (!needle) return true;
    const searchable = purchasing ? [record.supplier, record.material, record.number] : [record.customer, record.number, record.product, record.contact];
    return searchable.some(value => searchKey(value).includes(needle));
  }).sort((left, right) => (purchasing ? right.purchasedOn.localeCompare(left.purchasedOn) : 0)
    || right.createdAt.localeCompare(left.createdAt) || right.number.localeCompare(left.number, 'zh-CN'));
}

function renderRecords() {
  const view = views[activeView];
  const purchasing = activeView === 'purchases';
  const grouped = view.display === 'groups';
  const records = ledger[activeView];
  const matches = matchingRecords(records, view, purchasing);
  const results = grouped ? groupRecords(matches, view.groupField) : matches;
  const target = document.getElementById('orders');
  if (results.length) {
    const renderCard = grouped ? group => groupCard(group, view) : purchasing ? purchaseCard : orderCard;
    const unit = grouped ? (purchasing ? '家供应商' : '个客户') : '笔';
    target.innerHTML = `<div class="order-list">${results.slice(0, view.limit).map(record => renderCard(record)).join('')}</div>
      ${results.length > view.limit ? `<div class="more">${button('more', '显示更多')}
      <span>已显示 ${view.limit} / ${results.length} ${unit}</span></div>` : ''}`;
    return;
  }
  target.innerHTML = `<div class="empty"><span class="empty-icon">${icon(records.length ? 'search' : activeView, 27)}</span>
    <h2>${records.length ? '没有符合条件的' : '还没有'}${grouped ? view.label : view.name}</h2>
    ${records.length ? button('clear', '清除筛选') : newButton()}</div>`;
}

function notice(message, error = false) {
  clearTimeout(noticeTimer);
  announcement.hidden = true;
  const target = dialog.open ? dialog.querySelector('.dialog-notice') : announcement;
  target.classList.toggle('notice-error', error);
  target.innerHTML = `${icon(error ? 'alert' : 'checkCircle', 17)}<span>${text(message)}</span>`;
  target.hidden = false;
  noticeTimer = setTimeout(() => { target.hidden = true; }, 4200);
}

function showDialog(state, title, subtitle, content) {
  if (!dialog.open) opener = document.activeElement;
  modal = state;
  dialog.className = `dialog dialog-${state.kind}`;
  dialog.innerHTML = `<header class="dialog-header"><div><h2 id="dialog-title">${title}</h2>
    ${subtitle ? `<p>${subtitle}</p>` : ''}</div>
    <button type="button" class="icon-button" data-action="close" aria-label="关闭">${icon('close', 24)}</button></header>
    <div class="dialog-notice" role="status" hidden></div>${content}`;
  if (!dialog.open) dialog.showModal();
  (dialog.querySelector('[data-autofocus]') ?? dialog.querySelector('.icon-button')).focus({ preventScroll: true });
}

function showGroupRecords(focusRecordId) {
  const view = views[activeView];
  const purchasing = activeView === 'purchases';
  const records = ledger[activeView].filter(record => searchKey(record[view.groupField]) === selectedGroup.key);
  const matching = matchingRecords(records, view, purchasing);
  const showAll = selectedGroup.showAll;
  const visible = showAll ? matchingRecords(records, { filter: 'all', query: '' }, purchasing) : matching;
  const scoped = matching.length < records.length;
  const title = (visible[0] ?? records[0])?.[view.groupField] ?? `${view.groupLabel}${view.recordLabel}`;
  const count = scoped && !showAll ? `当前显示 ${visible.length} / ${records.length}` : `共 ${records.length}`;
  const renderCard = purchasing ? purchaseCard : orderCard;
  showDialog({ kind: 'group' }, text(title), `${count} 笔${view.recordLabel}`, `
    <div class="dialog-body">
      ${scoped ? `<div class="group-scope">${button('group-scope', showAll ? '查看筛选结果' : `查看全部${view.recordLabel}`)}</div>` : ''}
      ${visible.length ? `<div class="group-record-list">${visible.map(record => renderCard(record, true)).join('')}</div>`
        : `<p class="muted">${records.length ? '当前筛选下没有' : '暂时没有'}${view.recordLabel}。</p>`}
    </div>`);
  if (focusRecordId) dialog.querySelector(`.order-card[data-id="${focusRecordId}"]`)?.focus();
}

function closeDialog(force) {
  if (busy && !force) return;
  if (!dialog.open) return;
  dialog.close();
  modal = null;
  dialog.replaceChildren();
  const refreshedCard = selectedGroup && [...app.querySelectorAll('.group-card')]
    .find(card => card.dataset.group === selectedGroup.key);
  const returnTo = opener?.isConnected && opener !== document.body ? opener : refreshedCard ?? document.getElementById('main');
  returnTo?.focus({ preventScroll: true });
  opener = null;
  selectedGroup = undefined;
}

function findRecord(id) { return ledger[activeView].find(record => record.id === id); }

function orderField(label, value) {
  return `<div><dt>${label}</dt><dd>${value}</dd></div>`;
}

function paymentHistory(record, label) {
  const payments = [...record.payments].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  return `<section class="detail-section"><h3>${label}记录</h3>
    ${payments.length ? `<ul class="receipts">${payments.map(payment => `<li>
      <div><strong>${dateText(payment.date)}${payment.method === '其他' ? '' : ` · ${text(payment.method)}`}</strong>
        ${payment.note ? `<small>${text(payment.note)}</small>` : ''}
        ${payment.voidedAt ? `<small>已作废 · ${text(payment.voidReason)}</small>` : ''}</div>
      <div class="receipt-amount"><strong class="${payment.voidedAt ? 'voided' : 'settled'}">${currency(payment.amount)}</strong>
        ${payment.voidedAt ? '' : `<button type="button" class="text-button muted" data-action="void" data-id="${record.id}"
          data-payment="${payment.id}" aria-label="作废 ${dateText(payment.date)}的 ${money(payment.amount)} 元${label}">作废</button>`}</div>
    </li>`).join('')}</ul>` : `<p class="muted">尚未登记${label}。</p>`}
  </section>`;
}

function groupBackLink() {
  if (!selectedGroup) return '';
  const view = views[activeView];
  return `<div class="group-back">${button('group-back', `返回${view.groupLabel}${view.recordLabel}`, { style: 'plain' })}</div>`;
}

function showDetail(order) {
  if (!order) return notice('没有找到这笔业务。', true);
  const { balance, paid, complete } = totals(order);
  const attachment = order.contract
    ? `<button class="contract" type="button" data-action="contract" data-id="${order.id}">
        <span class="contract-icon">${icon('file', 18)}</span><span>${text(order.contract.name)}</span>${icon('download', 18)}</button>`
    : '<p class="muted">暂未上传合同。</p>';
  const advance = order.delivery === 'pending' ? '标记发货' : order.delivery === 'shipped' ? '确认收货' : '';
  showDialog({ kind: 'detail', id: order.id }, text(order.customer), `${text(order.number)} · ${text(order.product)}`, `
    <div class="dialog-body">
      ${groupBackLink()}
      <div class="detail-badges">${shippingBadge(order)}${balance ? badge(paid ? '部分回款' : '待回款', 'sand') : badge('已结清', 'green')}
        ${complete ? badge('业务已完成', 'green') : ''}</div>
      <div class="detail-totals">
        <div><span>合同金额</span><strong>${currency(order.total)}</strong></div>
        <div><span>累计回款</span><strong>${currency(paid)}</strong></div>
        <div><span>待收尾款</span><strong class="unpaid">${currency(balance)}</strong></div>
      </div>
      <dl class="details-grid">
        ${orderField('联系方式', text(order.contact || '—'))}
        ${orderField('交货截止', dateText(order.dueOn))}
        ${order.shippedOn ? orderField('实际发货', dateText(order.shippedOn)) : ''}
        ${order.receivedOn ? orderField('实际收货', dateText(order.receivedOn)) : ''}
        ${order.note ? orderField('备注', text(order.note)) : ''}
      </dl>
      <section class="detail-section"><h3>合同文件</h3>${attachment}</section>
      ${paymentHistory(order, '回款')}
      <section class="detail-section">${button('delete', '删除订单', { style: 'delete-record', id: order.id })}</section>
    </div>
    <footer class="dialog-footer detail-footer">
      ${button('edit', '编辑', { symbol: 'edit', id: order.id })}
      ${advance ? button('advance', advance, { id: order.id }) : ''}
      ${balance ? button('pay', '登记回款', { style: 'primary', symbol: 'plus', id: order.id }) : ''}
    </footer>`);
}

function showPurchaseDetail(purchase) {
  if (!purchase) return notice('没有找到这笔采购。', true);
  const { balance, paid } = totals(purchase);
  showDialog({ kind: 'detail', id: purchase.id }, text(purchase.supplier), `${text(purchase.number)} · ${text(purchase.material)}`, `
    <div class="dialog-body">
      ${groupBackLink()}
      <div class="detail-badges">${balance ? badge(paid ? '部分付款' : '待付款', 'sand') : badge('已结清', 'green')}</div>
      <div class="detail-totals">
        <div><span>采购金额</span><strong>${currency(purchase.total)}</strong></div>
        <div><span>累计付款</span><strong>${currency(paid)}</strong></div>
        <div><span>待付货款</span><strong class="unpaid">${currency(balance)}</strong></div>
      </div>
      <dl class="details-grid">
        ${orderField('采购日期', dateText(purchase.purchasedOn))}
        ${purchase.note ? orderField('备注', text(purchase.note)) : ''}
      </dl>
      ${paymentHistory(purchase, '付款')}
      <section class="detail-section">${button('delete', '删除采购', { style: 'delete-record', id: purchase.id })}</section>
    </div>
    <footer class="dialog-footer detail-footer">
      ${button('edit', '编辑', { symbol: 'edit', id: purchase.id })}
      ${balance ? button('pay', '登记付款', { style: 'primary', symbol: 'plus', id: purchase.id }) : ''}
    </footer>`);
}

function showRecordDetail(record) {
  if (activeView === 'purchases') showPurchaseDetail(record);
  else showDetail(record);
}

function field(label, name, { value = '', type = 'text', required = false, inputmode = '', maxlength, min, max, list, autofocus = false, placeholder = '', autocomplete = 'off' } = {}) {
  return `<label class="field"><span>${label}</span><input name="${name}" type="${type}" value="${text(value)}" autocomplete="${autocomplete}"
    ${required ? 'required' : ''} ${inputmode ? `inputmode="${inputmode}"` : ''} ${maxlength ? `maxlength="${maxlength}"` : ''}
    ${min ? `min="${min}"` : ''} ${max ? `max="${max}"` : ''} ${list ? `list="${list}"` : ''}
    ${autofocus ? 'data-autofocus' : ''} placeholder="${placeholder}"></label>`;
}

function footer(label, style = 'primary') {
  return `<footer class="dialog-footer">${button('cancel', '取消')}<button type="submit" class="button ${style}">${label}</button></footer>`;
}

const formError = '<p class="form-error" role="alert" hidden></p>';

function orderForm(order) {
  const date = todayChina();
  const id = order?.id ?? uid();
  const delivery = order?.delivery ?? 'pending';
  showDialog({ kind: 'order', id, returnId: order?.id, version: order?.version, fileId: uid() },
    order ? '编辑业务' : '新建业务', '', `<form class="dialog-form" id="order-form">
    <div class="dialog-body fields">
      ${field('客户姓名或公司', 'customer', { value: order?.customer, required: true, maxlength: 100, autofocus: true })}
      ${field('业务编号', 'number', { value: order?.number ?? nextNumber(ledger.orders, date), maxlength: 40, required: true })}
      ${field('产品名称', 'product', { value: order?.product, required: true, maxlength: 140 })}
      ${field('联系方式', 'contact', { value: order?.contact, maxlength: 120, placeholder: '选填' })}
      ${field('合同金额（元）', 'total', { value: order ? (order.total / 100).toFixed(2) : '', required: true, inputmode: 'decimal', maxlength: 22, placeholder: '0.00' })}
      ${field('交货截止日期', 'dueOn', { type: 'date', value: order?.dueOn, required: true, min: '1900-01-01', max: '2199-12-31' })}
      <label class="field full"><span>交付状态</span><select name="delivery" id="delivery-select">
        ${Object.entries(deliveryLabels).map(([key, label]) => `<option value="${key}" ${delivery === key ? 'selected' : ''}>${label}</option>`).join('')}
      </select></label>
      <div id="shipping-date" ${delivery === 'pending' ? 'hidden' : ''}>${field('实际发货日（选填）', 'shippedOn', { type: 'date', value: order?.shippedOn, max: date })}</div>
      <div id="receiving-date" ${delivery !== 'received' ? 'hidden' : ''}>${field('实际收货日（选填）', 'receivedOn', { type: 'date', value: order?.receivedOn, max: date })}</div>
      <div class="field full"><span>合同文件（选填）</span>
        ${order?.contract ? `<div class="attached"><span>${text(order.contract.name)}</span><label><input type="checkbox" name="removeContract"> 移除</label></div>` : ''}
        <label class="file-picker">${icon('upload', 18)}<span id="file-name">${order?.contract ? '替换合同' : '选择文件'}</span>
          <input id="contract-picker" type="file" name="contract" accept="${contractExtensions}" aria-label="选择合同文件"></label>
      </div>
      ${order?.note ? `<label class="field full"><span>备注</span><textarea name="note" rows="2" maxlength="1500">${text(order.note)}</textarea></label>` : ''}
      ${formError}
    </div>${footer('保存业务')}</form>`);
}

function purchaseForm(purchase) {
  const date = todayChina();
  const id = purchase?.id ?? uid();
  const suppliers = [...new Set(ledger.purchases.map(record => record.supplier))].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  showDialog({ kind: 'order', id, returnId: purchase?.id, version: purchase?.version },
    purchase ? '编辑采购' : '新建采购', purchase ? text(purchase.number) : '', `<form class="dialog-form" id="purchase-form">
    <div class="dialog-body fields">
      ${field('供应商名称', 'supplier', { value: purchase?.supplier, required: true, maxlength: 100, autofocus: true, list: 'supplier-names' })}
      <datalist id="supplier-names">${suppliers.map(name => `<option value="${text(name)}"></option>`).join('')}</datalist>
      ${field('原材料名称', 'material', { value: purchase?.material, required: true, maxlength: 140 })}
      ${field('采购金额（元）', 'total', { value: purchase ? (purchase.total / 100).toFixed(2) : '', required: true, inputmode: 'decimal', maxlength: 22, placeholder: '0.00' })}
      ${field('采购日期', 'purchasedOn', { type: 'date', value: purchase?.purchasedOn ?? date, required: true, min: '1900-01-01', max: date })}
      <label class="field full"><span>备注（选填）</span><textarea name="note" rows="2" maxlength="1500">${text(purchase?.note)}</textarea></label>
      ${formError}
    </div>${footer('保存采购')}</form>`);
}

function paymentForm(record) {
  const purchasing = activeView === 'purchases';
  const label = purchasing ? '付款' : '回款';
  const balance = totals(record).balance;
  if (!balance) return notice(`这笔${views[activeView].name}已结清。`);
  showDialog({ kind: 'pay', id: record.id, returnId: record.id, paymentId: uid() }, `登记${label}`, text(purchasing ? record.supplier : record.customer),
    `<form class="dialog-form" id="payment-form"><div class="dialog-body fields">
      <div class="payment-hint full"><span>${purchasing ? '待付' : '待收'} ${currency(balance)}</span>${button('fill', '填入尾款', { style: 'plain', id: record.id })}</div>
      ${field(purchasing ? '本次付款金额（元）' : '本次到账金额（元）', 'amount', { required: true, inputmode: 'decimal', maxlength: 22, autofocus: true, placeholder: '0.00' })}
      ${field(purchasing ? '付款日期' : '到账日期', 'date', { type: 'date', value: todayChina(), required: true, min: '1900-01-01', max: todayChina() })}
      ${formError}
    </div>${footer(`保存${label}`)}</form>`);
}

function confirmDelete(record) {
  const purchasing = activeView === 'purchases';
  const label = purchasing ? '采购' : '订单';
  const party = purchasing ? record.supplier : record.customer;
  const item = purchasing ? record.material : record.product;
  const related = [];
  if (record.payments.length) related.push(`${record.payments.length} 笔${purchasing ? '付款' : '回款'}记录`);
  if (record.contract) related.push('合同文件');
  const warning = related.length ? `${related.join('和')}将一并删除。` : '';
  showDialog({ kind: 'delete', id: record.id, version: record.version, returnId: record.id },
    `删除这笔${label}？`, `${text(party)} · ${text(record.number)}`,
    `<form class="dialog-form" id="delete-form">
      <div class="dialog-body">
        <p><strong>${text(item)} · ${currency(record.total)}</strong></p>
        <p>${warning}删除后无法撤销。</p>
        ${formError}
      </div>
      ${footer('确认删除', 'danger')}
    </form>`);
}

function voidForm(record, id) {
  const payment = record.payments.find(item => item.id === id && !item.voidedAt);
  if (!payment) return;
  const label = activeView === 'purchases' ? '付款' : '回款';
  showDialog({ kind: 'void', id: record.id, returnId: record.id, paymentId: id }, `作废这笔${label}`, `${dateText(payment.date)} · ¥${money(payment.amount)}`,
    `<form class="dialog-form" id="void-form"><div class="dialog-body"><p>作废后会保留原流水，并重新计算尾款。</p>${formError}</div>${footer('确认作废', 'danger')}</form>`);
}

function showBackup() {
  const hasRecords = ledger.orders.length || ledger.purchases.length;
  showDialog({ kind: 'backup' }, '账本备份', '',
    `<div class="dialog-body backup-body">${hasRecords
      ? '<p>客户订单、原材料采购、收付款和合同会一并备份。</p>'
      : '<p>可将其他设备导出的丝网账本备份恢复到这里。</p>'}
      ${hasRecords ? button('download-backup', '下载备份', { style: 'primary', symbol: 'download' })
        : `<label class="button primary file-picker">${icon('upload')} 导入备份<input type="file" id="backup-picker" accept=".json,application/json" aria-label="导入备份"></label>`}</div>`);
}

function showUpdateStatus({ current, state, version, message }) {
  const descriptions = {
    checking: '正在检查更新…',
    downloading: '正在下载并验证更新。完成后，丝网账本会自动重启。',
    restarting: '更新已验证，正在重启丝网账本…',
    current: '当前已是最新版本。',
    available: `发现新版本 ${version}。`,
    error: '暂时无法更新，请稍后重试。',
  };
  const actions = state === 'available'
    ? button('update-install', '下载并更新', { style: 'primary', symbol: 'download' })
    : state === 'error' ? button('update-check', '重新检查') : '';
  showDialog({ kind: 'update', current }, '软件更新', current ? `当前版本 ${text(current)}` : '',
    `<div class="dialog-body backup-body"><p role="status">${text(message || descriptions[state])}</p>${actions}</div>`);
}

async function runUpdate(operation, control) {
  const current = modal?.current;
  showUpdateStatus({ current, state: operation === 'install' ? 'downloading' : 'checking' });
  startBusy(control);
  try { showUpdateStatus(await desktopUpdates[operation]()); }
  catch { showUpdateStatus({ current, state: 'error' }); }
  finally { endBusy(control); }
}

desktopUpdates?.onOpen(() => {
  if (busy || dialog.open) {
    notice('请先关闭当前窗口，再检查更新。');
    return;
  }
  void runUpdate('check');
});

function showLogin() {
  closeDialog(true);
  revision += 1;
  ledger = { orders: [], purchases: [] };
  opened = false;
  app.innerHTML = `<main class="gate" id="main" tabindex="-1"><section class="gate-card">${brand()}<h1>打开账本</h1>
    <form id="login-form" class="gate-form">${field('账本密码', 'password', { type: 'password', required: true, maxlength: 256, autocomplete: 'current-password' })}
      ${formError}<button class="button primary" type="submit">打开账本</button></form></section></main>`;
}

function setError(form, message) {
  const element = form?.querySelector('.form-error');
  if (!element) return notice(message, true);
  element.textContent = message;
  element.hidden = false;
  element.scrollIntoView({ block: 'nearest' });
}

function startBusy(control) {
  busy = true;
  if (control) control.disabled = true;
}

function endBusy(control) {
  busy = false;
  if (control) control.disabled = false;
}

function operationError(error, form) {
  if (mode === 'private' && error.status === 401) {
    showLogin();
    notice('请重新输入账本密码。', true);
  } else setError(form, error.message || '暂时无法完成操作，请重试。');
}

async function submit(command, file, message, form) {
  const control = form?.querySelector('[type="submit"]');
  startBusy(control);
  try {
    ledger = await store.submit(command, file);
    revision += 1;
    setSyncStatus('');
    renderLedger();
    if (command.type === 'delete-order' || command.type === 'delete-purchase') {
      closeDialog(true);
    } else {
      showRecordDetail(findRecord(command.orderId ?? command.purchaseId));
    }
    notice(message);
  } catch (error) { operationError(error, form); }
  finally { endBusy(control); }
}

async function withStore(button, operation, success) {
  startBusy(button);
  try {
    await operation();
    if (success) notice(success);
  } catch (error) { operationError(error); }
  finally { endBusy(button); }
}

document.addEventListener('submit', event => {
  const form = event.target;
  if (!form.id.endsWith('-form')) return;
  event.preventDefault();
  if (busy) return;
  const values = Object.fromEntries(new FormData(form));
  if (form.id === 'login-form') {
    const control = form.querySelector('[type="submit"]');
    startBusy(control);
    store.login({ password: values.password }).then(result => {
      revision += 1;
      ledger = result;
      renderShell();
    }).catch(error => setError(form, error.message)).finally(() => endBusy(control));
  } else if (form.id === 'order-form') {
    const total = parseYuan(values.total);
    if (!total) return setError(form, '请输入合同金额，最多保留两位小数。');
    const { contract, removeContract, ...fields } = values;
    void submit({ ...fields, type: 'save-order', orderId: modal.id, version: modal.version, fileId: modal.fileId,
      total, removeContract: removeContract === 'on' }, contract?.name ? contract : null, '业务已保存。', form);
  } else if (form.id === 'purchase-form') {
    const total = parseYuan(values.total);
    if (!total) return setError(form, '请输入采购金额，最多保留两位小数。');
    void submit({ ...values, type: 'save-purchase', purchaseId: modal.id, version: modal.version, total }, null, '采购已保存。', form);
  } else if (form.id === 'payment-form') {
    const purchasing = activeView === 'purchases';
    const label = purchasing ? '付款' : '回款';
    const amount = parseYuan(values.amount);
    if (!amount) return setError(form, `请输入${label}金额，最多保留两位小数。`);
    void submit({ type: purchasing ? 'add-supplier-payment' : 'add-payment', [purchasing ? 'purchaseId' : 'orderId']: modal.id,
      paymentId: modal.paymentId, amount, date: values.date, method: '其他' }, null, `${label}已登记。`, form);
  } else if (form.id === 'delete-form') {
    const purchasing = activeView === 'purchases';
    void submit({ type: purchasing ? 'delete-purchase' : 'delete-order',
      [purchasing ? 'purchaseId' : 'orderId']: modal.id, version: modal.version },
      null, purchasing ? '采购已删除。' : '订单已删除。', form);
  } else if (form.id === 'void-form') {
    const purchasing = activeView === 'purchases';
    void submit({ type: purchasing ? 'void-supplier-payment' : 'void-payment', [purchasing ? 'purchaseId' : 'orderId']: modal.id,
      paymentId: modal.paymentId, reason: '手动更正' }, null, `${purchasing ? '付款' : '回款'}已作废。`, form);
  }
});

document.addEventListener('click', event => {
  const control = event.target.closest('[data-action]');
  if (!control || busy) return;
  const { action, id, filter, payment, view, display, group } = control.dataset;
  const record = id ? findRecord(id) : undefined;
  const purchasing = activeView === 'purchases';
  const edit = purchasing ? purchaseForm : orderForm;
  const current = views[activeView];
  switch (action) {
    case 'switch-ledger':
      if (view !== activeView && Object.hasOwn(views, view)) {
        activeView = view;
        renderShell();
        app.querySelector('.ledger-tab[aria-pressed="true"]').focus();
      }
      break;
    case 'display-records':
      if (current.display !== display && Object.hasOwn(current.displayLabels, display)) {
        current.display = display;
        current.limit = pageSize;
        for (const item of control.parentElement.children) item.setAttribute('aria-pressed', String(item === control));
        renderRecords();
      }
      break;
    case 'group-records':
      selectedGroup = { key: group, showAll: false };
      showGroupRecords();
      break;
    case 'group-scope':
      selectedGroup.showAll = !selectedGroup.showAll;
      showGroupRecords();
      break;
    case 'group-back': showGroupRecords(modal.id); break;
    case 'new': edit(); break;
    case 'detail': showRecordDetail(record); break;
    case 'delete': if (record) confirmDelete(record); break;
    case 'edit': if (record) edit(record); break;
    case 'pay': if (record) paymentForm(record); break;
    case 'void': if (record) voidForm(record, payment); break;
    case 'contract': if (record?.contract) void withStore(control, () => store.download(record)); break;
    case 'advance': {
      if (purchasing || !record || record.delivery === 'received') break;
      const { id, version, number, customer, contact, product, total, dueOn, note, shippedOn, receivedOn } = record;
      const shipped = record.delivery === 'pending';
      const command = { type: 'save-order', orderId: id, version, number, customer, contact, product, total, dueOn, note,
        shippedOn, receivedOn, delivery: shipped ? 'shipped' : 'received',
        [shipped ? 'shippedOn' : 'receivedOn']: todayChina() };
      void submit(command, null, shipped ? '已标记发货。' : '已确认收货。');
      break;
    }
    case 'fill': {
      if (!record) break;
      const field = dialog.querySelector('[name="amount"]');
      field.value = (totals(record).balance / 100).toFixed(2);
      field.focus();
      break;
    }
    case 'cancel': if (modal?.returnId) showRecordDetail(findRecord(modal.returnId)); else closeDialog(); break;
    case 'close': closeDialog(); break;
    case 'filter': {
      current.filter = filter;
      current.limit = pageSize;
      for (const item of control.parentElement.children) item.setAttribute('aria-pressed', String(item === control));
      renderRecords();
      break;
    }
    case 'clear': {
      current.query = '';
      current.filter = 'all';
      current.limit = pageSize;
      document.getElementById('query').value = '';
      renderLedger();
      document.getElementById('query').focus();
      break;
    }
    case 'more': current.limit += pageSize; renderRecords(); break;
    case 'backup': showBackup(); break;
    case 'download-backup': void withStore(control, () => store.backup(), desktop ? undefined : '备份文件已下载。'); break;
    case 'update-check': void runUpdate('check', control); break;
    case 'update-install': void runUpdate('install', control); break;
    case 'logout': void withStore(control, async () => { await store.logout(); showLogin(); }); break;
    case 'retry': void loadLedger(true); break;
  }
});

document.getElementById('app').addEventListener('input', event => {
  if (event.target.id !== 'query') return;
  const view = views[activeView];
  view.query = event.target.value;
  view.limit = pageSize;
  renderRecords();
});

dialog.addEventListener('change', event => {
  const input = event.target;
  if (input.id === 'delivery-select') {
    document.getElementById('shipping-date').hidden = input.value === 'pending';
    document.getElementById('receiving-date').hidden = input.value !== 'received';
  } else if (input.id === 'contract-picker') {
    document.getElementById('file-name').textContent = input.files[0]?.name || '选择文件';
  } else if (input.id === 'backup-picker' && input.files[0] && !busy) {
    const file = input.files[0];
    void withStore(input, async () => {
      ledger = await store.restore(file);
      revision += 1;
      closeDialog(true);
      renderLedger();
    }, '备份已导入。').then(() => { input.value = ''; });
  }
});

dialog.addEventListener('cancel', event => { event.preventDefault(); closeDialog(); });
dialog.addEventListener('click', event => {
  if (event.target !== dialog) return;
  const { left, right, top, bottom } = dialog.getBoundingClientRect();
  if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) closeDialog();
});

function setSyncStatus(message) {
  const status = document.getElementById('sync-status');
  if (!status) return;
  status.textContent = message;
  status.hidden = !message;
}

async function loadLedger(initial = false) {
  if (refreshing || busy || dialog.open || (!initial && (!opened || document.hidden))) return;
  refreshing = true;
  const expectedRevision = revision;
  try {
    const result = await store.load();
    if (busy || dialog.open || revision !== expectedRevision) return;
    const changed = JSON.stringify(ledger) !== JSON.stringify(result);
    ledger = result;
    if (!opened) renderShell();
    else if (changed) renderLedger();
    setSyncStatus('');
  } catch (error) {
    if (revision !== expectedRevision) return;
    if (error.status === 401 && mode === 'private') showLogin();
    else if (!opened) {
      const message = desktop ? '请检查本机存储空间和访问权限后重试。' : '请允许浏览器保存本机数据后重试。';
      app.innerHTML = `<main class="gate" id="main" tabindex="-1"><section class="gate-card">
        ${brand()}<h1>暂时无法打开账本</h1><p>${mode === 'private' ? text(error.message) : message}</p>
        ${button('retry', '重新加载', { style: 'primary' })}</section></main>`;
    }
    else if (mode === 'private') setSyncStatus('暂时无法同步，显示的是上次加载的账本。');
  } finally { refreshing = false; }
}

document.querySelector('.skip-link').addEventListener('click', event => {
  event.preventDefault();
  document.getElementById('main')?.focus();
});
window.addEventListener('focus', () => { void loadLedger(); });
document.addEventListener('visibilitychange', () => { void loadLedger(); });
if (mode === 'private') window.addEventListener('online', () => { void loadLedger(); });
if (!desktop && !standaloneDemo && 'serviceWorker' in navigator && isSecureContext) navigator.serviceWorker.register('/sw.js').catch(() => {});
void loadLedger(true);
