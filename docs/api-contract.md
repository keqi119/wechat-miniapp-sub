# 独立平台 API 契约：客户资料、独立实名与 v2.3 合作

## 新版抽卡订单人工结清 1.4.60

- 后台 `GET /admin/luxury/blind-box/orders/:orderId/maturity/closure` 沿用到期核对的会话、财务读取权限和角色范围，仅限已入账的新版抽卡订单。返回 `orderId`、订单 `revision`、结清依据 `sourceHash`、`status`、`blockers` 和 `canFinalize`。状态分别为待处理 `WAITING`、可核对 `READY` 和已结清 `COMPLETED`。本次结算单仍为 `EXECUTED`。客户原查询不增加此操作。
- 收车记录、签约快照、订阅时长、原结算凭据和其他业务必须通过复核。应付未清、在途收款、历史预留、未完成退款、未核销保证金、待核对的原车留用与轮换、换车及服务事项均阻止结清。仅核对凭据，不因期限届满、入账、退款或支付回调自动完成。
- 只有开启抽卡交易且有结算写权限的财务或管理员可 `POST` 同一路径。仅接受 `{revision,sourceHash,confirmed:true,idempotencyKey}`。同一事务锁定订单，重新核对全单后从 `SETTLING` 转为 `COMPLETED`，记录最终收车信息、结束权益并审计。保留原账单、退款记录和客户同意记录。相同请求幂等回放，不同内容复用键拒绝。修订号、结清依据变化分别返回 `REVISION_CONFLICT`、`DRAW_CLOSURE_CHANGED`，未入账或仍有未结事项分别返回 `DRAW_CLOSURE_UNPOSTED`、`DRAW_CLOSURE_PENDING`。

## 抽卡套餐逐版启停 1.4.59

- 发布新版将该版设为套餐的当前商品引用。已启用的旧版本继续启用，已停用的旧版本继续停用。旧版 `RETIRED` 仅供查档。保留一个套餐一份草稿和套餐内版本号唯一的限制。既有上架、推荐、排序和交易开关独立保留。
- `GET /admin/luxury/blind-box/packages` 的每项以 `published` 或 `suspended` 表示当前商品引用，另列 `draft`。详情增加 `salesVersionId`，无发布记录为 null。版本记录含 `id,version,status,revision,monthlyFen,kilometersPerMonth,snapshotHash`。列表与文书不借版补价。明确选中的已启用旧版本可供原流程核对，已签合同始终沿用签约快照。
- `POST /admin/luxury/blind-box/packages/:key/versions/:versionId/suspend` 和 `.../resume` 限具有豪车和商品写权限的员工。请求含目标版 `revision`、当前商品引用 `salesVersionId`、非空 `reason`（去除两端空格后 1 至 300 字符）、`confirmed:true` 及 `idempotencyKey`。同套餐内串行校验，事务内按指定版本修改状态和修订号并留痕，原配置与快照不变。恢复前重新核对已发布快照及文书。返回该版本记录，操作后按版本重读。当前引用变化、目标修订号或状态不符返回 409，幂等键同键异载拒绝。草稿和已归档版本无此操作。
- 客户目录、新申请、展示设置、商品图册和新车源匹配均先确定套餐最近发布记录，再判断其启用状态。停用当前版本时原商品停止对客展示与新申请，禁止自动降版。恢复后仍按原设置和资格检查。移除单一已发布版约束的迁移仅更新数据库约束和索引，不改存量版本、上下架、申请、合同或账单。

## 新版抽卡到期入账 1.4.57

- 已复核且客户确认、来源未变化时，具有结算写权限的财务或管理员可在 `POST /admin/luxury/blind-box/orders/:orderId/maturity` 执行 `EXECUTE`。仅收 `action`、`confirmed: true`、`revision`、`sourceHash`、`idempotencyKey`。校验交易开关、版本、原订单、角色、复核人员、原始凭据和已确认的收车、账务数据。禁止客户端指定金额、扣款或退款来源。
- 同一事务写入不可改写的 `DRAW_MATURITY` 结算及事件、有差额才生成的 `BLIND_BOX_MINIMUM` 账单、按原支付分拆的保证金冲抵和待退义务。保证金冲抵不写现金收款。不同支付、过往冲抵、已退金额和预留余额分别核对。补差不计积分。订单进入结算中，实际支付、原路退款及其核验仍走原有独立流程。
- 后台 `GET` 同一路径或客户本人从原小程序 `GET /customer/luxury/blind-box/orders/:orderId/maturity?posting=1` 查询。状态为 `EXECUTED` 时保留原确认的 `amounts`，另提供 `posting`。确认及入账时刻 `confirmedAt`、`postedAt`，退款截止 `refundDueAt` 均为毫秒时间戳。无应退款或工作日日历不全时截止时间为空。金额 `appliedFen`、`unpaidFen`、`returnedFen`、`refundPendingFen` 均为整数分。尚需支付时才提供本单 `chargeBillId`，付款请求及回执均复核保证金冲抵后的差额。客户不带 `posting=1` 时保持原字段集合。
- 待退义务从实际还车后客户确认时起算 7 个工作日。退款须凭原支付和退款义务核验，实际到账以核验后的回执为准。入账后本单已核实的保证金退款不改变历史用车日历，也不恢复交付资格。

## 新版抽卡最低付费与保证金核对 1.4.38

- `GET /admin/luxury/blind-box/orders/:id/maturity` 需要豪车结算读权限。仅适用 `BLIND_BOX_FLEX_30D_V1`。实际交车、实际收车、暂停履行、已付月份或保证金凭据不能对应时，返回待核对项目或拒绝报价。履行中、未实际收回、续费未结或其他账务未清时不得据此提交。
- 同路径 `POST` 需要财务或管理员的豪车结算写权限和交易开关。所有写命令传 `action, revision, sourceHash, idempotencyKey`，串行核对来源及版本。初核 `PROPOSE` 加核定类型 `cause`（`FULFILLED`、`CUSTOMER`、`SUPPLIER`、`RELEASED`）、免计金额 `excludedFen`、对客说明 `note`、1 至 6 份 `evidenceFileIds`。收车异常或到期失效且缺少提醒时不直接归责客户。另一位工作人员 `REVIEW` 后才向本人展示并通知。确认前 `WITHDRAW` 须注明 `note`。同一订单下 `GET maturity/files/:fileId` 校验当前凭据、归属、文件摘要与读权限。
- `GET /customer/luxury/blind-box/orders/:id/maturity` 限本小程序及订单本人。仅提供核对所需收支、时长与说明，不下发后台人员、附件、交易流水号及审核记录。客户主动 `POST` 同一路径，确认用 `ACCEPT` 和 `confirmed:true`，异议用 `OBJECT` 和 `note`。异议后须重新初核、独立复核，旧确认失效。打开页面、读取提醒均无确认效力。
- 金额为整数分。差额取签约月费三倍减去已付订阅费后的非负数，再扣已核实免计。保证金实收扣除既往冲抵、实退与预留后才可用于本次补差。未用时长和其中已付时长分别展示。此版仅核对明细，未发起真实冲抵、补账或退款。

## 随机抽卡的到期提醒与查看记录 1.4.37

- `GET /api/customer/luxury/blind-box/orders/:id/segments` 和对应的 `/api/admin/...` 仅为累计 30 天计月的新签抽卡订单增加 `expiryNotices[]`。每行包含 `notificationId,stage,title,content,sentAt,readAt,expiresAt,totalLeftMs,paidLeftMs`，时间和时长均为毫秒，未读为 `readAt:null`。按发送时间降序，保留发送当时的余额。当前余额只读 `balance`。客户仅可查看本小程序本人的订单。运营仍需原有读取权限。
- 订阅从首次实际交付日起算。距到期大于 7 天且不超过 30 天、距到期大于零且不超过 7 天是两个默认站内提醒窗口，分别记为 `stage=30` 和 `7`。错过第一窗口不补发两条。只处理已生效且仍有余额的订单。扫描遵循原抽卡交易开关，测试环境不启动定时器。发送前在原单下重新核对签约版本、使用凭据、余额及截止时间。通知、不可变来源和审计同一事务写入，每单每窗口至多一次。
- `GET /api/customer/luxury/blind-box/rotation-notices` 附带可选 `expiryItems`。同一订单的未读提醒只返回一项 `orderId,expiresAt`，按到期先后排列。主驾封面和「用车」复用原请求，不在首页展示订单、金额或余额。查阅和标记已读与轮换签收分开。到期后不再显示待办，仍可在订单查看历史。
- 沿用 `POST /api/customer/notifications/:id/read`。服务端核对所属客户、来源应用与订单，重复查看保留首次记录。客户端仅在主动标记后显示已读。已读不代表同意结算。此操作不产生账单、不冲抵保证金、不更改订阅或库存。

## 随机抽卡指定车直接交还与暂停 1.4.35

仅适用 `BLIND_BOX_FLEX_30D_V1`。沿用订单、暂停、恢复、指定换车交接与返程配车接口。金额为整数分，`pauseAt`、`pausedAt`、`exchangeReturnedAt` 等时间字段为 Unix 毫秒。

- 指定车在用时，`GET /api/{customer|admin}/luxury/blind-box/orders/:orderId/flex-pause` 可返回 `designatedDueAt`。落在可预约区间内的约定归还时刻可作 `directAt`。仍需客户申请、至少提前 72 小时、平台确认和连续实际使用满 30 天。原套餐车与指定车的连续用车时长合并计算，交接空档不计时。
- 平台确认直接交还后，指定记录及交接信息提供 `pauseAt`，停止准备新返程车。指定车归还登记完成后，核实三段交接、实际 VIN、当前订单及原签套餐。当实际收车满足计划时，暂停事件使用指定车归还凭证和时间，不使用之前交还套餐车的时间。原返程预留或未实交配车在同一事务释放。已发生的换车费用独立核算。交接返回 `pausedAt`，列表以 `transferStage=PAUSED` 记录本次换车的结束方式。
- 供方原因或不能按约接收时，实际归还后运营端提供 `REVIEW` 与 `exchangeReturnedAt`。正常返程继续交付，仅核实特殊原因时可提交 `EXCUSE`。需原始证据、原因、说明及匹配的修订号、来源摘要、幂等键。客户不能自行豁免。暂停按实际回收记录生效，不套用自主暂停门槛与七天等待。需另核的无法接收期间保留独立依据。
- 恢复仍需预约并按原套餐库存重新免费首抽，先用已付余额。余额用完且已具备继续履约条件后，才可预付下一月。暂停申请与批准本身不释放车辆、不生成账单，也不重置计时。历史规则和已签文书保持原样。

## 随机抽卡指定换车期间的续月 1.4.34

仅适用于新版按累计用车时长计月的抽卡订阅。小程序在指定车交接记录中显示「订阅余额与续月」。`GET /api/{customer|admin}/luxury/blind-box/orders/:orderId/advance` 沿用原接口，存在有效续费依据时返回 `kind`、`sequence`、`amountFen`、`until`。新增三种续费用途，沿用原有的 ACTIVE、ROTATION、RESUME 及等待、已预付、暂停、结束状态。

| kind | 继续用车依据 |
| --- | --- |
| OUTBOUND | 套餐车已实际收回，指定换车确认有效，已到交接时间且指定车仍可交付 |
| DESIGNATED | 指定车已实际交付，客户仍持有该车且在约定使用期内 |
| RECOVERY | 指定车已实际收回，返程配车、档期和交车材料均可用 |

续月只生成原签月费的 SUBSCRIPTION 账单。已付余额未用尽时不再收费。已批准的暂停时点、有效期和当次交接期限均限制续费窗口。客户端不提交用途或价格，服务端对订单归属、实车交接依据、签约快照和库存状态重新核验。指定费与换用服务费另行支付，续月不重复收取。

用量视图在指定车实际使用中返回 `balance.designatedDueAt`，按经确认的指定归还时间显示。月里程沿实际交接分段核对，交接间隔不扣时长。指定换车不重启订阅月，不允许用其他产品的里程包抵扣。旧版合同按各自原签版本核算。

## 随机抽卡的主动指定换车与返程 1.4.33

- `GET /api/customer/luxury/blind-box/designation-orders` 按当前小程序、本人订单及签约版本读取可办理订单。新版按实际交付、已付可用余额、有效期及已批准暂停时间计算可用范围。R4 沿用原签用车段。
- `GET /api/customer/luxury/blind-box/orders/:orderId/designations` 在新版可办理时增加 `current.paidUntil`，表示持续用车时本期已付余额的预计用尽时间，不能用作新的用车截止或续费成功凭证。指定期间仍为 3 至 14 个完整 24 小时，按每天 99,900 分另收整次服务费 80,000 分，运输独立列示。指定跨过已付余额时须单独提示续月，指定费不代替基础月费。
- 配车单列表 `items[].vehicleUse` 通过实车交付和交还区分 `PENDING`、`ACTIVE` 和 `RETURNED`。交还后旧配车单不得再作为当前用车。恢复套餐车辆时以返程车源、确认时冻结的用量、实车接收及交付重新核验，交接空档不消耗订阅用量，同月已用里程继续累计。
- 年历按签约版本与真实占用显示初始、轮换、暂停后恢复、指定换出和套餐返程。B03、B04、B05 与交还凭证在各自签约版本内核验，历史签据不更新。

## 随机抽卡的实车交还与轮换超期复核 1.4.32

沿用 /api/admin/luxury/blind-box/orders/:id/custodies/:custodyId/rotation-settlement 的读取、试算与确认操作。新版订单以首次实交和签署档位确定有效期，按每次实际交付前的历史用量核对该次交付可用的截止时点，不能以首次预约结束时间或合同生效加 12 个月代替。旧版继续使用原合同和原用车段期限。确认与支付复核都验证真实交还、原车留用覆盖、通知签收、候选与交接、供方原因排除和责任凭据。已核定结果的来源摘要保持原格式。

GET /api/customer/luxury/blind-box/orders/:id/rotation-settlements 在原结果上增加 notices 和 exclusions，与后台核算一致。notices 只返回 receivedAt、deadlineAt、exchangeAt、endsAt、timely。exclusions 只返回 startsAt、endsAt 及 kind，不返回内部备注、附件引用或核验人。时间为 ISO 字符串。events 中的 dueAt 和 endAt 仍为毫秒时间戳，amountFen 为整数分。免计记录之间可以重叠，展示的排除总时长以 events 去重后的 excludedMinutes 为准。未经许可的超期责任款不计积分或租金分成。

## 随机抽卡的原车留用 1.4.31

新版 30 天计月订单使用 GET /api/{customer|admin}/luxury/blind-box/orders/:id/flex-stay。返回 state、actions、revision、sourceHash、startsAt、requestThrough、endsAt 和 estimatedFen 等。起点取实车轮换截止或已生效的留用届满时刻，申请不得超出该段剩余权益、有效期或已确认的更早暂停安排。时间为 Unix 毫秒，费用为整数分。运营端按权限查看订单和实车，客户仅能读取所属应用本人的订单。

POST 同路径须携带 action、revision、sourceHash 和 idempotencyKey。客户 REQUEST 提交 endsAt，报价前可 WITHDRAW。运营 DECLINE 提供 reason，或在复核合格车源与交接安排后 OFFER 提供 handoverLocation，生成独立留用报价，随后由客户通过原有 retentions 流程确认并签署 B04。操作留痕并核验版本、归属和业务开关。申请、运营报价和支付订阅费均不能代替双方确认及所需签署。

余额中的 rotationAt 表示本车满 720 小时的原始时间，retainedUntil 单列有效留用期限。判断留用中能否开启下一付费月时，复核本车、本次交付与有效签署档案的对应关系。实际留用仍占订阅时长，另按每天 999 元按实际分钟合计计租，不收 800 元服务费，不适用超期宽限。留用结束不会自动延长订阅有效期。

## 随机抽卡的恢复预约与再次交付 1.4.30

只适用已签累计 30 天计月条款的随机抽卡订单。GET /api/{customer|admin}/luxury/blind-box/orders/:id/flex-resume 根据归属或运营权限返回 state、actions、revision、sourceHash、普通和稀缺预约窗口 window 与 rareWindow、剩余总时长 totalLeftMs、已付未用 paidLeftMs、到期时点及适用的预约和配车信息。客户响应不返回内部库存清单。普通预约使用有效排期日历提前 3 个工作日，稀缺安排提前 7 个自然日。正常暂停还需满足自实际收车起至少 7 天。按证据核准的非自愿中断另行处理。无可用日历或到期后不得开放相应预约。

POST 同路径要求 action、revision、sourceHash 和 idempotencyKey。客户 REQUEST 提交 plannedAt（毫秒时间戳）、location 及 scarce，待确认可 WITHDRAW。运营 APPROVE 填 receiver 和 returnLocation，复查时间、原签套餐范围与车源并事务内预留车辆，创建可免费首抽的配车单。运营 DECLINE 须说明 reason，已批准但车辆尚未确认时可 CANCEL 并说明 reason，释放相应占用。撤回与取消仅针对本次预约，保持暂停。不同操作不可复用幂等键。

恢复首抽允许再次取得之前真实交还的车辆。配车、签署或大致安排均不能启动计时。交付时重验交还证据、预约、确认单、车源及已付款项。先续用已付时长和本期里程，实际交还至再次实交之间的间隔不计用车。余额为零时，约定时间已到、车辆已确认并完成必要签署后，才允许在交付前另行预付一个月。交付重启该次连续启用及该车的 720 小时周期，绝不推迟原到期时间。

## 随机抽卡预约暂停与实车收回 1.4.29

仅适用于新版累计 30 天计月的抽卡订单。历史抽卡仍走原 `/pause`，主驾接口和已签版本不变。客户端和运营端分别使用 `/api/customer/luxury/blind-box/orders/:id/flex-pause` 与 `/api/admin/luxury/blind-box/orders/:id/flex-pause`。

- GET 返回 `state/actions/revision/sourceHash/asOf`、可约时间窗 `window`、可直接交还的轮换时点 `directAt` 和已确认的交还安排。时间使用 Unix 毫秒。仅已核实暂停才返回实际生效时间及最早恢复时点。
- POST 携带当前 `revision/sourceHash/idempotencyKey/action`。客户 `REQUEST` 提交 `plannedAt`，应至少提前 72 小时，交还时本次连续实际用车至少 30 天且仍有余量。跨实车累计，轮换不停表。待处理可 `WITHDRAW`。运营 `APPROVE` 填 `location/receiver`，或 `DECLINE` 填 `reason`。批准安排不改变余额。交易总闸、角色、应用及订单归属均校验。过期版本、来源或状态冲突返回 409。
- `SEGMENT_RETURN` 实车收回时在同一事务内核对安排、连续用车和交接记录，符合条件追加 `RECEIVE`。保留未用时长和当期里程，正常自主暂停至少 7 天，暂停不顺延到期日。无有效安排等异常实收进入 `REVIEW`，不阻止实际还车。运营核实供方原因或拒收后，提交 `EXCUSE`、`cause=SUPPLIER|REFUSED_RETURN`、`reason` 及 1–6 份原始证据 `fileIds`。该入口不办理解约、不裁定拒收前争议时长。暂停动作不发起收费或预扣下一月。

## 随机抽卡实际轮换、续月与余额 1.4.28

仅适用于新版 `BLIND_BOX_FLEX_30D_V1` 已签订阅。旧版继续按原快照执行，主驾不受影响。金额均为整数分，时长为毫秒，`asOf`、`firstAt`、`expiresAt`、`rotationAt` 等为时间戳，未发生时为 null。

- `GET /api/{customer|admin}/luxury/blind-box/orders/:id/segments` 返回本单服务月。新版增加 `balance`，其中 `paidLeftMs` 已包含在 `totalLeftMs` 内，`continuousMs` 跨正常换车累计，`rotationAt` 以当前车的实际交付起算。服务月展示已核对里程和待核对状态，不按已付月数提前开启里程周期。
- `GET /api/{customer|admin}/luxury/blind-box/orders/:id/advance` 只读。未到续费、尚待交接、暂停、结束或需复核分别返回 `PREPAID`、`WAITING`、`PAUSED`、`CLOSED`、`REVIEW`。可续月的 `DUE` 返回 `sourceHash`，已出账的 `PENDING` 返回 `billId`。这两种状态均含 `sequence`、`amountFen`、`until` 与 `enabled`。业务与收款两项开关同时启用，才可发起续费。
- `POST /api/customer/luxury/blind-box/orders/:id/advance` 仅收 `sequence`（2 至 12）、`sourceHash` 和 `idempotencyKey`。按客户与原小程序核对原签档位、当前交还和后续用车依据，返回 `billId`、`sequence`、`amountFen`。同一请求重放返回原结果，参数冲突拒绝。同一订单一期仅一份账单。仅生成账单不增加已付余额，确认支付走既有支付接口及回调验签。
- 未交还且已达本车轮换时间时，签署新车文件或确认抽取不能单独触发续费。换车须核对收车记录、有效配车、车辆占用和签署材料。实际用车满 30 天才耗尽一个订阅月。留用、暂停及指定换用不得通过续月代办。

## 豪车工作台分档定价与自选车池 1.4.27

### 主驾

- 第三版主驾定价继续使用同一个产品版本。配置 `termMonthlyFees` 时，`months` 为 3，`monthlyFeeAmount` 与 3 个月档一致。映射键只能为 `3`、`6`、`12`，月费均为正整数分且严格递减。可另传同样三键的 `termDepositAmounts`，每档为正整数分，首月订阅费与对应保证金合计不超过 2147483647 分。缺失整个保证金映射时，各档仍取该档月费的两倍。其他业务或单档定价不能带分档保证金。
- 定价草稿按当前 revision 编辑，已发布版本另建草稿。发布定价和发布主驾商品分别核验来源与权限。新商品冻结月费及保证金，当期交易按选中档取价。变价不重算历史合同，不接受由客户端决定应收金额。
- 在 `GET /public/luxury/maincar-offers` 及详情中，历史同一主驾的各档若分开发布，可多返回只读 `publishedTerms`，每项含 `months`、`monthlyFeeAmount`、`depositAmount`。限同一产品、同一商品、其余冻结条款匹配、商品及对应定价均已发布、按档去重并通过价格校验的连续版本。停用定价不参与。禁止按车型名称、其他商品、草稿或缺失费用拼接申请。该数组不改变已签约快照和申请开关，不构造新签约依据。运营侧可用车清单不进入客户响应。

### 随机抽卡

- `GET /admin/luxury/blind-box/packages/:key` 的新规则版本返回 `pool`。其中 `rows` 是当前选择，`templates` 是初始建议，`choices` 为候选档案，`otherDraft` 为可调整的另一套餐草稿。按 `checkedAt` 至 `through` 的 720 小时核验已关联年款，`registered` 与 `available` 分列。未关联且有登记车的 `available` 为 null，保存后重读。目录准入、库存核验、交付锁定相互独立，发布目录不会建立车辆占用。实际抽取和付费指定须按签约范围与请求用车窗口复核可用库存。
- `POST /admin/luxury/blind-box/packages/:key/versions/:versionId/edit` 可提交含 `poolRows` 的新版配置，传统 `poolMappings` 与 `designatedModelIds` 此时传空数组。最多 100 行，每行含 `modelId`、`year`、`random`、`designated`。模板行可含 `reference`，草稿可保留待补齐的模板关联。换年款须重新选中匹配的真实档案。相同档案或同车型年款重复、错误映射、空随机范围、未核定的指定资格和未通过的文书分别校验。已转换草稿不能用旧式全量模板覆盖。
- `POST /admin/luxury/blind-box/packages/:key/versions/:versionId/pool-transfer` 接受 `idempotencyKey`、`revision`、`targetVersionId`、`targetRevision`、`modelId`、`keepDesignated`。沿用豪车与商品写权限，校验两边最新草稿并在一个事务内记录调整和审计。允许保留原包内已有的付费指定资格。移除只改所属版本配置，不移除车型档案或实车。
- 发布形成 `MANAGED_V1` 范围快照。随机与付费指定独立维护，跨包指定继续按合同核验。目录区分 `randomYearCount` 和 `designatedModels`。旧版固定模板、原合同快照以及已生效的价格均保留。

## 新版随机抽卡首次实际交付 1.4.26

新签抽卡订单的配车披露、配车签署与实际交接沿用现有订单入口，按冻结的 B01、B02 及适用的 B03 校验。仅实际交接产生用车时长。原签 R4 仍按原用车段结算。

`GET /{customer|admin}/luxury/blind-box/orders/:orderId/segments` 对新版返回 `ruleVersionId`、`balance`，其中 `firstAt` 和 `expiresAt` 在首次实际交付前均为空。时间点和余额均为毫秒。总余量 `totalLeftMs` 与已付余量 `paidLeftMs` 分列。本人查询不含内部配车依据，按客户及小程序隔离。首月按实际交付起累计 30 天计量。

## 新版随机抽卡工作台与发布 1.4.25

沿用 `/admin/luxury/blind-box/packages`。配置页面为 `#luxury-product-workbench?line=blind-box`。后台创建新草稿显式传 `ruleVersionId=BLIND_BOX_FLEX_30D_V1`，跨版本追加不得沿用旧文书。未传版本的既有命令按原规则处理，历史签约快照不改写。

- `POST /r5/document-drafts` 需要豪车写入和文书写入权限，传 `idempotencyKey`。登记 B01 至 B08 与 N01 的已校验文本或复用同内容版本。启用仍须逐份核对版本及正文摘要。
- `POST /:key/versions/:versionId/pool-archives` 需要豪车写入及车型写入权限，接收 `revision`、`idempotencyKey`、`confirmed=true` 和 `entries[]`。每项包含 `reference,brand,name,year,modelId`。仅能关联唯一匹配，或在确无匹配且人工确认时以空 ID 新增清单中的燃油车型。拒绝跨包、错年款、覆盖已关联项、重复行和并发版本变化。一个事务内写入车型、草稿及审计，保留原有车辆与库存。
- 详情只返回当前版本匹配的启用文书，须知缺失或不一致时列出 `DRAW_NOTICE_REQUIRED`。发布时再次检查受控正文、定价、里程及全部车型映射。豪车小程序目录仅展示已发布且文书仍可核对的版本。目录可读与开放申请分别控制。

## 新版随机抽卡目录及申请须知 1.4.24

仅新版套餐返回 `tiers`，顺序为 3、6、12 个月。每档含 `subscriptionMonths`、`entitlementDays`、`validityMonths`、`daysPerMonth`、`minimumMonths`、`payment`、`pauseNoticeHours` 和 `minimumPauseDays`。申请使用独立的 `luxury-draw-application` 已发布文书。提交、预留、报价和签署均按订单套餐规则核验版本及客户同意。主驾、旧抽卡的须知类型和旧请求结构保持原样。档位与历史字段不能混传。

## 新版随机抽卡首期规则 1.4.23

新版仅接受 `ruleVersionId=BLIND_BOX_FLEX_30D_V1` 和 `subscriptionMonths=3|6|12`，与原 `segmentMonths` 请求互斥。要求套餐冻结规则和申请版本一致，不能自行改变产品版本。原预约表的月数字段在新版中存所选档位。新版报价的 `subscription` 记录总天数、档位、有效期和暂停规则，首期只含首月和履约保证金，首台车先按 720 小时核对。总有效期在首次实际交付后起算，不用签署日或预留日代替。此阶段未开放新版套餐发布。

## 已签 R4 提前收车里程 1.4.22

适用原签 R4 的首段。B08 核准后，里程期间读取实际收车截止和核定额度，返回 `effectiveEndAt`、`baseAllowanceKm`、`contractBaseAllowanceKm` 和 `approvedDrawPause`。保留原合同日历和额度。结算校验原签快照、实际交接表显、审批事件和原始用车段，不允许将未审批的暂停申请或篡改的表显作为依据。新版抽卡独立办理。

## R4 抽卡订阅的暂停办理 1.4.21

仅限可核验原签 R4、按服务月对应日及整段预付的首段。新签和存量均按适用的抽卡合同执行，不套用主驾的 30 天月付规则。客户在本人豪车应用内读写 `/customer/luxury/blind-box/orders/:id/pause`，后台在 `/admin/luxury/blind-box/orders/:id/pause` 查询和办理，分别需要 `luxury.read` 和 `luxury.write`。

- GET 返回 `policy=R4_B08_PAUSE_V1`、`enabled`、`revision`、`sourceHash`、`state`、`actions`、`blocked`、`hasReturned`、`preview`、`consent`、`effectiveAt`、`total`、`expiresAt`、`depositFen` 及 `history`。交易关闭时仍可查记录，动作列表为空。客户不返回操作人员 ID、订单 ID、VIN、支付流水和原始凭据。
- POST 只接受 `action`、`revision`、`sourceHash`、`idempotencyKey` 与动作所需的附加字段。客户可发起 REQUEST、WITHDRAW 或在实际收车后 CONFIRM，确认必须带 `voluntary=true`。后台 ARRANGE、DECLINE、APPROVE 必须附带 `reason`，1 至 400 字，客户可见。不同意或撤回均不改变已发生的实车交接。
- `preview` 包括本段计租月数、剩余资格、未开始的预付月数、末月天数与里程额度，以及已付、已用和保留金额。金额为整数分，时间为 Unix 毫秒。未经核实不提供肯定结论。自愿确认的依据包含文案、原签条款、实际收车、里程及实收凭证摘要。依据变化须重新核对。
- 批准只按实收车时间记录暂停，在同一事务内撤销本段未使用的未来里程预排，保留既有读数、账单、保证金与历史。此操作不执行扣款、退款、重新签署或恢复交车。按订单加锁，版本冲突与幂等键内容冲突返回 409。审计、通知和不可覆盖的办理记录随事务写入。

## 随机抽卡的客户用车指南与服务月入口 1.4.20

首页的随机抽卡入口在套餐未开放时提供三篇只读说明。指南不读取客户信息，不触发库存、签约、抽卡、预约或支付。

`GET /customer/luxury/blind-box/orders/:id/allocations` 在原有 `items` 之外返回 `serviceCalendarVersion: 1`。客户端只在来源应用、登录用户和订单仍匹配、配车单适用原 R4 且该字段等于数字 1 时显示服务月入口。旧接口无此字段时维持原界面。入口读取 `GET /customer/luxury/blind-box/orders/:id/segments` 的客户视图，不接受运营视图或未识别结构。跨客户返回 404。服务月仅作回看，提前还车或供车空档不触发自动扣费。

## 随机抽卡的里程核对时点 1.4.19

按原 R4 新建首段实车交付时，里程期快照附带 `drawClock`。原签预约界限、签署交付标识、实际起点与各服务月序号一并校验。服务月从实际交付时刻按北京时间对应日计算，月末缺日取当月末日。服务月和同一 VIN 的 720 小时轮换独立计时。换车不重置额度，跨车按每辆车的表数差分别汇总。历史日期记录仍按归档值读取，缺少实际计时证据的 R4 不开放新自动申报和结算。

沿用现有用量接口。新计时记录增加 `effectiveEndAt`（UTC ISO 8601 时间），日期字段保留。客户提交分段表数沿用 `POST /customer/usage-segments/:id/readings`。持续使用时从月界起开放申报，取证应在月界所在北京时间自然日且不早于该时刻。实车归还已有签署交接读数时不重复申报。归还恰逢月界时只关闭本月，下一月不保留零时长里程。仅允许来源小程序内本人的对应里程段提交。同段同证据可幂等重试，不允许跨段复用，不增加文件下载权限。

`POST /admin/usage-periods/:id/settle` 复核原签、实车和每辆车的月界证据。不满整月、超出原预约边界或交接不连续，不据此自动结清整月。来源不符返回 `BLIND_BOX_MONTH_EVIDENCE` 或 `BLIND_BOX_CLOCK_SOURCE`。C03 核对沿用同一时间来源。历史已结算记录、主驾和其他产品的计费规则不变。

## 随机抽卡服务月核对 1.4.18

`GET /admin/luxury/blind-box/orders/:id/segments` 需要 `luxury.read`。`GET /customer/luxury/blind-box/orders/:id/segments` 仅返回当前客户及当前豪车小程序自己的合同，省略内部订单号和预约编号。只接受已签归档的原 R4 抽卡订单，校验 B01 原签总月数、B02/B03 档案、指定用车和各次实车交还。未交付不开始计月。无写操作、无自动收费、无库存或积分变更。

返回 `effective`、`expiresAt`、`expired`、`total`、`minimum`、`kilometers` 与 `segments`。所有时点为 UTC 毫秒，业务月按北京时间原始交付日划分，缺日取月末，起含止不含。每段有预约起止 `reservedFrom/limit`、原订月数、实际首次交车 `first`、段末实际收车 `returned`、状态、`flags` 和 `months`。每服务月记录边界、日数、交接区段数、状态及可核对里程额度。720 小时轮换独立计算。

`voluntary` 只表示客户自愿归还并保留资格时的试算，不推定责任。尚未归还、交接有空档、实际起租导致服务月超出预约、段后占用等情况不提供余额试算。首尾不满整天时不代选天数，折算里程显示待核。已届满不得以试算余量自动续用。本版从原签首次用车段读取，未开通暂停确认、再次预约和费用结算。

## 主驾场景补差制单 1.4.17

`POST /admin/partner-settlements/owners/:ownerId/scene-rent` 需要结算编制、查看和已复核收款账户的查看权限。提交 `revision=0`、`idempotencyKey`、`accountVersionId` 与 1 至 20 项 `items`。每项仅传 `vehicleId`、`assignmentId`、`agreementVersionId`、`quoteId` 和原试算 `sourceHash`。不接受金额、比例、账期、客户身份、付款流水和费用类型。

服务端逐项重验 1.4.16 的原签、交接、报价、收款及冲减，按报价取对应补差行。只有同合作商、同签约双方、同一已结束的收款月才能并单。每笔原账单的补差只允许占用一次。以 `C03_SCENE` 冻结对应账单和配车证据。试算行的 `posting.state` 在占用后为 `CLAIMED`。草稿撤回或复核退回保留原记录、释放本次占用。原手工分配与补差制单互斥。服务费和运输费单列，延期不重复计入。

沿用 C04 的提交、双方确认凭证、独立复核及逐行付款流程。合作商本人从 1.4.15 的只读详情查看已复核的原预约 `SCENE` 或签约延期 `EXTENSION`。摘要含收款月、实际履约、约定区间、原订和核定天数、日补差、补差冲减、核定基数、原签比例及应付进度。无客户、内部订单、支付标识、收款凭证或其他合作商信息。

## 主驾场景补差分成试算 1.4.16

实车履约清单在场景车记录上返回 `canReviewScene`。合作业务的经办人发起 `GET /admin/partners/:ownerId/scene-rent?agreementVersionId=…&vehicleId=…&assignmentId=…`。沿用履约核对的权限与事务内身份校验。三个参数均必填，不允许传金额、比例或客户资料。按已关闭的实际交接、原签 C03 及该车签署范围查找，其他合作商、车辆、订单类型或主驾交接均不可代查。

返回归属与履约摘要、`result.state`。仅 `READY` 含 `lines`。原预约 `SCENE` 与另签的 `EXTENSION` 分账展示，以各账单实收核对收款月份。单行包括原报价及账单标识、约定与核定天数、日补差、实收总额、原补差、补差冲减、服务费、运输费原额与净额、总冲减、补差净额、双方分成、归集摘要与月份状态。金额以分计。原签按实际 VIN 归属才试算，按附件认定 `MANUAL`、约定排除 `EXCLUDED`、供方换车 `PROVIDER`、无补差 `ZERO`、费用待核 `REVIEW`、收退款不符或重复归集 `FUNDS` 均不返回金额。凭证或交接相互矛盾时返回冲突。

提前交还以实际收车时间、客户确认、财务独立复核和执行后的冲减为准。只扣补差部分，运输费冲减另列。通过原支付关联退款义务，原路退款完成不再冲减一次。该接口不推定迟还、责任争议、其他临时费用的分成，不写结算单、不付费，也不返回客户、支付流水或核验材料。

## 合作商逐车核对 1.4.15

`GET /owner-h5/owners/:ownerId/settlements/:id` 沿用只读会话与实时查看授权。仅展示本方已复核的单据。C04 详情核验双方确认凭证、已确认的单据摘要和逐车金额。保留 `paymentProgress` 与 `recoveryProgress`，旧结算单沿用原行结构。

- 已确认的月结行只返回 `id`、`category`、`payableAmount`、`explanation` 和 `summary`。汇总包含车牌、协议编号和版本、对账日。固定保底 `FIXED` 与更正 `FIXED_ADJUSTMENT` 列明自然月天数、月保底额、应计、暂停、待核及其中可供空置时长和待核上限。待核上限不计入本次应付。
- 分成 `BASE`、`DESIGNATION`、`RETENTION` 和 `DESIGNATION_ADJUSTMENT` 按原签版本展示 `rateBps`、原收款月 `postedMonth`、`basisFen` 及本车 `periods`。基础月租列出服务月和各段基数、应分。留用只列经确认的实际分钟。更正行提供次数和调整前后应付，指定调减另列调整前后基数。
- 适用分次付款的行给出 `balance`，含 `paidFen`、`offsetFen`、`unpaidFen` 与可空的 `dueOn`。待复核和处理中款项仍在待付内。负数调减按整张单据核对返还及抵销。全部金额为整数分，比例为基点，固定保底时长为毫秒，区间界面使用北京时间。
- 月结明细不传客户、订单、VIN、原收款、内部凭证、其他合作商和完整银行账号。授权撤销或版本变化后不可继续读取。无新增写接口，不改变历史应付。

## 指定租金后续调整 1.4.14

`GET /admin/partner-settlements/:id/additional-adjustment?lineId=…` 要求结算查看权限。从已复核的指定租金行或其最近一张已复核的调整单进入，核对原始分成和最新核定。返回 `revision`、`statementHash`、`originalLineId`、`sourceHash`、核定时间和金额。状态 `READY` 可编制，`UNCHANGED` 未核减租金，`CLAIMED` 已有关联调整并返回 `successorId`。不返回原始收款、客户或账户数据。

`POST /admin/partner-settlements/:id/additional-adjustment` 另需结算编制和账户查看权限。仅传上述四个定位与核对字段、`accountVersionId` 和 `idempotencyKey`。返回调整草稿的 `id`、`revision`、`status`、整数分 `payableAmount` 及 `statementHash`。调整归入 B07 复核所在的北京时间自然月，关联原收款月、原单、原签实际车、支付及核销依据，原单不修改。

- `C03_ADJUSTMENT` 每次对应一笔原明细。已核定净租金的前后差额写入 `sourceShareAmount`，原分成比例下两次累计应分的差额写入 `payableAmount`。服务与运输核减分列。客户退款回执不会再次冲减。无分成差额的尾分变化只更正归集依据。
- 原单摘要、试算或流程版本过期时阻止提交。重复制单返回 `C04_DUPLICATE`。双方凭证、独立复核、退回释放及只读原件沿用 C04。历史原单按当时的 B07 验证，未复核草稿使用最新核定。留用与基础月租不适用本入口。
- 调减单复核通过后，沿用 `recoveries` 按原付款逐行返还，或按同一双方、已确认且无异议的应付余额核对抵销。未完成核对返回 `C04_ADJUSTMENT_PENDING`，限制原行新增付款，保留既有回单核对。不得凭调减自动扣款。
- 先应用 `202612140006_luxury_c04_designation_adjustment`。若回退旧服务，应先暂停新入口和关联付款，确保存量调整继续可核验，保留原凭证及数据库约束。

## 指定与留用租金分成制单 1.4.13

`GET /admin/partners/:ownerId/additional-rent` 在已核定结果中增加 `result.posting`。按原收款及实际核销的北京时间判断所属自然月。`ELIGIBLE` 和 `OPEN` 带 `month`，分别表示可编制及收款月未结束。`CHECK` 为归属待核，`CLAIMED` 为原租金已被占用。试算不返回原始支付流水和内部结算附件。

`POST /admin/partner-settlements/owners/:ownerId/additional-rent` 需要结算查看与编制、收款账户查看权限。提交 `revision=0`、`idempotencyKey`、本合作商的 `accountVersionId` 和 1 至 20 个 `items`。每项仅传 `kind`（`DESIGNATION` 付费指定或 `RETENTION` 原车留用）、`vehicleId`、`agreementVersionId`、`assignmentId`、`sourceHash`。同单限同一收款月、同一签约双方。返回 `id`、`revision`、`status=DRAFT`、整数分 `payableAmount` 和 `statementHash`。

- `C03_ADDITIONAL` 每张附加账单的租金仅能占用一次，与旧版收款制单互斥。核对原签版本、实际交付及归还、实收及有效核销、已确认结算与原账单。已核减的指定租金不因退款回执再次冲减。服务费、运输费单列，轮换和超期责任不参与分成。
- 变更、重放、退回、独立复核、双方凭证及收款账户沿用 C04。原依据变化返回 `C04_PREVIEW_CHANGED`，重复占用返回 `C04_DUPLICATE`。无付款查看权限的明细屏蔽收款流水。保留原交接、原费率与核减依据，本单不受理手工改价或前期调整。
- 先应用 `202612140005_luxury_c04_additional`。如回退到不识别新来源的版本，须先停用入口并处理存量单据，保留已归档快照和数据库约束。

## 基础月租分成制单 1.4.12

`GET /admin/partners/:ownerId/service-rent` 的已核月份增加 `posting`。按原租金到账和实际保证金核销的北京时间确定收款自然月。`ELIGIBLE` 和 `OPEN` 带 `month`，分别表示可制单和收款月未结束。`CHECK` 表示归属待核，`CLAIMED` 表示本车在该原签约定下的原账单已有草稿或已提交的明细。预约、未完整交接、非租金、跨月分笔未明确分配或部分收款不得直接出单。

`POST /admin/partner-settlements/owners/:ownerId/base-rent` 需要结算查看与编制、收款账户查看权限。提交 `revision=0`、`idempotencyKey`、本合作商的 `accountVersionId` 及 1 至 20 个 `items`。每项仅传试算的 `vehicleId`、`agreementVersionId`、`assignmentId`、服务月序号 `month` 和 `sourceHash`。同单须为同收款月、同签约双方。返回 `id`、`revision`、`status=DRAFT`、整数分 `payableAmount` 和 `statementHash`。

- `C03_BASE` 对原租金账单、签约版本和车辆唯一。相同车重启的多段只制一行。重新核对原档、实际履约、当期收款、异议、账户及已有占用。旧结算收款来源与该来源互斥。来源变化返回 `C04_PREVIEW_CHANGED`，重复占用返回 `C04_DUPLICATE`。
- 每行冻结本方交接编号、收款依据、分成比例和计算明细。付款权限控制收款明细，平台和其他出租方的逐车资料不会混入本行。提交后仍须另行登记真实的双方确认凭证并独立复核。首次付款沿用原 C04 指令、查询及复核流程。撤回和退回保留快照、释放占用。该单不包含指定、留用附加租金、超期责任、服务或运输费。
- 先应用 `202612140004_luxury_c04_base`，扩展 C04 冻结、双方凭证与释放约束。旧版未识别新来源，上线后如需退回旧服务，须先停止制单并处理存量新单，保留归档和数据库约束。

## 抽卡原签服务月租金试算 1.4.11

`GET /admin/partners/:ownerId/service-rent` 沿用 1.4.9 的查询标识、权限与结果字段。已实际交还的抽卡配车和指定车辆也可从 `canReviewBase` 进入。按签约规则自动区分月付主驾与原签 R4 抽卡。请求中不能指定产品类型、计费天数或金额。

- 抽卡的 `months[]` 各增 `rule: R4_DRAW_CALENDAR`、`from`、`to`、`billingMs`。按原签起点的北京时间和月份推算，起点计入，终点不计入。月末逐月回到原锚点，时长可为 28 至 31 天。交接时段在边界拆分，轮换、留用和付费指定不重启服务月。主驾仍按累计 30 天计算。
- 试算核对原签套餐、归档、配车来源、用量账户、当期预付账单、原到账及本次查询涉及的逐车交接。缺口为 `HANDOVER`，未到期为 `INCOMPLETE`，当期实收待核为 `FUNDS`。预约、选车和未归还时段不形成分成金额。
- 本车月租独立于指定和留用附加租金、运费及服务费。只返回本出租方本车辆本签约版本的行，其他车辆参与分母计算，不返回其明细。试算不生成付款、结算或客户账单。

## 主驾服务月租金试算 1.4.9

`GET /admin/partners/:ownerId/service-rent?agreementVersionId=…&vehicleId=…&assignmentId=…`。要求合作商管理权限和当前有效后台身份。三个查询字段分别是签署版本、车辆、已核交接对应的分配记录。只允许核对归属该合作商的实车及分成版本。原履约明细的 `canReviewBase` 表示支持按月付签约规则试算。

返回订单、约定、车辆、原分配标识、签约比例和该段涉及的 `months[]`。同一服务月从不同交接记录进入，按同一来源生成摘要。服务月从实际交付开始累计满 30 天，审批并实际收回到再交付之间不占用时长。有效租金账单按原序号排序后跳过已作废的预约，保留原始账单及序号。

- 每期含 `billId, billSequence, month, state, sourceHash, usedMs, coveredMs, grossFen, cashFen, depositFen`。金额单位为分，比例为基点。服务时长单位为毫秒。
- `READY` 表示具备试算条件。仅返回本车、本约定的 `lines[]` 及 `vehicleMs, basisFen, partnerFen`。有效回款和用于清偿该租金行的真实保证金核销按同一账单归集一次。原支付已用于旧分成事件的转入待核。保底车辆保留时间权重，分成为零。
- `INCOMPLETE` 未满完整服务月，`HANDOVER` 实际交接尚未核齐，`FUNDS` 收退款、核销或扣减需核实，`PARTIAL` 部分收款的归属待核，`AGREEMENT` 须核对另行签署的尾差规则。上述状态明细为空，合计字段零值不代表结算结果。
- 时段冲突、使用其他签约规则、缺少必要资料、归属或签署证据变化时拒绝试算。试算不生成付款、结算或客户账单，不提供手填时段、金额或分成比例的入口。

## 抽卡指定与留用租金试算 1.4.10

`GET /admin/partners/:ownerId/additional-rent?agreementVersionId=…&vehicleId=…&assignmentId=…`。管理范围、登录和实车归属校验同服务月试算。履约列表的 `canReviewAdditional` 表示可核对指定或留用租金。

- 返回原查询标识、订单、VIN、合作比例、已核交接摘要 `driveHash` 及 `result`。结果包含 `kind`（`DESIGNATION` 指定或 `RETENTION` 留用）和 `state`。仅 `READY` 有试算明细。其余为 `REVIEW` 结算待核、`FUNDS` 收付款待核、`AGREEMENT` 核对书面尾差约定、`NONE` 无计费留用。
- `line.billId, intervals[{from,to}], minutes, sourceHash` 对应原账单、实际时段、留用分钟数及依据摘要。金额均为分。`cashFen,depositFen` 表示原收款及已核销保证金。`receivedFen, reductionFen, basisFen` 分别为原租金、累计租金冲减和本车净租金。`partnerFen, partnerReductionFen, platformFen` 分别为试算分成、分成冲减和净租金对应的平台余额。
- `serviceFen,transportFen` 仅列示原收服务费和运输费。按已生效的租金结算冲减一次，退款履行不重复扣减。未核收款、付款有冲突、凭证无效或时段重叠时不能试算。正常轮换与超期责任不计留用。此接口不生成付款、对账单或新账单。

## 逐车分成履约核对 1.4.8

`GET /admin/partners/:ownerId/rent-performance?agreementVersionId=…&vehicleId=…&month=YYYY-MM`。管理端从已签署的逐车分成约定进入，要求合作商管理权限和有效后台身份。仅接收这三项查询条件。按北京时间自然月和已发生的合作期间核对，含起不含止。

- 返回 `ownerId, vehicleId, agreementVersionId, number, version, vin, plateNumber, month, asOf` 以及 `confirmedMs, entries[], pendingCount, open, conflicts`。`pendingCount` 中扣除未归还和重叠后是其余待核事项数。待核记录只返回数量。
- 每条 `entries` 含 `orderId, assignmentId, source, deliveredAt, returnedAt, from, to, durationMs, deliveryId, returnId, receiptId, digest`。时间戳为 ISO 8601。前两项时间是完整实际交接，后两项截取当月。摘要用于核对来源变化，不代替签署文件或实收凭证。来源包括主驾 MAIN、场景 SCENE、换回 RESTORE、抽卡 DRAW、付费指定 DESIGNATED。
- 冻结原始签约、实车、交接和收车事实。退出后的历史记录按履约时有效的约定核对。将主驾、场景和抽卡的实际交接分别追溯至签约配车或换用文书，尾款及分成不在此接口计算。没有交接的预约与待抽取记录不计时。
- 协议无效、无权归属或固定保底返回 `C03_NOT_APPLICABLE`，月份超出已发生的有效期间返回 `C03_OUTSIDE`。日期、比例、应付金额不可由查询方补传。此接口只读，不改写合同或对账单。

## 固定保底调减返还与抵销 1.4.7

适用于已确认并复核、尚有余额的固定保底调减单。运营核实线下依据与实际执行事实后登记，再由其他人员独立复核。接口不会发起转账，不会生成负付款，不会调整客户应收。

路径均以 `/admin/partner-settlements/:id` 为前缀，`id` 为调减单标识。接口校验后台身份、合作商范围、结算读及付款读权限。写请求使用原 CSRF 防护、版本号和幂等键。

| 接口 | 权限及用途 |
| --- | --- |
| `GET /recoveries/options` | 另需 `partner.payments.record`。返回 `revision, statementHash, availableFen, returns[], targets[]`。返还限同一更正链上已复核、能追到具体车辆的实际付款。抵销限同一双方已复核、无未结异议且仍有余额的保底应付行，排除正在付款或抵销的单据。 |
| `POST /recoveries` | 另需 `partner.payments.record`。登记返还或抵销。存在待复核记录时不得再次登记。待复核抵销同时保留应付余额并暂停该目标单的新付款申请。 |
| `POST /recoveries/:recoveryId/review` | 另需 `partner.payments.review`。提交 `idempotencyKey, revision, entryHash, decision, reason`。结论为 `APPROVE` 或 `REJECT`。登记人和两类原件上传者不得复核自己的记录，同人其他账号也不可复核。 |

登记提交 `idempotencyKey, revision, statementHash, kind, amountFen, basis, basisRef, basisAt, dueOn, basisFileIds, reference, executedAt, evidenceFileIds, note`。金额为正整数分。日期使用 YYYY-MM-DD，时点使用含秒的北京时间与 +08:00 偏移。处理依据与执行凭证分别上传到同一合作商的付款原件。经复核的执行编号与凭证摘要不能重复入账。

- `RETURN` 另传 `paymentId, paymentLineId`，金额不可超过该笔原实付中归属于该明细的可返还余额。
- `OFFSET` 另传 `targetId, targetLineId, targetRevision, targetHash, targetDueOn, targetDueBasis`，不可超过该行待付余额。双方确认 `BILATERAL` 或生效文书 `EFFECTIVE_DOCUMENT` 适用于两种处理。抵销另可据已生效的抵销通知 `OFFSET_NOTICE` 登记，执行时两笔均须到期。
- 返回 `recoveryId, entryHash, status, revision`，抵销另返回 `targetRevision`。退回保留记录并解除本次占用。通过时重验双方凭证、异议、归属与余额。原账单和原付款保持不变。

调减进度 `recoveryProgress` 按 `returnedFen, offsetFen, reviewFen, outstandingFen` 分列已核实返还、已抵销、待复核及待处理。待复核包含在待处理内。调减余额归零转 `RECOVERED`。应付进度 `paymentProgress` 内的 `paidFen` 只含实付，抵销另列 `offsetFen`，`pendingOffsetFen` 仍包含在 `unpaidFen` 内。含抵销的应付余额归零转 `SETTLED`。

运营详情使用 `c04.recoveryProgress` 与 `c04.balance`。仅有付款读取权限的运营人员可见 `c04.recoveries[]` 或 `c04.offsets[]` 的登记、复核、处理依据及执行凭证。合作商只读页仅提供本方进度汇总，不返回执行编号、操作员、原件、其他单据链接或账户信息。

## 固定保底月结更正 1.4.6

后台在上一张已复核固定保底单的车辆明细下制单。不得直接改写原已确认金额或付款。原有合约、付款和签署流程均保留。更正不影响客户账单。

`POST /admin/partner-settlements/:id/fixed-adjustment` 需要结算读写，沿用后台认证、CSRF 与合作商范围。详情页面另需 `partners.write` 试算权限及已复核账户读取权限。路径指向上次对账单或上次更正单。提交下列字段。

| 字段 | 含义 |
| --- | --- |
| `idempotencyKey, revision, originalLineId, statementHash` | 唯一请求标识、上一张单的当前版本、被更正行 ID、原单摘要。已复核的固定保底行只允许一张未退回的直接后续更正。 |
| `input, previewDigest` | 保底试算时提交的完整供车及停供事实和服务端返回的摘要，合作方、同一 VIN、同一约定版本、已结束自然月须与上一张相符。 |
| `accountVersionId` | 同一主体已复核的收款账户版本。 |
| `occurredOn, documentNumber, reason, evidenceFileIds` | 新事实发生日（北京时间 YYYY-MM-DD，不晚于当天）、原件编号、具体差异、新事实凭证。至少一份新增原件，与上次双方确认凭证分开。 |

返回 `id, revision, status, payableAmount, statementHash`。状态为 `DRAFT`，金额为整数分。客户端不得指定应付额。服务器复算本月完整金额后减去上次核定的整月金额，只结算相差部分。新发生的未决争议先登记反馈、核清责任，不能据此调减已确认金额。无事实和计算变化时拒绝重复编制。

详情 `c04.adjustments[]` 返回直接后续单的 `id, status, payableAmount, createdAt, originalLineId`，包含已退回或撤回单。更正行保留 `sourceType=C02_FIXED`、`category=ADJUSTMENT`、`originalSettlementLineId`。其 `sourceSnapshot.adjustment` 保存首次及上次单号、明细、版本、摘要、确认凭证、原因与金额。按 `previousFen, updatedFen, deltaFen, increaseFen, decreaseFen` 分列上次和本次整月计付、差额、调增、调减。固定保底内部更正的 `customerRefundFen, platformRevenueFen` 均为零。

更正单沿用提交、双方确认、独立复核和撤回入口。调增经复核后按差额登记付款，金额不变时无需付款。调减复核后为 `OFFSET_REQUIRED`，本版本不登记返还或抵销，不产生负付款，不自动扣减其他单据。每次后续更正均应从最新有效明细发起。

## 固定保底付款追踪 1.4.5

本节承接下节的已复核 C04 固定保底月结单。只登记线下业务，所有接口均不向银行发起付款。写入口沿用后台身份、CSRF、结算读和付款读权限，均提交当前 `revision` 及唯一的 `idempotencyKey`。金额为整数分，时间使用带秒的北京时间，例如 `2026-12-03T11:26:20+08:00`。路径前缀为 `/admin/partner-settlements/:id/payments`。

| 请求 | 字段与操作 |
| --- | --- |
| `POST /requests` | 需付款登记权限。提交申请人 `applicant`、申请时间 `requestedAt`、渠道 `channel`、渠道交易标识 `transactionId`、付款类原件 `evidenceFileIds`、逐车 `allocations[]`。每项含 `lineId, amountFen, dueOn, dueBasis`，即明细、申请额、约定付款日和依据。不得超过对应行待付余额。交易标识去除空白、统一全半角和大小写后防重。 |
| `POST /:transferId/results` | 需付款登记权限。提交 `queriedAt, queryRef, note, evidenceFileIds, outcome`。结果未知 `UNKNOWN`、未到账 `NOT_CREDITED`、已明确失败 `FAILED` 均不接受实付字段。只有 `PAID` 另传 `paidAt, amountFen, receipt`，须独立回单原件且金额与该笔申请相符。 |
| `POST /:transferId/reconcile` | 需付款复核权限。传 `observationId` 指向最新明确结果，`decision` 为 `APPROVE` 或 `REJECT`，`reason` 填核对说明。申请经办、银行查询经办及相应凭证上传人员不得自核。退回时保留原请求，仍须回查。核实失败后才能另发申请。成功须复查账户、双方确认、来源材料及回单，写入已核对实付。 |

每张月结单至多一笔在途。提交返回 `transferId, revision, status`，回查与复核另返 `eventId`。在途时单据为 `PAYMENT_RECORDED`，查明失败或部分核付后为 `APPROVED`，累计核付等于应付时为 `PAID`。零应付不发起付款。旧付款记录沿用原核对入口，新月结单不能绕过追踪直接登记整单实付。

结算详情 `c04.balance` 提供 `phase, totalFen, paidFen, unpaidFen, inFlightFen`。待付已包含在途。仅有付款读取权限时另返逐车余额 `balance.lines` 和申请历史 `c04.transfers`。后台列表和已授权的合作商 `/owner-h5/owners/:ownerId/settlements` 列表、详情的 `paymentProgress` 只有 `phase, currentState, paidFen, unpaidFen, inFlightFen`。历史原流程不增加付款摘要。合作商只读，不下发申请单、银行结果明细、凭证及人员。状态 `UNPAID, IN_FLIGHT, IN_REVIEW, FAILED, PARTIAL, PAID, NO_PAYMENT` 分别表示待付、回查中、待复核、已核失败、部分核付、全部核付及无需付款。

## 固定保底月结 1.4.4

在已结束的自然月，按当时签约双方、合作商、C02 版本、车辆和月份编制 C04 固定保底明细。主驾、抽卡、客户账单、普通人工结算和旧协议规则均保持原状。以下写操作沿用后台登录、CSRF、当前岗位能力、`revision` 和 `idempotencyKey`。以下路径以 `/admin/partner-settlements` 为前缀。

| 请求 | 行为 |
| --- | --- |
| `POST /owners/:ownerId/fixed-rent` | 需结算写权限，从版本 0 创建。传 `accountVersionId` 和 1 至 20 项同月 `items`，每项含上一节原始试算请求 `input`、试算摘要 `previewDigest`、已上传的供车凭证 `evidenceFileIds`。服务端按签约归档重算，仅计可付部分，金额用整数分。不能提交自填单价和合计。 |
| `GET /:id` | 需结算读权限。返回冻结来源、`c04.statementHash`、确认凭证和单据状态。收款信息、付款明细按各自读取权限返回。合作商门户沿用原有受限的只读投影。 |
| `POST /:id/discard-rent` | 结算写权限，限未提交草稿，传 `reason`。撤回后释放当前占用，保留原单、快照和日志。 |
| `POST /:id/submit` | 原提交入口。核验签约、有效期间、收款账户、凭证及实存文件，变为 `SUBMITTED`。此时尚未取得双方确认。 |
| `POST /:id/rent-confirmation` | 结算写权限。登记真实线下确认，传 `statementHash`、`documentNumber`、`ownerSigner`、`platformSigner`、`ownerAuthority`、`platformAuthority`、`confirmedAt` 及 `evidenceFileIds`。时间用含秒的北京时间和 +08:00 偏移。不得早于提交或晚于当前时刻。禁止以供车原件、同一份文件或重复凭证替代本单双方确认。 |
| `POST /:id/review` | 独立复核权限。传 `decision` 和 `reason`。通过前须有双方确认和无争议依据，核验金额、版本、权限、摘要及原文件。经办、提交、凭证上传、确认登记本人及其其他账号均不能复核。未取得凭证可退回。审核不发起付款。 |

同一车同一原约定同月仅有一笔有效占用，撤回或退回释放。已确认的历史原件和明细不可覆盖。单据阶段 `DRAFT`、`SUBMITTED`、`RECORDED`、`VERIFIED`、`REJECTED` 与实际付款分开。仅在双方确认并完成复核后显示待付余额。零应付无需支付，不创建抵扣事项。正数应付在本版沿用原有全额线下付款登记与复核入口。凭证登记不会代替签约人签署或核验法律授权，仍须由经办与独立复核人员核查原件。

## 固定保底按车试算 1.4.3

运营或管理员在已签生效的逐车保底约定下调用 `POST /admin/partners/:ownerId/fixed-rent/preview`。这是只读试算，沿用后台登录、岗位校验和 CSRF。未写入正式应收应付、付款、客户账单或分成。合作方核对只可使用另外保存并审核的事实，不能以本次试算代替。

- 传原 `agreementVersionId`、`vehicleId`、自然月 `month`（YYYY-MM）、`deployments` 和 `events`。服务端读取归档的 C02 月额、VIN、部分日算法、签署摘要和真实生效区间。供车方、版本或模式不匹配时拒绝。旧签约记录不套用新算法。
- 时段均为北京时间，格式为 `2026-11-01T00:00:00+08:00`，可含毫秒。起点计入，终点不计入。每笔实际投放提供交接编号 `id`、`startsAt`、`endsAt`。未退出时结束传 null，已退出须附 `exitRef`。多次投放不重叠。
- 停供和空置逐笔传上述编号和时间，以及 `kind`、`reason` 和 `evidenceRef`。空置 `VACANT` 仍计租。其余须有 `noticeRef`，已恢复还要有 `restoredRef`。供方停供 `SUPPLIER` 或约定计付 `PAYABLE` 需有 `decisionRef`。未认定的填 `REVIEW`。相互冲突的证据只将相交部分转待核。凭证编号用于定位事实，本接口不认证单据。
- 返回 `mode=PREVIEW`、`agreement`、`facts`、`calculation` 和内容 `digest`。以服务端当前时刻为限，按授权与实际投放交集分日切开，重叠停供不重复扣。月额乘以可计付毫秒数除以当月毫秒数，按车辆、协议版本和自然月合计后四舍五入至分。仅在明确按实际时长计付时自动核算部分日，附件约定下有疑义的自然日列待核。
- `payableFen` 为试算值。`reviewCeilingFen` 为按实际时长折算的待核参考差额，不能直接作为应付金额。`completeMonth=false` 表示还未走完本月。各分段附来源编号。重复试算无入账副作用，不提供支付授权。

## 随机抽卡原车留用 1.4.2

适用已签随机抽卡 R4。沿用订单下的 `/admin/luxury/blind-box/orders/:orderId/retentions` 及 `/customer/luxury/blind-box/orders/:orderId/retentions`。新报价需核对当前实车、实际交接、B01 原出租方、交付时 B02 和必要的 B03、有效授权、保险和可用时段。只改变车辆绑定不能改变原始供车主体。未变更老合同或旧报价内容。

- 列表字段 `ownerName` 为本车实际出租方。三方文件返回 `signingKind=VEHICLE_SWAP`，老接口无此字段时按三方读取。跨出租方返回 `signingKind=BLIND_BOX_CROSS_RETENTION` 和 `subscriptionOwnerName`。客户确认仍仅提交报价修订、摘要及幂等键。签署主体由后端从归档文件确定，不接收前端指定的主体、金额或费率。
- 运营从本次报价调用 `POST /admin/electronic-documents/prepare`，提交对应 kind、确认单 ID、修订和幂等键。仅使用 B04 原车留用模块和独立的 `BLIND_BOX_RETENTION` 归档类别。原订阅出租方、客户、平台及适用时的实际出租方均须逐份签署。缺少原件、主体错位、签署不全或冲突时不得视作留用许可。按原签署时限判定归档后生效或待复核。
- 真实收回前不出留用账单，不改原交付时间和 720 小时轮换时钟。同一次实车交接下的已签期间按实际使用时间合并计算，按 999 元每天折算至分钟，合计四舍五入至分。指定换用、运输和超期责任独立核对。
- `settled` 表示已核算，并不代表已支付。只有已生效且计入结算的报价可见其状态。最后一段返回 `statement`，包含合计 `amountFen`、`actualMinutes`、`termCount`，有应付额时附 `billId`。其他合并段不重复展示付款入口。已撤销和其他车辆的报价无权引用该账单。报价金额继续使用 `estimatedFen`。客户页面不接收内部合作比例、保底价格和签署证据明细。

## 豪车合作授权与库存 1.4.1

本版沿用现有请求、权限和幂等键，未增加面向客户的合作定价字段。车辆档案的合作方及其筛选按查询时刻确定。简化协议和旧车主绑定保留原判断。豪车电子合作允许 C02 固定保底和 C03 收入分成两类逐车授权，不替换普通订阅、线下协议和既有签约快照。

- 主驾候选、报价、签署准备、交付和恢复用车核对实际车辆、出租主体、车辆关联修订、签署版本及证据。新约定下月付按每月 30 天做计划。实际交付按本段可用余额与年度有效期中的较早终点再核对。协议只覆盖计划时间、不能覆盖实际时间时，须重新核对后方可交付。
- 逐车约定的内部出租方和主驾结算来源快照含 `luxuryTerm`。记录模式、编号、版本、VIN、有效时段、逐车内容摘要、原件档案版本和签署文件摘要。固定保底比例为 null，分成按该车签署比例保存，二者不可互代。未将逐车交易价格写入客户文书。选车与签署不记收入，不会将逐车约定作为旧统一比例结算。
- 场景库存按北京时间判断日期，月历的全天可用数量要求同一台车覆盖完整自然日。`earliestBookableDate` 在提前量、授权、实际占用和用车截止范围内查找同一台车可连续使用 72 小时的最早日期，可从当日中途开始。预计释放不作为真实库存。预约、报价、换出、换回及延期各自核对实际区间，终点不计入下一段。
- 抽卡预留、首单、轮换、指定候选、配车签署及留用校验实际所需时间。跨出租方的配车须有已签承接凭证。此版仍拦截缺少专门四方确认的跨出租方留用。运营日历不替代合同、交付、收款及结算凭证。

## 豪车企业合作逐车约定 1.4.0

调用既有 `POST /admin/partners/:ownerId/agreements`，须具备原有管理或运营权限，主体为未停用企业且电子合作通道开放。请求为 `cooperationMode=SIMPLE`、`status=DRAFT`，新建 `revision=0`，修改传 `agreementId` 和当前修订号，另传 `idempotencyKey`。`referenceNumber` 为 C01 编号，`validFrom`、`validUntil` 为北京自然日，含止日。上传原件使用 `fileIds`，可合并为同一原件。保留 `vehicleIds` 和原替换确认 `replacements`。逐车约定不接受公用模板、旧交易范围或统一分成率，`partnerRateBps` 传 null。

- 新增可选 `luxuryTerms`，包含 `schema=LUXURY_COOPERATION_R4`、`frameworkVersion`、`frameworkFileId` 和 `vehicles`。不传时沿用原请求。不同类型的协议和已生效版本不得原位转换。
- 每个车辆 ID 对应且仅对应一行，最多 500 辆。必填 `vehicleId, number, version, fileId, startsAt, endsAt, taxBasis, invoiceTerms, statementDay, paymentTerms, mode`。时间格式如 `2026-12-05T14:15:00+08:00`，不含截止时刻，位于 C01 期限内。对账日为 1 至 31 的整数。月末、特殊停供等无法由已签参数确定的情形留待核对。
- C02 的 `mode=FIXED_RENT`。另传 `monthlyAmountFen` 正整数分、`partialDay=ELAPSED_TIME|AS_SIGNED`、`suspensionTerms`。可供但空置不能等同停供。
- C03 的 `mode=REVENUE_SHARE`。另传 `partnerRateBps` 整数 0 至 10000，`partialReceipt=SOURCE_LINE|AS_SIGNED`、`rounding=LARGEST_REMAINDER|AS_SIGNED`，以及 `sceneDifference`、`excessMileage` 分别选 `EXCLUDE|ACTUAL_VIN|AS_SIGNED`。显式零比例有效，空值无效。按附件核定不得自动补参数。
- 返回原协议详情。版本 `electronicTerms.luxury` 由服务端补全车牌、VIN、品牌、实际车型年款及原件摘要，参与签署内容哈希。原准备签署、归档、版本冲突、权限和幂等检查仍生效。准备和生效时分别核对同一 VIN 及时段，拒绝 `LUXURY_TERM_OVERLAP`。未来约定须满足起始时刻，单车使用须再核该车时段。单车退出或整份退出沿用原有权限和审计，历史查询须核对原合作方、原签署版本及退出时刻。
- 合作商端协议摘要仅增 `perVehicle`。在有效车辆的授权读取中，`luxuryTerm` 仅显示本车模式、编号、版本、生效起止时刻及适用保底月额，分成比例沿用逐车 `partnerRateBps`，保底车为 null。新约定不借用纯电或旧协议的统一比例入口。此版本不自动出账、付款或变更存量订单。

## 2026-11-10 正式电子签切换

本轮 ELECTRONIC 新订单、纸质写入口关闭、03—06 客户办理与退款人工复核投影见[正式切换接口增补](api-electronic-cutover-20261110.md)。发布状态以实际部署及微信版本证据为准，代码接入不等于生产门禁已启用。

## 2026-10-31 保障要求管理退役

用户确认取消独立“保障要求”管理以及流程配置依赖。导航、保单表单、到期待办和订单跳转均取消该入口；旧直链只显示停用说明，不读取配置。原管理接口先校验会话和权限，再返回 `410 COVERAGE_REQUIREMENTS_RETIRED`，不再生成补核任务。历史表、版本、已审记录及已冻结订单证据保留。

新保单草稿不要求 `requirementVersionIds`；审核使用逐车 `{vehicleId,fileId,confirmed:true,note}`，核对真实原件、车辆和期限。历史审核请求格式保留幂等兼容，但不读取或依赖当前要求配置。录入/修改/上传/提交者不能自审，实际附件与本保单及被保车辆的绑定、revision、幂等和审计保持。

交付、换车和续期统一按当前已批准且生效的保单版本检查；缺保单、未审核、未开始、过期、退保、移出被保范围或缺原件核证仍阻断。有效重叠保单可以提供保障。`coverageAt` 保留返回字段，当前 `requirementIds:[]`，不读取保障要求表；真实保单到期提醒保留。订单和库存检查不再引导补配已取消的规则。

## 2026-10-31 后台反馈：车辆台账、筛选与多产品卡槽

本节记录本轮新增契约，实际发布状态以对应发布证据为准。用户确认：车辆所有人按机动车登记证填写，作为产品筛选“车辆登记人”；合作商单独展示。小程序生产发布暂停。

- `GET /admin/vehicles?view=product-selection`：ADMIN/OPERATIONS 且具有车辆读取权限；`page` 1–10000、`pageSize` 1–100。可组合 `registeredOwnerName/brand/model/plateNumber/vin` 包含匹配、`modelDefinitionId/modelYear/cooperationOwnerId` 精确匹配、`ageMonthsMin/ageMonthsMax/mileageKmMin/mileageKmMax` 闭区间及既有 keyword/status。拒绝重复、未知或非法参数，列表与 total 共用完整筛选条件。
- 选择投影包含车辆标识、revision、名称、品牌/车型、真实车型年款、上牌年份、首次登记日期、车龄整月、里程、车牌/VIN、状态、城市、`registeredOwnerName` 与 `cooperationOwner`；返回 `ageAsOf` 上海日期。缺首次登记日期不估计车龄，也不匹配车龄筛选；登记人不回填合作商、牌照主体或建档员工。
- 默认车辆列表与详情仅对 ADMIN/OPERATIONS 追加上述台账事实；FINANCE/SUPPORT 等岗位保留原车辆读投影，不能用高级筛选读取新增姓名。`cooperationOwner` 为当前有效合作摘要 `{id,name,source}` 或 null，不代表车辆法定所有人。
- 2026-11-03补充：相同后台权限下，列表、详情及产品选择投影增加 `cooperationRegistration: null | {status:'PENDING_AGREEMENT'|'CONFLICT',owners:{id,name}[]}`。仅取未暂停合作商的当前DRAFT协议最新DRAFT版本车辆集合，按主体去重，并排除与当前有效合作商相同的候选。无有效关系且唯一候选为待补协议；多个主体或与当前有效主体不同为冲突。台账显示登记名称和“协议待补”，冲突明确显示候选，不任取第一个。此字段仅为后台资料关联，不参与有效协议、订单、分润或合作商外部访问；`cooperationOwner`及`cooperationOwnerId`有效关系筛选含义不变。来源匹配规则以[本轮方案](superpowers/specs/2026-11-03-vehicle-partner-source-design.md)为准。
- `GET/PATCH /admin/vehicle-assets/:vehicleId` 增 `registeredOwnerName`（1–200字 trim 文本或 null；省略保留、null 清除），沿用 `vehicleRevision/revision/idempotencyKey`、审计和授权。FINANCE 读取不返回登记人姓名。
- `GET /admin/goods` 增可选 `vehicleId` 精确筛选，total 同范围；空、重复或非法标识不能回退所有车辆。每台车可有多条不同已发布产品版本组合，沿用每条独立 DRAFT/PUBLISHED/WITHDRAWN、revision、发布/下架及可见性命令。
- 兼容套餐不再作为后台业务模块呈现；既有 `subscriptionPlanId` 只用于兼容客户端与历史引用。申请仍核对选中的可售商品并冻结价格/权益，同物理车辆仍只有一个有效占用，不删除历史套餐或改写历史订单。
- 2026-11-03车辆上架提示修正：商品卡槽发布与车辆上架分别管理；公开车辆目录仍只返回 `Vehicle.status=PUBLISHED`。车辆上架缺有效套餐或缺车况披露均保留 `409 PUBLISH_REQUIREMENTS`，分别提示补齐已发布的本车产品卡槽或真实车况披露。后台商品 `visible` 仅表示展示设置，不能单独推导 App 实际可见；缺车况时引导现有车辆编辑入口。业务条件409保留服务端原因，只有 `REVISION_CONFLICT/VERSION_CONFLICT` 显示记录变化提示。合作资料不足的已上架车辆仍可浏览，并保持 `available:false`。
- 合作商详情“当前合作车辆”读取本合作商有效 `vehicles` 投影；`vehicleAssignments` 是跨合作商重新分配校验资料，不得作为关联车辆展示或数量来源。


**2026-10-31 续期接入状态：OrderRenewalsController/Service 已注册实际 createApp。专用取消、双方期前互认、纸档和关联全退/迟到款入口已实现，真实 App + 隔离库 HTTP 链已验证，尚未部署。供应商测试均为本地合成 transport；未触发真实交易或签章。**

## 2026-10-31 同车续期与分阶段支付增量（已注册，未发布）

本节按当前 `order-renewals/{controller,types,context,workspace,service,finance,activation,payment}.ts`、`billing/stage-payments.ts` 和合作商订单只读投影记录。本节更新续期相关实施进度；下文旧章节的接口与历史记录不重写。基地址仍为 `/api`；金额整数分，业务日期按上海时区。续期服务范围为 `[startDate,endDate)`，`newEndDate` 为最后用车日（含），不要混用。原订单追加服务段，不新建订单、不造交付/归还事实。

### 当前岗位与只读边界

固定五岗位每人一岗；以下权限还须通过当前员工有效状态、会话 `authVersion`、资源权限及业务状态校验，ADMIN 也不绕过独立报价复核。

| 动作 | ADMIN | OPERATIONS | FINANCE | SUPPORT / FIELD |
| --- | --- | --- | --- | --- |
| 续期列表、详情、订单 context / goods、报价 preview | 允许 | 允许 | 允许 | 拒绝 |
| create / quotes / publish / 未确认草案 cancel | 允许 | 允许 | 拒绝 | 拒绝 |
| review / finance-preview / finance/prepare / schedule-preview / schedule | 允许 | 拒绝 | 允许 | 拒绝 |
| activation-preview / activate | 允许 | 允许 | 拒绝 | 拒绝 |

客户 confirm/reject 仅使用真实归属客户会话，任何工作人员岗位都不能代客户确认。当前控制器默认 GET 成功为200、POST成功为201（含只读POST preview）；业务返回体以下述 DTO 为准。

后台 Cookie 会话和修改请求的 Origin、`X-CSRF-Token` 规则不变。仅精确 `POST /admin/orders/:id/renewals/preview` 按 `order-changes.read` 鉴权；仍先校验当前会话、Origin 和 CSRF，其相邻创建/操作路径不因此降为只读权限。`/admin/order-renewals` 映射既有 `order-changes` 资源，再由服务逐动作区分岗位。`activation-preview` 无业务写入，但要求运营办理权限。客户使用真实 Bearer 会话，其他客户的详情/命令返回 404。所有新续期 GET 与 preview 不建 INITIAL、不激活、不记支付或增加业务版本；预览可在短事务中读取并锁定来源。

### 订单上下文、商品与报价预览

| Method | Path | 输入/输出 |
| --- | --- | --- |
| GET | `/admin/orders/:id/renewal-context?changeId=` | 新建省略 `changeId`；重报价传本单真实续期 ID。可办理时返回 `orderId,changeId?,orderRevision,accountRevision,priorTermsHash,vehicle:{id,title,vin,plateNumber},assignmentId,currentStage,depositAmount,eligible:true,canCreate,blockers:[]`；来源业务未就绪时返回 `{orderId,eligible:false,blockers}`，不能补默认可办理值。 |
| GET | `/admin/orders/:id/renewal-goods?keyword=&page=&pageSize=&changeId=` | 当前实际在用本车的明确已发布、可见商品及 PUBLISHED v2 产品版本。`keyword` 按产品名包含筛选，最长100字；page默认1、1–1000000，pageSize默认20、1–100。返回 `{items,total,page,pageSize}`，count与列表同范围。 |
| POST | `/admin/orders/:id/renewals/preview?changeId=` | 严格输入下述 `RenewalPreviewInput`，返回下述白名单预览；纯读取，不保存候选或自动建单。 |

`changeId` 必须为单个有效 ID、属于 URL 中订单；重复参数形成数组、空 ID 或串单不能当作“未提供”。context/goods 只允许恢复未确认草案，或已过期且未确认的已发布报价。商品分页不按固定前100条截断选择。`currentStage` 为 `{id,candidateId,kind,startDate,endDate,months,monthlyFeeAmount,usagePricing}`；未物化 INITIAL 时 `id:null`，`candidateId` 仅表示可在真正创建时核验的候选。

商品 item 为 `{listingId,listingRevision,sourceHash,productVersionId,name,months,monthlyFeeAmount,mileagePerMonthKm,excessMileagePriceAmount,swapPolicy,unsupportedBenefits}`。`unsupportedBenefits` 是尚无阶段化规则的 COUNT 权益名称；此类商品不能完成续期预览。商品 `sourceHash` 提交时使用字段名 `listingSourceHash`，不能把两者误作不同计价来源。

`RenewalPreviewInput` 严格字段：

```text
{listingId, listingRevision, productVersionId, listingSourceHash,
 orderRevision, accountRevision, reason, expiresAt,
 settlementExplanation, cancellationTerms}
```

标识为1–500字符、无首尾空白及 NUL；revision 为0–2147483647整数；摘要为64位小写十六进制；`expiresAt` 为带时区 ISO 时间且晚于办理时刻。三段说明 trim 后1–2000字符，拒绝 NUL、未替换变量及“待补齐/待填写/另行通知”等占位文字。客户端不得额外提交月费、期数、起止日、押金、里程或赠送数覆盖产品。`cancellationTerms` 是现有报价说明字段，不能据此绕过专用取消流程或覆盖已确认的未开始续期全退政策。

预览返回：`kind:'SUBSCRIPTION_EXTENSION',startDate,endDate,months,monthlyFeeAmount,depositAmount,totalAmount,periods,usagePricing,swapPolicy,listingId,listingRevision,productVersionId,listingSourceHash,lessor,lessorHash,noticeHash,sharingNotice,coverage,previewHash`。

- `periods[]` 为 `{sequence,stageSequence,startDate,endDate,dueDate,amount}`；sequence 是全订单真实月号，stageSequence 从本段1开始，已占用或取消月号不复用。每段12–120个月，逐期金额为 Int 分，总额另校验安全整数。
- `usagePricing` 仅 `{policyVersion,baseAllowanceKm,excessPriceAmount}`；`swapPolicy` 仅 `{policyVersion,includedCount,extraFeeAmount}`。原期规则不变，新段才采用新商品规则；充换电自付。
- `lessor` 为 `{ownerId,name,subjectType,creditCode}`，`sharingNotice` 为冻结出租方共享告知，供客户阅读确认。`coverage` 为 `{currentReady,futureReady,futureBlockers}`；未来检查不是承诺整段均已投保，激活仍重核。
- 新段起点为前段真实结束边界，服务端计算末日和全局月号。须同车、同出租方、真实 ACTIVE assignment、未实际归还，且只有一份未来续期/未完成变更。原押金沿用冻结金额和真实本金，不重复收取。

### 新建、报价、复核与客户确认

以下后台写入均返回简短 receipt `{id,revision,status,quoteId:string|null}`，`id` 为续期变更 ID，**不是**详情 DTO。`idempotencyKey` 长8–120字符且无 NUL；同键同体回放原结果，同键不同体冲突。当前岗位、会话和归属在旧键回放前仍有效校验。

| Method | Path | 严格输入与结果 |
| --- | --- | --- |
| POST | `/admin/orders/:id/renewals` | `RenewalPreviewInput + {previewHash,idempotencyKey}`；建立 DRAFT，必要时在写事务中建立真实 INITIAL。此步不自动报价；orderRevision会变化，继续报价前重读 context 并预览。 |
| POST | `/admin/order-renewals/:id/quotes` | `RenewalPreviewInput + {previewHash,revision,idempotencyKey}`；新不可变报价，变更进入 REVIEW_PENDING；只允许未确认可重报状态，旧报价 SUPERSEDED。 |
| POST | `/admin/order-renewals/:id/review` | `{revision,idempotencyKey,decision:'APPROVED'|'REJECTED',note}`；另一位 ADMIN/FINANCE 复核当前报价；批准进入 REVIEWED，拒绝退回 DRAFT。 |
| POST | `/admin/order-renewals/:id/publish` | `{revision,idempotencyKey}`；重核真实来源及正式批准发布的 `OFFLINE_ORDER_AMENDMENT`，冻结确切正文/模板摘要，建立 OFFLINE、DRAFT 的 AMENDMENT Contract；变更进入 AWAITING_CONFIRMATION。 |
| POST | `/admin/order-renewals/:id/cancel` | `{revision,idempotencyKey,reason}`；只限 DRAFT/REVIEW_PENDING/REVIEWED/AWAITING_CONFIRMATION 且未客户确认、未准备资金，变更进入 CANCELLED；不能撤销已确认或有款未来段。 |
| POST | `/customer/order-renewals/:id/confirm` | `{revision,idempotencyKey,quoteId,quoteRevision,commercialHash,bodyHash,lessorHash,noticeHash,sharingAccepted:true}`；quoteRevision≥1，逐一匹配当前报价、正文、出租方及告知，并检查当前 terms/privacy 同意；返回同形 receipt，变更进入 AWAITING_ARCHIVE。 |
| POST | `/customer/order-renewals/:id/reject` | `{revision,idempotencyKey,reason}`；本人当前待确认报价，返回同形 receipt，变更进入 REJECTED。 |

确认不等于纸质签署，不启动电子签，不伪造 SIGNED；发布与确认时均重核实际来源。未知提交结果应保留原 body/key，仅按同命令重试；收到成功 receipt 后详情 GET 失败只重试 GET，不能重发 POST。409 保留输入，刷新版本/商品/preview 后由操作者重新确认；不得静默替换 revision 后重提。会话、岗位或记录变化以及401/403/404应清除旧私有数据和待提交状态。

### 列表、详情及各入口投影

`GET /admin/order-renewals`、`GET /customer/order-renewals`：query 为 `{page,pageSize,orderId?,keyword,status?}`，page默认1且≤1000000，pageSize默认12且≤100；keyword最长100字，按续期变更 ID 包含筛选。status允许 `DRAFT/REVIEW_PENDING/REVIEWED/AWAITING_CONFIRMATION/AWAITING_ARCHIVE/AWAITING_FINANCE/SCHEDULED/APPLIED/CANCELLED/REJECTED`。客户范围始终叠加本人customerId。返回 `{items,total,page,pageSize}`；item 为 `{id,orderId,kind,status,revision,reason,createdAt,blockers,quoteSummary}`，quoteSummary可空，非空为 `{id,revision,newStartDate,newEndDate,months,monthlyFeeAmount,depositAmount,productName,commercialHash,expiresAt,confirmationExpired}`。

`GET /admin/order-renewals/:id`、`GET /customer/order-renewals/:id` 返回：

- 顶层 `{id,orderId,kind,status,revision,reason,createdAt,quote,contract,history,stage,blockers}` 及 `canQuote/canReview/canPublish/canCancel/canPrepareFinance/canSchedule/canActivate/canConfirm/canReject/canSign/canSync`；后两项固定false。能力值用于呈现，写接口仍重新校验。
- `quote` 可空；非空含预览白名单，再加 `id,revision,status,commercialHash,productName,expiresAt,reason,settlementExplanation,cancellationTerms,document,confirmedAt`。后台另有 `createdBy,reviewedBy,reviewNote`；客户不返回这些内部审核字段，未发布/未确认候选不呈现为客户可确认报价。
- `document` 为 `{id,type,version,templateHash,bodyHash}`；ADMIN/OPERATIONS及本人客户可读确切 `content`，FINANCE 工作区详情仅返回文书元信息。没有原始 `source/renewalTerms` 全快照、资格证件、合作分账依据或完整资金快照。
- `contract` 可空，非空为 `{id,kind,executionMode,status,delayQuoteId,offlineArchiveId}`。档案 ID 只来自真实 Contract；客户端继续读取档案并核对真实 subject/quote，不能猜档案 ID。`history[]` 仅 `{id,revision,status,commercialHash}`；客户历史限 PUBLISHED/CONFIRMED/SUPERSEDED。
- `stage` 可空，非空为 `{id,status,revision,startDate,endDate,firstPeriodSequence,lastPeriodSequence,scheduledAt,activatedAt}`；未来 PREPARED/SCHEDULED 与当前 ACTIVE 分开。PC办理、客户小程序阅读/确认和合作商H5只读各用专门投影，不把后台 DTO 原样发往外部。

### 纸质补充协议、财务准备与显式生效

纸档复用既有 `/admin/offline-archives` 流程，创建输入中 `kind:'ORDER_AMENDMENT',subjectType:'ORDER_CHANGE_QUOTE',subjectId:quoteId`，连同真实 `templateId,revision:0,idempotencyKey`。正文为客户已确认的确切 Contract.body，原合同链、模板、报价商业摘要及签字件 manifest/pin 须匹配。共同模板必含 `{{changeFacts}}`、`{{periodSchedule}}`、`{{financialSchedule}}`；不自动批准或发布草案。按原 prepare/confirm-print/upload/submit/review/archive 办理后，只有真实归档使对应续期进入 AWAITING_FINANCE；档案失效/更正须重核。原纸号来自已验证 RENTAL 的精确归档版本，打印元信息不改客户确认正文/hash，打印包含三方签署框。

| Method | Path | 输入/输出 |
| --- | --- | --- |
| GET | `/admin/order-renewals/:id/finance-preview` | `{changeId,revision,orderRevision,accountRevision,stageId,previousStageId,startDate,endDate,periods,archiveVersionId,commercialHash,previewHash}`；只读核对真实已确认/已归档来源。 |
| POST | `/admin/order-renewals/:id/finance/prepare` | `{revision,idempotencyKey,orderRevision,accountRevision,previewHash}`；返回 `{changeId,revision,stageId,stageRevision,status:'PREPARED'}`。只建本段未来 SUBSCRIPTION 账单及 inactive obligations，不移原有效条款、不挪旧款、不发gift。 |
| GET | `/admin/order-renewals/:id/schedule-preview` | `{changeId,revision,orderRevision,accountRevision,stageId,stageRevision,status,startDate,endDate,ready,blockers,rows,depositAmount,priorDueBillIds,previewHash}`；rows为 `{sequence,stageSequence,amount,dueDate,billId,status,paidAmount,funded}`。 |
| POST | `/admin/order-renewals/:id/schedule` | prepare输入再加 `{stageId,stageRevision}`；核实续期首期全额到账、原押金及旧已到期义务、无未知收退款/对账冲突；返回 `{changeId,revision,stageId,stageRevision,status:'SCHEDULED'}`，仍不改变当前规则。 |
| GET | `/admin/order-renewals/:id/activation-preview` | `{changeId,revision,orderRevision,accountRevision,stageId,stageRevision,previousStageId,previousStageRevision,assignmentId,startDate,endDate,effectiveAt,periods,ready,blockers,previewHash}`；未到起日或整段已过期明确阻断。 |
| POST | `/admin/order-renewals/:id/activate` | schedule输入再加 `{previousStageRevision,assignmentId}`；返回 `{changeId,revision,stageId,stageRevision,termsVersionId,status:'ACTIVE',effectiveAt,activatedAt}`。有效日与真实办理时间分别记录，变更记录状态为 APPLIED。 |

上述 revision 分别对应续期变更、订单、用量账户及新/前服务段，不能互换；previewHash也不能跨动作复用。激活在订单/账户/实际车辆来源锁内重新检查，上海起始日之前不生效，整段过期不能补造历史。激活只追加本段有效条款、UsagePeriod/真实 assignment 的 segments并启用本段义务，前段 ENDED；不造新交接或里程、不改原 snapshot/旧月价。旧 FREE 按原期到期，新段 gift 独立；历史 PAID 次数保留各自原期限与金额。

### 分阶段账单付款与历史资金

没有独立“续期付款”捷径，复用本人账单 `POST /customer/bills/:id/pay {idempotencyKey}` 与既有可信支付回调/查询。分阶段 `SUBSCRIPTION` 必须匹配真实 stage、原续期 quote、归档 pin、全局月号和唯一来源义务。PREPARED/SCHEDULED 时仅新段第1期可提前付；ACTIVE/ENDED 的原续期义务如已被后来换车替换，拒绝继续新付/分配，历史到账仍保留原来源。

带 stage 的 `SWAP_ADJUSTMENT` 另核真实已准备换车报价、同段义务、原分配净本金和新增补差，发行序号不当作服务月号。当前新付款/分配守卫与历史 `HISTORY` 来源校验分开：后续换车或续期不抹掉先前已核实实收及其收益来源。支付发起在调用渠道前后校验；可信回款若来源被替换、纸档失效或取消 hold，仍记录真实 SUCCEEDED，并进入 reconciliation，不因条件变化吞掉到账、不继续错误分配。重复成功回调不重复分配；历史读取不等于允许继续付款。原期合法账单不会仅因存在未来续期而被整单冻结。上述为已接入源码行为，仍受整体发布/支付配置和实际来源守卫约束。

### 合作商 H5：仅 GET 的当前、未来和已归档信息

现有独立合作商入口使用 `GET /owner-h5/owners/:ownerId/workbench?page=&pageSize=`（page默认1、≤1000000；pageSize默认20、≤100）与 `GET /owner-h5/owners/:ownerId/orders/:id/workspace`。先核当前 portal会话/授权版本及该订单真实客户共享同意，列表/total在共享范围内分页；不冒充客户或后台人员，不初始化服务段。

详情/列表item为 `{ownerId,accessVersion,orderId,orderStatus,vehicle,originalContract,currentPeriod,futureRenewals,amendments,blockers,readOnly:true}`：

- `vehicle` 可空，仅 `{id,title,plateNumber}`。`originalContract` 可空，包含 `{id,executionMode,contractNumber,archive}`；合同编号只取完整有效链绑定的真实原 RENTAL 版本，不能拿 Contract内部ID或任意最新纸档代替。
- `currentPeriod` 可空，包含 `serviceStageId` 及 `{startDate,endDate,months,monthlyFeeAmount,depositAmount,productName,baseAllowanceKm,excessPriceAmount,includedSwapCount}`。只读真实当期 ACTIVE 段；无 stage 的旧订单按已核验有效条款的延期后日期显示，里程与赠送仍保留原冻结政策，不使用换入产品默认值覆盖。
- `futureRenewals[]` 只纳入本人授权订单的当前已确认、未生效续期，含 `changeId,quoteId,contractId,serviceStageId,status`、同形条款摘要、`confirmedAt,archive`；PREPARED/SCHEDULED不会显示成当前已生效费率或gift。
- `amendments[]` 仅已确认/历史已准备且具有可读档案的补充协议索引 `{changeId,kind,quoteId,contractId,status,confirmedAt,archive}`。`archive` 为 `{id,kind,currentApprovedVersionId,versions,canRead:true}`；version仅 `{id,version,status,contractNumber,signedOn}`，保留 INVALIDATED历史标记，不把失效纸档包装成正常有效编号。

H5投影不返回正文/完整业务来源、客户证件、内部审核、收款或成本快照；文件继续走原专用只读路径并重核授权/父级/资产文件隔离。此入口不提供确认、签署、sync、激活或业务写入；该只读投影已接现有工作区源码，仍须当前会话及共享范围有效。

### 未开始续期取消：期前约定、纸档与逐笔全退

用户确认：双方实际在新增租期开始前同意取消，新增续期实收全额退还、不收取消费。办理退款/归档可跨起租日，且新期持续不生效；须保存真实同意时间及证据，不能以创建取消案时间替代。已激活或已产生新期使用记录不适用。原押金和原期账款不改。

实际入口、严格字段、岗位、纸档和完成后迟到款恢复详见[续期取消 API](api-renewal-cancellation.md)。OPEN 阻断本次续期 prepare/schedule/activate 和新支付/分配；历史真实到账仍记录并进入核账，不能吞款。完成必须净实收归零且无未知收退款、纸签证据齐备及独立财务核账；只 VOID 本次未来服务段及其未付账单，不重用月号。完成后原关闭请求若可信晚到，仅专用全退，不重开取消、不改完成快照。

车辆资产、BAAS、折旧策略和内部成本的新增契约见[资产 API](api-vehicle-assets.md)，本地验证状态见[施工证据](evidence/ninda-admin-rebuild-20261031.md)，未部署。

残值样本、CSV 导入、统计曲线、单车预测及人工估值的本地接口见[残值 API](api-residual-market.md)，相关页面已完成本地专项验证。

内部事故/维修/保养、运营限制、费用来源及财务关单接口见[内部工单契约](api-internal-work-orders.md)。运营凭据和财务凭据分域，人工保险/付款记录不改变客户账单或渠道支付。

逾期账单、催收案件及人工联系记录见[催收 API](api-collections.md)。金额基于可信收退款事实；联系记录仅留痕，不外发短信或消息。

纸质补充协议、未交付延期、当前生效链及 FIELD 批次见[线下订单变更契约](api-offline-order-changes.md)。当前 OFFLINE 新建、自动报价预览和付费次数能力见[线下换车上线接口](api-offline-swap-launch.md)；本地源码能力与生产开放状态分别记录，不能以分包测试代替上线验收。

## 客户来源与车辆运营限制（本地验证，未发布）

- `GET/PATCH /admin/customers/:id/source` 仅当前 ADMIN/OPERATIONS；返回 `{customerId,sourceChannel,sourceRevision}`。PATCH严格为 `{sourceChannel:string|null,sourceRevision,reason,idempotencyKey}`，来源trim后1–64字，null明确清除，理由必填。独立版本CAS、客户行锁、幂等与前后审计同事务，来源不改变资料版本或qualification hash。历史来源不推测回填。
- `GET /admin/customers?sourceChannel=…` 仅 ADMIN/OPERATIONS 可按来源包含筛选，与姓名/手机号keyword叠加，列表和总数相同过滤。FINANCE/SUPPORT/FIELD不得用筛选推断来源；前两者的普通客户投影不增加来源字段。客户自助profile及通用客户PATCH不能改来源。
- 车辆运营限制以 VehicleOperationalRestriction 当前 ACTIVE 及具体 scopes 为准；ALLOCATION 阻断目录可申请性、提交申请、最终确认分配和换车目标锁定；DELIVERY 阻断交车/换车交付。实际写入在车辆锁后再次检查，不因电子或线下合同模式而跳过。正常归还不因这两类限制被阻断，只有明确解除事实才恢复对应动作。对客仅通用限制提示，不返回内部工单ID或维修原因。

## 2026-10-31 年款与合同期换车次数增量（本地验证，未发布）

- 车型主数据增加可空 `modelYear`（1900–2100）和 `revision`。创建、修改、停用均带 `revision/idempotencyKey` 并重核当前工作人员；年款未知可为空，不以车辆年份或上牌年份推断。车辆资料仍是独立事实。
- 原订单为模块化产品时，从原 `finalPlanSnapshot.productSnapshot` 冻结 `SWAP_TERM_V2` 政策：`includedCount/extraFeeAmount/sourceHash`。缺少产品身份、政策或摘要不回退年度规则。合同期赠送按实际预占逐条创建，读取及重复命令不增加业务版本，也不按赠送数量批量建行；合同跨年不刷新赠送次数。历史 v1 年度账本和既有购买金额保持。
- v2 只读换车账户返回 `policyVersion` 与 `term:{startDate,endDate,includedCount,remaining,reserved,consumed,available}`；预约与流水用 `scope:'TERM'`、`termSequence` 标识。`remaining` 含预占未消费次数，`available` 另扣预占并受有效用车状态约束。旧 OFFLINE 订单无年度赠送依据时不展示年度承诺，保留真实历史流水。
- v2 额外次数商品为 `SWAP_CREDIT_TERM_1`，价格冻结为 `{policyVersion:'SWAP_TERM_V2',sourceHash,quantity:1,amount,currency:'CNY'}`，金额取原订单产品的单次服务费；`pricingHash` 是该快照规范化摘要。付款、重复到账、晚到款、恢复和退款按本购买、原账单与原支付链核对冻结金额，不读取当前产品价格；原 v1 空快照仍严格为80000分。
- 新购买条款类型 `swap-credit-v2`，条款版本 `SWAP_CREDIT_V2`。已批准模板必含 `{{extraFeeYuan}}`，可选 `{{extraFeeAmount}}`；模板及渲染正文摘要分别冻结。前端提交绑定当前价格摘要、已阅读的具体文书及稳定幂等键，未知或不完整字段拒绝提交。草稿见 `docs/legal/drafts/ninda/swap-credit-v2-configurable-20261031.md`，尚未在线启用。
- 当前源码已接通基于真实纸档、资格及实际分配的新建 OFFLINE 换车；付费次数另受明确开关、当前服务段、冻结产品价格及独立条款同意约束。自动差价、逐笔资金、纸档和双侧实际交接继续沿独立门槛办理，详见[线下换车上线接口](api-offline-swap-launch.md)。实际发布状态见施工证据。

### 资产专用文件边界（本地已验证）

- `POST/GET /admin/baas-contracts/:id/files`、`/admin/depreciation-policies/:id/files`、`/admin/asset-costs/:id/files`、`/admin/license-plates/:id/files`、`/admin/residual-observations/:id/files`、`/admin/vehicle-valuations/:id/files`、`/admin/asset-work-orders/:id/files`、`/admin/asset-work-order-cost-lines/:id/files`；具体下载追加 `/:fileId`。列表 `{items,revision}`，单份元数据 `{id,name,mimeType,size,sha256}`；上传另返回新 `revision` 与专用 `url`。不返回存储路径。未绑定车辆的牌照、独立市场样本均可上传自身依据。
- multipart上传包含 `file/revision/idempotencyKey`，单份不超过10MiB，JPEG/PNG/PDF按实际内容校验。上传前与磁盘写入后分别重核当前工作人员权限；关联文件、递增父版本、审计及幂等在同一事务。同键不同字节摘要冲突；成功回放不再递增版本。已锁定成本不能再添加附件。
- BAAS、市场样本和运营工单文件ADMIN/OPERATIONS可写，FINANCE可读；折旧、内部成本与工单费用行文件仅ADMIN/FINANCE；牌照文件仅ADMIN/OPERATIONS；估值复核文件ADMIN/OPERATIONS/FINANCE可读写，但只有PENDING可上传。已作废样本、CLOSED/CANCELLED工单、FROZEN费用行不可追加凭据。读取验证专属父对象、八种父映射恰一、用途、实际上传人和摘要，不能借其它父记录下载。历史终态仍按当前权限读原凭据，成功旧命令回放不追加附件。SUPPORT/FIELD不增加资产权限。
- 资产文件不得经通用后台、客户或公共媒体入口读取，即使用途字段被错写或文件ID被加入车辆图片列表，专属映射仍阻断。跨域业务引用和H5/FIELD文件路径另执行同一映射隔离，不扩大原授权范围。

## 2026-10-31 模块化产品与用量增量（本地验证，未发布）

- 产品写入支持严格v1/v2两种配置。v2明确`configurationVersion:2`、`baseFeeAmount`、`mileageMonthlyFeeAmount`、`mileagePerMonthKm`、`excessMileagePriceAmount`和`swapPolicy:{version:2,period:'TERM',includedCount,extraFeeAmount}`；沿用name/months/conditions/vehicleIds/modelDefinitionIds/items/revision/idempotencyKey。金额均为整数分；月费服务端计算为基础费加里程包月费，合计须为正且不超Int上限。各模块金额、公里数、赠送次数可为0；额外换车单次费须为正。v2不能提交monthlyFeeAmount或energyDescription覆盖派生值，自付能源固定。旧v1快照结构不加字段、不变摘要。
- `POST /admin/products/:id/versions/:versionId/suspend|resume`：`{revision,idempotencyKey,reason}`，reason必填且≤500字符。暂停关闭新售；恢复仅激活仍PUBLISHED的商品，不重新上架WITHDRAWN/DRAFT。已成立订单不变。
- 最终方案的里程与单价来自关联商品，逐单输入须与冻结规则相同；公开商品与最终方案product摘要仅在v2附加月费组成和swapPolicy。产品价格改动须新版本。换车规则此阶段只冻结到订单，实际变更办理仍须后续完整闭环。
- v2方案要求已批准发布的`usage-policy-v2`模板，必含`{{baseAllowanceKm}}`及`{{excessPriceYuan}}`，可用`{{excessPriceAmount}}`；未知或残缺变量拒绝。`usagePolicyVersion:'USAGE_V2'`；usagePolicy冻结templateContent/templateHash及代入后的content/hash、文档ID/版本、每月公里和超额分单价。未发布模板返回`USAGE_POLICY_UNPUBLISHED`，不得回退v1。
- 用量账户与每期`pricingSnapshot`冻结原订单policyVersion/baseAllowanceKm/excessPriceAmount/sourceHash；sourceHash为原订单usagePolicy规范化摘要，不输出给客户端充当计价输入。v2缺失或错绑定/错摘要返回`USAGE_PRICING`。v1历史空快照继续原1500公里/150分，不伪造回填。有效条款暗改原里程政策返回`USAGE_POLICY`。
- 客户及后台用量只读投影按账户/期间返回policyVersion/baseAllowanceKm/excessPriceAmount。超额计算按冻结单价使用整数分，超出Int范围返回`USAGE_AMOUNT_OVERFLOW`并回滚全部结算写入。历史读数、包抵扣、退款、幂等及权限门禁保持。


## 2026-10-31 显式商品发布增量（本地施工，未发布）

产品发布只使不可变产品版本进入仓库，不再自动为所有适配车辆生成可售套餐。商品为具体车辆与明确产品版本的组合，保留稳定的 `subscriptionPlanId` 兼容原客户端。一个物理车辆可以有多个商品，但确认订单仍在事务中锁定同一车辆，只允许一份有效占用。

- `GET /admin/goods?keyword=&status=&page=&pageSize=` 和 `GET /admin/goods/:id`：商品列表与详情，返回车辆身份白名单、产品版本和套餐条款摘要，不提供客户资料及内部成本。仅ADMIN/OPERATIONS具有goods读写权限。
- `POST /admin/goods`：`{vehicleId,productVersionId,visible,recommended,sortOrder,revision:0,idempotencyKey}`；仅可组合已发布且适配的产品版本，创建DRAFT商品和active=false的兼容套餐。相同车辆+产品版本唯一。
- `PATCH /admin/goods/:id`：只能修改visible/recommended/sortOrder，带revision/idempotencyKey，不能替换车辆或产品版本。
- `POST /admin/goods/:id/publish`、`POST /admin/goods/:id/withdraw`：带revision/idempotencyKey及可选reason。状态为DRAFT/PUBLISHED/WITHDRAWN，下架后可核对原版本重新发布，兼容套餐ID不变。商品隐藏与下架均阻止新申请。
- 公开目录、客户首页和申请方案共用商品校验。商品必须已发布、可见、关联一致，产品版本仍已发布且适配；不能回退到未组合的适配产品。公开方案增加`listingId,listingRevision,sourceHash`。
- 最终方案产品快照冻结商品ID、版本及来源摘要。待确认方案遇到商品版本变化需重新审核；已成立订单继续使用冻结条款，幂等确认不回写历史。
- 迁移仅为既有active且产品版本PUBLISHED的套餐建立`LEGACY_MIGRATED`等价商品，不推断额外组合或虚构原上架时间。重复有效车辆+产品版本必须先核对，不能静默择一。新`EXPLICIT`商品必须保留完整产品快照及摘要；来源类型不可由客户端指定。

本节只表示本地已开始实现的商品契约，不表示模块化产品、可配置里程、换车账本或上线已完成。

## 2026-10-31 人工资料审核增量（本地施工，未发布）

用户暂停实名认证实现，客户上传身份证正反面、驾驶证并补齐基本信息后可提交申请，由运营按既有资格与风控流程审核。四入口包括 PC、客户小程序、合作商 H5、FIELD。本节仅覆盖身份办理政策，不变更支付、合同归档及交付条件。

- `CUSTOMER_IDENTITY_POLICY=MANUAL_REVIEW|PROVIDER_REQUIRED`，缺省 `PROVIDER_REQUIRED`，未知值配置错误。宁达本轮采用 `MANUAL_REVIEW`；需完成验证及发布才对线上生效。
- `GET /customer/profile` 的 `readiness` 新增 `identityPolicy`；人工模式核对分类文件、本人归属、姓名和驾龄，资料齐全时 `readyForApplication=true`，`realNameVerified=false`，不依赖法大大账户或解密。人工资格通过也不能写成线上实名成功。
- `GET /public/identity-config` 新增 `identityPolicy`，人工模式强制关闭新实名入口、供应商地址及刷脸能力，细分开关不能越过总政策。旧入口直接调用同样拒绝新办理；历史文件、回调和已冻结事实保留。
- 人工模式新资料快照为 `version:2,identityPolicy:'MANUAL_REVIEW',identity:null`，其余文件摘要、客户资料版本、归属和冻结规则保持。历史 v1 快照按原值解析；尚未确认且跨政策的申请返回资料变化冲突，由运营退回补件再审核；已成单不自动修改历史凭据。
- 小程序提示“未进行线上实名认证，由运营审核资料”，不收集用于新线上实名的证件号码，不启动实名或主动查询供应商。未知配置不被解释成人工模式；缺资料仍不能继续申请。
- 普通救援/事故与权益工单均传所选 `orderId`，服务端校验本人订单；不能因无 `entitlementId` 丢失订单关联。

历史段落与本节冲突时，以本节对应政策为准；PROVIDER_REQUIRED 保留原有可信实名要求。

2026-10-28客户资料更新以本文“客户资料与独立实名”及“VIN与车辆身份”两节为准，替代旧账户设置及未分类附件提交方式。实施和发布状态见[客户资料操作说明](operations/ninda-customer-profile-review.md)及[设计基线](superpowers/specs/2026-10-28-customer-profile-order-design.md)。合作商v2.3规则保持不变。

**v2.3 已于2026-10-28上线。** 合作事项由运营直接办理，不要求分权复核；仅协议原件、明确分润比例、车辆绑定为有效合作必填，管理员手机号通过邀请码本人确认。新契约见[合作商简化办理 API](api-partner-simple.md)及[v2.3设计](superpowers/specs/2026-10-28-partner-simple-cooperation-design.md)。下方 v2.2 的合作审核、专项能力和人工结算流程仅作历史兼容，不作为新流程前置；非合作业务的原权限不随之扩张。[发布核验记录](evidence/ninda-partner-simple-v23.md)。

**v2.2已实现并通过独立审阅及254项API回归，生产状态以[实施与发布记录](evidence/ninda-partner-operations-v22.md)为准。** 详见[设计基线](superpowers/specs/2026-10-28-partner-operations-readonly-design.md)、[实施计划](superpowers/plans/2026-10-28-partner-operations-readonly.md)及[七模块v2.2接口附录](api-seven-module-mvp.md#v22接口附录合作运营与手机号只读查看)。下文v2.1及历史签署说明仅作兼容参照；被v2.2替代的路径不能作为新办理流程。代码或文档发布不等于真实合作、查看授权或业务审核已经生效。

平台主体为上海宁达信息科技有限公司。当前新订单固定 `OFFLINE`，不调用法大大；旧 `ESIGN` 记录保留原执行模式、已签文件和受控核对。客户查验确认不代表合同签署。合作商包括企业和个人，当前分润按运营登记比例及净实收租金自动统计；统计不表示已经向合作商付款。

新命令使用 `revision` 和 `idempotencyKey`；同键同内容返回原结果，同键换内容返回409，旧版本冲突要求重新读取。合作协议保留不可变版本，ADMIN/OPERATIONS直接登记；非合作模块原有审核分权要求继续适用。服务端每次变更重新核验权限与会话版本。客户和合作商返回各自白名单：客户不读取内部风控和合作商分润；合作商仅可读取本授权公司的已共享协议、车辆状态与分润统计，不读取客户身份、内部风控、收款账户或文件存储路径。

客户端首页/车辆、订单、用车、我的；合作商 H5 合作概览、车辆、分润；后台七模块加工作台、财务和人员设置。公司管理员从服务号“企业服务 → 合作商中心”进入 `/owner/`；FIELD从现有“员工入口 → 车辆交接”进入 `/field.html`，仅操作分配给自己的交接任务。

基地址 `/api`。原生客户使用 `Authorization: Bearer <session>`；后台使用 HttpOnly Cookie，修改请求携带 `X-CSRF-Token`，服务端校验 Origin。JSON 错误为 `{error:{code,message,details?},requestId?}`。金额整数分；时间 ISO8601，业务时区 Asia/Shanghai。成功列表统一 `{items,total,page,pageSize}`，客户展示聚合返回原 Mock services 对应展示模型。

## v2.2实现边界

- 宁达运营依据真实线下资料办理合作主体、车辆、档案、分润、账户、结算和实付登记；合作资料草稿、准入及可申请资格不再以 `Customer`、`PartnerIdentityBinding`、H5登录或在线实名为前置。必要主体、签署代表与车辆出租权限核验纳入合作资料独立复核；缺失事实不自动通过。
- 后台配置独立的合作商只读手机号授权：`/admin/partners/:ownerId/portal-access`及`/submit|review|disable`是**新增目标路径**。保存候选、提交、独立启用与紧急停用分开；换号/范围变化/停用/重启更新访问版本，不改商业主体版本和冻结订单。外部查看账号不是平台ADMIN，不是客户账户，也不因同号成为企业签署代表。
- H5继续使用 `/owner/` 和 `/owner-h5`接口前缀；目标 `PARTNER_READONLY` 会话无Customer外键前置。短信请求返回不可推断 `challengeId`，登录须同时校验手机号、验证码、挑战中的授权版本及当前授权，再一次性签发独立会话。旧验证码不能因号码改回、重新启用或新增范围获得新权限。
- 只允许目标附录逐项列明的GET及三个认证POST（短信请求、登录、退出）。合作商反馈、claim、资料/身份刷新、授权、签署、sync等业务写入由服务端拒绝，旧会话也不例外；查询不得调用供应商或触发审批/资金副作用。不存在路径仍404。客户自己的业务及独立供应商回调保持原受控入口。
- 运营按合作业务经办/复核/敏感读取能力办理，固定角色名和菜单不构成授权。ADMIN配置员工并遵守自审禁令；以ADMIN核对的内部稳定人员标识/账号归属防止同一人多个账号互审，不按姓名/手机号推断，也不额外采集身份证。旧FINANCE账号由管理员明确映射授权，不自动提权。SUPPORT/FIELD以及非合作领域的既有资金权限不扩张。
- 保留原业务ID、历史身份/反馈、账本、旧 `lessorIdentityHash` 解释及客户逐单 `ownerDataConsent`。新快照显式版本化，不重算旧已签摘要、不代补客户同意；新查看手机号不替代订单共享授权。详细目标DTO、能力键、只读路径白名单和迁移规则统一以[七模块v2.2附录](api-seven-module-mvp.md#v22接口附录合作运营与手机号只读查看)为准。

以下各节继续记录v2.1与历史兼容。合作商流程以v2.2附录为准；未覆盖的产品、客户、支付、保险、FIELD等契约保持原意。

## 公开与客户

| Method | Path | 输入/输出 |
| --- | --- | --- |
| GET | /health | `{status,version,database}` |
| GET | /public/vehicles | query brand,keyword,page,pageSize；车辆列表 |
| GET | /public/vehicles/:id | 车辆、可售套餐、车况和媒体 |
| GET | /public/model-definitions | 车型列表 |
| GET | /public/legal/:type | 已发布协议 `{id,type,version,title,content}` |
| GET | /public/signing-config | `no-store`；新单模式、有效新电子签能力及已核验原生渠道配置，见下述说明 |
| POST | /customer/auth/wechat | `{loginCode,phoneCode}` → `{token,expiresAt,customer}` |
| POST | /customer/auth/sms/request | `{mobile}` → `{sent:true}`；不可回传验证码 |
| POST | /customer/auth/sms/login | `{mobile,code,loginCode?}` → 同上；支付前须取得本小程序 OpenID |
| POST | /customer/auth/logout | 撤销当前会话 |
| GET | /customer/context | 客户会话及 profile |
| GET | /customer/home | 原 getHome 展示模型 |
| GET | /customer/dashboard | 原 getDashboard 展示模型 |
| GET | /customer/profile | 本人资料版本、分类证件、附件及申请就绪状态 |
| PUT | /customer/profile | `{revision,idempotencyKey,name,drivingYears,identityFrontFileId?,identityBackFileId?,drivingLicenseFileId?}`；手机号只读 |
| POST | /customer/files | multipart file, purpose → `{id,name,url,mimeType,size}` |
| GET | /customer/files/:id | 归属校验后文件 |
| POST | /customer/applications | `{vehicleId,subscriptionPlanId,profile,consents:[{documentId,version}],idempotencyKey}` |
| GET | /customer/applications/:id | 原 getApplication 展示模型 |
| POST | /customer/applications/:id/cancel | `{reason?}` |
| POST | /customer/applications/:id/confirm | `{revision,commercialHash}` → 订单信息 |
| POST | /customer/applications/:id/reject | `{revision,reason}` |
| GET | /customer/records/:type | 类型 applications,orders,contracts,bills,payments,deposits,entitlements,notifications,services |
| GET | /customer/records/:type/:id | 原 getRecord 展示模型；动作由服务端提供 |
| POST | /customer/contracts/:id/sign | `{}` → `{taskId,url?,miniProgram?,status}` |
| GET | /customer/contracts/:id/sign-status | 真实签署状态 |
| POST | /customer/bills/:id/pay | `{idempotencyKey}` → `{paymentId,timeStamp,nonceStr,package,signType,paySign}` |
| GET | /customer/payments/:id | 真实付款状态 |
| POST | /customer/notifications/:id/read | 持久化已读 |
| POST | /customer/services | `{type,location,description,mobile,fileIds,idempotencyKey}` |
| POST | /customer/services/:id/cancel | `{reason?}` |
| POST | /customer/mileages | `{orderId,readingKm,recordedAt,fileIds,idempotencyKey}` |
| GET | /customer/handovers/:id | 证据、清单哈希、确认/签署状态 |
| POST | /customer/handovers/:id/confirm | `{manifestHash,readFileIds,idempotencyKey}` |
| POST | /customer/handovers/:id/object | `{manifestHash,reason,fileIds,idempotencyKey}` |
| POST | /customer/handovers/:id/sign | 与合同签署结果格式相同 |

匿名首页可从公开目录组合，客户 home/dashboard 需会话。原页面上传后的 fileId 应随业务请求提交，不能把外部 URL 直接当私密附件。所有客户 ID 均取自会话，不接受前端指定归属。

### 上线入口一致性（2026-10-28）

`OFFLINE` 的公开车辆列表、车辆详情/套餐与登录后首页推荐共用可申请资格：已上架、无占车/占用、当前有效发布产品，并且实际出租方准入与车辆权属已审核、当前归档合作协议和已批准分润规则覆盖车辆及产品租期。申请 DTO 尚无实际起租日，预检按北京时间当前日期和所选产品的月份计算；不将该日期写成客户起租日。后台发布真实方案及客户确认时，继续校验实际完整租期。保单仍在交车前校验，不提前变为申请必备条件。

运营上架状态不被可申请资格反写。合作资料不足时保留可浏览的上架车辆，返回 `available:false`、`statusText:"暂不可申请"`；提交事务再次检查资格，拒绝信息不暴露内部身份、协议或分润明细。正常幂等重试仍读取原结果。

公共签署配置保留 `mode:"MINIAPP_WEBVIEW"`，新增 `newOrderContractMode:"OFFLINE"|"ESIGN"`、`newEsignRequestsEnabled:boolean`。后一字段仅在新单模式为 `ESIGN` 且服务端新增电子签总开关开启时为 true；`enabled` 还要求原生签署子开关开启。`signProviderConfigured` 仅表示渠道配置已核验，不是发起签署的授权；刷脸能力同时受有效 `enabled` 限制。

客户端缺失、未知或畸形配置时关闭新电子签办理，正常登录、公开协议、本人资料和账单不依赖供应商。独立实名认证使用下述能力与接口，个人资料页读取已存核验状态，主动办理或查询才访问供应商。历史合同及文件保留冻结模式与真实状态，新办理能力关闭时不显示可签/可确认动作，旧缓存与深链不得重新启用供应商 URL。普通恢复不查询旧签署供应商，支付恢复按原规则独立处理。

### 客户资料与独立实名（2026-10-28）

`GET /customer/profile` 返回 `revision,name,mobile,drivingYears`、三个独立的 `identityFrontFileId,identityBackFileId,drivingLicenseFileId`、`files` 以及 `readiness`。`files` 含 `identityFront,identityBack,drivingLicense` 三个可空的文件对象和 `legacy` 未分类数组；文件对象为 `{id,name,mimeType,size,url}`，URL仍需本人会话。`readiness` 为 `{profileComplete,realNameVerified,readyForApplication,missingFields,blockers:[{code,message}]}`。仅服务端可信核验且与当前姓名一致才视为已实名。

保存资料使用上表中的严格DTO，允许先保存不完整资料。缺少版本和幂等键的旧客户端返回409 `CLIENT_UPDATE_REQUIRED`；旧版本返回409 `REVISION_CONFLICT`。姓名和驾龄保持原校验，手机号来自登录账户且不可由资料请求修改。每个证件槽可省略（保留）或置空（清除），三槽不能复用同一文件。附件须属于本人、用途为identity/profile/evidence且是有效JPEG/PNG/PDF；旧 `fileIds` 保留为未分类资料，不按数组顺序自动归类。未实际修改的保存不提升资料修订号，也不使有效资格凭空失效。

| Method | Path | 输入/输出 |
| --- | --- | --- |
| GET | /public/identity-config | 独立实名能力；`enabled`受CUSTOMER_IDENTITY_ENABLED及实名渠道完整配置控制，原生刷脸仅开放identity类型 |
| GET | /customer/identity/readiness | 只读当前已保存身份事实和阻塞原因，不查询供应商、不含身份证号或证书状态 |
| POST | /customer/identity/register | `{}`；注册本人实名渠道账户，不能申请签章证书 |
| POST | /customer/identity/verify | `{name,idCardNo,consent}`；姓名须与已保存档案一致，consent沿用实名单独同意结构；返回原生核验任务入口 |
| POST | /customer/identity/refresh | `{}`；查询绑定的原实名任务，不查询证书或发起签署 |
| GET | /admin/applications/:id/customer-profile | 授权审核人员读取该申请的快照及当前补充资料 |
| GET | /admin/orders/:id/customer-profile | 授权审核人员读取该订单的快照及当前补充资料 |
| GET | /admin/applications/:id/customer-profile/files/:fileId | 该申请关联且摘要匹配的私密证件流 |
| GET | /admin/orders/:id/customer-profile/files/:fileId | 该订单关联且摘要匹配的私密证件流 |

实名写入要求当前用户协议及隐私同意；verify另需主动单独同意实名说明。`CUSTOMER_IDENTITY_ENABLED`与电子签开关独立；OFFLINE下原合同、交接、证书和电子签发起入口仍关闭。可信核验必须与供应商账户、原任务、加密身份摘要及QUERY/CALLBACK来源匹配，客户端回跳和刷脸页面返回不能直接更新为成功。证件号码不得进入前端持久存储、日志或后台只读DTO。

新申请/补件在事务中读取客户本人资料，检查分类证件与实名并冻结 `customerProfileSnapshot`，不信任客户端声称的姓名、文件或实名状态。快照v1含 `captureStage,capturedAt,profileRevision,profileHash,name,mobile,drivingYears,documents,identity`；documents冻结每类文件ID和sha256，identity仅保留provider、identityVersion、verifiedAt及identityHash。确认方案时重新核对当前资料与原快照，变化返回409 `CUSTOMER_PROFILE_CHANGED`，由运营将原申请退回NEEDS_INFO后补件。AWAITING_CONFIRMATION仅新增退回NEEDS_INFO路径，不扩张其他审核状态转换。正式订单复制已确认快照；已有订单幂等重试直接返回原结果。

审核专用DTO含 `source:APPLICATION_SNAPSHOT|ORDER_SNAPSHOT|CURRENT_SUPPLEMENT`、`snapshot,capturedAt,currentProfile,files,identity,qualificationStatus`。`files`与`identity`各自区分快照及当前资料；currentProfile额外提供供资格提交核对的profileHash。无快照旧单显示CURRENT_SUPPLEMENT，不回填伪造历史；旧申请确认创建新订单时捕获ORDER_CONFIRMATION快照。管理员和运营可查看；其他角色不得从通用申请/订单详情获得客户证件或快照。私密文件逐次检查当前有效会话、角色、业务关联和文件摘要。

资格审核继续独立办理。复用客户分类证件时必须携带同时读取的profileHash及三个ID，不能将新hash与旧附件拼接；证件有效期仍由运营填写。实名成功不等于驾驶资格审核通过。

### 资格有效期与申请办理进度（2026-10-29）

`POST /admin/customers/:id/qualifications` 的身份证、驾驶证有效期分别填写：

- 固定日期：`identityLongTerm:false, identityExpiresAt:"YYYY-MM-DD"`，驾驶证使用 `drivingLicenseLongTerm/drivingLicenseExpiresAt`。截止日按北京时间自然日判断，当天全天有效；界面只选择日期。
- 长期：对应 `LongTerm:true` 且对应 `ExpiresAt:null`（或省略），不生成虚构的远期截止日期。
- 两项独立选择。长期同时填写日期、固定有效期缺日期或非法日期均拒绝。旧 ISO 时间字符串继续兼容，缺省长期标记按固定日期处理，保持旧命令幂等输入，既有记录不回写日期。
- 资格读取返回两个长期布尔标记及可空日期；审核和下游资格检查使用相同的日期规则。版本冲突、材料归属、证据摘要和独立审核要求继续执行。

申请办理界面从申请详情、信用核验、客户资格、本单风控的当前结果计算“受理 → 审核准备 → 本单风控 → 客户确认 → 正式订单”。身份与驾驶资格可与信用核验并行；有效信用核验后生成候选方案，三项准备齐备后审核本单风控。受理或生成方案不代表审核通过；只有客户本人确认后建立正式订单。读取失败或结果归属、版本不一致时显示待核对；写入成功后刷新失败时保留已提交事实并提供刷新入口，不引导重复提交。

后台申请详情向 ADMIN/OPERATIONS 返回当前处理备注 `note`，用于展示补件或结束原因；客户申请投影及其他后台角色不因本次变更新增此字段。刷新期间保留当前表单输入；读取失败时禁用提交，成功取得最新事实后恢复。资料来源版本真实变化时明确提示重新核对。

小程序将登录、资料、实名、用户协议、隐私政策、客服与退出集中到“个人资料”；旧settings路径兼容跳转。资料不齐或未实名时引导补充，返回原申请保留选择，由客户再次提交。操作页面使用简短说明及勾选文档链接，协议页不含账户设置入口；冻结方案的文档按对应版本阅读，不替换成最新模板。多段内容以纯文本段落排版，不直接执行HTML。

### VIN与车辆身份（2026-10-28）

VIN是车辆唯一业务键：创建必填17位合法VIN，归一化大写，数据库唯一约束拒绝重复。普通编辑不得替换或清空已有VIN；原缺失VIN的历史档案可补齐。车牌是可变属性，换牌更新原档案；内部vehicleId及订单、保单、合作协议、分润关联保持稳定，历史快照仍保留当时车牌。已预订或占用车辆允许仅修改车牌，其他受保护变更继续拒绝。后台支持按VIN或车牌搜索。

### 客户订单只读概览（2026-10-26）

`GET /customer/home` 的 `nextAction` 优先使用当前客户最新的未终止订单（待签约、待支付、待交付、用车中、结算中），按 `createdAt desc` 选择，跳转本订单记录详情。仅无当前订单时回退未成立申请；已确认、已取消、已拒绝申请不再作为下一步。待签订单无已发起正式合同的情况下明确显示“合同准备中”，不推导可签署权限。

待支付订单的首页及订单详情共用账单引导：按本订单和当前客户查询已发布的 `PENDING/PAID` 账单。没有已发布账单时提示“账单待发布”，等待运营核对；有金额为正整数分、未付款的 `PENDING` 账单时提示进入原账单详情支付；仅已付或异常待付记录时提示资金状态核对，不要求重复付款。草稿/复核中/作废记录仍不可见；付款日不作为已发布账单的显示过滤条件。聚合页不发起交易，实际支付仍由原账单详情与支付端点核验。

`GET /customer/records/orders/:id` 保留记录顶层 `id,type,title,subtitle,status,statusText,amount,amountText,createdAtText`，只输出展示白名单。`details/timeline/actions/documents` 为空数组，由新增 `orderDetail` 提供订单专用只读视图；订单列表不执行每条详情聚合，也不输出原始 `finalPlanSnapshot` 或内部条款版本指针。其他记录类型不变。

`orderDetail` 字段：

| 字段 | 说明 |
| --- | --- |
| `version,orderId,status,statusText,createdAtText` | 当前格式版本为1；时间为北京时间的已格式化文本 |
| `vehicle` | `{title,imageUrl,originalTitle,currentState}`；currentState为CURRENT/ORIGINAL/AWAITING_DELIVERY/RETURNED。原始标识来自确认快照，不能由已更新的当前车型推断；有车辆分配历史却无当前车辆时显示“当前暂无交付车辆”（已归还时另行标记），不回退原车辆 |
| `guidance` | `{title,description}`，按订单真实阶段说明下一步 |
| `summaryRows` | `{label,value}[]`，约定月费、押金、期限、起止日期；金额原始单位为整数分，0分和1分均保留 |
| `sections` | `{id,title,rows:[{label,value}],collapsible}[]`；当前条款、实际出租方、完整交易条件、有效协议各期订阅费及原始历史方案 |
| `contracts,bills,handovers` | 下述只读关联记录数组 |

关联记录结构为 `{id,title,status,statusText,description,dateText,amountText,url,documents:[{id,title,url}],canSign,canPay}`。`url` 是现有小程序详情页，文件使用现有 `/api/customer/files/:id` 权属接口。此聚合的 `canSign/canPay` 均为false，不产生签署或付款指令；交易能力仍由进入详情后的原接口核验。合同按下述统一合同阶段显示；账单只包含PENDING/PAID；交接只包含PUBLISHED/CUSTOMER_CONFIRMED/OBJECTION_SUBMITTED/COMPLETED。

金额和条款读取订单确认快照或订单指向的有效 `OrderTermsVersion.snapshot`，禁止以实时套餐价格替代。存在有效版本时标明版本和生效时间，原始方案单独标记为历史约定；各期金额可能不同，月费摘要显示“按已生效协议逐期结算”，各期金额只作协议说明，实际支付以已发布账单为准。结束日使用既有订阅期边界规则，避免月末日期溢出。关联查询绑定订单与当前客户；无直接customerId的条款版本通过订单关系限定客户。有效版本缺失返回TERMS_MISSING，不静默退回旧快照。

### 客户合同详情与签署进度（2026-10-26）

`GET /customer/records/contracts/:id` 返回展示白名单和 `contractDetail`，不输出原始条款、供应商交易信息或身份密文。合同列表、订单关联合同及首页下一步使用相同阶段判断。仅加载页面仅读取持久化事实，不调用签署供应商。

`contractDetail` v1 包含 `version:1,contractId,orderId,kind,status,phase,phaseText,guidance:{title,description},vehicle:{title},lessor:{name},summaryRows:[{label,value}],parties:[{role,label,name,status,statusText}],progress:[{id,title,state}],documents:[{id,kind,title}],canSign,canQuery,primaryAction,createdAtText,updatedAtText,templateVersion`；`templateVersion` 为整数或 null。

阶段为 PREPARING（合同准备中）、REVIEWING（合同复核中）、READY_TO_SIGN（待您签署）、VERIFYING（签署结果核验中）、WAITING_OWNER（等待车主签署）、ARCHIVING（双方已签待归档）、ARCHIVED（已签署归档）、REJECTED、EXPIRED、CANCELLED。进度节点 state 为 DONE/CURRENT/PENDING/STOPPED；文件 kind 为 SOURCE/SIGNED；主动作只允许 `{id:'sign'|'query',label}` 或 null。

阶段须核对合同、订单、当前客户、签署任务、文件及文档摘要绑定。客户已签且有可信核验记录时，即使合同总状态仍为 PENDING，也不得提供客户重签入口；已尝试但结果未知时先查询原交易。缺失 OWNER 任务不得降级到平台签署。未知或缺失 DTO 关闭签署，补充协议仍从原订单变更流程办理。文件读取继续校验现有文件权限。

合同摘要采用冻结条款，金额整数分（保留0分、1分），时间显示北京时间。用户主动刷新且 `canQuery=true` 才调用既有签署查询并重新读取投影；查询不自动派发用印。旧 PLATFORM 查询可能派发自动用印，因此本展示页不开放该查询，仅刷新已保存状态；OWNER 查询沿用不派发用印的路径。`canSign` 等展示字段不替代签署端点的实名、状态、归属、版本及文档校验。

## 管理后台

认证：`POST /admin/auth/login {username,password}` → `{user,csrfToken}` + Cookie；`GET /admin/auth/me` → 同结构；`POST /admin/auth/logout`。

`GET /admin/dashboard` → 待办计数与最近活动。

资源根路径：`/admin/model-definitions`、`vehicles`、`plans`、`customers`、`applications`、`orders`、`contracts`、`bills`、`payments`、`deposits`、`refunds`、`handovers`、`mileages`、`entitlements`、`services`、`notifications`、`users`、`audit-logs`、`legal-documents`。列表支持 page/pageSize/keyword/status，详情 GET /:id。只有允许编辑的资源提供 POST/PATCH；财务/订单/审计状态通过明确动作修改，不能任意 PATCH。

后台账号 `POST /admin/users` 要求 `username` 为3–100个字符、`name` 非空、`password` 为8–256个字符，`role` 允许 `ADMIN/OPERATIONS/FINANCE/SUPPORT/FIELD`，`active` 为布尔值（默认true）。人员新建、管理员重置及本人修改密码统一采用8–256个字符的长度要求；密码保持输入原值；编辑不更改密码时应省略 `password` 字段，不能提交空字符串。后台表单对非空密码执行同样长度校验并显示中文原因；服务端仍独立强制校验。账号响应不含密码哈希，账号审计仅记用户名、角色与启用状态。

车辆表单字段：`brand,model,title,year,city,vin,plateNumber,mileageKm,batteryHealthPercent,description,conditionDisclosure,coverFileId,mediaFileIds,status`；VIN规则见上文。公开价格来自绑定有效套餐，不直接接受展示字符串。

**车辆私密原件档案（2026-11-03）**

以下路径均位于 `/api` 下，仅当前有效的 `ADMIN/OPERATIONS` 可访问。每次读取、上传均校验当前账号及 `authVersion`；上传在文件写入后、数据库事务内再次校验。证件、合同、付款凭证和原始照片保持私密，不自动加入车辆相册。

| 方法 | 路径 | 输入/返回 |
|---|---|---|
| GET | `/admin/vehicles/:vehicleId/documents` | `{revision,vehicleRevision,items}`；`revision` 是独立的 `Vehicle.documentRevision` |
| POST | `/admin/vehicles/:vehicleId/documents` | multipart：单个 `file`、非负整数 `revision/vehicleRevision`、`idempotencyKey`、`category`、`sourceRelativePath`；返回原件元数据、递增后的 `revision`、原 `vehicleRevision` 与专属下载 `url` |
| GET | `/admin/vehicles/:vehicleId/documents/:fileId` | 仅返回该车辆绑定的原件字节；`attachment`、`private, no-store`、`nosniff` |
| PATCH | `/admin/vehicles/:vehicleId/documents/:fileId/category` | `{revision,vehicleRevision,idempotencyKey,category}`；显式更正分类，仅原件版本递增，文件字节、名称、摘要、来源路径不变 |

元数据为 `{id,name,mimeType,size,sha256,category,sourceRelativePath,createdAt}`。类别限定 `REGISTRATION/DRIVING_LICENSE/PURCHASE_CONTRACT/INVOICE/PURCHASE/INSURANCE/BAAS/PAYMENT/INSPECTION/PHOTO/OTHER`。单文件最多32 MiB，支持经实际内容校验的 PDF、JPEG、PNG、DOCX、MP4；文件名可以保留原扩展名，实际格式不符的文件不得仅凭扩展名通过。`sourceRelativePath` 最多1000字符，须为正斜线分隔的相对路径，拒绝绝对路径、反斜线、冒号、控制字符及空、`.`、`..` 路径段。

同车辆的来源路径唯一。上传事务锁定车辆，同时校验原件版本和车辆业务版本；幂等摘要包含文件实际 SHA、名称、类型、来源路径和类别。同键不同请求、重复路径或版本冲突必须拒绝，不能静默覆盖。新增原件、关联、独立版本递增、审计和幂等回执原子提交；车辆业务 revision、状态、里程及公开相册不因归档改变。原件不能借用通用后台、客户、公网媒体或其他业务附件入口读取。Nginx 仅对该原件上传路径放宽请求体至34m，其他API保持既有上限。

**车辆工作台资料分类、照片及查验（2026-11-03）**

后台权证页仅展示登记证、行驶证、采购合同、发票；保险和BaaS原件在对应页。历史 `PURCHASE/PAYMENT/INSPECTION/PHOTO/OTHER` 进入独立“待分类资料”页，显式归类后更新各页。旧 `INSPECTION` 是年检资料，旧 `PHOTO` 是私密图片原件，不自动转为第三方检测或公开车辆照片。分类不删除原件。

- `GET/POST/PATCH /admin/vehicles/:vehicleId/photos`：读取、单张上传、更新本车共用图库。GET/写入返回 `{vehicleId,vehicleRevision,coverFileId,mediaFileIds,items}`，items含 `{id,name,mimeType,size,sha256,url}`，url为后台鉴权预览。POST multipart含 `file/revision/idempotencyKey`；JPEG/PNG每张0–10MiB（不含0），总计20张；原无封面时首张自动设封面。PATCH含 `{revision,idempotencyKey,coverFileId,mediaFileIds}`，只能选择本车已绑定图片，封面为图库内ID或null；支持排序和移除绑定。保留车辆CAS、占用守卫、事务幂等，批量前端逐张消费新版本；同车商品复用既有车辆图库。
- `GET/POST /admin/vehicles/:vehicleId/inspections`、`PATCH /:inspectionId`：本车多条私密查验记录。内容 `{revision,idempotencyKey,title,provider,inspectedAt,description,imageFileIds}`，创建revision=0，编辑用记录自身版本；可空机构/日期显式null，日期严格YYYY-MM-DD，正文最多10000字、图片最多20张，正文与图片至少一项非空。记录版本独立于车辆业务版本。
- `GET/POST /admin/vehicles/:vehicleId/inspection-files`、`GET /:fileId`：同车专用检测图片列表、上传和私密预览。POST multipart含 `file/idempotencyKey`，JPEG/PNG 0–10MiB（不含0）；上传不自动加入报告。本车专用绑定与SHA校验，管理员/运营可读取，`private,no-store`；通用文件、公网媒体、其他业务引用均拒绝其用途或专用绑定，即使purpose被误改。
- 上述工作台接口仅当前有效ADMIN/OPERATIONS；写入还需 `vehicles.write`。图片/原件只按明确业务入口使用，不因通用车辆读取权限开放。
- `PATCH /admin/goods/:id` 增加 `inspectionSelections:[{id,revision}]`（0–20条、同车、去重），省略保留、空数组清空。商品CAS/幂等事务内核对源报告版本，冻结有序文字/图片摘要到独立 `inspectionSnapshots`；不改产品价格及条款来源。返回选择和快照。源报告编辑不自动更新已展示商品，每个商品独立选择并重新保存。
- `GET /public/vehicles/:id` 的每个 `plans[i].inspections` 输出该商品已选冻结报告 `{id,title,provider,inspectedAt,description,images}`；不合并同车全部报告。`GET /public/goods/:listingId/inspection-images/:fileId` 每次核对商品已发布且可见、车辆已发布、套餐启用、产品版本/来源有效、本商品快照文件与同车摘要；取消选择/隐藏/下架立即404。原 `conditionDisclosure` 及上架要求保持。
- 增量迁移 `202611030003_vehicle_workspace_media_inspections` 新建 `VehicleInspection/VehicleInspectionFile`、增加商品快照默认空数组及两类原件分类；不改历史车辆字段、原件内容或公开选择。

套餐字段：`vehicleId,name,months,monthlyFeeAmount,mileagePerMonthKm,excessMileagePriceAmount,energyDescription,benefits:string[],conditions,active`。

动作接口均 POST：

- `/vehicles/:id/publish`、`/unpublish`；`/plans/:id/activate`、`/deactivate`。
- `/applications/:id/review {decision:'IN_REVIEW'|'NEEDS_INFO'|'REJECTED',note}`。
- `/applications/:id/final-plan {revision,creditVerificationId,monthlyFeeAmount,months,mileagePerMonthKm,excessMileagePriceAmount,energyDescription,benefits,conditions,startDate,firstDueDate,commercialTerms,productSourceHash?}`；服务端按当前有效信用档位计算depositAmount，若兼容传入该金额则须严格一致。生成新revision和commercialHash，绑定核验ID、规则、档位与信用版本。传入 `productSourceHash` 时须与事务内重新读取的产品快照摘要一致，产品来源变化返回409，不能以已过期默认值生成方案。
- `/contracts/:id/send`、`/sync`；`/bills/:id/publish`；`/payments/:id/sync`。

### 合同账单自动发布（2026-10-29）

`SUBSCRIPTION` 与 `DEPOSIT` 草稿由系统在到期日前3个日历日自动发布，采用北京时间，自当日00:00进入窗口，每分钟扫描并在重启或合同晚归档后补发。`BILL_AUTO_PUBLISH_ENABLED=true` 显式启用；未启用不会扫描。自动发布不调用支付渠道，客户仍主动支付。附加费用等其他账单沿用原专项审核/发布流程。

后台 `GET /api/admin/bills`、`GET /api/admin/bills/:id` 和内部员工订单工作区 `billing[]` 增加只读 `publication`：`mode: AUTOMATIC|MANUAL`、`scheduledDate: YYYY-MM-DD|null`、`state: SCHEDULED|WAITING|BLOCKED|PUBLISHED|CLOSED|MANUAL`、`message`（中文说明）、`blockers: string[]`。客户与合作商聚合不返回内部发布投影，草稿仍不向客户展示。读取不得修改订单版本。

自动账单不再通过 `POST /api/admin/bills/:id/publish` 发布，该路径在RBAC校验后返回409 `BILL_AUTO_PUBLICATION_MANAGED`。系统在同订单锁内重读并复核归属、合同归档/有效版本及反馈、订单变更资金安排、实物收车与正式还车后未履约月份保护，排除已取消/已完成订单；仅 DRAFT 且未付款、正整数分的账单可变为 PENDING。每次成功转换原子写入唯一对应 `SYSTEM / billing-scheduler / AUTO_PUBLISH` 审计和站内待支付通知，重复扫描不重复发送。

自动发布任务预期业务阻断留待下次重试；单条错误不阻止其他订单，扫描使用主键游标避免首批阻断造成遗漏。发布开关需在生产切版保全校验完成后独立开启，启用前后的自动业务变化单独记录。
- `/refunds {paymentId,amount,reason}` 建立审核请求；`/refunds/:id/approve`、`/reject {reason}`。
- `/handovers {orderId,type,readingKm,fileIds,checklist}`；`/handovers/:id/publish`、`/complete`。
- `/mileages/:id/review {decision:'APPROVED'|'REJECTED',note}`。
- `/services/:id/assign {assigneeId?,providerName,contact,note}`；`/services/:id/status {status,note}`。
- `/legal-documents/:id/publish` 要求已记录用户正式文案确认；先只保存草稿。
- `/files` multipart 上传；`/files/:id` 授权读取。

`GET /admin/applications/:id/final-plan-defaults` 为待审方案提供默认值，仅供有方案办理权限的后台人员读取。返回 `{applicationId,revision,source:{productId,productVersionId,version,name,hash},values:{monthlyFeeAmount,months,mileagePerMonthKm,excessMileagePriceAmount,energyDescription,benefits,conditions,commercialTerms,productSourceHash},missingFields:string[]}`。产品字段来自本申请关联的有效已发布产品版本；金额保持整数分。14项默认条款不表示已签署，不产生业务写入；车况仅引用现场查验与交接证据，不虚构读数或完好结论。真实资料缺失应人工补充。

后台加载接口成功后初始化表单：已有候选方案与已保存人工条款优先于默认文本，空缺项再使用默认值；编辑中的输入不受后台回读覆盖。每项条款可人工修改或单独恢复默认。提交继续使用现有风险审核、版本校验和幂等机制，最终合同以本单冻结条款为准，不随产品或默认文案后续更新自动变化。

后台默认角色 ADMIN、OPERATIONS、FINANCE、SUPPORT；关键动作权限在服务端强制执行。前端可依据服务端 `permissions:string[]` 隐藏动作。

## 本申请的人工信用核验

`GET /customer/applications/:id/credit-review` 与 `GET /admin/applications/:id/credit-review` 返回申请级safe状态。客户限本人；后台信用读取及录入仅ADMIN/OPERATIONS。FINANCE/SUPPORT的普通申请/订单响应移除信用档位、核验ID、规则与信用版本，保留业务所需押金金额。

客户独立操作：

- `POST /customer/applications/:id/credit-consent {documentId,version,decision:'ACCEPT'|'DECLINE',idempotencyKey}`。ACCEPT要求当前terms/privacy已同意，并绑定当前已发布credit-verification文案；一般同意不能替代本申请的明确选择。
- `POST /customer/applications/:id/credit-consent/withdraw {consentId,idempotencyKey}`。撤回后不能继续核验或确认未成立方案；历史已确认订单不被改写。
- `POST /admin/applications/:id/credit-verifications {consentId,creditRevision,band,customerPresented:true,idempotencyKey}`。band只能为GE750/B700_749/B650_699/LT650/UNVERIFIABLE。核验人与时间取服务端，不接受精确分数、图片、自由证据备注或客户端指定操作人。

safe包含current document、申请独立consent、最新verification、creditRevision、ruleVersion、status，以及 `canConsent/canDecline/canWithdraw/canVerify/canFinalize/consentRequirementsMet/verificationCurrent/canConfirmFinalPlan/depositMultiplier`。客户确认使用canConfirmFinalPlan和方案绑定快照，不能误用后台canFinalize。

核验历史追加保存；新核验或授权变化使尚未确认方案回到审核并更新版本，旧版本确认被拒绝。前三档月费倍数为0/1/2，后两档转人工并禁止最终方案。后台可读状态不等于已获客户授权。

## 指定申请的真实订单验收报价

`POST /admin/applications/:id/final-plan` 可选 `pricingMode: STANDARD | V1_ONE_FEN | V2_ONE_YUAN`，默认 STANDARD。仅匹配服务器 `ORDER_ACCEPTANCE_SCOPE_JSON` 的申请、客户、车辆、日期及报价模式允许 ADMIN 选择验收报价；仍须有效的本申请信用授权与核验。V1_ONE_FEN 限定12期各1分和一次1分押金；V2_ONE_YUAN 限定12期各100分和一次100分押金，不改变信用档位或其他公开商品。配置未填 `pricingMode` 时保留历史 V1 行为及摘要兼容。服务器生成包含对应 `ruleVersion` 的 `acceptancePricing` 快照并纳入方案摘要，禁止客户端提交该字段。

管理员信用核验视图对匹配申请增加 `acceptancePricing` 报价提示；其他角色无该选项。客户方案返回 `pricingMode` 与 `pricingDescription`。确认前复核配置和信用版本；已确认订单的重复请求返回原订单，随后关闭配置不改写历史价格。财务/客服不能读取快照中的 `standardDepositAmount`。配置说明见 `controlled-order-pricing.md`。

## 指定客户的 0.01 元支付验收

与 `Bill/Payment/Order` 分离，不改变正式报价，不创建订阅或合同。服务端固定 `amount=1`、`currency=CNY`，默认关闭独立开关。创建授权后24小时内可发起；已在渠道处理中即使过期仍须查询或关单，不自动重新建单。

| 方法 | 路径 | 输入/返回 |
|---|---|---|
| POST | /admin/payment-verifications | 仅ADMIN；`{customerId,authorizationNote}` → safe记录 |
| GET | /admin/payment-verifications | 仅ADMIN；分页 `{items,total,page,pageSize}` |
| GET | /admin/payment-verifications/:id | 仅ADMIN；safe详情，含 `canClose` |
| POST | /admin/payment-verifications/:id/close | 仅ADMIN；查询并按可信渠道结果关闭未付单 → safe记录 |
| GET | /customer/payment-verifications | 仅当前客户；`{items}` |
| POST | /customer/payment-verifications/:id/pay | 当前客户、OpenID、当前协议同意；返回 `{verification,paymentParams}` |
| POST | /customer/payment-verifications/:id/query | 当前客户；可信渠道查询 → safe记录 |
| POST | /callbacks/wechat-pay-verification | 独立验签回调，已登记交易号/1分/CNY及商户应用核验后原子落账 |

safe记录至少含 `{id,amount,currency,status,expiresAt,createdAt,paidAt,canPay,canClose,title,manualReviewRequired,statusMessage}`；状态为 `AUTHORIZED/CREATING/PENDING/SUCCEEDED/CLOSED/FAILED/EXPIRED`。不返回OpenID、预支付ID或供应商原始响应。`paymentParams` 只通过本人已授权发起请求即时返回，客户端不持久化、不写日志。

客户同一时刻不能有第二笔非终态授权，已成功验收后禁止再次授权收费。发起遇可信渠道已终态返回409，客户端再query刷新；未知结果保留同一交易号查询。仅 `SUCCEEDED` 表示服务端已核实到账，客户端微信success不足以记账。退款不在此验收接口中执行。

已开始但渠道始终查不到的记录，只能由ADMIN在原授权到期10分钟后、无活跃请求租约且取得新的可信签名无单查询后结束为EXPIRED。此情况提示人工核对，不表示确定未扣款，保留原交易号并禁止同客户再次授权；迟到的可信成功仍可记账。短时无单、网络超时或验签失败不得据此结束记录。关闭写入校验对应租约，旧请求不能覆盖新的处理或已成功结果。

## 实现协调

API 实现人员负责把以上入口细化为 DTO、Prisma 实体与共享类型；新增必要字段写入本文并及时通知两个前端。支付和签署的具体 Gateway TypeScript 接口由 API 任务先定义，主控集成时适配接口，不以 placeholder success 代替第三方能力。
# 交还地点建议（2026-10-17）

`GET /public/handover-location`返回`enabled/mapEnabled/notice/policyHash`；notice只在当前已发布且与配置精确匹配时返回。配置规则见`docs/handover-location.md`。

申请提交及`POST /customer/applications/:id/amend`的profile可含可空的handoverLocation：

- 手填：`{source:"MANUAL",name:"地点名称（可为空）",address:"完整地址"}`。
- 地图：`{source:"MAP",name,address,accepted:true,policyHash:"本次展示的能力摘要"}`。
- name最多100字，address为2–500字；结构严格，不接收坐标、客户端同意时间或额外字段。地图需开关开启、当前文案摘要一致和独立同意。
- 服务器生成`consent:{customerId,documentId,version,contentHash,policyHash,acceptedAt}`。不把地图同意写成普通登录同意，也不由后台代客户勾选。
- 补件省略字段保留已有地点，null清除。仅当前客户、NEEDS_INFO状态允许新补件，幂等回放保留原结果。新增地点须当前隐私政策同意；清除不受此限制。
- 当前个人资料profile采用上文的严格版本化字段与三个证件槽，申请中的profile仅携带操作所需信息，可信资料由服务端读取并冻结，防止通过扩展字段保存坐标。个人资料接口不承担交接建议存储。

## 企业车主签约（OWNER）

> 历史ESIGN实现/兼容参照，不是v2.2合作商开通路径。v2.2不再要求邀请绑定Customer；合作商H5只读策略生效后，以下历史H5业务写能力不得通过旧链接/旧会话绕过。原签署任务、PDF、供应商回调及受控后台事实核验保留，不因新查看手机号自动迁移授权。

- `OWNER_ONBOARDING_ENABLED`、`OWNER_CONTRACTS_ENABLED`、`OWNER_MANUAL_CONTRACTS_ENABLED`、`OWNER_AUTO_SIGNING_ENABLED` 独立控制新操作，默认 false。实际车主的双方手签可由手动专用开关开放，自动执行仍要求原全局签署及自动开关；法人H5查询不触发自动签章。旧技术验收与已归档文件不迁入车主任务。
- ADMIN/OPERATIONS 通过 `/admin/vehicle-owners` 建档、生成7天手机号绑定邀请、更新联系号码和审核车辆归属。新企业邀请码固定24个 Base64URL 字符（18字节安全随机数），历史43位继续兼容；仅接受这两种精确长度。邀请原文仅创建时返回；存储 token/手机号摘要，不授予登录或用印权限。与登录用六位短信验证码分开，短信验证码模板不承载邀请码。
- 本人通过 `/customer/owners/claim` 接受邀请。`/:id/verification` 要求当前用户协议、隐私政策及 owner-identity 的主动同意；`/:id/refresh` 只以企业名称、信用代码、认证经办人手机号、当前证书和印章渠道证据更新就绪状态。选用印章须本人操作。
- `/:id/authorities` 创建冻结授权范围。v1保留车辆、模板ID/版本/摘要、有效期、月租/押金和期数边界；新增v2仅包括授权起止期间、服务端可信被授权主体及文件种类，本期为 `SUBSCRIPTION_WITH_FEES`（主合同及同份PDF费用附件）。`OWNER_AUTHORIZATION_SCOPE_VERSION` 默认1；配置2且新版授权说明发布后才接受v2新申请，旧v1不迁移或扩权。新范围取消产品参数限制，但逐单归属、实际出租方、批准模板、交易条件、PDF及审核仍须核验。渠道授权成功后仍默认关闭；本人 `switch` 开启，运营只能暂停。关闭本地开关不谎称撤销渠道授权；每次自动执行前重新查询授权和身份，未知结果不重发。详细H5契约见 [法人H5接口](api-owner-h5.md)。
- 最终方案冻结 `lessorSnapshot` 及解析后的信息提供告知。客户确认时须单独提交 `{accepted:true,lessorHash,noticeHash}`；身份、车辆归属或告知变化要求重出方案。车主绑定车辆不会降级成晓浪出租。
- 主合同和补充协议生成 OWNER/CUSTOMER 两方任务及独立交易。运营在 `/admin/vehicle-owners/:id/contracts/:contractId/prepare` 生成文件，在 `/tasks/:taskId/review` 核对完整PDF与摘要；此操作不代替企业授权或本人签署。
- 未上传、双方均未尝试签署且无处理中请求的准备文件，在企业更换印章或证书后可再次 prepare；系统保留原文和审计映射，换发任务及交易编号并清除复核。已进入渠道的文件只能核验原交易，不能改绑身份。撤销任一历史授权会先原子关闭该企业账号的全部本地授权，再进入渠道撤销页。
- 经核验的当前企业经办人才能读取 `/customer/owners/:id/contracts/:taskId` 及其 `files/source|signed`。逐份签署需 accepted、documentHash、sourceSha256，不能传供应商身份或印章编号。手动选择与自动执行持久化意图互斥；在途不重签。
- 延期及同一车主的换车补充协议仅支持逐份手动签署。目标车归属审核固定在报价中，变化要求重新确认；更换出租方不可套用同一合同。交接单列明实际出租方，宁达环境由上海宁达信息科技有限公司作为交接作业方与客户确认事实，不以电子签 API 应用所属企业代替实际作业主体。
- 查询绑定原合同、原交易和原签署账号。双方签署证据与签后PDF校验齐备后才归档并推进原订单/变更。供应商失败状态保留原任务并停止后续用印；回跳事件不作为签署证据。
- 企业客户、印章、授权和任务表位于本项目独立库；不访问旧系统业务库。平台清分/车主结算不在本版实现范围。

## 宁达交接单逐份手签（2026-10-25）

> 历史ESIGN实现参照。下述H5 sign/sync不是v2.2只读白名单；v2.2目标关闭外部H5业务写入，保留原任务/文件和独立回调事实，不恢复新电子签。

- 新建 HANDOVER 任务在 `HANDOVER_PLATFORM_SIGNING_MODE=MANUAL` 时冻结平台手签模式；历史任务保持原模式，不能通过环境变量变更静默转换。新交接签署仍需 `FADADA_SIGNING_ENABLED=true`、有效交接策略及按同份 PDF 完成的双人审批。
- 客户先签署，宁达当前已核验法人再从服务号“业务合同”进入同份交接单，阅读并确认后逐份手签。查询和回调只核验、归档手动任务，不能派发自动盖章；原 `OWNER_AUTO_SIGNING_ENABLED` 和技术验收签署开关独立保持关闭。
- 新 `/owner-h5/owners/:ownerId/handovers` 系列接口提供列表、详情、受保护 PDF、本人签署和同步。任务使用 `FadadaTask`，通过 `documentDomain=PLATFORM_HANDOVER` 与实际出租方的 `OwnerSigningTask` 区分。详细契约见 [法人 H5 接口](api-owner-h5.md)。
- 既有平台印章档案启用、个人申请/复核权限不代替法人签署。只有可信双方结果与签后 PDF 校验完成才推进交接签署状态；实际交车或还车完成仍走原业务条件。

## 后台统一订单办理进度（2026-10-29）

- `GET /admin/orders/:id/workspace` 对线下签约订单的后台岗位增加 `process`，保留原工作区字段；客户和合作商接口不增加该后台投影。
- `process` 包含 `version:1, orderId, orderRevision, observedAt, currentStep, terminal, steps, blockers, attention, primaryAction, related`。七个主节点依次为 `APPLICATION/CONTRACT/PAYMENT/DELIVERY/IN_USE/RETURN/SETTLEMENT`；取消作为终止结果，不把未履约节点标成完成。
- 节点与检查项采用 `DONE/CURRENT/BLOCKED/WAITING/NOT_APPLICABLE/UNKNOWN`，返回中文说明、办理岗位及有权限的下一步动作。动作限定资源、记录和本单编号，不承载任意命令或任意跳转 URL。`related` 仅包括该岗位有权读取的本单档案、账单及原支付退款链、现场任务、交接记录和还车结算。
- 后台工作区在只读一致性事务中读取。查看进度不修改订单、账单、任务、档案或版本，不调用付款、退款、签署渠道。读取失败时前端保留上下文并禁用依赖当前状态的提交。
- `POST /admin/orders/:id/recheck-delivery` 接收 `{revision,idempotencyKey}`。仅当前有订单写权限的工作人员可对 `OFFLINE + AWAITING_PAYMENT` 订单显式重核；服务端锁定本单，校验版本和幂等后复用现有合同、首期净有效到账、押金、车辆及业务资料条件。全部满足才转待交付并增加版本与审计；未满足返回 `409 DELIVERY_NOT_READY` 和具体检查项。该接口不代付款、不忽略退款，也不代替实际交车。
- 1 分 `PAYMENT_TEST` 账单仅展示支付链路结果，不抵首期租金。已退款金额独立显示；自动发布账单沿用服务端的发布时间和暂缓原因，不由浏览器推算或发布。
- 本单页面可就地打开既有合同归档、任务、交接、资金及结算办理表单；各原接口的权限、版本、独立复核、客户本人确认与实际现场采集规则继续执行。

## 后台交付前取消工作区（2026-10-30）

- `GET /admin/orders/:id/cancellation-readiness` 仅供当前有效且有订单读取权限的管理员、运营、财务使用，限线下签约订单。使用 `READ ONLY + RepeatableRead` 事务；查询不调用资金或签署渠道，不新增审计、通知，也不修改任何业务记录。
- 返回 `version:1, orderId, orderRevision, orderStatus, observedAt, mode, canCancel, currentStep, steps, blockers, attention, actions, related, effects`。`mode` 为 `PRE_DELIVERY_CANCEL / POST_DELIVERY_RETURN / TERMINAL`；步骤为 `EVIDENCE / TERMINATION / FUNDS / CONFIRM / RESULT`。步骤按前序条件串联，只有当前步骤可写入，全部真实条件满足后方可确认取消。
- `related` 仅关联本单的当前取消核实、终止档案、账单及原支付退款、现场任务和未结束变更。财务不取得取消证据或私有档案内容；动作返回目标资源、记录、本单编号、对应 `expectedRevision`、是否可办及禁用原因，不接受任意 URL 或命令。
- 就绪查询和 `POST /admin/orders/:id/cancel` 共用取消条件。最终命令仍在事务内锁定订单，重新核对当前人员权限、订单版本、纸质签署核实、有效终止文件、条款与反馈、变更及历史签署任务、车辆预留、在途支付退款和逐笔全退，并按原幂等约定落库。
- 取消依据使用取消核实版本；终止档案使用档案版本；最终取消使用订单版本，三者不可混用。取消签署核实由运营直接办理，历史租赁签字版可证明已签；线下档案可同人审核后明确归档。真实退款仍执行原有申请/审批分权及渠道结果校验。
- 已签未交付订单可从本单取消分支建立或打开 `TERMINATION` 档案。无实收款无需先付款；退款审批通过不等于退款渠道成功。现场任务只作核对提示，不新增“全部撤销任务”取消门槛，也不随取消隐式撤销。
- 准备取消不冻结支付、交付或自动发账，也不新增中间订单状态。最终取消成功才使未结束账单作废、权益失效、未完成交接成为历史版本、车辆解除预留并转未上架；历史合同及收退款保留。已交付订单指向还车结算。

## 现场交接（FIELD）

- `FIELD` 账号仅可使用本人 `/admin/auth/me|password|logout` 及 `/admin/field-tasks`，不能读取普通后台资源或通用文件。仍使用 HttpOnly cookie、Origin 和 CSRF 校验。
- ADMIN/OPERATIONS：`GET/POST /admin/handover-tasks`，`GET /:id`，`GET /assignees`；`POST /:id/reassign|cancel|restart`。创建 `{orderId,type:DELIVERY|RETURN,assigneeId,note}`；变更须当前 `version`；重新启用还需 `reset:true` 与人员、原因，只允许未发布且已取消/车辆批次变化的任务。
- FIELD：`GET /admin/field-tasks` 及 `/:id` 仅本人未取消任务。返回最小客户称呼、任务车辆、已确认交还安排、草稿、附件及交接阶段，不返回完整客户/订单/财务资料。
- `POST /:id/draft`：`{version,draft:{actualAt,readingKm,batteryPercent,place,accessories,condition,openItems,resolutionPlan,resolutionNote,fileIds}}`。草稿允许空字段；发布须完整。人员姓名由服务端确定。
- `POST /:id/files`：multipart `file` + `version`，单份10MiB/每草稿20份，JPEG/PNG/PDF，返回 `{id,name,mimeType,size,task}`；上传后版本递增并加入草稿。`GET /:id/files/:fileId` 每次校验本人任务及当前材料批次；改派、重启或取消使旧权限失效。
- `POST /:id/publish`：`{version,idempotencyKey,checked:true}`。事务核对员工、车辆/assignment 快照、附件批次、订单状态、时间和里程。同编号同版本重试不重复发布。创建现有 Handover 并通知客户；异议新建修订版，已确认不可修改。
- 客户继续 `/customer/handovers/:id` 及 `confirm|object|sign|sign-status`。中文清单 `label` 是显示投影，`factKey` 保留原键，数据库事实和 `manifestHash` 不变。最终完成仍使用原后台交接动作及原付款、签署、归档就绪条件。
- `GET /customer/handovers/:id` 新增只读 `signingReadiness`：`{version:1,handoverId,manifestHash,revision,stage,canSign,message}`。状态绑定当前交接单、证据哈希和修订号；`stage` 为 `FACTS_PENDING|PREPARING|REVIEWING|READY_TO_SIGN|VERIFYING|WAITING_PLATFORM|ARCHIVING|SIGNED|REJECTED|EXPIRED|BLOCKED`。仅 `READY_TO_SIGN` 且 `canSign===true` 可展示可用签署操作；缺失、未知或版本绑定不匹配时保守关闭。已确认事实但尚无复核申请为 `PREPARING`，有当前待审批申请为 `REVIEWING`。
- 签署状态读取不生成文档/审批/任务、不调用签署供应商或推进业务状态，不返回审批人员、供应商身份及内部用印权限。实际发起签署仍执行既有服务器实时守卫；读取时的可用状态不构成签署授权。客户阅读勾选与提交事实意见、后台双人复核、本人独立签署分别处理。
- 任务绑定车辆与交付批次；变化后草稿锁定，未发布任务经后台明确重启并清空采集，历史草稿/材料保留审计，旧文件不能注入新的材料批次。后台接管已发布交接修订后，现场工作台停止编辑该历史版本。

## 试运行线下合同串联及终止明细（2026-10-30）

本节覆盖旧线下档案双人复核/原件保管必填以及审核即归档的描述，旧ESIGN及非协议业务规则不变。实施与上线结果见本次发布记录，操作说明见 [合同与取消指引](operations/ninda-contract-trial-flow.md)。

- `POST /admin/legal-documents/:id/activate`：`{confirmed:true,expectedVersion,expectedContentHash,idempotencyKey}`。ADMIN/OPERATIONS核对草稿正文后启用，同类型原有效版本转RETIRED；基于类型事务锁、内容指纹及幂等。旧`publish`路径执行同一严格校验，不可绕过。已绑定合同固定模板版本，允许重印已停用的绑定模板。
- `POST /admin/offline-archives/:id/versions/:versionId/confirm-print`：`{revision,idempotencyKey}`，只确认本版当前已生成源文件。新DRAFT上传及提交前须生成并确认；重生成或改动影响正文的资料使确认失效。
- `review APPROVE`进入`REVIEWED`（待归档），同一有权限运营可上传、提交和审核，不要求保管人、位置或保管确认。签字方、页数、附件归属、完整性和条款核验保留。
- `POST /admin/offline-archives/:id/archive`：`{versionId,revision,idempotencyKey}`，仅最新REVIEWED版本可归档，重新核对权限、快照、附件和审核结果。仅归档产生原合同放行副作用；旧SUBMITTED和ARCHIVED兼容但不自动审批。
- 版本detail增加`printConfirmed`；历史及INVALIDATED版本反馈可以按权限解决，但正文、附件及历史归档不可原地编辑。REVIEWED可创建补正版本，旧版不得越过更新版本归档。
- TERMINATION的metadata支持`terminationDetails`，存入版本scopeSnapshot；包括`reasonType/reason/effectiveAt/plannedReturnAt?/returnPlace?/conditionSummary/violationStatus/violationSummary/additionalPaymentAmount/additionalPaymentDueOn?/refundAmount/refundDueOn?/retainedDepositAmount/retainedDepositHandling/settlementBasis/unresolvedMatters`。金额为非负整数分，非零补退金额须ISO日期；待处理违章及保留款须具体期限。修改后重新生成确认。
- TERMINATION detail提供本单`terminationContext`，按实际签署租赁版本读取原合同名称、编号和原冻结终止/押金条款，附车辆交付/接收及可信收退款参考。原资料缺失明确blocker；不借当前产品或新模板替换。专用打印不附整套订阅方案、14项或权益全文。
- 取消readiness增加`signing.paperStatus/source`，source为`ARCHIVE/CONFIRMATION/UNCONFIRMED`。新签署核实直接保存有效确认，附件选填；旧SUBMITTED可同人确认，已签事实、未知/冲突及资金守卫继续阻断不符合条件的取消。
终止打印另冻结`scopeSnapshot.terminationPrintSnapshot={context,sourceFactHash,capturedAt}`，sourceFactHash按递归稳定键序计算，不含后续收退款参考。原签合同、VIN、交接事实发生变化时，确认/上传/提交/审核/归档须重新核对并重生成或补正，不能用实时资料暗换签署内容；JSONB回读键序变化不应造成误冲突。交付待核实为`UNKNOWN`并明确阻断，订单待交车状态为`AWAITING_HANDOVER`。

`POST /admin/offline-archives/:id/versions`新增可选`supersedeDraftVersionId`：仅显式匹配唯一最新DRAFT、无其他未完成候选并满足revision时，事务内保留旧文件并把旧草稿标为`SUPERSEDED`，建立新DRAFT。该状态不是审核通过或已签事实，不向客户开放草稿附件。已有签字原件的DRAFT不再允许直接改打印正文或重新生成；须通过该补正路径重新签署上传。没有原件时仍可返回修改、生成和确认。历史SUBMITTED终止缺少打印来源快照的，须先退回材料再补正，不补造过去的确认记录。
# 2026-11-01 验收修复增量（后台已发布，客户端 1.2.1 已上传）

API、PC 与现场端已发布 `20261101-acceptance-v1`，64 条迁移记录及线上健康、静态文件检查通过。`ONLINE_HANDOVER_TERMS` v1 已按用户批准的原文启用。小程序 1.2.1 已上传开发版本，用户已确认设为体验版，并随后授权提交 1.2.1 生产发布；本次自动操作因浏览器网址识别失败被桌面工具停止，待人工在微信版本管理提交审核，未取得提审或发布成功回执。发布与只读验收证据位于 `.runtime/ninda/acceptance-20261101/`。

- 普通资料审核采用岗位规则：ADMIN可审核本人经办资料，仍留操作者/来源审计；其他岗位保留资源权限及独立审核约束。退款、收支核对、费用/改价、分润与收款账户、企业印章授权的双人约束不变。
- 线下合同草稿可补齐冻结主体缺失法定信息：个人姓名/身份证号/电话，企业名称/统一社会信用代码。实体归属、角色、姓名类型及已有非空法定字段不可在补齐接口改写；提交须有核对说明。改动会清除生成件引用，必须重新生成并确认打印；已上传签字版拒绝改写。个人合作档案原件仅既有本人归属及ADMIN/OPERATIONS可读，其他工作人员仅摘要。历史归档不回写。
- 客户账单记录保持资源 `type:'bills'`，新增 `billType`；订单 workspace.billing 保持 `type` 为具体账单类型。二者都返回实际 `description` 及 `period:{sequence,startDate,endDate,basis}` 或null。日期取已存服务月/冻结义务，起租前仅保留实际租金期数并以 `PENDING_HANDOVER` 标记，不使用应付日期推算服务月。金额及付款能力不变。
- 后台订单流程PAYMENT仅描述资金核清事实；资金已核清后的当前办理阶段为DELIVERY，真实订单status仍须原有重新核对命令通过全部条件才流转。已交付阶段保留完成，后续资金异常单独提示。
- 新增 LegalDocument.type `ONLINE_HANDOVER_TERMS`，本次v1正文已经用户批准；正式发布必须携带真实确认人/时间再激活。新OFFLINE四类交接使用 `confirmationMode:'ONLINE_RECORD'`；历史默认 `SEPARATE_DOCUMENT` 不迁移确认事实。
- ONLINE_RECORD冻结 `onlineRecordSnapshot`（约定documentId/termsVersion/termsHash/正文，主体、车辆、实际时间/里程/检查清单及附件ID/SHA256/大小），manifestHash绑定该版本。客户端确认须提交revision/manifestHash/readFileIds/documentId/termsVersion/termsHash/termsAccepted，并通过本人归属、当前版本、附件获取记录及实际文件摘要核对；异议修订重新确认。重复命令幂等。
- `signingReadiness.version:3,confirmationMode:'ONLINE_RECORD',canSign:false`，stage为FACTS_PENDING/WAITING_COMPLETION/RECORDED/OBJECTION_SUBMITTED/SUPERSEDED/BLOCKED；`onlineRecord`为本人或授权运营可读的冻结记录。客户确认和后台实际完成分别保存，线上交接不产生电子签章成功事实。
- 线上快照仅保存交接所需的主体与车辆摘要，内部来源以 ID、版本及摘要绑定，不嵌入完整订单、报价、风控、分润或账户快照。客户 GET／确认／异议／幂等重放及现场端均使用嵌套字段白名单；历史快照的内部摘要不改写，对外仍按白名单投影。
- 线上交接只解除纸质交接单强制签署/归档门禁，主租赁/续期换车补充协议、资金/车辆/里程/实际完成及结算门禁继续有效。小程序生产发布仍暂停，旧体验包不具备新约定确认字段，必须使用更新体验包确认新线上交接。

### 2026-11-02 电子签重启（开发中，尚未切换生产）

- 统一三方／双方电子任务接口及回调约束见 [电子签接口](api/electronic-documents.md)。内部办理模式 `ELECTRONIC` 与旧双签 `ESIGN` 分开；交接不创建电子签任务。
- 逐方实名、证书、源文件、业务版本与渠道交易号不可改绑。客户→实际出租方→宁达；合作协议为实际出租方→宁达。仅全部签署经查询核验、渠道备案确认及最终 PDF 完整落库后形成电子归档证明。
- 新能力在完成业务接入、正式文本批准及渠道主体核验前保持关闭；本文不声明已上线。

## 车辆资料卡的打开与移除（2026-11-04）

以下接口位于 `/api` 下，复用车辆私密原件的当前有效 `ADMIN/OPERATIONS`、本车绑定与摘要校验；写入继续校验 `vehicles.write`、Origin、CSRF、会话 authVersion。

| 方法 | 路径 | 输入/返回 |
|---|---|---|
| GET | `/admin/vehicles/:vehicleId/documents/:fileId/open` | 鉴权打开当前仍在资料卡内的本车原件。PDF/JPEG/PNG/MP4 为 `inline`，DOCX 回退为 `attachment`；均保留准确 MIME、`private, no-store`、`nosniff`。不新建业务记录 |
| POST | `/admin/vehicles/:vehicleId/documents/:fileId/remove` | 严格 JSON `{revision,vehicleRevision,idempotencyKey}`；返回 `{removed:true,fileId,revision,vehicleRevision}`，其中 `revision` 递增 1，车辆业务版本不变 |

原 GET `/documents/:fileId` 的 `attachment` 行为保持。不得改用通用后台/客户文件路径或公开媒体地址绕开原件专属授权。已移除原件的列表、专属读取、打开及新的分类请求均不可访问。

移除在同一事务内执行车辆行锁、双版本 CAS、`removedAt/removedBy` 软标记、审计及幂等回执。相同键与完全相同输入重放原回执；同键变更参数返回 409。重复键重放在 active 检查前完成，已移除后的未知结果重试不会误变成新操作。版本冲突、跨车文件、已移除文件的新请求不得继续写入。

移除不删除 `VehicleDocumentFile`、`StoredFile` 或磁盘原件字节，不改车辆状态、里程、公开相册、保单或历史档案。所有通用文件和跨业务隐私边界仍统计已移除绑定，即使用途被误改也不得重新公开。增量迁移仅为原件绑定新增 nullable `removedAt/removedBy`，并要求移除时间与非空操作人同时存在或同时为空；原有摘要、来源路径唯一及外键约束保留。

拖拽上传继续复用原 POST multipart 契约，按卡片冻结 `category`。新的上传请求应使用独立命名空间的 `sourceRelativePath`（例如 `manual-uploads/<idempotencyKey>/<原相对文件名>`），允许移除后同名重传且不覆盖旧原件；未知结果重试必须保持原文件、类别、路径、双版本与幂等键，不自动重新生成请求。

## 单次保险登记及历史修正（2026-11-04）

- `POST /api/admin/insurance-policies/registrations` 创建；`POST /api/admin/insurance-policies/:id/registrations` 修改。使用 multipart，唯一文本字段 `input` 为严格 JSON，新增文件重复使用 `files` 字段。无需分开草稿、上传、提交、复核。
- input：`{revision,idempotencyKey,versionId,versionRevision,vehicleIds,policyType,policyNumber,insurer,insuredParty,startAt,endAt,fileIds?,policyholder?,premiumAmount?,reason?,confirmed:true}`。新建为 revision=0/versionId=null/versionRevision=0；修改为最新保单 revision 和最新 versionId/versionRevision，reason 2—1000 字必填。policyType 为 COMPULSORY_TRAFFIC/COMMERCIAL/DRIVER_PASSENGER/OTHER；历史未知类型保留 null。金额为整数分；未登记投保人留空，不复制被保险人。日期沿用北京时间日期、截止日包含当日，ISO 具体时刻截止不含。
- 保留附件通过本保单 fileIds 选择，新增原件直接成为本版本附件；合计1—20份、PDF/JPEG/PNG、单份<=10MiB、总计<=32MiB。实际字节 magic、大小与SHA256、当前人员、保单绑定及逐车附件归属均校验。同键更换输入、文件名或实际文件字节409；已提交同键请求在版本检查前重放原响应，失联后按原请求重试。
- 成功返回详情和当前投影：`vehicles:[{id,vin,plateNumber,title,revision}]`、`currentVersionId`、`currentStatus`、`policyType/startAt/endAt/insuredParty`。versions 保留全历史，附 `registeredByStaff:{id,name,username}|null`；files 附真实 `id/fileId,name,mimeType,size,sha256`，不返回存储路径。`GET /api/admin/insurance-policies` 在服务端对 search（保单号、机构、被保人、车牌、VIN、车型）、vehicleId、policyType、status、expiringWithinDays 筛选后分页，total 为全量匹配数。当前状态 NOT_STARTED/ACTIVE/EXPIRED/CANCELLED/DRAFT/SUBMITTED/REJECTED/UNVERIFIED 与原版本审核状态分开；旧按审核状态 APPROVED/REGISTERED 的筛选兼容。
- 新记录为 REGISTERED，冻结真实登记人、时间、车辆信息、原件ID及SHA256、输入机构/保单号和修改说明；旧 APPROVED 审核事实保留。保单号与机构修正创建新版本并更新根当前身份及唯一性，旧版本身份快照不改。REGISTERED 的 `effectiveAt` 为保存时刻，不冒充过去已审核；当前登记后未来旧审核版本也不得重新覆盖它。旧时间查询保留当时真实事实。
- REGISTERED 的 coverageItems=[]、terms=''、requirementVersionIds=[]，reviewedBy/reviewedAt/reviewChecks 不伪造。真实证据完整时只作为车辆当前保单基础存在依据；若调用方提供具体险种/额度要求，返回 INSURANCE_REQUIREMENTS_UNVERIFIED。coverage 与续保提醒均先选最新有效版本再核实登记证据，损坏新证据不能复活旧版本。
- 使用单次登记后，该保单旧的草稿/提交/审核/独立上传写入口拒绝并提示使用登记；既有同键成功命令仍按原约定重放。文件 `GET /api/admin/insurance-policies/:id/files/:fileId/open`（原 files/:fileId 亦可）继续按本保单专属授权 inline/private-no-store/nosniff 打开，不接受通用文件路由替代。
- 同事务保留当前有效人员 RBAC/Origin/CSRF、幂等 advisory lock、保单与排序车辆行锁、保单 CAS 与最新版本检查、附件绑定、历史版本、before/after 审计及幂等回执。失败不留下半份业务登记，也不物理删除任何历史原件。

## 车辆与商品发布前六项资料检查（2026-11-12 调整）

`GET /api/admin/vehicles/:id/publish-readiness` 仅当前有效 ADMIN/OPERATIONS；`GET /api/admin/goods/:id/publish-readiness` 按 goods.read 权限。两者只读，不建立业务成功记录，不向有限车辆读权限的 FINANCE/SUPPORT 泄漏保险、合作方或资产缺失细节。

返回 `{vehicleId,vehicleRevision,goodsId?,goodsRevision?,checkedAt,publicationDate,ready,checks}`。checkedAt 为本次真实 ISO 时刻，publicationDate 为对应上海日期；specific goods 须属于本次车辆，版本为实际当前读取值。checks 固定六项 `{key,label,passed,required,messages:string[],targetView}`：

| key | 判断 | targetView |
|---|---|---|
| VEHICLE_INFO | 必要车辆名称/品牌/车型、17位VIN、年份、真实非负里程、城市、明确电池归属 OWNED/BAAS；发动机号、详细描述等选填项不强制 | overview |
| PARTNER_INFO | 明确唯一实际候选或有效合作方，主体类型、名称、地址、联系电话齐备；企业有18位信用代码。资料门槛不冒充独立复核或租赁合作资格通过 | documents |
| PRODUCT | 本车存在真实匹配已发布产品版本的 DRAFT/PUBLISHED/WITHDRAWN 商品卡槽，关联套餐正确且冻结配置/源摘要有效；specific goods 只查本条，避免商品与车辆必须互相先发布 | listing |
| PHOTOS | 本车至少一张相册图及一个商品封面，可共用同一张。明确公开车辆用途/后台归属、图片 magic/摘要/实际字节有效，且通过公开 media 相同的历史私密绑定边界 | photos |
| BAAS | batteryOwnership=BAAS 时最新未归档/未终止合同基础资料完整，完整 DRAFT 可通过；不额外强制启用、付款、成本计划或附件。非BAAS为 required=false/passed=true | battery-baas |
| CONDITION | 真实基本车况判断记录明确 fireDamage/floodDamage/structuralDamage 三个 boolean；true 与 false 均合法，附实际登记人、时间和版本，不强制详细报告或无损声明 | inspection |

ready 严格等于所有 required 项 passed。messages 返回对应缺失原因，前端 ready 或未知字段不能解除发布约束。商品 publish 与车辆 publish 在原事务/当前人员/占用锁/版本和幂等命令中重新检查同一事实；不完整返回409 PUBLISH_REQUIREMENTS，error.readiness 为当时完整六项状态。撤销发布不新增这些前置条件。商品下架、修改、再发布仍沿用原稳定套餐引用及源校验。

040迁移仅为 VehicleListing 添加 nullable basicConditionSnapshot，不回填历史判断，也不改 inspectionSnapshots 原v1或其摘要。新发布冻结本车基本判断、来源版本、实际登记时间/人及独立摘要；车辆重新上架同时为当前已发布商品冻结本次真实判断并递增其版本。客户公开投影仅给三项 boolean/时间，绝不输出内部 assessedBy、完整快照或人员ID。恢复版小程序原有 report.items 的 label/value 路径直接显示“是否火烧/是否泡水/是否结构损伤”的真实是/否，兼容提供 title/description 别名，并在公开 conditionDisclosure 文字中包含三项事实；无须更改小程序源码。



## 独立里程包与目标换车权益（2026-11-05，开发增量）


仅 MILEAGE_PACK 与 SWAP_CREDIT。金额整数分。AddonProduct 根 revision 与 AddonProductVersion revision；版本状态 DRAFT/PUBLISHED/SUSPENDED/RETIRED。发布版本内容不可改；新发布退役本商品原售版本。新建版本不补价。

后台 ADMIN/OPERATIONS，resource=addon-products。GET /api/admin/addon-products?kind=&search=&page=&pageSize=；GET /:id 返回根及 versions。POST /addon-products 与 /:id/versions 输入 {kind,name,revision,idempotencyKey,scopePrices:[]}。PATCH /:id/versions/:versionId 同输入（revision 为版本revision）。scopePrices 每项 {id,scopes:[{brand,allModels,modelDefinitionIds:[]}],prices:[{km,amount}]}；SWAP_CREDIT prices=[{quantity:1,amount}]。每组 scope OR 匹配，只按真实 canonical brand+车型ID核验；allModels=true 时车型数组须空。MILEAGE_PACK 发布每组恰含1000/1500/2000三档且单位价严格递减。POST /:id/publish {versionId,revision,idempotencyKey}；POST /:id/versions/:versionId/suspend|resume|retire {revision,idempotencyKey,reason}。

GET /api/customer/orders/:id/addon-products?kind=MILEAGE_PACK|SWAP_CREDIT&targetModelDefinitionId=… 返回 {orderId,kind,eligible,blockers,context,terms,products,targetModels}。context 含 periodId/startDate/endDate/expiresAt/serviceStageId/assignmentId/modelDefinitionId；products 每个 {productId,name,versionId,version,sourceHash,quotes:[{quoteId,km?|quantity?,amount,currency:'CNY'}]}。SWAP_CREDIT 必须用户选择 targetModels 真实车型后才报价，品牌范围指希望换入目标车辆；金额不含车辆升级差价。重叠有效定价拒绝歧义报价。terms={version:'MILEAGE_PACK_V2'|'SWAP_CREDIT_ADDON_V1',hash,content} 为不可变功能说明，不替换历史合同或法律文档。

POST /api/customer/orders/:id/mileage-packs 新增严格V2输入 {productId,versionId,quoteId,sourceHash,periodId,termsVersion:'MILEAGE_PACK_V2',termsHash,accepted:true,idempotencyKey}。旧V1购买关闭，旧记录/结转/合同hash不改。POST /api/customer/orders/:id/swap-credits 新增 {sku:'SWAP_CREDIT_ADDON_1',productId,versionId,quoteId,sourceHash,targetModelDefinitionId,termsVersion:'SWAP_CREDIT_ADDON_V1',termsHash,accepted:true,idempotencyKey}。创建返回既有 purchase+bill。

本人真实 ACTIVE 服务段/当前 assignment/未收车/当期未结算；不授权未来段。月包仅下单时 UsagePeriod [start,end) 上海计费月有效，同月换车沿同订单同月余额，不跨月结转。V2原月待结算余额保留，当前可用和历史待结算分开投影；原月结算后一次EXPIRE剩余。渠道月内成功且原月尚未结算，允许晚通知归原月；月界后成功/已结算/已收车/失效来源时，真实钱记SUCCEEDED+reconciliation，零发放，复用异常全退链。pay前和渠道ready后重核。新换车SKU期限沿实际服务租期/退订，不跨订单/续期，沿赠送优先账本；预占和完成必须验证实际目标车型等于购买冻结目标并匹配冻结scope。

旧MILEAGE_PACK_V1与旧SWAP_CREDIT定价、赠送权益及法律hash保留；不新增渠道，不真实付款/签署，不引入补能商品。


### 资金边界与旧入口补充

- pay在渠道请求前和请求就绪后执行同一套账单、订单、纸档、实物收车、换车期限、订单变更、归还后月份及月包守卫。就绪后失效保留PENDING渠道请求与参数用于查询核账，不向客户返回失效支付参数，不假设未知支付从未扣款。
- 新V3换车可信到账遇实物收车或用量账户冻结，只形成PAYMENT_REVIEW的冻结凭据并标记reconciliation，无可用换车权益，保留完整例外退款链。
- 新V2月包/V3换车所有异常到账与第二笔额外到账，在是否授额之外独立进入资金核账；若原订单/归还结算已完成则转SETTLING/PENDING_PAYMENT。每个Payment首次可信成功转移只登记一次，重复通知不重发权益、不重开已结算费用。
- 旧SWAP_CREDIT_1/SWAP_CREDIT_TERM_1不接受新幂等键销售；当前会话和订单归属校验后，已有同键同内容购买仍回放，既有PENDING原账单仍可按原价格/期限付款、授额和退款。旧purchaseAccount.product与purchaseTerms仅历史投影，canPurchase=false，purchaseCatalogPath导向新目标权益目录。
- catalog.context补充真实当前modelName/brand；V3历史purchaseView可有targetModelName（当前车型名称只读显示，不改原目标ID/价格或快照）。


### 里程包真实资金投影

GET usage-account的packs每项保留原status（数据库状态），追加effectiveStatus、bill:{id,type,amount,paidAmount,status}、paymentReview:{required,reason,reasons,unresolvedReceiptCount}、paymentFacts:{receiptCount,receivedAmount,refundedAmount,netReceivedAmount,pendingRefundCount}、canPay。数据仅取该购买所属账单、本人可信SUCCEEDED付款与实际成功渠道退款；不回传支付/退款渠道身份或交易号。

无授额的原PENDING_PAYMENT/VOID购买实际到账未核清时effectiveStatus=PAYMENT_REVIEW（待退为REFUND_PENDING、实际全退为REFUNDED），即使数据库status仍PENDING_PAYMENT也必须展示已付款待核账并禁止再次付款。已有合法ACTIVE包遇第二笔异常到账时effectiveStatus仍ACTIVE，原额度可用事实不变，单独paymentReview提示额外款核账；额外款实际全退后不清除原合法额度。

usage-account增加availablePackBalanceKm，只汇总canUseNow=true的真实余额；必须正在履行、账户ACTIVE、未实物收车、有当前服务月，V2还必须为同period且未过expiresAt。旧packBalanceKm为账面投影，不能当作当期可用。原历史余额和待结算原月额度不清零。客户端recover GET须使用row.bill及effectiveStatus，不复用创建时缓存的PENDING账单，不因为月份已变重新POST。

### 车辆与 BaaS 列表筛选补充（2026-11-05）

- `GET /api/admin/vehicles` 保留原搜索、状态与分页，支持 `cooperationOwnerId`、`mileageKmMin/Max`、`ageMonthsMin/Max`、`batteryOwnership=OWNED|BAAS` 组合。先过滤全量台账，再计算同条件总数及分页；0有效，空项省略，范围须为非负整数且下限不大于上限。车龄按真实首次登记日及上海日期计算完整月，未知或未来日期不归入0月。
- `GET /api/admin/vehicles/filter-options` 仅提供当前实际合作归属的合作商id/name目录，支持 `cooperationSearch/page/pageSize`，不拿登记人或待核查候选代替合作商。高级筛选及该目录仅ADMIN/OPERATIONS可用。详见 [车辆台账筛选](api/vehicle-ledger-filters.md)。
- `GET /api/admin/baas-contracts` 的 `keyword` 仅搜索关联车辆的VIN/车牌；`provider/lesseeName/brand/model` 使用模糊匹配，对应 `providerExact/lesseeNameExact/brandExact/modelExact` 使用精确匹配，同一项不可同时提交两种模式。保留 `vehicleId/status/page/pageSize`，筛选与总数一致。
- `GET /api/admin/baas-contracts/filter-options` 返回 `providers/brands/models:[{brand,model}]/lessees`，保留 `vehicleId` 限定并支持品牌联动，不返回收款账户等无关字段。承租人来自合同 `lesseeName`，电池规格来自合同 `batteryPackage`，缺失值保持未登记。权限沿原 `baas-contracts.read`，财务可读，SUPPORT/FIELD不可读。详见 [BaaS列表筛选](api/baas-list-filters.md)。

### BaaS登记修正、有效分组与合同附件（2026-11-05）

- 列表增加 `group=CURRENT|EXPIRED|OTHER`，先过滤再计数及分页；返回 `serverDate`、`groupCounts` 和每项 `validityGroup/validityState/validityLabel`。有效中须实际启用、资料完整且上海当日在合同日期内（含结束日）；仅曾启用且实际结束日已过的完整记录归入已过期，其余如待完善、未到期、暂停、归档明确显示原事实。
- `PATCH /api/admin/baas-contracts/:id` 可修正登记资料，非草稿须 `changeReason`；保持 revision/idempotencyKey、当前权限及原生命周期校验。真实条款变化在同事务内封存原版本闭区间、完整条款、摘要及首账期锚点，旧成本/付款/冲正仍用原条款重算并校验；新成本使用当前条款。详情的 `history` 为不可变财务条款版本，`recentChanges` 为最近20条登记修改摘要，包含修改说明和字段名，不回传收款账户内容。
- 完整且当日有效、有有效专用附件的草稿或尚未启用的归档，可显式启用；继续保留单车一个ACTIVE数据库约束。登记、修改、上传均不自动启用、不自动生成成本；原成本全周期与补账语义保持不变。
- 合同专用文件列表返回 `state=ACTIVE|VOIDED` 及作废人、时间、说明，隐藏已删除记录。`POST /api/admin/baas-contracts/:id/files/:fileId/void|remove` 接受 `{revision,idempotencyKey,reason}`，父版本CAS并记录审计；重放须同文件、同动作、同内容且当前权限有效。
- 普通读取只允许当前有效专用附件；已作废文件可从同路径追加 `/history` 读取；删除后两条读取路径均404。处置永久保留原绑定、文件和共享内容，通用/公开文件路径仍拒绝访问。有效专用附件用于启用及新生成成本，已成功生成命令的幂等回放、独立COST付款证据不受影响。
- 后台折旧策略、市场样本、CSV导入、残值曲线、车辆预测、人工估值移到“折旧管理”，原资源路由和角色权限保持不变。

### BaaS八项登记、商品展示和共用相册修正（2026-11-05）

- BaaS登记兼容旧页面 `previousContractId="无"` 或空白为无承接，原成功命令摘要及回放规则不变；无效承接返回409 `BAAS_PREVIOUS_CONTRACT`，真正当前合同缺失仍404。修改保持版本、修改说明及审计；保存不自动启用。
- `registration-context?vehicleId&contractId` 和 `payer-options?keyword&page&pageSize` 供有登记权限的后台查询本车登记所有人、代付人推荐和合作商主数据目录。新增可空 `payerOwnerId`；不回填、不创建租赁合作资格。详情和列表返回 `actualContractNumber/currentPayer/registrationReadiness`。
- 激活、恢复和商品BaaS就绪判断共用八项：合法VIN、实际合同编号、与登记所有人一致的承租人、出租公司、起租日、月租、每月支付日及明确代付人，以及当前有效签署PDF。电池规格、税和宽限选填。旧季/年付资料不自动换算。启用人工确认冻结登记和PDF摘要；旧16项财务条款hash及历史成本校验保持。
- 新BaaS上传仅PDF；历史图片仍可授权读取、作废、删除但不满足签署PDF要求。第75迁移只新增nullable代付人引用及索引/FK，并从旧激活CHECK移除电池规格强制项，保留五项财务、付款及单车ACTIVE约束。
- `GET /admin/goods/:id/app-preview` 复用客户目录投影，当前可见商品使用LIVE，草稿使用不可申请的DRAFT_PREVIEW。`PATCH /admin/goods/:id/presentation` 仅修改共享展示标题/介绍/车况文字，使用商品和车辆双版本、幂等及当前权限，不修改产品版本价格和条款。
- 小程序车辆详情的 `galleryUrls` 从公开封面及 `mediaFileIds` 构建，封面优先并按序去重；轮播与点击预览同源，不暴露私有文件。后台去掉车辆电池Tab旧归集栏目，原材料保留。
- 保单登记选车使用 `/admin/vehicles?keyword&page&pageSize` 服务端模糊车牌/VIN/车型查询，跨页跨搜索保留已选，未知提交和回读阶段不可更改。

### 车辆激活、产品方案与整体商品上架（2026-11-05）

- `Vehicle.status=PUBLISHED` 表示车辆已激活，独立布尔 `catalogPublished` 表示整体车辆商品上架；普通车辆新增/修改、车辆激活和单个方案发布均不能写入该布尔。第76迁移仅新增此列，并按既有已激活车辆和正式公开有效方案的精确集合初始化；原字段、订单和已发布产品条款保持。
- `GET /api/admin/vehicles/:id/activation-readiness` 返回 `{vehicleId,vehicleRevision,ready,checks:[VEHICLE_INFO]}`。原 `POST /admin/vehicles/:id/publish` 仅检查车辆基础资料、状态、占用、当前权限及版本，不要求合作商、保单、照片或产品方案，不改变商品展示或冻结车况。停用已整体上架车辆返回409 `CATALOG_WITHDRAW_REQUIRED`，须先商品下架。
- `GET /api/admin/vehicles/:id/catalog/readiness` 返回六项资料检查及 `catalogPublished/vehicleActivated/publishedPlanCount/blockers`。常规按车发布要求车辆已激活、未被预留或占用、实车资料齐全，并有已发布、可见、有效的单车方案。
- 豪车运营按车型核对时可附加 `?modelSupply=1`。仅管理员或运营人员持车辆、商品、豪车和产品读取权限可用。未开启共享且可用单车方案为零时，附加 `modelSupply={allowed,hash,blockers,sources:[{line,label,version}]}`，原 `ready` 与六项检查保持原义。按实车型号档案、年款、主驾有效定价或已发布且文书有效的抽卡范围匹配。核验当前占用、限制、人工排除、车况、照片、合作授权及保险材料。返回的来源仅用于核对供车条件，实际预约仍须复核所选产品与完整档期。
- 按车型供车时，仅限 `publish` 可额外携带 `modelSupplyHash`，值为上述核验返回的 64 位十六进制摘要。增加豪车写权限、产品读取权限和岗位校验。锁定车辆及方案后重验，摘要变动拒绝并返回 `REVISION_CONFLICT`。通过后仅启用实车共享，记录核验及车况快照。不会新建单车方案、发布商品、取消排除或调整定价版本。电车对客展示继续核对单车方案。
- 唯一整体入口 `POST /api/admin/vehicles/:id/catalog/publish|withdraw` 常规请求接受严格 `{revision,idempotencyKey,reason?}`，返回 `{id,vehicleId,revision,status,catalogPublished}`。当前车辆和商品双权限、Vehicle→Listing锁、CAS、审计和同内容幂等回放均保留。整体上架冻结当前三项基本车况到公开方案并增加各方案revision；下架仅关闭父开关，保留方案、产品版本及旧订单。
- 父商品下架时，或方案仍隐藏时，单方案发布只要求正式产品版本、范围、绑定及来源摘要有效，并保留原状态、占用、权限、CAS；不启用父商品、不冻结车况。父商品已上架时，新增可见方案发布或将已发布隐藏方案改为可见会重新检查七项并冻结当前车况；草稿的可见设置仍为草稿资料。
- 公开车辆列表、首页推荐、详情及admin的App展示状态使用同源正向资格：车辆已激活、`catalogPublished===true`、方案正式PUBLISHED且visible、plan active、产品版本PUBLISHED、绑定/范围/摘要有效。下架、待确认、来源未核实、草稿和未知状态均不进入；先筛全量有效车辆，再计算total/品牌和分页/推荐。有效商品因占用等原因不可申请时仍可浏览；零有效方案详情404。后台原因码新增 `CATALOG_NOT_PUBLISHED`。
- 新客户申请在当前归属验证后、Vehicle锁内再次检查父商品开关，防止旧页面在下架后提交。已成功同键同内容申请仍回放原结果；已提交申请后续报价、旧订单、续期和历史读取不增加父商品门槛。


### 普通账单退款后待收状态（2026-11-06）

原应收仍有效的普通月租、押金和附加费用账单，在可信退款成功回调或异常收款独立核对通过后，于同订单锁、同事务内重算 `Bill.paidAmount`（当前净入账金额）。历史 `Payment` 和 `Refund` 原交易事实不改写；订单资金视图的 `receivedAmount` 为累计成功实收，`refundedAmount` 为累计成功退款，`netReceivedAmount` 为净收。

净入账小于应收时账单恢复 `PENDING`（待支付），余额为 `amount-paidAmount`；到期日早于北京时间当天的余额由逾期账单列表展示。部分退款后的新支付仅收余额；处理中退款阻止新的补款。重复成功回调不重复入账。首期或押金不足且尚未交车时，从待交车返回待支付；已经实际交车的订单不退回交车流程。

已取消、已完成、还车结算中、订单变更义务、服务段账单及权益购买继续按各自资金安排处理，普通账单重算不得重建已终止或被替代应收。含未核对或归属异常收退款的账单须先完成原有财务核对。


### 资格资料内容一致性与本单衔接（2026-11-06）

- 新资格版本保存服务端 `profileSnapshot`，按客户主体字段及各分类证件内容摘要判断资料变化；相同内容重传可沿用审核。客户资料保存去重仅在同一客户、同一证件分类内复用原文件，规范化后仍校验跨分类文件唯一。
- 新资格提交和审核必须包含当前已分类身份证正反面及驾驶证，不能用旧证件材料审核新资料。过期、材料缺失/跨客户、主体信息变化继续阻断。旧资格只有原哈希匹配或可证明的原业务冻结快照才可复用；不猜测补写旧审核。
- `GET /api/admin/orders/:id/qualification-continuity` 返回本单 `orderId/customerId/revision/ready/canConfirm/messages`，具备有效资格时附带 `qualificationId/qualificationRevision/profileHash/originalScopeHash`。仅有客户资料及订单读取权限的管理员/运营可读。
- `POST` 同路径接受严格 `{revision,idempotencyKey,qualificationId,qualificationRevision,profileHash,originalScopeHash,sameCustomerConfirmed:true,reason}`；说明为去空格后2～500字。要求订单、客户写权限、当前人员会话、最新已通过且有效资格、当前资料/原风控归属和版本一致，并确认仍为同一签约主体。管理员可按普通资料规则自审，其他经办人须独立核对。
- 命令在订单及客户锁、Serializable事务内追加 `OrderQualificationConfirmation` 与审计记录，精确绑定本单、资格版本、资料内容及原审核依据；同键同内容回放，冲突拒绝。后续资料/资格变化自动使旧核对不再适用。原订单条款、风险审核和已签合同不改写，也不豁免资金、保险、交接等其他条件。
- 后台本单“客户资料”可沿用当前证件提交新资格、完成审核及本单更新证件核对；资格未满足提示直接定位本单入口。客户资格当前状态附加 `recheckReasons:[{code,message}]`，历史版本状态独立保留。

## 2026-11-06 产品工作台电池筛选

`GET /admin/vehicles`（包括 `view=product-selection`）支持组合 `batteryOwnership=OWNED|BAAS` 和 `batteryCapacityKwh` 精确匹配，容量单位kWh，大于0、最多三位小数且不超过99999.999。空条件由前端省略。列表与total共用同一全量筛选，分页和全选沿用条件；仅ADMIN/OPERATIONS且有车辆读取权限可用。产品选择列表展示车辆资产中的电池方式及容量，未登记不猜测；条件只筛选具体车辆，不改变车型级适配、已选ID及产品定价。


## 2026-11-07 V3.1 合同资料来源（Task 2）

- 既有合作商创建及 `POST /admin/partners/:id/profile` 的 `profile` 增加可选 `contractProfile`：`serviceContactName/serviceContactChannel`，可选 `serviceContactEmail`，`signerAuthorityRole: LEGAL_REPRESENTATIVE | AUTHORIZED_REPRESENTATIVE`；授权代表另须 `authorityScope` 和非空 `authorityEvidenceFileIds`。法定代表人可复用当前已核验法大大身份同意记录绑定的 legalRevision/legalName 及既有代表证据，不要求重复上传委托书；资料就绪不授予签署资格。原会话角色、revision、幂等及审计继续生效。
- 产品草稿增加可选 `customerBaas`，历史空值不回填。`INCLUDED`/`NOT_APPLICABLE` 只带 `disposition`；`SEPARATE` 必须另带正整数分 `amount`、`period: MONTH | TERM` 和真实 `recipient`。保存、重建、复制来源及产品/商品快照保留此字段；不从车辆 BaaS 成本或电池出租方收款资料推定客户费用。省略 `minimumTermMonths` 的更新按持久化值校验实际期限。
- 电子合作条款草稿增加可选 `v31Sources`：非空 `vehicleScopes`（每辆车实际 `validFrom/validUntil`、出租权限 `authorityEvidenceFileIds`、`rightsRestrictions`），非空 `productVersionIds`，非空 `templateRefs: {id,hash}[]`。限制状态为 `UNKNOWN`，或带证据的 `NONE`，或带具体说明及证据的 `DISCLOSED`；未知不等于无。未出单车辆可保存有证据的 `insuranceArrangement`。仅实际例外维护 `exceptions: {description,evidenceFileIds,confirmedBy}[]`。新增版本的电子条款哈希覆盖上述来源及本轮确认的常规账期规则/确认来源；不改写历史哈希。
- `GET /admin/partners/:id/agreements/:versionId/contract-readiness`：仅当前 ADMIN/OPERATIONS；版本必须属于路径合作商。返回 `{ready,snapshot,hash,missing}`，是资料来源就绪检查。缺项带 `field/reason/sourceResource:{type,id}/maintenanceKey/route`；`maintenancePath` 是 `route` 的兼容别名，具体页面由 Task10 挂载。未齐资料仍可保存草稿。结果仅有企业身份、产品、车辆、保单及资格的版本/摘要/证据引用，不返回个人证件明文或完整私密收款账号。
- 内部公共接口 `resolveV31Sources(tx,{kind,resourceId,revision,businessHash})` 从真实业务记录派生主体及来源 ID，校验业务版本/hash。当前已接入 SUBSCRIPTION 订单及 COOPERATION 系列版本；其他种类在对应业务任务接入前返回 `V31_CONTEXT_UNSUPPORTED`。`freezeV31Sources` 返回分离的 JSON 快照及 canonical hash，`assertV31SourcesCurrent` 拒绝冻结或现行来源变化。准备/发起签署仍须沿用原实名、证书、印章、权限及归属校验；Task3/5–8 将来源冻结接入各类文书，不因资料读取调用真实渠道。

## 后台订单列表（V3.1 Task10a）

`GET /admin/orders` 为只读安全摘要列表，需当前有效员工、岗位及会话版本，允许 orders.read；FIELD 无权限。查询参数仅接受 `keyword`（去首尾空格、最多100字符、无控制字符）、`status`（OrderStatus）、`page`（1–10000整数）、`pageSize`（1–100整数，默认20）。非法参数返回400 VALIDATION。关键字按客户名、订单id（即当前订单号）、当前实际车辆车牌/VIN做大小写不敏感字面模糊匹配，先筛选再分页/count；排序 createdAt DESC、id DESC。

响应 `{items,total,page,pageSize}`，items 仅含 id/status/revision/createdAt、customer `{id,name}`、vehicle `{id,plateNumber,brand,model,vin}` 或 null、vehicleContext（CURRENT/LAST/CONFIRMED 或 null）、productName、months、monthlyFeeAmount（整数分）。不返回客户档案、手机号、身份、账户、风险或完整方案快照。当前车辆按同订单/客户 currentAssignmentId 读取；未交付取确认车辆，已结束取最后有实际交付凭据的已关闭分配；不把待换车辆当成当前车辆。条款按有效版本（含已生效阶段）或原确认方案，换车优先冻结 currentVehicleProductSnapshot，未来待生效续期不覆盖当前值；不使用可变商品现价。缺失/不一致来源返回 null，后台明确显示待核。

## V3.1 Task3 完整模板与准备

LegalDocument 新增七个 ELECTRONIC_V31_* 类型，创建和激活须验证完整结构及47标记映射；草稿正文审定后仍通过原确认/激活流程启用。新电子准备仅支持 SUBSCRIPTION 和 COOPERATION 主协议，冻结 Task2 服务端派生的完整 snapshot/hash/context；新准备、START 和新 UPLOAD/SIGN 重新核对来源。结果查询/记录、下载和撤回不受新增实时来源检查阻断。独立授权和后续文书未完成各自业务绑定前明确拒绝准备。

合作 v31Sources 可保存显式 productDepositRules，每个 productVersionId 唯一完整覆盖：CREDIT_POLICY/ZHIMA_MANUAL_V1 或 FIXED/整数分 amount；草稿可暂缺，准备必须齐全。模板引用仅接受已审定 ELECTRONIC_V31_SUBSCRIPTION，冻结完整内容，02 PDF 包含可阅读固定正文及完整源字节。接口字段、哈希语义和 Task6/10 接入约束详见 [Task3 接入说明](api/v31-task3-integration.md)。


### V3.1 首次订阅与实际交付（Task5）

新增电子方案DTO、真实约定价费组成、计划交付日与首期预付款、三方主体来源、线上本人确认、实际交付原始起租锚点及下游接口，见 [V31 Task5 integration](api/v31-task5-integration.md)。该专篇为本接口契约的组成部分；Task11须同时校验 `NEW_ORDER_CONTRACT_MODE=ELECTRONIC` 与 `CUSTOMER_IDENTITY_POLICY=SIGNING_REQUIRED` 的受控启用组合。

### V31 05 期前取消与晚到核验（Task8b）

`GET admin/order-renewals/:id/cancellation-v31` 和 `POST admin/order-renewals/:id/cancellation-v31/:action` 提供真实双方期前合意收件、核验/补证/拒绝、技术激活纠正、独立依赖处置、既有退款申请及来源绑定财务关闭。精确请求字段、权限、证据文件入口、当前财务投影和 Task9 交接见 [V31 Task8 integration](api/v31-task8-integration.md#task8b-real-prestart-agreement-evidence-and-correction)。取消案历史 `FINANCE_CLOSED` 不替代当前 `financialStatus`；迟到真实款项仍需全额原路退款和独立核账。04/06、实际收车、05后再次03和 Task9 时钟/财务总闭环仍按各自任务推进。

### V31 原订阅交付前取消04（Task8c）

新增 `admin/orders/:id/cancellation04` 来源/提案、`admin/cancellations04/:id/review`、客户 `customer/orders/:id/cancellation04` 与 `customer/cancellations04/:id/confirm`，使用专用04完整模板和 CUSTOMER→OWNER→PLATFORM 手签。已核验真实三方解除时间、无争议金额确认、电子签时间、归档和真实退款分别保存。实际字段、证据/权限/双人资金约束和 Task9 逐项费用来源见 [Task8c 接入说明](api/v31-task8-integration.md#task8c-original-never-delivered-cancellation04)。电子 `/admin/orders/:id/cancel` 强制版本及幂等，普通上传PDF不再构成取消依据；电子 cancellation-readiness 返回 version2。依法单方解除、06/收车、05后03、Task9资金总闭环及UI尚属各自后续任务。

未成立、从未交付且无外部请求/未核资金的零资金订阅仍可业务撤销（无01任务或仅无外部attempt的PREPARED）；不制造04生效事实。未知或部分签署须核对原渠道。既有 Refund 通过017/018专用case及不可变 proposalHash 绑定真实04义务，同债后续退款仅更新执行证据；首次制文带真实截至时点，既有待签/已签PDF和原确认时钟不改写。金额确认事实ID/哈希、具体费用权利人/责任/证据及稳定条目引用供Task9消费，不能由原账单类别推断费用变成租金。


### V31 已生效电子续期阶段内换车03（Task8e）

现有 Task7 报价、客户确认、完整03手签、真实旧车收回/新车交付、事实金额确认、独立资金和当期付款命令接通真实已激活05阶段。阶段来源校验、补差账单/义务/付款及用量段归属、旧期历史保留和 Task9 精确来源交接见 [Task8e 接入说明](api/v31-task8-integration.md)。`Bill.serviceStageId` 指向真实阶段，阶段内序号由唯一 `ServiceObligation.stageSequence` 关联取得；不新增账本或改写原stage/已签PDF。共用电子换车事实资金复核按实际 `staffPersonId` 独立，ADMIN普通事实自审不授予资金自审。Task9资金总闭环、四端UI、真实渠道和正式发布仍由各自后续任务负责。

V3.1 退款义务、官方工作日历、真实金额确认及 Task9b–9d 消费边界见 [Task9 金融集成接口](api/v31-task9-integration.md)。义务不等于渠道受理或到账，金额和原触发时间不可手工编辑。 03 原金额确认通过不可变资金快照保留逐付款首次范围与时钟，晚到实收须独立精确确认且不清除核账标记。实际收车后无需先同意整份经济结算即可独立确认无争议现金；原异议继续保留。收车更正对已有独立现金确认进入既有财务复核，并分别暴露原现金确认来源。



## V3.1 Task10b shared electronic workspace (2026-11-08)

Authoritative reachable routes/DTO details are in [Task10 integration](api/v31-task10-integration.md).

- Admin/customer/scoped owner-H5 electronic-document lists accept `orderId,page,pageSize` and return `{items,total,page,pageSize}`, stable createdAt/id descending, maximum100 per page with explicit further pages; retired/stopped history is retained.
- Each prefix adds `GET workspace/:orderId`, `GET :id/dependencies`, `GET :id/dependencies/:dependencyId`. Historical reads keep current ownership/role checks without new-signing qualification gates. Dependencies bind selected frozen original/cooperation/grant versions and keep their independent access permissions.
- Safe DTO additions: `archive`, `frozenSources`, `filingStatus`, separate original/later verification dates; no raw identity/account source bodies. Stopped final evidence is distinct from business archive.
- Workspace proactively exposes actual lifecycle preparation sources, current role/canPrepare and responsible permitted resource/action targets without first creating a task. Local channel capability and external genuine-channel UNKNOWN acceptance remain separate; no invented manual acceptance gate.
- Typed related handover/cancellation/unilateral facts, immutable contractual notice evidence and existing9b refund/manual-investigation targets retain original authorities. In-app reminder readAt never establishes external receipt or consent.
- GET admin/orders adds source-proven `vehicleContext:SWAP_RETURNED` (“已收回／待新车交付”), original VIN/plate searchable before pagination; corrupt/missing sources fail closed. Existing10a current stage fee/product/RBAC semantics remain.
- PC/H5/miniapp/field mounting remains10c–10e; provider/real transaction/signature acceptance remains root11. No deferred9c/9d engine, migration, deployment or real channel action is included.


Task10b fix1: readiness `revision` is the current preparation command revision; `sourceRevision` separately binds the quote/confirmation fact, and `businessHash` binds the actual frozen source (04/06 proposalHash).03/05 never substitute quote revision for OrderChange revision. Known tagged per-signer eligibility failures block that subject, preserving authorized historical/workspace readers. All document kinds preserve authoritative structured missing fields with exact responsible resource/role and permitted maintenance destination. See Task10 integration for command keys and unchanged reader-denial boundaries.

Task11b指定虚拟验收的端点、固定金额、MANUAL_ONLY及旧客户端共存开关见 [V3.1 virtual acceptance](api/v31-virtual-acceptance.md)。普通匿名OFFLINE/MANUAL_REVIEW不变；真实范围/文书审批和发布由主控另行办理。

Task11g 企业中心安全投影：`verificationDisplay.identity` 返回当前法人、企业及当前同意证明匹配的 `complete/state/verifiedAt`；不含供应商身份字段。实名完成与证书有效性、24小时本地核验新鲜度分开；渠道现有证据无独立企业实名到期日，不据证书过期开放重复实名。已完成当前身份的 `/verification` 在写入同意、审计及调用渠道前返回 `409 OWNER_IDENTITY_COMPLETED`，原换法人/旧证明重新绑定检查保留。`POST /owners/:id/seal` 可附 `imageHash`（64位SHA256），在原选章事务中校验，变化返回 `409 OWNER_SEAL_CHANGED`；新页面选章发送预览绑定摘要。

Task11g fix1 用户规则修订（覆盖上文材料变化时旧证明可重绑定的描述）：认证材料快照存于账户现有consentSnapshot.materials（企业类型/名称/信用代码及法人姓名、手机号摘要、原始凭据摘要和版本）。文书联系地址、文书联系电话和普通联系方式不属于认证材料；营业执照/注册地址变化通过原始凭据evidenceHash体现。真实材料变化在原修改事务内保存旧证明审计并置REAUTH_REQUIRED，暂停新签署、已选印章及技术/业务自动用印。已登记供应商账号的信用代码不同须新建主体。原材料不变的既有认证不失效；无快照旧记录仅在首次真实修改前记录legacy-before快照，或同资料查询时记录legacy-matching快照，不伪造原始认证时的材料采集。已变更材料不能由旧编号refresh/回调恢复；当前法人新同意后复用同一provider customer新建一次认证编号，新URL和证明绑定材料摘要。未知/处理中禁止重复或并行修改。当前同材料PENDING仅经明确同意继续原链接/编号。安全DTO仅投影currentAttempt、REAUTH_REQUIRED及历史企业/法人名称与保存时间，不返回私密凭据。


### Task11h 客户资料与实名锁定（2026-11-09）

`GET /customer/profile`、`PUT /customer/profile` 增加安全 `identity` 投影：可信记录为 `{verified:true,locked:true,name,maskedIdCardNo,verifiedAt}`；已实名但依据暂不可读为 `{verified:false,locked:true}`，未实名为 `{verified:false,locked:false}`。仅本人、供应商来源且已绑定的实名依据可显示姓名及脱敏证件号。原始号码、密文及供应商标识不返回。该事实独立于准入政策和签署证书新鲜度；不改变申请快照及签署就绪含义。

保存仍要求 revision CAS 和 idempotencyKey。已实名改名返回 409 `IDENTITY_IMMUTABLE`，拒绝写入任何字段；资料依据不可读时也不开放改名。同名证件关联、驾龄更新允许，手机号和身份证号仍不属于严格资料写入 schema。手机号是登录验证身份，另一个手机号注册新客户，不迁移或合并历史资料。

小程序以个人信息／证件资料两个页签展示；未实名姓名、普通客户驾龄完成输入后保存，上传／替换／移除立即保存关联，成功应用服务端投影。无变化跳过；未知网络结果重试原请求和原幂等键，409 须重新读取核对。资料保存不调用申请补件，只有显式“提交补充资料”更新 NEEDS_INFO 申请。

### 后台新资格材料上传与当前资料保存（2026-11-10）

- `POST /admin/customers/:id/qualification-files` 接受 multipart `file` 与 `idempotencyKey`，仅当前有效且有客户写权限的管理员／运营使用。文件按路径客户归属保存，同时保留上传人员；仅有效 JPEG、PNG、PDF，最大 10 MiB。返回 `{id,name,mimeType,size,url}`。上传本身不替换当前证件、不创建资格审核结论。
- `POST /admin/customers/:id/qualifications` 新增可选 `documents:{identityFrontFileId,identityBackFileId,drivingLicenseFileId}`。提供时必须明确三个不同文件，并与 `identityFileIds` 的两项和 `drivingLicenseFileIds` 的一项一致。文件须属于路径客户，继续执行文件用途、内容摘要和资产隔离校验。不提供时沿用既有当前分类证件一致性校验，不能仅上传任意附件后绕过校验。
- 同一事务先核对原 `profileHash` 与资格 `revision`，再更新当前客户三类证件并创建 `SUBMITTED` 资格版本。新资格绑定更新后的资料摘要和证据；同客户同分类相同内容重传复用原引用，无实质资料变化不提升资料版本。姓名、手机号、实名及其他个人资料不会由此命令改变。
- 失败整体回滚；同键同内容回放原结果，冲突拒绝。历史资格、申请和订单快照及原照片保留，人工审核和本单资格衔接继续独立办理。
- 后台分别上传身份证人像面、国徽面和驾驶证，每槽重选即替换待提交文件；上传中禁止提交，失败保留输入。客户或资料摘要变化后清除旧草稿，提交成功刷新客户详情和资格资料。沿用当前证件入口只提交已读取的原引用。

### 后台客户实名认证展示（2026-11-10）

`GET /admin/customers` 和 `GET /admin/customers/:id` 为管理员、运营附加安全 `identity` 投影：`{status:VERIFIED|NOT_STARTED|PENDING|FAILED|UNKNOWN,verified,locked,name?,maskedIdCardNo?,verifiedAt?}`。列表仅查询当前分页的本地实名依据；读取不调用供应商、不更新业务状态。其他角色沿用现有最小客户信息，不返回专用实名投影。

只有可核验的已完成实名依据才显示认证姓名、脱敏身份证号及时间。认证开始中归为 `PENDING`；证明不完整、不可读或未经确认的状态显示 `UNKNOWN`，不能误标为已实名或未实名。签署证书有效性及本次签署就绪独立于已确立的实名事实。后台列表显示实名认证状态和认证姓名，详情补充脱敏证件号和认证时间；不会用身份证上传或人工驾驶资格审核代替实名认证。

### 后台合作商企业认证与印章展示（2026-11-10）

`GET /admin/partners` 与 `GET /admin/partners/:id` 在原管理员／运营读取权限内增加统一 `enterpriseVerification` 白名单投影：`{applicable,identity,certification,seal,checkedAt}`。个人主体 `applicable:false`，不标记为企业认证未完成。列表批量读取本次返回企业的持久依据；不请求供应商、不更新认证或业务状态。

`identity` 提供 `state/complete/label/message/verifiedAt`；状态包含 `COMPLETED/REAUTH_REQUIRED/PROCESSING/PENDING/FAILED/NOT_STARTED/UNKNOWN/NOT_APPLICABLE`。只有当前企业、当前法人关系、同一认证交易及材料、同意证明完整匹配时才返回认证企业名称、信用代码、法人姓名。历史材料变更可以提供有限的原企业／法人姓名说明，不返回原始证明对象。缺失或无法确认依据显示待核实，不以企业登记状态代替完成实名。

`certification` 与 `seal` 独立提供展示状态和说明；`seal` 另含已选标记及选用／核验时间。证书核验陈旧不抹去已完成实名或既有选章事实；主体变更、印章归属异常、多枚有效选择等不能显示为当前签署已就绪。供应商标识、交易号、证书序列号、密文、完整手机号、印章图像及签章权限不进入此投影。

这些展示字段不授予签署或自动用印能力。合作条款、签署原件、用印授权、收款来源及各命令仍使用各自现有的权限、revision、幂等和业务门禁。

## 2026-11-10 产品中心广告词（新增，发布状态以本轮证据为准）

ADMIN/OPERATIONS 新增 `advertising-copy.read/write`；FINANCE/SUPPORT/FIELD 不开放。公开广告文案匿名读取，不影响车辆、费用与审核业务。固定 12 组 `{id,title,lines:[string,string],catalogDescription}`，id/顺序沿用随包初始集；主标题最多 9、首页每行 32、选车小字 40 Unicode 字符；非空、trim、单行纯文本、对象严格拒绝未知字段。

- GET `/admin/advertising-copy`：`{id:"discovery",revision,draft:{items,contentHash,updatedAt,updatedBy},published:{version,items,contentHash,publishedAt,publishedBy},history:[{version,contentHash,publishedAt,publishedBy}]}`，history 最近 10 条。
- PATCH `/admin/advertising-copy/draft`：`{revision,items,idempotencyKey}` → `{id:"discovery",revision,draftHash,publishedVersion}`。只保存草稿，不变更公开内容。
- POST `/admin/advertising-copy/publish`：`{revision,draftHash,idempotencyKey}` → `{id:"discovery",revision,version,contentHash}`。精确核对已保存草稿摘要，整套原子发布，不接受前端直接提交未保存内容。
- GET `/admin/advertising-copy/commands/:action/:key`：当前员工须同时具备读写权限；action 为 `SAVE_DRAFT` / `PUBLISH`，key 为原命令幂等键。仅查本人及本模块回执，精确返回 `{found:false}` 或 `{found:true,requestHash,result}`，result 为原成功结果。无写入副作用；requestHash 为规范化原请求体的 SHA-256。结果未知时先查此接口，只有明确不存在才可原体原键重放；匹配成功回执后仅 GET 核对，网络失败、404、畸形响应或摘要冲突均不得当作不存在。
- GET `/public/advertising-copy`：`{version,contentHash,publishedAt,items}`，`Cache-Control:no-store`，只投影已发布快照，不含草稿/操作者/历史。

revision 冲突 409 `REVISION_CONFLICT`，摘要变化 409 `DRAFT_CHANGED`，内容与现行发布一致 409 `ADVERTISING_COPY_UNCHANGED`，同键异参 409 `IDEMPOTENCY_CONFLICT`。后台写入需现有 session/origin/CSRF，并在 serial 事务重新核对当前员工后才读取幂等回执；状态、不可变发布记录、审计与回执同事务。初始化迁移以当前 12 组建立 v1，主体标记 SYSTEM_MIGRATION，GET 不偷偷初始化。

小程序进入/刷新读取并轮换，筛选不换字；严格校验发布结构且迟到旧版本不倒退。文案 4s 超时/失败继续最近验证的发布快照或随包初始正式文案，不回退任何车辆/订单 Mock。后台保存和发布命令独立，会话绑定恢复原体原键；成功后 GET 失败只重试 GET。完整设计：`docs/superpowers/specs/2026-11-10-advertising-copy-center-design.md`。


## 企业平台自动签 scope v3（2026-11-11）

- 原企业 H5 的 authorities 请求、查询、继续、暂停/恢复、取消入口复用；v3 scope 由 authority-options 返回，服务端固定平台、授权企业、晓浪受托方及应用绑定，不接收车辆、订单、价格、授权日期范围。
- 客户发起的订单合同：客户 MANUAL，企业出租方与宁达在双方有效授权下 AUTO；合作协议类：合作商固定 MANUAL，宁达在自身有效授权下 AUTO。授权书自身及历史 MANUAL_ONLY 任务不得自动签。
- 授权证据为渠道原交易的实际签后 PDF、文件哈希、证书验签、法人及公司材料快照。状态=1 不能单独触发自动签。新授权仅作用于签署任务准备前已签完并核验的授权。
- GET /api/admin/vehicle-owners/:id/authorities/:authorityId/platform-document：管理员/运营读取受保护的实际授权 PDF；资料变更后仍可查档。
- POST 同路径 refresh-platform-scope：管理员/运营仅查询原授权状态，不代签。
- POST 同路径 review-platform-scope：仅管理员；revision、signedSha256、granteeName=上海晓浪网络科技有限公司、platformContracts=true、dualRepresentation=true、accepted=true。保存针对实际签后全文的审计核验；原合作业务限制继续校验。
- 全局 OWNER_AUTO_SIGNING_ENABLED=false 时只办理授权；此次准备发布不启用自动签。撤销先本地停用，保留原文件与交易，查询成功前不恢复。公司或法人材料、证书/印章不再匹配时授权失效。

## 发布保险解耦与实际交付在保核查（2026-11-12）

上架的 VEHICLE_INFO/PARTNER_INFO/PRODUCT/PHOTOS/BAAS/CONDITION 六项不读取保险。新购车辆可以先建立、发布商品；单台、批量、恢复展示及车辆商品总开关沿用同一发布规则。

普通交车及换车新车交付，按实际交付时刻核对交强险 COMPULSORY_TRAFFIC、商业险 COMMERCIAL，二者必须均有效。当前 REGISTERED 或 APPROVED 版本、保单期间、退保/移出车辆批改、附件用途及逐车绑定、原件真实字节与摘要均须通过；有效替代保单可满足同一险种，不要求一次覆盖整个租期。

缺项返回 DELIVERY_INSURANCE_COMPULSORY_TRAFFIC_REQUIRED / DELIVERY_INSURANCE_COMMERCIAL_REQUIRED，资源为本车 vehicles，订单处理投影通过既有 OPEN_BUSINESS_RECORD 定位 insurance 页签。最终交付事务重新读取，不能使用上架状态或先前查询结果代替；交付审计保存实际时刻、车辆、产品及采用的保单版本编号。续期、历史保单投影及在租提醒保持现状，不恢复保障要求管理。


## 产品 ROA 定价参考（2026-11-13）

内部路径前缀 `/admin/pricing-reference`，资源权限 `pricing-reference.read/write`，角色 ADMIN、OPERATIONS、FINANCE；SUPPORT/FIELD 不可访问。生成产品草稿额外检查当前员工 `products.write`。所有写入需要来源/CSRF 校验、`revision`、`idempotencyKey`，事务内复核员工状态，冲突返回现有标准错误结构。

| 方法与路径 | 行为 |
| --- | --- |
| GET/POST `/scenarios` | 读取/追加经营场景版本 |
| GET/POST `/curves` | 读取/追加车型残值系数曲线版本 |
| GET/POST `/reviews` | 读取/追加单车 review 版本；列表可按 vehicleId 筛选 |
| POST `/preview` | 根据当前有效来源生成预览，不持久化，不作为历史记录 |
| GET/POST `/runs` | 分页读取/生成不可变测算记录 |
| GET `/runs/:id` | 读取冻结快照与逐组采用结果，不重新计算 |
| POST `/runs/:id/groups/:groupKey/drafts` | 将该记录中的一个冻结分组保存为独立产品草稿，不发布 |

参数写入：`{revision,idempotencyKey,lineageId?,payload}`。新参数 revision=0；新版本带 lineageId 和最后版本的 revision。响应包含 id、lineageId、version、revision（等于 version）、payload、createdAt、createdBy。更正和撤回只追加，不支持原地修改/删除。

场景 payload 包含 name、managementVehicleCount、monthlyManagementBudgetCents、occupancyRate（0..1）、targetAnnualRoa（小数比例或 null）、expectedMonthlyMileageKm、variableCostPerOccupiedMonthCents、otherFixedMonthlyCostCents、disposalCostCents、oneTimeCostCents、notes。可空成本 null 表示未知，0 表示明确无成本。金额均整数分。

经营场景 v2 使用 `costModelVersion:2`，保留 name、managementVehicleCount、occupancyRate、targetAnnualRoa、expectedMonthlyMileageKm、notes，新增 productTermMonths（3..120 整数）、repeatOrderRate、badDebtRate（0..1）、baasMonthlyBudgetCents、insuranceAnnualBudgetCents（可空金额）、vehicleCosts、enterpriseCosts、marketing；不再同时传送 v1 的成本合计字段。v1 仍可读取/使用，旧快照不重算。

每条成本 `{id,label,basis,amountCents,quantity,allocationMonths?,startDate?}`；金额可空，数量为非负数，每类最多 100 项且 id 唯一。车辆 basis 为 HOLDING_MONTH、HOLDING_YEAR、OCCUPIED_MONTH、OCCUPIED_KM、IDLE_MONTH、PER_CYCLE、FUTURE_SETUP、DISPOSAL；企业 basis 为 MONTH、YEAR、AMORTIZED_ONCE，最后一种必须填写发生日期和正整数分摊月数。marketing 为 `{fixedBudgetCents,conversionMonths,coverageVehicleCount,newOrderCostCents,repeatOrderCostCents}`，三个金额可空，周期及非空覆盖规模须正整数；覆盖规模 null 表示采用 managementVehicleCount。固定推广按折算月投入持续计入，非预算到期自动归零。

逐车 override 另支持 `includeSetupCosts?:boolean`，默认 false，不追计已支付的牌照/初始投入。oneTimeCostCents 与 disposalCostCents 为对应合计覆盖，不与明细重复累加。分组 draft.months 优先于场景默认产品期限，用于周期订单及营销成本。结果增加 expectedGrossRevenueCents、badDebtLossCents、collectibleRevenueCents；标准化车辆输入冻结实际期限、来源及成本分解。

曲线 payload 包含 name、modelDefinitionId、year（车型年款）、batteryOwnership、batteryCapacityKwh、configuration、mileageMinKm、mileageMaxKm、condition、effectiveFrom、valuationDate、source（MANUAL/MARKET）、sourceNotes、points（ageMonths/coefficient 正值点）。人工来源不得伪装成统计市场数据；有效范围内插值，不做默认外推；相同优先级多条匹配需明确选择。

review payload 包含 vehicleId、observedAt（估值日期）、effectiveAt（ISO 时刻，兼容 YYYY-MM-DD 按上海零点解释）、ageMonths、mileageKm、valueCents、curveId（可空）、notes、withdrawn。更正/撤回必须带同一 lineageId，不能借更正改变车辆范围。新测算仅使用生成时已知、已生效且估值日不晚于定价日的有效记录。

预览输入：`{scenarioVersionId,pricingDate,exitDate,groups,vehicleOverrides}`。groups 为 `{groupKey,vehicleIds,draft}` 数组；draft 使用现有 v2 产品 DTO，不含命令字段，必须准确重复本组 vehicleIds 且 modelDefinitionIds=[]。后端核验真实车型、年款、电池方式/规格一致，车辆不能跨组重复；单次上限 1000 辆，剩余经营期大于 0 且不超过 120 月。

分组可带 `customerBaasIncomeTreatment`（BUSINESS_REVENUE / THIRD_PARTY_DIRECT）和 `customerBaasIncomeBasisNotes`。产品客户电池费为 SEPARATE 时，未明确该口径及依据则 ROA 缺项；经营收入按原始整数分金额及月份比值计算，TERM 不提前舍入到整数月费。该内部口径不写入客户产品快照。

逐车 override 包含 vehicleId，以及可选 curveId、conditionConfirmed、exitDate、disposalCostCents、oneTimeCostCents、baasMonthlyBudgetCents、insuranceMonthlyBudgetCents、assumptionNotes。指定曲线/成本预算必须说明依据；车况适用性未确认时返回缺项。已知合同和保费不会被缺覆盖预算覆盖成零。

生成记录在预览输入上增加 `revision:0,idempotencyKey,recalculatedFromId?`。响应 `{id,revision:0,createdAt,createdBy,scenarioVersionId,recalculatedFromId,snapshot,adoptions}`。snapshot 冻结原请求、知识截止时刻、标准化引擎输入、经最小化投影的来源事实、逐车和分组结果。历史读取/导出不读取最新参数。adoptions 为已生成产品/版本 ID；每 runId/groupKey 唯一，即使换幂等键重试也复用结果。

结果包括逐车定价日与退出残值、参考上限、管理分摊、年化 ROA、保本与目标基础费、缺项原因；分组包括计算覆盖数、资产加权 ROA、低/中/高值、全组最小上限、组目标与逐车达标目标、冲突与超限车辆。部分数据不完整不冒充全组结果，也不新增产品保存/发布的财务阻断。

`GET /admin/vehicles?view=pricing-selection` 提供定价选车的最小车辆元数据，额外检查 pricing-reference.read。财务可用此视图，不扩大既有 product-selection、车辆台账高级筛选或合作归属读取权限。定价内部成本和快照不加入客户商品/合同响应。

操作说明：[产品定价参考](product-pricing-reference.md)。

### 随机抽卡 R4 轮换通知与指定预核验

仅适用于豪车小程序原签 R4 订单。身份、应用、当前订单与合同在服务端核对。运营读取需 `luxury.read`，准备轮换需 `luxury.write`。所有金额为整数分，时点为带偏移的 ISO 时间，界面按北京时间显示。

| 接口 | 操作 |
| --- | --- |
| GET `/admin/luxury/blind-box/rotation-tasks` | 可传 `orderId`。按轮换截止升序返回当前实际在用、期限早于用车段终点的实车，含车牌、车型、VIN、最晚送达、发布时间、签收时间、交接时间、进度及需关注事项。后台提醒不认定责任。 |
| POST `/admin/luxury/blind-box/orders/:id/rotations` | 传 `custodyId`、`exchangeAt`、`handoverLocation`。同次原样重试复用安排，未抽取时调整需 `expectedRevision`。核实车源后在同一事务内发出小程序站内通知。 |
| GET `/customer/luxury/blind-box/rotation-notices` | 返回本人可办理的 `items`，含通知和订单标识、`allocationId`、`revision`、交接时间与地点、截止、签收状态。状态为 `AWAITING_RECEIPT` 或 `AWAITING_DRAW`。不返回内部车源及客户标识。 |
| POST `/customer/luxury/blind-box/allocations/:id/acknowledge-rotation` | 传 `revision`、`candidateFingerprint`。核对当前版本及真实候选，按服务器时间记录客户签收。相同请求重试不改原时刻。正常轮换首次抽取仍需客户明确操作。 |
| GET `/admin/luxury/blind-box/orders/:id/custodies/:custodyId/designated-options` | 按 `startsAt`、`days` 查原签指定范围及往返库存。连续 3 至 14 个完整用车日。 |
| GET `/admin/luxury/blind-box/orders/:id/custodies/:custodyId/designated-preview` | 在上述条件上附 `modelId`、`availabilityHash`、`region`、`distanceMeters` 和 `distanceEvidenceId`。按单程核对运输，分列指定附加费和整次服务费。试算不锁车、不发起支付。 |

自实际交付起 720 小时，已签生效留用可更新轮换截止。提前 72 小时按真实签收与可执行交接安排核对。发布、浏览、签收、免费抽取均不会触发实际归还、重启用车周期或自动扣费。正常轮换排除当前实车，积分重抽另排除本次抽中车型所有年款。

交易开关开启时，服务每分钟分批复查已安排、未抽取且交接时间未过的记录。候选变化要求重新签收，车源失效撤回旧通知，恢复后换版重新披露。技术读取失败等待重试，不用推定时间补写签收。距离最晚送达尚余 24 小时的提示仅用于运营排程。未给客户代签，未接短信或微信订阅消息。

### 随机抽卡 R4 实车轮换超期核定（1.3.1）

仅适用已签并归档 R4、已实际交付且已真实收回的本车周期。服务端从真实交还、同一合同 B04 已生效留用区间、有效 B02 通知和认证接收凭据重建核算时段，未签留用或有待复核的留用记录须先核清。客户确认报价、签收通知或抽卡均不代表已经归还。

- `GET /admin/luxury/blind-box/orders/:orderId/custodies/:custodyId/rotation-settlement` 需豪车及账单读权限。返回本次 VIN、交还时点、可核算时段、已核实的通知摘要、核算状态及适用账单。未核定时全部时长暂按排除展示。
- 上述路径加 `/preview` 或 `/settle`，使用 POST，需豪车及账单写权限。提交 `intervals` 数组，每项含带时区的 `startsAt`、`endsAt`、`kind`、`reason`、`evidenceFileId`。只接受当前经办人上传的费用证据。一项限一个连续超期事件，时段采用左闭右开，最多 100 项。
- `CUSTOMER` 代表已核实原套餐合格实车、可操作抽卡入口、可接车及客户自身原因同时成立。须有至少提前 72 小时的有效送达和可执行安排。其余分类为 `NO_STOCK`、`ENTRY_OUTAGE`、`CANNOT_RECEIVE`、`SUPPLIER`、`SETTLED`、`UNVERIFIED`。同一时段排除优先，空白不计费。
- 试算结果的 `events` 含 `dueAt`、`endAt`（Unix 毫秒）、`attributableMinutes`、`excludedMinutes`、`graceMinutes`、`billableMinutes` 和 `amountFen`。每次连续超期先合并归责区间，再扣一次 60 分钟宽限，按 99900 分每日计算并四舍五入至分。总额为各事件之和。
- 核定需原始时段、`confirmed: true` 和试算返回的 `sourceHash`。交易开关、订单锁、来源复算和实车周期唯一约束均适用。金额由服务端确定，免收只记核定，正额只出一张 `BLIND_BOX_ROTATION_OVERDUE`。该款项不计积分、分润，不触发首车配车。核定后不能重复修改。存在相近手工迟还费用时先核清。
- `GET /customer/luxury/blind-box/orders/:orderId/rotation-settlements` 限原应用、本订单客户，按核定时间倒序返回 `items`。展示 VIN、实际交还、各事件分钟和金额及 `billId`。不返回经办人、内部说明、原始凭据或签名摘要。仅由现有账单页主动支付。付款前及回执入账时再次核对来源。
- `BLIND_BOX_OVERDUE_PERIOD` 时段越界。 `BLIND_BOX_ROTATION_EVIDENCE` 凭据不满足要求。 `BLIND_BOX_ROTATION_SOURCE_CHANGED` 来源变化须重新核验。 `BLIND_BOX_ROTATION_FEE_MANAGED` 同性质费用须单独核对，防止重复收取。

## 豪车订阅 1.3.2　B04 主动指定换车申请

以下路径沿用 API 路径前缀。仅适用于已签抽卡 R4 的本单、本客户、本应用。查询、申请、撤回和退回均不锁车、不出账、不收款、不自动确认或重置原车在用周期。正式确认须另核真实供给、锁车、出租方、运输依据、跨主体文件与返程。

- `GET /customer/luxury/blind-box/designation-orders` 从当前有效交付和订单归属列出开放过指定范围的在用抽卡车辆入口。只返回本人的 `items[{orderId,model}]`。入口不代表库存或当前可以申请。
- 客户根路径 `/customer/luxury/blind-box/orders/:orderId/designations`。后台根路径 `/admin/luxury/blind-box/orders/:orderId/designations`，后台查看、办理分别检查当前 `luxury.read` 和 `luxury.write`。
- 两端 `GET` 根路径返回 `orderId, checkedAt, items, current, message`。有有效申请、无在用车辆、轮换或留用冲突、未开放或档期不足时 `current=null`，列明原因。可申请时返回当前交付编号、轮换及本段截止、最晚换出时间。未确认申请至换出时刻按过期展示，收车或新申请时关闭原单待办。历史申请不转成实际交付。
- 客户 `GET /options?custodyId=…&startsAt=…&days=…` 传带时区的未来时刻和 3 至 14 的整数天数。每一天为完整 24 小时，不得超出当前段或合同。仅返回原签指定清单中的可用车型，双向跨套餐，换出时须仍可合法使用当前车。须核验返程，段末直接归还除外。选项只含车型、年款、是否原套餐、预计返程方式、核验摘要，禁止预泄露备选 VIN 和供车资料。
- 客户 `POST` 根路径严格接收 `custodyId, startsAt, days, modelId, availabilityHash, outboundLocation, returnLocation, idempotencyKey`。交接地址各 1 至 160 字，不存客户端本地缓存。服务端对签约、实际交付、可用车及返程再次核验，按订单事务串行，同客户与应用的同键同载荷重试返回原申请当前状态。一个在用订单同时处理一笔待确认申请，前一笔可免费撤回。库存变化返回 `BLIND_BOX_DESIGNATED_STOCK_CHANGED`，状态变化返回 `BLIND_BOX_DESIGNATION_CHANGED` 或 `BLIND_BOX_DESIGNATION_BLOCKED`。
- 预估全部使用整数分。指定费每日 99900 分，整次服务费 80000 分，含换出和换回。小计未含运输。原月费继续。上海外环内运输免费，外环外按确认单程 750 分/公里计一次。客户不得传价。客户 `POST /:id/cancel` 仅传 `revision`，后台 `POST /:id/decline` 另需客户可见的 `reason`。仅允许处于待确认状态的申请，重复同一决定不重复写入。

## 豪车随机抽卡指定换车预留（1.3.3）

适用范围为有效 R4 合同、已实际交付的在用车辆和客户本人的待办理申请。沿用订单归属、豪车应用、后台权限和原签约套餐窗口校验。服务端以分记账，时间采用带偏移的 ISO 8601。小程序和后台显示北京时间。

| 路径 | 用途 |
| --- | --- |
| `POST /admin/luxury/blind-box/orders/:orderId/designations/:id/offer` | 经办人复核后预留。需要 `luxury.write`。只接收申请 `revision`、`availabilityHash`、运距试算的 `previewHash`、`region`、`distanceMeters`、本人上传的 `distanceEvidenceId`、`expiresAt`、`idempotencyKey`。 |
| `POST /admin/luxury/blind-box/orders/:orderId/designations/:id/offers/:offerId/release` | 经办人释放本笔预留，保留申请。需要 `luxury.write`，提交预留版本 `revision`、`sourceHash` 和客户可见的 `reason`。重复相同操作只回读原结果。 |
| 既有客户与后台申请列表、提交、撤回、退回 | 申请增加可选 `offer`。包括预留编号、版本和摘要、状态、起止保留时间、出租方名称、是否跨出租方、返程方式、区域、米数、运输费、合计、释放原因及 `canPay`。保留期内 `locked=true`。确认、付款、收费和车辆交接不在这次接口内。 |

- 车型、年款、开始时间、天数均来自申请。提交时重读真实车源、有效协议、车况、保险和运距凭据并复算。预留截止须晚于现在且不晚于换出。经办人可修改界面预填时间。外环内运输免费，外环外按单程米数 × 750 分 ÷ 1000，四舍五入至分后加指定费与整次服务费。客户端不可提交价格或指定 VIN。
- 串行事务先锁订单，再按车辆编号排序锁车。每单只有一笔活动预留，每笔仅有一台换出车和最多一台返程车，符合本段结束时直接归还的情形只锁换出车。无原车型时预留返程供给，保留后续免费抽卡。预留不改变实际分配、使用周期、订阅月或里程。
- 两程分别以 `VehicleHold` 的 `LUXURY_BLIND_BOX_DESIGNATION` 类型及 `OUTBOUND`、`RETURN` 角色关联。库存日历显示 `DESIGNATION_OUTBOUND` 和 `DESIGNATION_RETURN`，展示各自履约窗口，实际预留期间沿用车辆独占保护。客户接口不返回实车编号、内部凭据、合作协议编号或候选池。
- 申请撤回或退回、已核实原车交还、安排正常轮换、确认原车留用、运营释放和到期回收均按原预留逐一比对。指针不符整笔回滚，保留异常供核对。单独释放保留待办申请，预留过期不自动取消客户申请。若预约开始时间已经过去，申请按既有规则过期。
- 开启预留需同时启用 `LUXURY_BLIND_BOX_TRANSACTIONS_ENABLED` 与 `LUXURY_BLIND_BOX_RESERVATION_EXPIRY_ENABLED`，并让清理任务实际运行。定时任务约每分钟巡检，每批 40 笔，逐单隔离。新预留和申请也会复核本单已到期预留。客户只读查询按服务器时间显示到期，实际释放以数据库事务提交为准。已签历史合同和其他车源锁类型保留既有规则。

## 豪车随机抽卡 1.3.4　指定换车签前资料

限定当前已签 R4 的有效用车订单。在下列路径中 `{source}` 为 `customer` 或 `admin`，`{base}` 为 `/{source}/luxury/blind-box/orders/:orderId/designations/:id/offers/:offerId/disclosure`。客户端始终校验客户和来源应用，后台要求 `luxury.read`。

- `GET {base}` 复核原合同、当前实际交车记录、申请、指定车型年款、有效预留、往返实车占用、合作协议、车况、保险和运输证明。返回实际车牌与 VIN、出租方、跨方标志、交接安排、逐项报价（整数分）、保单附件摘要、预留截止时间、资料指纹 `fingerprint`、`presentedAt`、`receiptAt`、`checkedAt`。后台查询不登记客户展示。只向本人展示当前换出车辆，不泄露返程兜底车、其他客户资料或文件存储路径。
- `GET {base}/files/:fileId?fingerprint=...` 仅本人，重新读取当前签前资料，校验资料指纹、保单对本车的单车附件绑定、文件用途与摘要，流式输出。
- `POST {base}/receipt` 仅本人，写入开关与初始抽卡一致。严格接收 `{acknowledged:true,reviewedQuote:true,fingerprint}`，本订单加锁，保存展示依据、完整资料快照、版本指纹和查收时间。同一预留同一资料重试返回原回执。此操作不签署、不支付、不确认预约、不发消息，也不启动新的用车或里程周期。
- 预留过期或已释放返回 `BLIND_BOX_DESIGNATION_CLOSED`。未展示返回 `BLIND_BOX_DESIGNATION_NOT_SHOWN`。旧指纹返回 `BLIND_BOX_DESIGNATION_DISCLOSURE_CHANGED`，需要重新读取并核对。身份和订单不匹配返回 404。此阶段 `canPay=false`。

## 豪车随机抽卡 1.3.5　指定换用文件与归档

仅适用已签 R4 指定换用，入参和响应的金额均为整数分。下文 `{base}` 为 `/{source}/luxury/blind-box/orders/:orderId/designations/:id/offers/:offerId/signing`，`{source}` 为 `customer` 或 `admin`。

- `GET {base}` 校验来源应用与承租人，后台核验豪车读取权限。返回本次报价、查收时间、指纹、签署主体角色与名称、`signing`。未确认费用时后者为空。已确认时返回签署关联编号、版本、逐项金额、收退与开票主体、委托期限、渠道及所需文件的类型、编号、状态和版本。仅全部核验归档后 `ready=true`。本版 `canPay=false`。
- `POST {base}` 限后台，同时要求豪车写入和电子文书写入权限。在订单锁内验证车源、预留有效期、客户对当前版本的查收、原订阅、实际用车、资格及车辆与合作资料。提交 `{offerRevision,fingerprint,confirmed:true,fees,authorizationEndsAt,idempotencyKey}`，返回 `{offerId,signing:{id}}`。同一预留只能有一份签署基础。任何变化须复核，撤销后重新办理使用新预留。
- `fees` 必含 `rent`、`service`、`transport`。运输费为零时 `transport=null`。各行明确 `creditor,issuer,refundPayer`（`OWNER`、`PLATFORM` 或跨出租方时的 `ACTUAL_OWNER`）和 `collectionAgent,refundAgent`（`DIRECT`、`PLATFORM`）。平台自身直接收退不得重复列为受托代收退。委托时需提交覆盖用车期间的截止时刻，其余使用空值。客户端无权指定金额。
- 复用运营电子文书的准备、发起、同步，客户和企业实名本人阅读签署及回调归档流程。`resourceId` 为本次 `signing.id`，准备时核验预留版本。B04 指定换用模块为 `BLIND_BOX_DESIGNATED`。跨方须同时使用 `BLIND_BOX_CROSS_DESIGNATED` 和 `BLIND_BOX_DESIGNATED_LESSOR`（B03）。跨方两份均须客户、订阅出租方、实际出租方、平台四方签署。保留原合同与本次文书的模板及正文摘要、主体、车况、保险、费用、有效期和签署证据快照。合作商中心在专用电子文书的角色映射中只补入登录企业自身的引用。
- 归档复核原件、签署顺序与主体、模板、收讫时间、业务摘要和签后文件。迟到的归档回执只记录签署证据，不延长或恢复预留。签署本身不创建账单、不扣款、不登记交付、不重置轮换周期。

## 2026-12-13 · 豪车 1.3.6 随机抽卡指定换车预付

仅适用于原签 R4 且实际交付、在用的随机抽卡订单。货币单位为整数分。既有指定换车报价保留期为左闭右开。

- 在 `/customer/luxury/blind-box/orders/:orderId/designations/:id/offers/:offerId` 下，`GET /signing` 保留归档状态 `ready`，新增 `signing.paymentMessage`。仅所需文书已归档、所有应收费用约定允许平台收退、约定微信支付、交易和收款已开放且无本次待核对记录时，`signing.canPay` 才可为真。列表和签前披露的 `canPay:false` 仍表示不能从列表或查收动作直接支付。未授权、线下渠道或状态存疑时展示核对说明，禁止擅自改变收款主体。
- 同一路径下 `POST /checkout` 只接受 `signingId,fingerprint,idempotencyKey`。绑定客户、原小程序、订单、申请、预留、实际出租方、查收快照、同方 B04 或跨方 B04 和 B03 原件、收退主体、车况、保险与往返车源。价格、日期和实车均由服务端复核。响应为 `orderId,designationId,offerId,signingId,fingerprint,status,amountFen,billId,expiresAt`。一个预留一张 `BLIND_BOX_DESIGNATION_PREPAY` 账单，重复发起恢复该账单。已确认重试返回 `CONFIRMED`。客户进入原账单核对后主动发起微信支付。
- 预付仅归集指定租金、一次服务费及有价运输。仅在原交易开关和收款开关均开启时发起。回执核对使用交易之前的有效约定，不以开关关闭为由丢弃既有流水。处理时间须仍在保留期内，渠道成功时间不得早于开账秒或晚于处理时刻。真实付款记录另有商户、小程序、付款人、交易号与金额校验。
- 确认成功后，申请与预留共同进入 `CONFIRMED`，原 `expiresAt` 作为报价历史保留，车辆锁的过期时间清空，库存标记 `BOOKED_OUTBOUND` 和适用时的 `BOOKED_RETURN`。不再按限时预留释放。用车段末直接交还时仅占换出车。付款不改变在用车、交接或当月里程，不在收款时发积分或分成。
- 预留到期或提前撤回后，未付账单作废。迟到、条件变化或状态异常的成功回执保留实收事实并标记收款核对，原预约不会复活。客户和有权运营在申请列表通过可选 `paymentReview:true` 得知待核对状态。重复回执不重复确认或入账。已付取消及返程按后续交接和退款记录处理，普通撤回不可操作已付预约。

- 豪车小程序「我的」中的本人账单、付款记录及对应通知支持随机抽卡订单。记录列表和详情仍逐单校验客户归属与应用，订单、交接及其他资料沿用各自的读取权限。

- 指定换车预付款独立核对。缺少基于实际履约情况的应退明细时，通用退款申请不能直接支用该笔实收。

## 2026-12-13 · 豪车 1.3.7 随机抽卡指定换车交车前结算

使用原 R4 订单、指定换车申请和原收款。订单加锁后按每笔实收分别登记 B07 结算，全部金额为整数分。已交车的换用不可走交付前取消流程。

- `GET /{customer|admin}/luxury/blind-box/orders/:orderId/designations/:id/settlements` 返回按原付款区分的 items。列示原定时间、费用行及退还主体、申请与意见、各次费用核定、复核、应退、退款中、实退和应退期限。后台另含退款义务、可申请余额和原退款单号。客户须为同一应用下的订单本人，后台校验在职与当前权限。
- 在该列表路径后加 `/:paymentId/evidence/:fileId` 读取本笔办理依据或成本凭据。核验附件与原提交者、存储内容和事件的绑定，禁止缓存。运营须先脱敏并确认可向客户披露。
- 在客户列表路径后加 `/:paymentId/request` 或 `/:paymentId/opinion` 发送 POST。字段为 revision、idempotencyKey、note。提交申请不改变车辆的实际占用或预约。意见可追加，不能直接修改金额。
- 后台列表后加 `/:paymentId/assessment` 发送 POST。字段含 revision、idempotencyKey、cause、reason、basisId、noDelivery 与 shareEvidence 两项明确确认、costs 数组。仅 CUSTOMER 可登记无法避免的成本，逐笔给出原付款行 line、种类 kind、说明 detail、凭据 evidenceId、unavoidable、incurredFen、avoidedFen、returnedFen、disputedFen。净额为已发生扣除已避免和已退回。供方原因 SUPPLIER 和未用于预约的实收 UNAPPLIED 不扣费。首次核定未交车才成对释放本预约，未应用的额外付款不能取消另一笔已确认预约。
- 复核 POST `/:paymentId/review`，提交 revision、idempotencyKey、sourceHash、decision（APPROVE 或 REVISE）、note。独立复核通过只建立本次增量退款义务，期限为确认后七个工作日。退回更正不恢复预约。争议可复核后追加退还，各行已核定应退不能减少。命令按版本、参与人、幂等键和内容核对。
- 财务 GET `/admin/payments/:id/reconciliations` 附 designationSettlement。该路径后加 `/designation/review` 可复核，加 `/designation/evidence/:fileId` 可核对凭据。迟到款先双人核对 REFUND_ONLY，再凭本笔义务、原收款和有效代退权限申请微信原路退款，到账后再按 REFUNDED 核对。退款申请沿用原独立审批与回执查验。已确认退还部分不重新形成应收。不得通过通用退款绕过本次费用核对，也不据此发放积分或分润。

## 2026-12-13 · 豪车 1.3.8 指定换车返程确认

- 延续 1.3.7 接口。凡新预留的报价有返程安排，offer 带 `returnDocument: "B05"`，指定换用签前资料另含 `returnWindow: { code, startsAt, endsAt }`。该区间从指定归还时点开始，限于本次返程单车供给期，不超过当前用车段和合同。只向客户披露计划、地点和时间。预留的保障车源不代表已经配车或确认特定 VIN。
- 新 B05 文书类型 `BLIND_BOX_DESIGNATED_RETURN`，沿用指定换用签署资料 ID 和电子文书办理入口。B04 与之关联，同报价分别签署归档。签署方为原订阅出租方、承租方和平台。跨出租方换出原有 B03 和 B04 仍由四方签。返程如更换实际出租方，需在实际配车后另按实车履行披露与跨方签署。
- B05 引用原签套餐与合同、原配车单、原交接、付款前资料展示和查收时间。无法恢复、临时代步、租金核减、放假、实物接收与退款等后续事实另记。预付前核对模板、报价、查收、三方签署及归档原件，缺任何必需档案不生成应付账单。无额外服务费。
- `END_SEGMENT` 直接交还，不新增 B05。旧报价依据已冻结的原始资料核对，不补造新文书，不修改既往签署或付款。此版处理付款前承诺，不能作为交付或返程完成的证据。

## 2026-12-13 · 豪车 1.3.9 指定车实际交接

- 对已确认的随机抽卡指定换车订单，`GET /{admin|customer}/luxury/blind-box/orders/:orderId/designations/:id/transfers` 返回本次交接步骤、在办环节、报价时段及返程方式。客户限同一小程序和本人订单。运营端须同时具备豪车及交接读取权限，额外取得待办车辆、版本指纹及客户更正意见。原指定申请列表增加可选 `transferStage` 和 `handovers`。原配车占用记录以 `exchangeBooked` 标明已预约换车。
- 同路径仅后台允许 POST，需豪车和交接写权限。按 `ORIGINAL_RETURN`、`DESIGNATED_DELIVERY`、`DESIGNATED_RETURN` 顺序登记。字段为 `leg, version, actualAt, readingKm, agent, location, energy, inspection, accessories, opinion, fileIds, authorityChecked, idempotencyKey`。时间须包含时区，里程按公里整数，凭证须为办理人员上传的交接或证据原件。交付另需 `qualificationChecked`，更正另需 `previousRevision` 和对应客户异议。车辆、车牌、出租方、订单、合同、原预付款与文件档案由服务器核对，客户端不可改写。
- 两次收车分别写入不可混用的实物接收凭据，与原车、指定车各自里程和实际占用截止关联。交付时按指定时段逐项核对归档、车源、车况和保单，客户通过原交接凭据查看、确认或提出异议。后台沿用 `POST /admin/handovers/:id/complete` 办结，核实终态后才消耗换出车预留。原服务月与里程周期保持，未按指定车辆虚构一次抽卡。
- 指定车到期或提前收回据实记时。收回不表示已同意结清费用。段末直接归还的预约关闭，其他安排保留返程车源。已登记实车交接后不能再按交车前取消释放库存或发起退款。历史已签版本按原档案核验，返程配车、服务后的费用核算另行处理。

## 2026-12-13 · 豪车 1.3.10 指定换车返程

- `GET /admin/luxury/blind-box/orders/:orderId/designations/:id/transfers` 增加 `canPrepareReturn`。指定车实际交付、仍有后续用车段且尚未安排时可操作。新接口 `POST /admin/luxury/blind-box/orders/:orderId/designations/:id/return-allocation` 需要豪车和交接写权限、交易开关及原交易的签署归档。请求为交接版本摘要 `version` 和 `idempotencyKey`。同一操作人同一命令重试返回现有配车单的 `id,status,revision`，版本冲突须刷新。服务端在同一事务验证交接、保单、合作关系与车源并转移返程预留。无车或冲突时保留原预留。段末直接归还无需另开配车单。
- 客户本人的换车清单在原车交还后仍可查询本次订单。指定预约附 `recovery:{id,status}`。实车返程完成为 `RESTORED`，直接收车为 `RETURNED`。交接进度可返回 `recovery:{id,status,startsAt,endsAt}`。客户配车列表增加 `kind=RETURN` 与本次 `designationId,location`。新配车单仅关联原合同的套餐、用车段及前序实车记录，沿用现有候选、抽取、披露、确认及签署接口。
- 返程候选 `mechanism` 为 `ORIGINAL_MODEL` 或 `PACKAGE_REDRAW`。优先按原车型组匹配套餐内有档期的年款，无原车型时在原套餐内等概率免费抽取。当次指定 VIN 不参与匹配。首次免费，积分重抽 `POINTS_REDRAW` 继续排除本次已抽中的整个车型组。返程指纹同时绑定实际候选与合作授权，资料有变更先重新读取，返回内容不包含候选 VIN。
- 返程 B02 记录原预约和交付关联，跨出租方仍须 B03。实际交车核对 B08 两次归还、指定车交付及本次真实凭据，完成后关闭预约、释放相关预留并接续原服务月及里程。单车 720 小时按实际交付重新计算。原合同和其他类型配车的冻结内容不变。

## 2026-12-13 · 豪车 1.3.11 指定换车交还结算

- `GET /{customer|admin}/luxury/blind-box/orders/:orderId/designations/:id/settlements` 的每笔实收增加 `transferStarted`。原车交还后关闭取消入口，交接中仍可看预付明细。指定车实际交还且完成 B08 凭据校验，返回 `performance`，含 `deliveryId,returnId,deliveredAt,returnedAt,handoverHash,early,reservedDays,days,rentFen,serviceFen,transportCapFen`。金额为整数分，起止为 UTC 瞬时，界面按北京时间展示。客户只可访问本人原小程序的记录。
- 原 `POST /admin/luxury/blind-box/orders/:orderId/designations/:id/settlements/:paymentId/assessment` 同时接受独立的交还核定格式。传 `revision,idempotencyKey,reason,shareEvidence:true,handoverHash,cause,performedTransportFen`。正数运输费必须带独立的 `transportEvidenceId`，上限为签署报价。自愿提前归还选 `CUSTOMER_EARLY`，租金按实际占用向上取整至天，最少 3 天，最多原预付天数，保留一次服务费。按期及之后选 `ORDINARY`，仅结预付部分。供方原因或依法调整选 `SUPPLIER_ADJUSTMENT` 或 `LEGAL_ADJUSTMENT`，额外必传 `adjustedRentFen,adjustedServiceFen,adjustmentEvidenceId`。不得传原取消格式、替换实际时刻或自行输入计费天数。交接凭据、指派、签署档案、付款与报价不符时暂停核定。
- 核定结果的 `assessment.usage` 记录实交实还、分项核定及补充依据。减免时 `days=null`。此分支的 `basisId` 指向归还交接，通过已有交接详情访问。单独凭证仍走结算凭证接口。原复核、意见、付款和原路退款操作不变，交还退款义务标记 `R4_DESIGNATION_AFTER_DELIVERY`，仅按新增应退金额记一笔。结算确认后 7 个工作日为限。对已归还订单重验交接凭据，保留交车前取消、异常收款各自口径，不改变返程办理，不把超时责任计入本次预付费用。

## 2026-12-13 · 豪车 1.3.12 指定换车积分

- 无新增公开写接口或数据库迁移。随机抽卡 R4 订单的指定车通过原 `POST /admin/handovers/:id/complete` 完成真实交付后，积分开关开启时核对 B01、B04、B08、原收款、微信付款人、交车和车辆指派。先付预约、未交车取消、未用于预约的收款均不据此发放积分。未开启时不追溯历史订单。
- `GET /customer/luxury/points` 沿用现有登录账户、分页与修订号。实收分行使用 `BLIND_BOX_DESIGNATION`、`SWAP_SERVICE` 和 `TRANSPORT`。前两项计入合格消费，代收运输计 0。实际退款按已复核的交还结算差额冲回，按原账单费用行和渠道退款记录去重。已入账部分即使在后续关闭新增积分时也继续核对实际退款。仅有意见、复核、待审批或处理中不扣减。
- 原路退款和交车不因积分投影失败被撤销。对凭据异常、混合部分退款缺少分项依据等情况，在 `LUXURY_POINTS_SOURCE_REVIEW` 留下复核记录。标准后台按本次核定差额整笔退，每次追加只计新增义务。无依据不推测各行冲减金额。

## 2026-12-13 · 豪车 1.3.13 指定车辆迟还

- 仅限 R4 随机抽卡的付费指定换车。普通迟还依据原签约及 B08 双向实物交接核对。单独计算、单独收款，预付报价及原路退款金额不变，未到约定时间或已真实交还不按继续占用计费。
- 新签文件可选附 `lateAuthority`，包括 `creditor`、`limitFen`、`endsAt`，限明确委托的收款主体、金额和期限。默认无委托，不用原指定费收款权限代替。旧版签署不补写。无有效委托可留核定结果，平台不据此建应收。
- `GET /admin/luxury/blind-box/orders/:orderId/designations/:id/settlements` 与对应客户查询的 `late` 显示待核实或核定结果。客户仅查看本人业务的可公开摘要。证据和内部说明保持后台可见。
- 后台于同一路径追加 `/:paymentId/late-preview`、`/:paymentId/late-confirm`，均用 POST，校验业务权限、可归责区间与证据、供方原因和已处理时段。确认必须携带预览的 `sourceHash` 和 `confirmed: true`，重新验证收款授权及金额并按原业务凭据防重。不计算超出用车段的另行用车价格，不自动认定严重违约。

## 主驾与抽卡商品展示设置（1.4.44）

- `GET /admin/luxury/catalog-settings?line=MAINCAR` 或 `line=DRAW` 需要当前后台会话及 `luxury.read`。返回 `{items}`，每项含 `line`、`subjectId`、`versionId`、`revision`、`visible`、`recommended`、`sortOrder`。主驾以定价产品 ID 标识，抽卡以套餐键标识。只列已有发布版本的产品，`versionId` 为该产品当前发布的商品或套餐版本。未经手工设置的商品沿用原展示逻辑，修订号为零，无推荐，排序值为零。读取不创建记录。
- `POST /admin/luxury/catalog-settings` 需要 `luxury.write` 与 `goods.write`、有效会话及防伪令牌。请求使用上述完整字段并附 `idempotencyKey`。两个开关均为布尔值，排序值为 0 到 9999 的整数。响应为保存后的记录。服务端复核当前发布版本、修订号、操作者权限，事务内写入展示设置、审计记录和幂等结果。发布来源变化返回 `CATALOG_SOURCE_CHANGED`，设置已变返回 `REVISION_CONFLICT`，同键异参返回 `IDEMPOTENCY_CONFLICT`，均为 409。
- 主驾后台列表与详情对已发布记录增加 `catalogState`，取值为 `VISIBLE`、`HIDDEN`、`HISTORY`。小程序目录不返回后台设置。先选择每组的最新发布版，按产品去重，再按展示设置筛选排序。推荐在前，组内按排序值升序，同值保留原顺序。主驾目录按筛选后的有效记录分页。商品下架后公开主驾详情返回 404，发起新申请时按原不可用错误返回 409。已受理申请仍可原键重放。
- 上下架和推荐排序跨后续发布版本保留。不改定价版本开关、车辆供应资格、场景权益、已签快照及平台交易开关。

## 主驾定价、商品发布与履约车辆（1.4.45 至 1.4.51）

定价、客户商品和履约车辆分别按版本、商品和实车标识核对。新增或发布定价时保留各历史定价版本的启停状态。仅运营人员依权限明确办理停用或恢复。新申请通过当前展示商品引用的定价核验。停售、暂停定价或档期不足不会自动选择更早的定价。已签订阅按冻结来源履行。

- `GET /admin/luxury/maincar-releases/:productVersionId` 核对草稿和车源，支持可选 `stockMode=SELECTED|MODEL`。缺省沿用原配置，未指定的老商品保留原关联清单。`POST` 同一路径提交 `revision`、`idempotencyKey`、`planHash` 和核对时的车源模式。服务端重新核对并在同一事务内发布定价、履约引用和商品。需豪车、产品、商品三项对应权限，按车型匹配还需车辆读取权限。不会打开已关闭的展示、共享或交易开关。
- `GET /admin/luxury/scene-stock` 按 `modelIds`（逗号分隔的 1 至 10 个不重复车型档案标识）、`startDate=YYYY-MM-DD`、`days=3..14` 核对换用档期。限有豪车、产品、商品和车辆读取权限的管理员及运营。返回 `startDate`、`days` 和按请求顺序排列的 `items`，每项给出 `modelId`、`label`、`registered`、`available` 和 `dailyRates`。登记实车数不含验收资产。可用数按上海零点起、同一实车能连续覆盖全程去重。日价为该车型当前场景商品的标准单日租金试算（整数分、去重升序，未核定为空数组），实际补差按签约规则核算。无车不缩减已签范围。查询不锁车、不生成履约关联，也不代表客户已满足预约提前量。
- 对选择 `stockMode=MODEL` 的换用商品，动态车型匹配覆盖场景查询、预约、报价和年度档期。校验商品引用的原定价启用状态和快照，沿用实车停供和人工排除，按授权、保单及可披露材料的实际交集核定可用时间。报价仍在锁车事务内复核，其他商品继续按原方式核验。
- `GET /admin/luxury/maincar-stock/:productVersionId` 必填 `startDate=YYYY-MM-DD`，可选 `offerVersionId`、`page`、`pageSize`（最大 20）。按上海时区起始日核对首个 30 天窗口，返回车辆、关联情况、缺项及原因。读取时不创建方案、不锁车。
- `GET /admin/luxury/inventory?year=YYYY` 保持年度查询。指定时段跨年时，可另传 `throughDate`，仅接受下一年 1 月 1 至 29 日的 `YYYY-MM-DD`，服务端同一事务读至当日结束（上海时间），响应原样带回该字段。未扩展时省略。客户端校验覆盖截止日后展示，所选时段最多 30 天，全年预约计数仍限起始年度。此参数不适用于车辆档案的年度查询，不触发锁车或更改资格。
- `GET /admin/vehicles/:id/schedule?year=YYYY` 返回单车年度档期、车辆修订号、当前占用和按权限可见的业务归属。`membership.main` 指发布时显式关联，`membership.mainPlan` 指车辆已有已发布的主驾履约方案，`membership.modelScope` 指位于按车型匹配的主驾商品范围内。即使处于人工排除、锁车或占用状态，也应保留范围信息。可供车数量须按业务与档期另查。无权读取归属时 `membership` 与 `shared` 均为 `null`。年度库存入口保留 `GET /admin/luxury/inventory`。
- `GET /admin/luxury/inventory/vehicles/:id/supply` 读取豪车供车排除状态。`POST` 同一路径提交 `revision`、`vehicleRevision`、`excluded`、`reason` 和 `idempotencyKey`。排除及恢复仅影响新的豪车履约资格。恢复时仍须核对车辆状态、共享授权、产品范围和档期。
- `GET /admin/luxury/maincar-requests/:id/eligible-stock` 供有权限的管理员或运营在审核中读取按车型匹配的首车候选。返回申请标识、修订号、商品版本、意向日期及 `items`。每项含实车标识、名称、车牌、年款、车辆修订号、是否需绑定方案和 `stockHash`。须有车辆、商品和豪车读取权限。候选仅供后台核对，不进入小程序公开目录。
- `POST /admin/luxury/maincar-requests/:id/confirm-first-vehicle` 共用字段为 `revision`、`idempotencyKey`、`vehicleId`、`vehicleRevision`。手选模式仍须提供 `subscriptionPlanId`，按车型模式须改传本次 `stockHash`。二者互斥。后者在豪车、商品写入和车辆读取权限下复核申请、定价、授权、实车及档期，必要时在事务内创建履约关联并锁车。版本或车源变化返回冲突，应重新核对。任何一步失败均回退。申请时冻结的价格、保证金、商品范围和历史签约数据保持不变。

## 豪车商品图册与申请文书（1.3.15）

- `GET /admin/luxury/blind-box/packages/:key/album` 按 `PERFORMANCE` 或 `BUSINESS` 定位抽卡套餐图册，返回 `packageKey` 和与下述车型图册相同的版本字段。每个套餐独立维护，各版本共用一份图册，与车型、入池年款、价格和合同版本分开。另校验商品读取权限，修改需商品写权限。沿用下述图片上传、预览、草稿、发布和撤回子路径。套餐图册使用本范围上传的图片，不借用车型内置图。图册操作不改变套餐发布、上架、申请和交易状态。
- `GET /public/luxury/blind-box/packages` 仅对通过展示、版本及文书校验的套餐附带可选的 `album`。公开图片逐次核对已发布且可见的栏目和对应套餐。下架、撤回或隐藏后原图片地址不再提供该图，管理端按原权限保留。
- 两类图册的 `content.layout` 可按顺序传入 `opening, detail, features, walk, away` 的不重复子集。缺省沿用全部栏目，空数组仅保留封面。未选栏目只在管理端保留原文及图片，客户端不接收隐藏内容。封面始终可见，公开版仅要求可见栏目完整。
- `GET /admin/luxury/product-versions/:versionId/album` 按主驾定价版本定位车型，要求有效后台会话、豪车及产品的读取权限。返回 `scopeKey, models, revision, preset, draft, published, publishedRevision, publishedAt`。同一定义集合与年款共用一份图册。品牌、车型或年款的实质变更使用新范围。仅对同标识、品牌和年款的法拉利 Portorfino / Portofino 作同名纠错。车辆档案显示当前定义，旧订单与合同的名称和快照摘要保留。
- 在上述路径后追加 `/images` 并 POST multipart，包含 `scopeKey` 和单个 `file`。仅接受核验通过的 JPEG 或 PNG，每张最多 5 MiB，同范围按内容摘要复用，返回 `id, name`。管理端凭相同读取权限 GET `/images/:imageId` 预览。
- 在图册路径后追加 `/draft`、`/publish` 或 `/withdraw` 并 POST，传入 `scopeKey, expectedRevision, idempotencyKey`。所有图册写入另需豪车写权限。仅保存时接收 `content`，包含封面短句、三项亮点、两组正文、本地与下一站短文、`photos.cover/detail/away` 三图的 `fileId` 及来源 `AI/PHOTO/ILLUSTRATION`。内置图标记为 `PRESET` 且来源为 AI。发布须完整、有效，上传图不能重复或跨范围使用。返回 `scopeKey, revision`，版本冲突返回 409。撤回保留草稿。
- `GET /public/luxury/maincar-offers` 和对应单项响应可含独立的 `album`，只下发线上版。内置图在小程序包内，上传图为 `GET /public/luxury/album-images/:imageId`，只有当前已发布商品引用的已发布图片可读取。图册不改变定价、库存、车况或签约快照。
- `POST /admin/luxury/application-notices/drafts` 仅接收 `idempotencyKey`，要求豪车读取及法务文书写权限。分别登记或复用 `luxury-application` 与 `luxury-credit-verification`，返回 `items`。该命令不会发布，逐份使用现有文书启用流程核对正文摘要和活动版本。
- `GET /public/legal/:type` 按上述类型读取已确认的有效版本。新豪车申请只接受专用申请须知，信用核验须另行授权。后台核验对豪车返回 `depositPolicy=CONTRACT_FIXED, depositMultiplier=null`。申请提交、授权和审核均校验原有归属及版本。历史申请按保存的文书引用核对，不更改已签约内容。普通电车继续使用原文书及押金规则。

## 1.5.1 主驾直接下单与首期交接

仅适用于豪车主驾直订单。所有路径均相对 /api，金额为整数分，业务日按上海时区解释。既有申请、签约快照、电车及抽卡保留原接口。公开主驾目录的旧版申请标识不能用于判断直订是否开放，直订须检查 checkoutMode、checkoutReadiness 和所选日期的实车复核结果。

### 客户接口

路径前缀为 /customer/luxury/maincar-orders。使用豪车小程序身份及当前客户会话，服务端从会话取归属。写操作须有 idempotencyKey。除首期支付外，写操作带当前 revision，创建为 0。重复提交同一请求返回原结果，版本冲突时重新读取并核对，不能换键盲重试。

- GET /vehicles 传 offerVersionId、offerSnapshotHash、requestedStartDate 和 subscriptionMonths（3、6、12）。查询实际年款、内外色、实拍、里程及交付条件，仅列完整首月可用且授权、保险、车况等合格的候选。一次查询不形成占用。首次启用可选有合格档期的当日或之后日期，恢复与换用沿用各自提前量。
- POST 根路径携带同一组选择、vehicleId、selectionHash、consents 中唯一的当前主驾须知、ownerSharing 的 accepted、lessorHash、noticeHash 和独立的 credit 选择（documentId、version、decision）。服务端重算档位、车源和文书，事务内创建业务订单、冻结费用与首月占用。费用含月费、履约保证金与合计。返回的 MC 业务订单号贯穿后续流程。
- GET 根路径与 GET /:id 分别返回本人订单列表和详情。POST /:id/cancel 取消，POST /:id/resubmit 带 note 在原单补件，POST /:id/credit 带 credit 单独记录 ACCEPT、DECLINE 或 WITHDRAW。退补不会增加预留时长。拒绝、取消和超时按状态释放，已签、已付及外部签署结果未决的占用不得直接删除。
- POST /:id/initial-payment 传 idempotencyKey 和 totalFen。须核验合同归档、两项首期账单及金额后拉起一次微信支付。验签和到账核对后按账单分别记账，关联同一笔渠道交易。金额异常进入核对，重复通知不重复入账。退款以原渠道交易和各自可退余额校验。

### 运营接口及状态

路径前缀为 /admin/luxury/maincar-orders。沿用后台会话、当前岗位及写入保护，按动作复核权限并记录审计。

- GET 根路径与 GET /:id 分别读取订单列表和审核详情。POST /:id/review 带 revision、idempotencyKey。NEEDS_INFO 和 REJECTED 必填 reason。APPROVED 需提供实名、驾驶和保险核对结果、经单独授权的信用档位、profileHash、qualificationRevision、必要的资格材料、客户地址、交接安排和披露。重新核对客户、授权、档期、商品、交易开关与合同条件，信用核验不改变保证金。
- GET /settings 读取当前预留配置与文书匹配结果。管理员 POST /settings 传 revision、idempotencyKey、reviewHours、signingHours、noticeId、noticeHash。两个时长分别为 1 至 720 的整数小时，初始均为 24。下单时快照化。只有已发布且确认的当前文书可以绑定，旧版不预留须知不可复用。保存配置并不启用交易。
- 审核通过后同号创建履约记录并排队发起签约，自动重试可恢复的错误。签约预留过期要先核实签署状态。合同齐签核验归档后自动生成首月费与保证金应收，两项核清且满足交付条件后自动建待指派任务。
- POST /admin/handover-tasks/:id/assign 使用任务版本作为 revision，传 assigneeId、note 和 idempotencyKey。受派人员在 Handover Field 采集现场证据。客户确认交接后 POST /admin/handovers/:id/complete 使用交接记录 revision 与 idempotencyKey。起租、时长、里程及权益以已确认的实际交接时点为准，保留后台确认时间以供审计。

## 1.6.0 抽卡月付与客户结清

仅按签约时冻结的 `BLIND_BOX_FLEX_30D_V1` 快照启用 R5 规则。历史 R4、主驾直订和普通电车订阅继续使用各自的规则和入口。请求路径相对 /api。金额使用整数分，时长核算以实际交付和实际收车为节点。

- 客户端从 `GET /public/luxury/blind-box/packages` 读取可见套餐，须知为 `GET /public/legal/luxury-draw-application`。未发布套餐不作为库存或下单来源。管理端的价格预览按合同月费计算 3、6、12 个月三个档位，不将总月数乘入首期应收。
- 客户查询 `GET /customer/luxury/blind-box/orders/:id/segments` 核对实际使用、暂停和余量。相同订单下 `flex-pause`、`flex-resume`、`advance`、`flex-stay` 分别提供对应读写，续付前复核原付费月和状态。普通轮换不重复收取订阅月费，不重置已用里程。恢复时保留同一订阅月余额。
- `GET /customer/luxury/blind-box/rotation-notices` 与 `GET /admin/luxury/blind-box/rotation-tasks` 区分客户本人及运营权限。通知、选择、实际交还和分配分别记录。指定换车按签约来源及实际交接结算。仅以相同单据、科目、期间及幂等来源恢复重试，冲突不能吞掉无关的唯一性错误。
- 同一实车共用车辆占用约束。迁移保留直订已存在的占用来源，指定换车和直订来源互斥。旧快照与已签文书不回写。末月已核实退租须核对期次、金额、结清凭证与原付款归属，保证金使用独立退款凭证。
- 验收顺序见[抽卡订阅 1.6.0 验收清单](operations/luxury-1.6.0-draw.md)。

## 1.7.0 合作商月结与两线核对

沿用 `/api/admin/partner-settlements` 和已签约定。月结读取按后台当前岗位及明确的合作业务能力授权。新入口为 `#partner-settlements`。选择合作商后使用 `ownerId`，明细附加 `record`，返回保留选择。缺少合作商、重复参数、记录与合作商不一致时须重新选择。原收款账户深链继续走单独的账户权限。

- `GET /partners` 提供获授权的合作商简表。对账入口需要 `partner.settlements.read`。账号、收付款凭据和复核操作继续单独授权。列表 `GET /?ownerId=…` 只返回摘要，`GET /:id` 由服务端按权限脱敏。
- `POST /owners/:ownerId/fixed-rent`、`/base-rent`、`/scene-rent` 和 `/additional-rent` 分别从已核对的保底、月费、场景和附加收入来源制单，后三者同样位于该合作商路径下。沿用原协议及履约期间的来源校验、幂等键和版本校验。确认、复核、付款及后续调整分开记录。
- 主驾提前解除后，若应退的未用月费已逐分核实，且实际净额与按各履约段及未用时长分摊的已用金额因取整出现差异，则按实际净额在有效交付段间用最大余数法分配。按原约定分成，逐段保留车辆、协议及时间依据。未用时长不参与已用租金分配。缺少收退款、协议或交接证据时保持拦截。到期失效、抽卡和旧合同分别按原适用规则核对。
- 后续差异保留原单与原账期，另建调整或追回记录。审核通过和付款核实是不同事实。禁止用制单或界面跳转代替资金到账。

## 1.7.1 主驾直订文书与交接凭据

以下路径沿用现有 API 前缀、身份、业务归属、权限及审计规则。金额统一为分，时间按原接口返回，期望起租日使用上海自然日。

| 方法与路径 | 请求和结果 |
| --- | --- |
| `POST /admin/luxury/maincar/r8/document-drafts` | 仅传 `idempotencyKey`。按 M01 至 M06 核对标题和完整正文，复用匹配的启用版或草稿，缺项新建草稿。返回 `items`。不启用。 |
| `POST /admin/luxury/application-notices/maincar-order-draft` | 仅传 `idempotencyKey`。只登记 `luxury-application` 的直订须知。原信用核验说明、抽卡与电车须知不变。 |
| `GET /admin/luxury/maincar/r8/documents` | 返回 `edition`、`items[{type,activeId,draftId}]`、`contractsReady`、`noticeReady`、`noticeBound`。编号为空表示没有匹配项。核对权限和正式启用证据，不返回正文。 |
| `GET /admin/luxury/maincar-readiness` | `documentDraftGroups.maincarR8` 和 `orderNotice` 表示支持相应入口。是否已匹配须读取文书核对结果。 |
| `GET /public/legal/:type` | 直订须知和独立信用核验说明增加 `contentHash`，取系统 `hash(content)`。客户视图与下单核对相同版本。管理端启用的 `expectedContentHash` 仍按类型、版本、标题、正文共同计算，两者用途不同。 |
| `GET /admin/luxury/maincar-releases/:id` | 能匹配整套文书时返回 `documentRelease`。预览的 `planHash` 核对整套版本。确认发布前若文书已切换，返回 409 和 `REVISION_CONFLICT`，需重新核对。 |
| `GET /customer/luxury/maincar-orders/vehicles` | 增加 `minimumFeeFen`、`firstMonthKm`、`excessKmFen`。各车 `insurance` 包含 `startDay`、`throughDay` 和 `lines[{insurer,kinds}]`。保单版本纳入选车校验，客户视图不包含保单号、文件或内部版本标识。 |

主驾直订订单预留沿用 `POST /admin/luxury/maincar-orders/settings`。核对管理员权限、修订号、幂等键及当前正式须知的 ID 和正文摘要。下单仍需独立信用选择、出租方告知及对应版本同意。旧申请路由不能用于绕过直订校验。历史签署文件、老订单按原有快照读取。

## 1.7.2 主驾商品换版与直订核对

### 仅变更商品文书

在 `GET /admin/luxury/maincar-releases/:priceVersionId` 增加可选查询项 `r8FromOfferVersionId`。同路径 POST 的正文支持同名参数。该值指定要沿用的已发布商品版本。省略时仍按原定价草稿和商品发布流程处理。

- 换版前核对当前商品、同产品最新且已启用的完整三档定价、原定价快照、原供车方式和完整的有效 R8 套件。已有更新草稿、价格变动、手工停用、目标已是 R8 或试图切换履约方式时拒绝。沿用原登记实车和换用范围。原履约关联只能为 `KEEP`，停供、隐藏、缺失或待上架时阻止发布。
- 预览增加 `r8FromOfferVersionId` 并返回本次 `documentRelease`。确认时携带原商品版本、`revision`、`stockMode`、`planHash` 与幂等键。按原产品、商品及豪车权限在事务内重算，失败整体回退。成功回执包含新商品 ID、版本、文书版次、原商品版本和发布计划摘要。历史定价、原商品快照、原上下架与交易开关均保留。
- 运营端已发布商品返回 `documentRelease`，旧版未指定整套文书时该字段为 null。可见的三档商品列表与详情向运营端返回同客户端的 `checkoutMode` 和 `checkoutReadiness`。只看 `canApply` 无法确认能否直订。

### 只读下单核对

`GET /admin/luxury/maincar-orders/vehicle-check` 使用主驾订单同一后台会话和读取权限。参数与客户选车一致，包含 `offerVersionId`、`offerSnapshotHash`、`subscriptionMonths`（3、6、12）和 `requestedStartDate`（上海日期）。不接受替客户选择车辆、传入价格或忽略资格的参数。

- 返回原四项参数、以整数分计的 `fees.monthlyFen`、`fees.depositFen`、`fees.totalFen`、`availableCount`、`noticeVersion`、`noticeReady`、`noticeBound`、`creditReady`、`sourceReady`、`contractReady`、`canSubmit` 与 `blockers`。合同版次与来源是否有效分开判断。
- 与客户选车共用日期、实际车况、连续首月档期、出租方授权、保险和文书检查。只返回汇总，禁用缓存。没有客户身份、选车令牌、VIN、车牌、保单、出租方信息或签约材料。读取不创建订单、预留、账单或授权。实际提交时仍需校验客户身份、同意记录和实车条件。签约开关另行核验。

## 1.7.3 主驾首月保险与履约核验

### 范围与时间

- 适用于主驾按月预付的首次用车。未实交撤销后重约，仍按首次用车核验。首月核验从起点起连续 720 小时，使用左闭右开区间。保单起保时刻计入，止保时刻不计入。承保起止、版本生效、批改、撤销与续保都可能形成分界点。不能将非连续区间的时长相加。
- 同一请求使用同一服务端基准时刻。上海当日从核验时刻开始，忽略核验前已经过去的时段。未来只有起租日时按北京时间零点预检。实车首月预检可指定未来约定交付时刻。实际交付根据交接记录的 `actualAt` 重新检查，不采用运营确认的时间。查询不改变预约与合同。暂停后恢复、后续换用和其他产品沿用各自的规则。
- 起止时刻以带时区的 ISO 字符串返回，界面按北京时间显示到秒。现有按天的 `startDay` 和 `throughDay` 保留用于计费日的兼容展示，不能代替实际时刻。摘要绑定日期、服务时长、车源和保单版本等事实。仅时钟推进不造成报价或发布预览冲突，确认仍需再次核验可用性和当前版本。

### 后台只读接口

- `GET /admin/luxury/inventory/vehicles/:id/first-month?startDate=YYYY-MM-DD` 仅允许有豪车、车辆、商品和产品四项读取权限的管理员或运营人员。拒绝过去日期、虚拟验收车辆和额外参数。只有未来日期接受可选 `deliveryTime=HH:mm:ss`，按上海本地时间解释。返回 `vehicleId, startDate, checkedAt, startsAt, endsAt, occupancy, currentValid, currentTypes, blockers`。只核实该车，商品是否允许该车、定价和签约条件由商品与订单接口另行核验。
- `GET /admin/luxury/maincar-stock/:id`、主驾商品发布检查、发布预览和商品列表区分实车占用、当前保障、首月连续性及授权。实车级结果的 `occupancy` 可为 `FREE`、`OCCUPIED`、`MAINTENANCE`。多种原因并存时逐条读取 `blockers`。当前有效的险种在实车核验中使用 `currentTypes` 表示。两险当前有效时，仍可能缺少单车披露附件，或未来保障不足 720 小时。
- `GET /admin/luxury/maincar-orders/vehicle-check` 沿用原商品版本、摘要、周期和日期。增加 `coverageWindow.{startsAt, endsAt}`、`stockReview`、`gateIssues`、`transactionsEnabled`。库存汇总 `stockReview` 包含 `checked, free, occupied, maintenance, currentValid, issues`。其中 `currentValid` 是车辆数，单车上的同名字段为布尔值。各项门槛和签约开关独立于是否可提交，不得用签约状态推断占用或库存。
- 单项原因包含 `code, message` 和适用时的 `target`。保险原因使用 `INSURANCE_<险种>_<原因>`，包含 `insuranceType, reason, from, until`。险种为 `COMPULSORY_TRAFFIC` 或 `COMMERCIAL`。原因 `GAP` 表示缺保障，`ORIGINAL` 表示原件不存在或完整性未通过，`DISCLOSURE` 表示缺可单独向该车客户披露的附件，`UNVERIFIED` 表示登记或复核证据不足。接口错误、未知或不完整响应标记为未核实，不能解释为车辆已被占用。

### 客户端与兼容

- `GET /customer/luxury/maincar-orders/vehicles` 返回 `coverageWindow` 与 `transactionsEnabled`，仅展示可公开的提示和对应车辆授权范围内的披露内容。客户提示按允许列表生成，不将后台保单标识、原件路径、缺口明细、内部错误或他人信息转发至客户端。旧的首用按日查询保留布尔值接口。
- 查询不产生锁车、签署、付款或任何新订单。车辆、保单、证据、商品来源或占用发生改变时，提交与审批仍须依现有授权、幂等和并发规则处理。已签文书及历史订单不重写。

## 1.7.5 主驾直订首期账单与交付进度

`GET /customer/luxury/maincar-orders`、`GET /admin/luxury/maincar-orders` 及各自的 `/:id` 详情共用直订进度。仍按当前小程序客户归属或后台订单权限读取。下述显示状态只适用于已审核的主驾直订单处于 `AWAITING_PAYMENT` 时，不更改订单、合同、签署、账单或资金记录。

- 正常首期按冻结的签约方案核对首月订阅费和履约保证金。首月序号为 1，保证金序号为 0。保证金为零时不生成保证金账单。金额均为整数分。`fees` 保留原锁定金额。展示账单只含 `type`、`amount`、`status`。
- 全部应收匹配、仍待全额支付且交易开放时返回 `PENDING_PAYMENT`。客户端仅在此状态且没有 `issue` 时提供首期合计支付入口。已存在的同一笔有效待付请求继续沿用原支付接口。发起支付仍须独立核验微信身份、当前账单、签署归档及支付条件。
- 缺项、金额或归属不符、部分收款、退款中、原支付凭据不一致、款项待核对、单独关闭交易时，返回 `EXCEPTION` 与对应的 `label`、`next`、`issue`。不将已收部分金额提示为整笔已核清，不提示重新支付全额。
- 首期实际核清而交接任务尚未就绪时，使用 `EXCEPTION` 展示交付复核进度。客户看到无需再次支付的提示。有订单权限的运营人员打开详情时，可查看当前交付核验原因。保障缺口使用北京时间，精确到秒，截止时刻不含。未能核实时明确提示未核实。客户响应不提供内部保单、回执或渠道标识。
- 查询不触发收款、退款、创建交接任务或起租。交付条件恢复后，由原交付任务重试流程继续处理。已签合同、旧申请、电车及抽卡的付款路径保持原样。

## 1.7.6 主驾直订超时预留核对

主驾订单列表和详情继续返回原有进度结构。查询列表时只核对当前客户和小程序身份或后台权限允许的本次查询页。查看详情、列表发现审核或补件的预留已到期，服务端在锁内复核预留来源、截止时间、实车占用及订单状态。

- 事实相符才按原规则释放并记录过期。若预留缺失、截止时间不符、实车占用已变等，返回 `phase=EXCEPTION` 和 `label=预留待核对`。后台 `issue` 指出具体原因，客户侧只提示等待核对原单。该展示状态不覆盖业务记录，不推断车辆可用，也不返回审核操作。
- 单笔处理仍然严格校验。冲突返回 409 和 `MAINCAR_HOLD_MISMATCH`。写入、审计任一步失败均由事务回滚。新单仍复核同一客户和车辆的未结占用，不允许用另一订单替换。
- 调度时按订单隔离审核过期、交付安排、签约过期和发起签约任务。单项异常保留原有重试或人工核验条件，继续本批其他项目，最后汇总异常。整页失败时下一轮从后续记录继续。签约授权、任务租约、幂等和交易开关保持原逻辑。

## 1.7.7 主驾直订签约进度

主驾直订的客户和运营订单列表、详情沿用原订单号和读取权限。审核通过后，订单处于签约阶段时保留 `phase=PENDING_SIGNATURE`，通过 `label`、`next` 和可选的 `signingStep` 区分进度。后台按运营视角提示，客户只看到本人可办理的下一步。每次刷新以服务端核验结果为准，签约进度可独立于订单修订号变化。

| signingStep | 依据与展示 |
| --- | --- |
| PREPARING | 合同发起或上传尚未完成，原任务继续处理。 |
| CUSTOMER | 合同与订单、客户、实车和冻结方案一致，按签署顺序轮到客户首次签署。 |
| RESUME | 本人已有签署入口且原授权匹配。仅允许从原单继续，已签完可等待结果。 |
| CHECKING | 渠道结果未知、待查询或签署凭据尚待补验。 |
| OWNER / PLATFORM | 本人已签，依次等待出租方或平台。 |
| ARCHIVING | 所有签署方已完成，等待备案或归档核验。 |
| REVIEW | 对应 `phase=EXCEPTION`。原签约预留到期需核实，或签署资料、停止状态或合同与订单进度不一致。 |

仅 CUSTOMER 和 RESUME 返回 `signingReady=true`。客户在签约详情中按 `canCancel` 显示取消操作，列表和运营视图不授予此操作。签署开始、结果未知、涉及收款或撤回条件未满足时不引导取消。签约状态读取不签署、开账或推进合同。归档后按原有首期两项应收与核销状态显示下一步。实际签署、撤回、车辆释放和支付仍由原命令重新校验。响应不携带渠道签署流水、认证凭据、原文摘要或内部错误详情。

旧接口未提供 `signingStep` 时，保留兼容的准备提示及操作。小程序回到本单重新核对时及读取失败后禁止沿用旧的签署和取消权限，核对成功后再按原单最新进度办理。

## 1.7.8 主驾直订交接与起租核对

沿用 `GET /admin/luxury/maincar-orders/:id`、`GET /customer/luxury/maincar-orders/:id` 及各自列表。订单号、角色权限及状态枚举不变。以下字段为增量，时间值用 ISO 8601 表示，用户界面按北京时间显示至秒。

- `delivery` 仅返回本单对应的交接摘要。当前交接记录包括 `handoverId`、`revision`、`status`、`actualAt`、`readingKm`。确认后可见 `customerConfirmedAt`。运营办理时另有 `taskId`、`taskVersion` 及已指派人员的姓名。客户侧不返回任务、交接人员、异议原文和内部核查材料。
- 客户已提出异议时，`phase=HANDOVER`，展示“交接异议处理中”。现场修订并重新发布后，`phase=CONFIRM_HANDOVER`，客户需重新阅读当前版并作出确认。旧版确认不可用于新版。
- `delivery.canStart` 仅在运营订单详情通过起租前核查时为真。列表不执行完整交付复核，不能据此起租。详情若发现归属、任务、交接版本、客户确认凭据、合同、费用或交付保障等异常则显示 `EXCEPTION`，运营可见核对提示，客户只见必要进度。显式禁止时客户端不得回退为仅判断状态。服务端仍须逐笔鉴权并复核证据原件和实时条件。
- `POST /customer/handovers/:id/confirm`、`POST /customer/handovers/:id/object`、现场修订及 `POST /admin/handovers/:id/complete` 校验首次直订的现场任务、用车段、实车和交接单。交接单已与当前任务脱离时返回 409 `MAINCAR_HANDOVER_CHANGED`，客户确认时间早于实交或晚于当前时间时返回 409 `MAINCAR_CONFIRMATION_TIME`。失败不启动用车。完成命令只传交接单版本和幂等键，不接受改写交车时间，重试不重复开账或计时。
- 首次交付完成后，详情可回读该次已核实的 `delivery.status=COMPLETED` 记录。`activeSince` 为首次实际交付时刻，`delivery.customerConfirmedAt` 为该版客户确认，顶层 `confirmedAt` 为首次运营确认时刻。三者含义独立，计时从实际交付开始。
- 暂停后再次预约时，待核对的恢复费用引导至当次账单，沿用 `PAUSED`，不再提供首期支付。已确认恢复预约且尚未指派时使用 `PENDING_ASSIGNMENT`。办理本次交接时使用当前任务，交接摘要的 `resumed=true` 区分再次交付，不复用首车回执。原首次起租时间不变。
- 现场任务交车草稿的 `actualAt` 仍传带时区的 ISO 8601 时间。录入值按北京时间解释，精确到秒，兼容原分钟值。主驾分段交车任务“填入当前北京时间”保留当时的秒数，原已发布回执不重写。

## 1.7.9 主驾直订暂停与同单恢复交付

客户与运营继续读取 `GET /customer/luxury/maincar-orders/:id` 和 `GET /admin/luxury/maincar-orders/:id`。两端共享订单号和原首笔费用。列表只给办理状态及下一步，详情按原订单已签方案、分段记录和账单计算，用户界面按北京时间显示。

- 详情的可选字段 `usage` 包含 `status`、`asOf`、`validUntil`、`remainingMs`、`prepaidRemainingMs`、`nextDueAt`。剩余总时长已经包含已付未用时长，单位均为整数毫秒。日期时间采用 ISO 8601，暂停中没有下一期付款时点时为 null。首期金额只作原订单回顾，恢复有余额时先接续，后续账单仍走本次履约账务。
- 预约收车或恢复时，`requestedReturnDate` 或 `requestedStartDate` 按业务日返回。已确认恢复车辆时，`usage.deliveryCar` 仅含品牌、车型和实车年款。运营详情可另见 `reservedPlate`。下单时的 `vehicle` 快照和首次真实起租时间 `activeSince` 均保留原值。授权、订单、快照或起租事实异常时不得用预计余量替代核验。
- 申请暂停和已批准待实际收车均维持 `ACTIVE`，实际收车并获批准后才暂停。恢复申请待确认、取消待核对均可从原单查看。本次已确认但未交车时，按本次交付条件及应收状态进入指派或核对，不重复使用首次任务、首次交接单或首期合计收款入口。
- 复用本单交付作业及指派、现场、客户确认、运营确认接口。每个确认的用车段使用独立的 `DELIVERY:SEGMENT:<segmentId>` 任务。恢复交付的 `delivery.resumed` 为真。任务须与当前订单、实车和用车段一致。重复命令不重复指派或起算。身份复核暂不可用时返回 `MAINCAR_IDENTITY_REFRESH_PENDING`，保留草稿，可在核实后重试。
- 确认取消预约时只撤销本次未派发且无交接与材料的系统待派任务。任务版本、指派或证据发生变化时返回 409 `MAINCAR_RESUME_TASK_ACTIVE`，保留原记录。恢复交车按本次实交时间接续，不能覆盖首次交付、已付月份、有效期或原单签约条款。

## 1.7.11 主驾直订结算核对与退款进度

沿用 `GET /customer/luxury/maincar-orders`、`GET /admin/luxury/maincar-orders` 及对应的 `/:id` 详情。沿用原订单、客户与小程序归属以及后台权限。以下均为可选的只读字段。读取这些字段不会执行结算、发起退款或改变单据状态。

- 已收车且有待处理的终止或到期结算单时，列表和详情同样显示 `SETTLING` 及下一步。可选的 `settlementStep` 分为 `CUSTOMER` 待核对明细、`PLATFORM` 等待平台办理、`DISPUTED` 异议待处理、`REVIEW` 依据需复核。待处理期间仍从本单原有履约与账务入口核对。既有客户确认、异议处理和财务执行流程不变。
- 结算执行后，已实交起租的详情可返回 `refundProgress`。其中 `orderId` 须与本单一致，`kind` 沿用结算原因。金额均为整数分。订阅费 `rent` 和保证金 `deposit` 各含应退 `dueFen` 与核实已退 `refundedFen`。保证金冲抵 `depositAppliedFen` 单列。待退合计 `remainingFen` 等于两项应退之和减去两项已退之和。原订单 `fees.totalFen` 始终是首期费用合计。
- `state` 为 `PENDING` 待核实、`PARTIAL` 部分已退、`REFUNDED` 均已退或 `NO_REFUND` 本次无退款。仅本次结算对应的有效原收款及核实成功、未重复的退款回执计入已退。全部退款核实后仍等独立的财务结清核对，订单状态以原单为准。
- 凭据冲突时只给 `{orderId, state: "REVIEW"}`，不返回金额。缺少该字段时不推算退款。列表不展示退款分项，接口不新增收款、退款渠道或内部凭据标识。历史签约及其他产品线保持原约定。

## 1.7.12 订单分线、主驾信用授权与保单交接

### 运营端列表与历史记录

- `GET /admin/applications` 与 `GET /admin/orders` 可传 `line=ev|maincar|draw|legacy|unclassified`，分别对应电车、主驾、抽卡、历史豪车、归属待核实。按各记录的 `businessKind` 在搜索、计数、分页前筛选。未传时兼容既有查询。车辆动力、名称、当前产品及客户端来源均不能推断存量归属。旧申请详情返回 `businessKind`。
- 电车申请默认 `line=ev&queue=open`，限未建单且为 `SUBMITTED/IN_REVIEW/NEEDS_INFO/AWAITING_CONFIRMATION` 的申请。抽卡申请用 `GET /admin/luxury/blind-box/requests?queue=open`，范围为 `SUBMITTED/IN_REVIEW/NEEDS_INFO/QUOTED`。两者查询全部时省略队列条件，查询特定状态时单传 `status`，不可与 `queue` 同传。
- 主驾直订 `GET /admin/luxury/maincar-orders` 支持 `queue=open|closed`，分别查询尚未建单的待审核及待补件、尚未建单的已结束申请。保留原有不传队列的查询和按单号查询。审核成功后以同一编号进入正式订单，正式订单以实际建单记录为准。旧版申请与报价仍按原流程查询，客户接口不新增运营队列参数。各入口沿用原角色和授权。

### 主驾直订

- 下单的人工信用核验选择独立提交。选中为 `ACCEPT`，未选中为 `DECLINE`，不改变锁定价格与保证金。独立授权页 `GET /customer/luxury/maincar-orders/credit-authorizations?page=1` 每页 15 条，仅返回本客户、本小程序的订单标识、车型和授权摘要。原 `POST /customer/luxury/maincar-orders/:id/credit` 接受对应原授权的 `WITHDRAW`，须匹配单号、客户、小程序、修订号、原文书和版本。到期或审核通过后仍可撤回，撤回不重开预留，不追溯修改签约、账务及历史核验。新增授权仍须在有效的待办期内按当前文书确认。
- 审核通过 `POST /admin/luxury/maincar-orders/:id/review` 须回传本次只读保单核对的 `insuranceHash`。由服务端生成合同中的真实保单引用及签前说明，复核实车、首月连续保障和单车披露附件。保单变化返回冲突并要求刷新。审核不接受运营人员代替客户确认收件。仅当服务端已限定单笔真实签约核验时另须 `confirmSigningReview=true`，匹配审核人、指定订单、锁定方案及原时限，仍须通过权限和签约条件。该能力默认关闭，不开放支付。
- 新版直订交付单在电子交接记录中冻结所交实车和实际交付时点对应的 `insurance`。客户通过 `GET /customer/luxury/maincar-orders/:orderId/handovers/:handoverId/insurance/:key?manifestHash=...` 逐份读取本单车辆电子件。校验归属、交接版本、保单版本、文件摘要，响应不缓存，不公开内部文件路径。
- `POST /customer/handovers/:id/confirm` 对含新保单清单的交付要求全部电子件读取记录、`insuranceHash` 和显式 `insuranceReceived=true`。异议不记录接收。客户确认和实际起租均复核版本。保单变化时由指派人员按任务通过 `POST /admin/field-tasks/:id/refresh-insurance` 重新核对出单，保留旧凭据，客户须重新查看并确认。交付事实和时间不变。旧签约快照、其他产品线及无此清单的既有交接沿用原流程。

## 1.7.12 三线统一订单列表

`GET /admin/orders/desk/records` 是订单管理中心的只读查询。订阅线以 `#orders?line=ev|maincar|draw` 打开各自的一张表。原申请、报价、直订、正式订单地址继续解析为对应记录。申请处于订单流程的早期阶段，是否已建正式订单只看 `orderId`。前文独立申请队列和正式订单接口保留给原调用方。

### 参数

- `line` 与 `lookup` 二选一。前者取 `ev`、`maincar`、`draw`、`legacy` 或 `unclassified`，后者为业务编号、关联申请号或正式订单号，精确查询只返回当前角色有权读取的记录。无法唯一识别时返回 409 和 `ORDER_REFERENCE_CONFLICT`。
- `stage` 默认 `all`。其余枚举为 `review` 待审核、`sign` 待签约、`pay` 待支付、`delivery` 待交付、`active` 履约中、`settle` 待结算、`closed` 已结束。`status` 保留可显示的具体进度。
- `keyword` 最多 100 字符，按字面搜索单号、客户、车型、套餐、车牌、车架号及获授权的手机号。`from`、`to` 是包含首尾日的上海日历日期，按可见业务的创建时间筛选。`months` 接受 1 至 120 的整数。`source` 接受 `application`、`direct`、`maincar`、`draw`、`legacy`、`order`。`sort` 默认 `newest`，可取 `oldest`，时间相同按业务编号稳定排序。`page` 从 1 起，最大 10000，`pageSize` 默认 20，最大 100。日期倒置、非法日期、越界及多余字段返回 400。

### 响应和约束

- 返回 `items`、`page`、`pageSize`、`total`、`counts`。先按客户、记录外键、产品类型及适用的来源应用核对归属，再按范围搜索。阶段计数共用同一份去重结果，`counts.all` 等于七阶段合计，`total` 为选中阶段的总数，最后分页。无法归属的记录单列。车型、车牌、价格和姓名都不能作为转单依据。
- 一行保留稳定的 `number`、`line`、`source`、`applicationId`、`orderId`、`createdAt`、`customer`、`phoneHint`、`vehicle`、`vehicleId`、`plate`、`packageName`、`months`、`monthlyFeeAmount`、`stage`、`status` 和 `directActivated`。月费为整数分。原始申请、合同、交接和账单数据仍走各自授权接口。变更订单依据已生效且通过来源核对的方案及交接记录读取。材料不足时相关字段留空。
- 只读订单的角色限其原先可读的正式订单，使用正式订单号，不回传或检索申请别名与手机号。有申请及客户读取权限时才可按手机号查询，结果只含脱敏尾号。无订单权限拒绝访问，详情中的各业务操作继续核验具体资源权限、版本和幂等。
- 直订只有在首款与保证金按已签金额核清后，交付条件复核才纳入待交付。待签、待支付、待核销和核对异常各自保留真实状态。查询不会产生合同、收付款或交接任务，不修改订单、预留、历史快照、营收及履约统计。

## 1.7.13 抽卡套餐草稿与目录核对

后台的 `GET /admin/luxury/blind-box/packages` 继续要求 `luxury.read`。返回值增加以下只读字段。

| 字段 | 说明 |
| --- | --- |
| `gates.catalog`、`gates.transactions` | 两个布尔值，分别反映抽卡目录和抽卡交易开关。商品展示仍须独立查询客户端实际目录与版本。 |
| `items[].draft.selection.selectedYears`、`totalYears` | 草稿中已选档案的车型年款行数和车池行数。新车池按已保存行统计，空数组保留零。旧模板计入模板外仅用于指定的档案，重合项只计一次。 |
| `items[].draft.selection.selectedDocuments`、`requiredDocuments` | 本版已选择及所需的签署文书数量。按文书用途统计，申请须知另行核对。无草稿时 `draft` 为 `null`。 |

`GET /admin/luxury/blind-box/launch-review` 的版本行增加 `editionRevision`。工作台只在套餐、版本号、草稿状态及修改序号一致时引用草稿数量。模板无版本信息。旧客户端可忽略新增字段，旧接口不返回时显示待核对。

核验结果沿用套餐详情的 `publishChecks`。文书已选数量、车型候选数、可抽车辆数互相独立。草稿改动后须保存再读取，原始发布校验和权限仍以服务端为准。客户目录的 `canApply` 表示入口是否开放，抽取时还要根据指定时间、实车和履约资格重新查验。未修改客户接口、过往合同或数据库结构。

## 1.7.14 场景换用提前还车核减

主驾场景换用提前还车的核减方案，创建、客户确认、财务复核和执行统一使用服务端记录的时间。客户确认和独立财务复核的先后顺序不限。执行时须已具备两项记录。确认和复核均不得早于方案创建，执行不得早于确认或复核。同一毫秒内依次完成的有效动作可正常办理。

在原有客户、角色、签署、证据、版本与幂等检查通过后，若核减时间顺序异常，返回 HTTP 409 和 `SCENE_EARLY_RETURN_TIME`。失败不改变核减状态，不产生退款义务或合作商应付。已有异常时间不予自动修正。原先已执行的请求仍按原幂等结果回放。接口路径、请求字段、计价依据、结算分成和历史快照保持不变。
