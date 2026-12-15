import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron } from 'playwright';

const { productName } = JSON.parse(await readFile(new URL('./package.json', import.meta.url), 'utf8'));
const profile = await mkdtemp(join(tmpdir(), 'wiremesh-smoke-'));
const app = await _electron.launch({
  executablePath: process.env.WIREMESH_SMOKE_EXE ?? resolve('dist/windows-smoke', productName + '-win32-x64', 'WiremeshLedger.exe'),
  args: ['--user-data-dir=' + profile],
  timeout: 30000,
});
try {
  const page = await app.firstWindow({ timeout: 25000 });
  page.setDefaultTimeout(12000);
  await page.getByRole('heading', { name: '业务台账', exact: true }).waitFor();
  const dialog = page.getByRole('dialog');
  const click = (scope, name) => scope.getByRole('button', { name, exact: true }).first().click();

  await click(page, '新建业务');
  await dialog.getByLabel('客户姓名或公司').fill('Windows 验收客户');
  await dialog.getByLabel('产品名称').fill('镀锌丝网');
  await dialog.getByLabel('合同金额（元）').fill('5000');
  await dialog.getByLabel('交货截止日期').fill('2027-01-15');
  await click(dialog, '保存业务');
  await dialog.getByRole('heading', { name: 'Windows 验收客户', exact: true }).waitFor();
  await click(dialog, '关闭');
  await click(page, '按客户');
  await page.getByRole('button', { name: /Windows 验收客户/ }).click();
  await dialog.getByText('镀锌丝网', { exact: true }).waitFor();
  await dialog.getByText('镀锌丝网', { exact: true }).click();
  await click(dialog, '删除订单');
  await click(dialog, '取消');
  await click(dialog, '删除订单');
  await click(dialog, '确认删除');
  await page.locator('#orders .empty').waitFor();

  await click(page, '原材料采购');
  await click(page, '新建采购');
  await dialog.getByLabel('供应商名称').fill('Windows 验收供应商');
  await dialog.getByLabel('原材料名称').fill('镀锌丝');
  await dialog.getByLabel('采购金额（元）').fill('3200');
  await click(dialog, '保存采购');
  await click(dialog, '登记付款');
  await dialog.getByLabel(/本次付款金额/).fill('1200');
  await click(dialog, '保存付款');
  await dialog.getByText('¥2,000.00', { exact: true }).waitFor();
  await click(dialog, '关闭');

  await click(page, '新建采购');
  await dialog.getByLabel('供应商名称').fill('Windows 验收供应商');
  await dialog.getByLabel('原材料名称').fill('不锈钢丝');
  await dialog.getByLabel('采购金额（元）').fill('1500');
  await click(dialog, '保存采购');
  await click(dialog, '关闭');
  await click(page, '按供应商');
  const supplier = page.getByRole('button', { name: /Windows 验收供应商/ });
  await supplier.getByText('¥3,500.00', { exact: true }).waitFor();
  await supplier.click();
  await dialog.getByText('镀锌丝', { exact: true }).waitFor();
  await dialog.getByText('不锈钢丝', { exact: true }).waitFor();
  await dialog.getByText('镀锌丝', { exact: true }).click();
  await click(dialog, '删除采购');
  await dialog.getByText(/1 笔付款记录将一并删除/).waitFor();
  await click(dialog, '确认删除');
  await supplier.getByText('¥1,500.00', { exact: true }).waitFor();
  await page.reload();
  await page.locator('#orders .empty').waitFor();
  await click(page, '原材料采购');
  await page.locator('#orders').getByText('不锈钢丝', { exact: true }).waitFor();
  await page.locator('.hero-total').getByText('¥1,500.00', { exact: true }).waitFor();
  console.log('Confirmed deletion, cancellation, updated totals and persistence.');
  console.log('Windows x64 startup, customer orders, supplier grouping, and supplier balance passed.');
} finally {
  await app.close();
}
