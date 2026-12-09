# 丝网账本

单人使用的公司账本。打开首页就能看到客户待收尾款和公司还欠供应商的货款。

## 记一笔账

1. 点「新建业务」，填写客户、产品、合同金额和交货截止日期。业务编号自动填入，可修改。联系方式和合同文件可一并录入。
2. 发货后打开这笔业务，点「标记发货」。客户收到货后点「确认收货」。历史交付情况也可在「编辑」里填写。
3. 客户每付一笔，就点「登记回款」，填到账金额和日期。尾款自动重算。
4. 回款录错时，打开业务里的回款记录，点该笔金额下方的「作废」，再重新登记。

每笔业务只归入一个状态栏。未收货在「待交付」，已收货且还有尾款在「待收款」，已收货且结清在「已完成」。「全部」显示所有业务。

在客户订单页可选择「按业务」或「按客户」。默认按业务逐笔显示。按客户时，相同客户名称的订单集中在一张卡里，点开可查看订单明细。搜索和状态筛选在切换时继续生效，客户卡片汇总筛选后的订单。

## 记一笔原材料采购

1. 打开「原材料采购」，点「新建采购」，填供应商、原料、金额和采购日期。可从供应商名称栏选择已用过的名称。
2. 公司每付一笔，就打开这笔采购，点「登记付款」。录错的付款可以作废，流水会保留。
3. 「还欠供应商」会合计所有未付货款。下方列出各供应商的欠款，结清的采购可在「已结清」查看。

## macOS 桌面版

支持 macOS 13 及以上。按「关于本机」里的芯片或处理器选择 Apple 芯片版或 Intel 版。解压后将「丝网账本.app」拖到「应用程序」，再双击打开。使用临时签名的试用包时，如果系统拦截，首次尝试打开后可在「系统设置」的「隐私与安全性」中选择「仍要打开」。

桌面版断网也能记账，数据保存在 `~/Library/Application Support/Wiremesh Ledger`。点「备份」可将业务、采购、收付款和合同保存成一个文件。空白账本可以导入此前版本、网页版或另一台电脑导出的备份。

从源码构建时，在 `desktop` 目录运行 `npm ci` 后执行 `npm run package:mac`。生成的两种应用包位于 `desktop/dist`。

## Windows 桌面版

支持 Windows 10 和 Windows 11。Intel 或 AMD 的 64 位电脑使用 x64 安装包，Windows ARM 电脑使用 ARM64 安装包。双击安装包后可从桌面或开始菜单打开「丝网账本」。

账本数据保存在 `%APPDATA%\Wiremesh Ledger`。从 Mac 换到 Windows 时，可在 Mac 版中导出备份，再在空白的 Windows 账本中导入。

完整安装包下载受限时，可以下载同一架构的四个离线分卷，将 ZIP 以原文件名保存到「下载」。解压离线安装助手后，双击其中的「安装丝网账本.cmd」。校验完成后会打开完整安装程序。

准备好 NSIS 后，在 `desktop` 目录执行 `npm ci` 和 `npm run package:win`。两种安装包生成在 `desktop/dist/windows/<版本>`。如 `makensis` 不在 PATH 中，可用 `WIREMESH_MAKENSIS` 指定其路径。发布新版时，将两种安装包按生成的原文件名上传到对应版本的 GitHub Release。

## 在软件中更新

打开桌面版菜单「丝网账本 → 检查更新…」。有适合当前系统和芯片的新版时，点「下载并更新」，账本会验证更新并重启。原账本数据继续从本机读取。

首次查私有发布需要 GitHub 细粒度令牌。点击软件里的「创建令牌」，只选 `YouthLiuYS/WireMeshLedger` 仓库，将 `Contents`（内容）设为只读。把令牌填回软件。软件使用系统加密保存令牌。

### 发布 Mac 更新

更新根目录和 `desktop` 的软件版本及对应的锁文件，然后把源码提交到仓库的主分支。从 `desktop` 目录执行以下命令。发布账户须有该仓库的写权限。

```bash
ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci
npm run release:mac -- prepare
npm run release:mac -- publish
```

`prepare` 在 `desktop/dist/releases/<版本>` 生成 Apple 芯片和 Intel 的安装包与更新清单。可设置 `WIREMESH_ELECTRON_RELEASE_DIR` 使用预先校验的 Electron 运行组件 ZIP。Linux 构建时，可通过 `WIREMESH_RCODESIGN` 指定已安装的 `rcodesign` 可执行文件。

`publish` 以已提交的源码生成 `v<版本>` 标签，并创建 GitHub 正式 Release。兼容的 Mac 可从标签读取小更新包，换过 Electron 运行组件的 Mac 会读取发布中的完整安装包。

## 打开网页版账本

下载交付中的 `try-ledger.html` 可以在电脑浏览器用样例试操作。演示录入在当前页面有效。

正式账本从空白开始。电脑安装 Node.js 24 或更新版本后，在本目录运行 `npm start`，打开 `http://127.0.0.1:3000/`。手机使用时，从浏览器打开部署好的 HTTPS 地址，并在浏览器菜单选择「添加到主屏幕」或「安装应用」。

默认无需登录，业务、采购、收付款和合同保存在当前设备的浏览器。点右上角「备份」下载账本文件。换设备时在新设备的空白账本中导入文件。清理浏览器站点数据前可先下载备份。

## 可选的联网账本

同一人需要在手机和电脑上看同一份数据时，可以用下方方式启动服务。两个设备通过同一个密码打开账本。将示例 HTTPS 地址、数据目录和密码文件路径改成实际配置。HTTPS 反向代理应保留原来的 Host，并允许 11 MB 的请求体。

```bash
LEDGER_MODE=private \
LEDGER_ORIGIN=https://ledger.example.com \
LEDGER_DATA_DIR=/srv/wiremesh-ledger/data \
LEDGER_PASSWORD_FILE=/run/secrets/ledger-password \
npm start
```

联网账本用 SQLite 保存数据。密码长度为 14–256 个字符。本机测试可省略 `LEDGER_ORIGIN`。原公司模式可以沿用原数据目录和原负责人密码，旧的 `LEDGER_MODE=team` 配置仍能打开原账本。

联网账本的完整备份包含合同附件。在设好 `LEDGER_DATA_DIR` 的终端中运行 `npm run backup -- /安全目录/丝网账本.sqlite`。恢复时将备份复制到新数据目录并命名为 `ledger.sqlite`，启动后先核对业务和回款。

用 `LEDGER_MODE=demo npm start` 可打开浏览器版样例账本。
