# 独立豪车订阅小程序

本包维护独立的主驾、场景、用车和我的四个入口，以及主驾车型、申请与进度页面。构建按清单复用同仓库的登录、资料、合同、账单、交接和记录组件。历史套餐申请通过「我的」访问。

`registered-app.json` 保存用户确认的公开 AppID `wxc7275031f0e23983`，不保存 AppSecret。默认构建直接使用登记的 AppID；环境变量 `LUXURY_MINIPROGRAM_APP_ID` 如有设置必须与登记值一致，空值、旧应用或其他 AppID 均拒绝构建。API 固定使用已批准的 `https://api.evsub.ndacar.com`。只有 AppID 和客户端 API 配置进入产物，商户配置和密钥留在服务端。

在仓库根执行：

```powershell
pnpm --filter @independent-platform/luxury-miniprogram test
pnpm --filter @independent-platform/luxury-miniprogram build
```

产物为本包 `.artifacts/production`，用该目录导入微信开发者工具。构建会编译 WXML/WXSS 并生成 `FILE-MANIFEST.json`，不会上传或提审。运行时平台 AppID 与构建身份仍需一致。

### 1.2.0 展厅与车型图

首页横滑按车型分屏，末屏为随机抽卡。图册只影响展示，不生成商品、车型、库存或预约权限。主驾申请取 `applicationReadiness`，逐单首车与建单取 `orderReadiness`。场景目录按平台、订单和车源条件显示可预约状态；换用计价以本单的 `bookingPricing` 为准。

- 设计验收：在本包执行 `node scripts/build.cjs --review-media`，导入 `.artifacts/design-review`。项目名和清单均标出仅供本地审阅。使用真实 API，只核对浏览流程；不以验收包上传、提审。车池未开放时会显示未开放状态。
- 正式构建：执行 `node scripts/build.cjs`。仅包含 `review-assets/approved-media.json` 明确登记的已获授权文件。默认空清单，主驾、场景及换用缩略图回退到该商品或该车型的公开封面，不能取得有效封面时仅显示缺图提示。抽卡套餐仅对存在参考图的车型组展示缩略图。
- 授权切换：核对 `review-assets/车型来源清单.csv` 和实际展示权范围，使用 `node -e "console.log(require('./scripts/showroom-media.cjs').selectMedia(true,{}))"` 列出本地候选文件的 SHA-256。在清单中逐图登记，格式 `{"model-07.webp":{"sha256":"实际文件的64位小写摘要","evidence":"可追溯的授权记录编号"}}`。不要在清单中放证件或授权文件正文。重新构建后核对 `FILE-MANIFEST.json` 的 `showroom` 及 `files`；图片变更、未登记的文件名、缺少授权记录会阻止构建。
- `model-01.webp` 至 `model-26.webp` 按 CSV 编号，从既有透明 PNG 转码。已在售的 2018 款 488 Spider 单独使用 `spider.webp`（与第 04 行同为法拉利 2015 年报的同代车型示意，单独按 900px 编码），不变更产品底表或已签年款。Urus、欧陆 GT 的附加角度为已有审阅图 `urus-front.jpg` 与 `bentley-front.jpg`，需分别核对授权，且仅随对应主图显示。
- 样式延续浅色车型页与深色抽卡页。首页 `pages/home` 使用米灰 #f5f5f2、石墨 #161816；详情与抽卡按钮使用 #c8eb89。车型主体、换用缩略图复用 `components/vehicle-stage`，订单计费及车源均由服务端判定。
- 公开仓库不包含 `review-assets/showroom/`、本地车型来源清单或 `src/assets/showroom/`。无需这些素材即可运行测试和正式构建；抽卡封面采用原生样式绘制，`draw.jpg` 只在本地验收时可选。带图审阅构建需在本地恢复相应素材目录。

服务端保留原 `WECHAT_MINIPROGRAM_APP_ID` 与原凭据，将新应用追加到受限服务端配置 `WECHAT_ADDITIONAL_MINIPROGRAMS_JSON`。该值为含 `appId`、`secret` 的数组，不能写进本包、日志、命令参数或 Git；新应用不替换旧默认身份与历史支付归属。实际 `WECHAT_PAY_MCH_ID` 应与登记的商户号相符，是否启用支付由既有服务端开关决定。

在已通过安全方式加载完整目标服务端环境的进程中运行 `node scripts/luxury-app-preflight.mjs`，或调用导出的 `assessLuxuryApp(env)`。预检读取实际产物的工程、运行时和清单 AppID，核对批准的 API、后台额外应用 allowlist、凭据是否存在、旧默认身份是否保留以及商户号和支付开关；仅输出公开登记 ID、布尔值与固定诊断码。脚本不自动读取 `.env`、密钥文件，不访问网络、不修改配置。`configured` 只表示这些本地身份配置一致；`incomplete` 表示缺项/支付关闭，`invalid` 表示 allowlist 格式无效，`mismatch` 表示身份或 API 冲突，非 `configured` 退出码为 1。空开发环境应报告待配置，不能据此推断生产配置或商户关联失败。

公开登记和预检不能证明微信平台配置已生效。发布前仍须分别核验新账号的 request/upload/download 合法域名、商户关联与支付权限、备案/认证/类目、签署承载及回跳域名，并在微信开发者工具和真机验证登录与手机号授权。真实支付、退款和签署按明确确认的测试对象、金额及文档进行；本脚本不会执行这些操作。

每个请求以及共享私密文件上传/下载携带 `X-Miniapp-Appid`，客户请求另带 Bearer，微信/SMS 登录同时发送 `appId`。本包采用按 AppID 隔离的会话存储键。运行时平台 AppID 与构建配置不符会失败。

主驾报价、车型定义、年款、季度条款和车况要求来自服务端冻结版本。申请提交指定版本、起租日与当前协议版本，超时重试沿用原命令，成功回执后的核对只发查询请求。分车后显示关联申请及逐单建单条件。场景车型目录读取服务端开放条件。已实际起租的主驾订阅可在条件满足时提交 3 至 14 个完整 24 小时的预约。场景页按有效约定展示结束安排、补充约定、交接与结算记录。本人收款资料在本次会话内重试，冷启动时需重新输入原资料并通过原请求摘要核验。

`node apps/luxury-miniprogram/scripts/verify-layout.cjs` 检查现有构建产物的离线合成 WXML/WXSS 页面（320/390/430px），输出本包 `.artifacts/layout`。此检查不访问 API、不代表真实库存或微信真机验证。
