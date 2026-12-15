# Macro Radar (NQ / ES / GC)

每日 NQ（纳指期货）、ES（标普期货）与 GC（COMEX 黄金）宏观消息面雷达。一套后端管道生成统一的北京时间（UTC+8）静态数据 `public/snapshot.json`，同时驱动企业微信个人微信推送与 iPhone 锁屏、主屏小组件。

## 系统组成

- `src/domain/`: 纯函数核心引擎。包含基于 2018-2026 实测 K 线校准的 NQ/ES/GC 星级、波幅倍数与交易要点表（`instruments.ts`）、CME 与欧美节假日/提前休市/跨年封盘/节前尾盘/月末调仓/中国长假黄金偏薄/四巫日/夏冬令时计算器（`holidays.ts`）、同秒数据聚合（`cluster.ts`）、微信纯文本排版（`formatter.ts`）以及幂等调度器（`scheduler.ts`）。
- `src/adapters/`: 外部边界层。包含 ForexFactory 与 TradingView 双源解析缓存（`feeds.ts`）、免密钥 CBOE 官方 CDN 波动率温度计 `VIX / VIX9D / VXN / GVZ`（`cboe.ts`）、企业微信自建应用 `text` 推送（`wecom.ts`）以及原子写入的去重账本（`ledger.ts`）。
- `ios/`: 原生 SwiftUI iOS App 与 6 种 WidgetKit 小组件（锁屏矩形、锁屏圆形、锁屏顶部单行、主屏小/中/大号），附带自定义 1024x1024 应用图标。
- `ios-scriptable/macro-radar.js`: 零等待 Scriptable 小组件脚本，读取同一份 `snapshot.json`，可在 TestFlight 证书配置前先在 iPhone 上直接预览锁屏与桌面小组件。
- `.github/workflows/`: 每 3 小时自动刷新并发布 `public/snapshot.json` 到 GitHub Pages（`update-snapshot.yml`），以及在 `macos-15` 上构建并上传 TestFlight 的流水线（`ios-testflight.yml`）。

## 1. 本地运行与测试

环境要求为 Node.js 24 及以上版本。

```powershell
npm install
npm run typecheck
npm test
npm run build-snapshot
npm run preview
```

模拟北京时间 08:00 晨报与消息前 60 分钟预警（不触发真实推送）：

```powershell
npm run tick:dry -- --now 2026-12-15T00:00:00Z
npm run tick:dry -- --now 2026-12-15T12:30:00Z
```

## 2. 配置企业微信推送到个人微信

企业微信自建应用开启「微信插件」后，个人微信无需安装企业微信 App 即可直接收到消息。为兼容微信插件，本项目固定发送 `msgtype: "text"`，不使用微信插件不支持的 Markdown 消息。

1. 登录企业微信管理后台，创建一个个人企业（无需营业执照）。
2. 进入 **应用管理 -> 自建 -> 创建应用**，记录 `AgentId` 和 `Secret`；在 **我的企业** 底部记录 `企业 ID`（`CorpId`）。
3. 进入 **我的企业 -> 微信插件**，用个人微信扫码关注，消息即直达个人微信对话列表。
4. 复制 `.env.example` 为 `.env`，填入 `WECOM_CORP_ID`、`WECOM_AGENT_ID`、`WECOM_SECRET` 与 `WECOM_TO_USER=@all`。
5. 如果本机开启了代理访问海外数据源，保留 `.env` 中的 `NO_PROXY=qyapi.weixin.qq.com`，确保企业微信请求走直连固定出口 IP。
6. 运行连通性测试：

```powershell
npm run test-wecom
```

如果返回 `errcode 60020`，日志会打印当前公网出口 IP。将该 IP 加入企业微信后台 **自建应用 -> 企业可信 IP**，等待约 1 分钟后重新运行 `npm run test-wecom`。若你部署在无固定公网 IP 的云函数环境，可将 `.env` 中的 `WECOM_API_BASE` 指向你自己的固定 IP 反向代理。

## 3. 开启 Windows 后台定时推送（08:00 晨报 + 盘前 1 小时预警）

在 PowerShell 中注册每 5 分钟运行一次的后台任务。调度器通过 `.state/delivery-ledger.json` 去重，确保 08:00 晨报每日仅发一次，每个 3★ 及以上消息簇在发布前 45 到 65 分钟窗口内仅预警一次。

```powershell
.\scripts\install-windows-tasks.ps1
```

卸载定时任务：

```powershell
.\scripts\install-windows-tasks.ps1 -Uninstall
```

## 4. 部署免费云端数据源（供 iPhone 随时拉取）

1. 将本仓库推送到你的 GitHub 仓库。
2. 打开仓库 **Settings -> Pages**，将 **Source** 设为 **GitHub Actions**。
3. 打开 **Actions -> Update Macro Radar Snapshot** 手动运行一次。之后每 3 小时自动更新。
4. 完成后你的只读数据地址为：

```text
https://<你的GitHub用户名>.github.io/<仓库名>/snapshot.json
```

## 5. 在 iPhone 上安装原生 App 与锁屏/桌面小组件

### 方式一：通过 GitHub Actions + Apple 开发者账号发到 TestFlight（推荐）

本项目使用 `ios/project.yml`（XcodeGen），无需本地 Mac 即可在 GitHub 的 `macos-15` Runner 上编译签名并上传 TestFlight。

1. 在 Apple Developer Portal 注册 App Group：`group.com.macroradar.nqesgc`。
2. 注册两个 App ID（勾选上述 App Group）：主应用 `com.macroradar.nqesgc`（或自定义 Bundle ID）与小组件扩展 `<Bundle ID>.widget`。
3. 导出 Apple Distribution 证书（`.p12`）及上述两个目标的 App Store Distribution Provisioning Profile（`.mobileprovision`），并转成 Base64。
4. 在 App Store Connect 的 **用户和访问 -> 集成 -> App Store Connect API** 创建密钥，记录 Key ID、Issuer ID 并下载 `.p8` 私钥。
5. 在 GitHub 仓库 **Settings -> Secrets and variables -> Actions** 添加以下 Secrets：
   - `APPLE_TEAM_ID`
   - `APP_BUNDLE_ID`（可选，默认 `com.macroradar.nqesgc`）
   - `IOS_DIST_CERT_BASE64`
   - `IOS_DIST_CERT_PASSWORD`
   - `IOS_APP_PROVISIONING_PROFILE_BASE64`
   - `IOS_WIDGET_PROVISIONING_PROFILE_BASE64`
   - `APP_STORE_CONNECT_API_KEY_ID`
   - `APP_STORE_CONNECT_ISSUER_ID`
   - `APP_STORE_CONNECT_API_PRIVATE_KEY`
6. 打开 GitHub **Actions -> iOS Build & TestFlight -> Run workflow**，勾选 `upload_testflight: true`。完成后在 iPhone 的 TestFlight 安装 **MacroRadar**，进入 App 内的 **设置** 页填入第 4 步的 `snapshot.json` 地址并点击同步，随后即可在锁屏与主屏添加「宏观雷达」小组件。

注：未配置签名 Secrets 时，直接运行该 Workflow 也会自动执行无签名 Simulator 编译检查（`build-check`）。

### 方式二：先用 Scriptable 2 分钟体验（可选）

在配置 Apple 证书之前，可先在 App Store 安装免费应用 **Scriptable**，新建脚本粘贴 [macro-radar.js](./ios-scriptable/macro-radar.js)，将顶部的 `DEFAULT_SNAPSHOT_URL` 改为你的 `snapshot.json` 地址，即可立即添加到 iPhone 锁屏与主屏。

## 星级与波幅口径说明（含 2018-2026 实测倍数）

核心 12 项美国数据采用 2018-2026 年 15 分钟 K 线实测波幅倍数（公布后 1 小时波幅中位数除以平时同时段中位数）校准星级，过滤掉对三品种无明显加成的低星噪音：

- **5★（核弹级）**：美联储利率决议（实测 `3.5×`，黄金 `5.2×`）、非农就业（`2.3×`）、美国 CPI/核心 CPI（`2.0×`，纳指 `2.3×`）、欧/日/英央行利率决议、美股与 CME 全天停盘日。
- **4★（高波动）**：美联储会议纪要（`1.5×`，黄金 `1.7×`）、鲍威尔讲话、ISM 制造业/服务业 PMI、10Y/30Y 美债拍卖、欧/日/英央行发布会、CME 节假日提前休市、四巫日、美国夏/冬令时切换。
- **3★（常规催化）**：美国 PPI/核心 PPI（`1.3×`）、美国核心 PCE（`1.3×`，比 CPI 晚两周多半提前消化）、美国 GDP（`1.2×`）、美国零售销售/控制组（`1.2×`）、ADP 小非农、标普全球 PMI 初值、跨年封盘周、节前最后交易日、月末/季末调仓、美债休市、英国/欧盘银行假日。
- **2★ / 1★（默认过滤，不触发盘前 1 小时提醒）**：每周初请失业金（`1.2×`）、密歇根消费信心（`1.1×`）、JOLTS 职位空缺（`1.1×`）、耐用品订单（`1.0×`）。
- **CBOE 市场恐慌温度计（每日晨报 + iOS 端）**：直连 CBOE 官方免密钥 CSV，展示标普 `VIX`、纳指 `VXN`、黄金 `GVZ` 及 1 年分位；当 `VIX9D > VIX`（期限结构倒挂）时自动触发红色预警。

如需调整星级或增删指标，直接编辑 [instruments.ts](./src/domain/instruments.ts) 中的 `EVENT_TIER_REGISTRY` 后重新运行 `npm test`。
