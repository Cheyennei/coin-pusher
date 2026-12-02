# AGENTS.md — 多 AI 协作上下文与项目总览

> 本文件供所有协作开发本项目的 AI（Antigravity、Claude Code、Codex、Cursor 等）共享阅读。
> 修改代码后请同步更新本文件中的「近期改动」与「部署/配置」章节，避免不同 AI 之间信息脱节或误回退已有成果。

---

## 1. 项目概况与仓库

- **项目名称**：《大魔术师 / Magic Circus》3D 街机推币机 + 多人 3D 星光游戏厅
- **本地路径**：`h:\Code\coin-pusher`
- **GitHub 公开仓库**：`https://github.com/Cheyennei/coin-pusher`（默认分支 `main`）
- **技术栈**：纯原生 ES Modules（零构建）+ `Three.js 0.180.0`（`vendor/three-0.180.0/`）+ `Planck.js 1.4.2`（`vendor/planck-1.4.2/`）+ Node.js 原生 WebSocket 云端权威服务（`server/cloud-arcade.mjs`，每台机一个 Worker 线程）

---

## 2. 阿里云服务器部署与访问地址

| 项目 | 地址 / 配置 | 说明 |
| --- | --- | --- |
| **阿里云公网地址** | `http://121.41.208.184/`（WS：`ws://121.41.208.184/ws`） | Ubuntu + Nginx 监听 `80` 端口对外提供页面、资源与 `/ws` |
| **阿里云私网（内网）地址** | `172.31.82.69` | 阿里云 ECS VPC 内网 IP（同 VPC 内网通信/SSH 跳板用） |
| **本机免密 SSH 别名** | `ssh aliyun-coin`（`root@121.41.208.184`，密钥 `~/.ssh/id_ed25519`） | 已配置在 `C:\Users\LOYAL\.ssh\config`，可直接自动化发版 |
| **服务器本机后端监听** | `http://127.0.0.1:8766` | `server/cloud-arcade.mjs` 仅监听本机回环，由 Nginx 反代 |
| **服务器部署目录** | `/opt/coin-pusher/current` → `/opt/coin-pusher/releases/<commit>` | 原子软链发布，生产服务使用 Node.js |
| **systemd 服务配置** | `server/deploy/coin-pusher.service` | 安装至 `/etc/systemd/system/`，`systemctl enable --now coin-pusher` |
| **Nginx 反代配置** | `server/deploy/nginx.conf` | 将 `/` 与 `/ws`（含 WebSocket Upgrade）反代至 `127.0.0.1:8766` |
| **大厅外观版本** | `starlight1` | 仅替换前端文件即可更新大厅。先发布 JS 和 CSS，再发布 `index.html`，无需重启权威机台进程 |
| **推盘物理版本** | `contact2` | Worker 和单机模式使用本地 Rapier 0.17.3。联机手机仅接收位置与旋转。发布包需包含 vendor/rapier-0.17.3；OUT 预警的时序和投币归属由 Worker 同步 |
| **联机机台状态** | `$STATE_DIRECTORY/machine-1.json` 至 `machine-3.json` | 每 3 秒原子覆盖快照，SIGTERM 时完整保存。首次发布可从上一版本的联机画面导入静止机台 |
| **游玩账本** | `$STATE_DIRECTORY/play-ledger.jsonl` | 按账号记录入座场次与奖励，保存三台机的独立总统计和共享奖池。公网静态路由不提供该文件 |
| **公网账户预配置** | `$STATE_DIRECTORY/account-invites.json` | 账号到口令摘要的 JSON 映射，服务只补建缺失账户 |
| **OUT 概率** | `out15` | 每个亮起的独立图案按 15% 概率抽取，由 Worker 和单机模式共用同一判定 |
| **浏览器自动登录** | `remember1` | 最近一次成功进入游戏厅起 30 天，登录凭证摘要随账户写入状态目录，服务重启后可继续验证 |
| **账户数据** | `/var/lib/coin-pusher/accounts.json` | systemd 用 `StateDirectory=coin-pusher` 提供可写目录。部署包含后台改动的版本时先更新服务单元，再切换版本并重启 |
| **GitHub Pages 默认联机** | `wss://121.41.208.184/ws`（可在 `index.html` 的 `<meta name="hall-server">` 配置域名） | 后端默认允许 `https://cheyennei.github.io`，其他来源通过环境变量 `HALL_ORIGINS` 添加 |
| **本机单人开发预览** | `python -m http.server 8765` → `http://localhost:8765/?solo` | 仅静态文件，直接进入单人模式 |
| **本机多人联机调试** | `node server/cloud-arcade.mjs` → `http://127.0.0.1:8766/` | 用 `.arcade-state/account-invites.json` 预建联机账号 |

---

## 3. 核心模块结构

- `index.html` / `style.css`：页面骨架、顶栏 HUD、右侧后台运营统计与调试面板、存币机/规则牌/玩法弹窗。
- `js/config.js`：机柜尺寸（`CABINET`）、钉板布局（`LAYOUT`）、8 图案配置（`SYMBOLS`）、5 条连线（`PAYLINES`）、小玛丽 7×5 外圈 20 格（`MARY_RING`）、三连机间距（`MACHINE_COUNT = 3`）。
- `js/physics.js`：
  - `BoardPhysics`：Planck.js 竖直钉板刚体物理、右上导轨连续吐币、双摆臂雨刷（支持锁定/摇摆）、`BONUS SPIN` 过洞判定、底部双亮灯与 30 次 `OUT` 预警计数。
  - `PusherPhysics`：双层 Rapier 3D 推盘刚体物理、外扩隐藏侧挡片、**2D 空间哈希网格（`trayGrid`）实体币槽**、出币口物理堵口检测与收币筐转移。
- `js/screen.js`：中央液晶大屏 Canvas 渲染、九宫格平衡抽奖概率模型（`rollBalancedGrid`）、小玛丽跑灯、叠叠乐小游戏、右侧 `OUT` 百叶窗预警框。
- `js/cabinet.js` / `js/cabinet-art.js` / `js/cabinet-textures.js` / `js/rule-plates.js`：3D 立式《大魔术师》机柜建模、动态亮灯/盾牌贴图、可点击放大的左右规则牌。
- `js/scene.js`：`MachineView` + `UnitView`（三连机独立 3D 视图）、实例化硬币渲染、上下拖移视野与无遮挡缩放相机控制。
- `js/hall.js` / `js/hall-world.js` / `js/hall-network.js`：3D 星光游戏厅漫游、靠近座位按 `E` 直接入座、存币机交互、WebSocket 多人位置与座位同步。
- `js/main.js`：`MachineUnit`（三台机各自独立状态）与 `CoinPusherGame` 主循环、HUD/调试面板绑定、JP 累计、收币进筐计时器。
- `js/audio.js`：Web Audio API 清脆金属硬币碰撞声与街机音效合成（支持后台机台 `audio.quiet` 静音）。
- `server/cloud-arcade.mjs` / `server/machine-worker.mjs`：多人大厅 HTTP + WebSocket 云端权威服务与每台机的物理 Worker（旧的 Python `server/hall.py` 已删除）。

---

## 4. 近期已完成的关键功能与数值定型（请勿回退）

1. **3D 机柜外观与视野**
   - 严格 1:1 还原真机上下黄金比例（`pedestalBottom = -846`）、顶冠波浪灯箱+人物立牌、亚光银灰铝合金立柱、加长 15% 的纯银双雨刷与钉板。
   - **能动推盘厚度 = 硬币直径 × 90%**（`BOARD_COIN_RADIUS = 21.24`，直径 `42.48`，`PUSHER_THICKNESS = 38.23`），带铆钉与防卡币梳齿前立面，侧护翼与 `HAPPINESS & FUNNY` 铭牌同步抬升对齐。
   - **硬币槽尺寸**：左右长度 `504`（+50%）、前后宽度 `215`（+150%）、垂直净深 `120`（`trayFloor = -176`）。
   - **视野控制**：前玻璃底沿降至 `sillY = 4` 零遮挡；单指/鼠标纵向拖动直接上下平移 `target.y`（与 `baseTarget` 解耦，缩放恒定不跳变）。

2. **钉板物理与连续吐奖**
   - 竖直钉板重力 `2150`、镀铬钉摩擦 `0.04`，下落干脆利落；3D 落币与落槽重力 `2350~2650`。
   - 移除原入口满 5 枚停顿限制，增加右上斜轨单列推进与漏斗防架拱导流，实测 120 枚连续发奖间隔稳定 `0.133~0.150s`。
   - 固定雨刷单投时引入通道横向游隙（`guideOffset`）、出射微偏角（`angleJitter`）与碰钉横向散射，既有方向倾向又自然覆盖 6~8 个图案洞。

3. **玩法规则与经济模型**
   - **双亮灯 + 0.2s 延迟 + 奖励不加分**：每次随机亮 2 个灯（可相同），正常命中 `+1` 后熄灭 `0.2s` 再亮下一组；**奖励流程及奖励币期间图案绝不 `+1`**，且 `BONUS SPIN` 自动停靠最右边。
   - **右侧 OUT 机制**：单个图案每亮满 30 次后，第 31 次亮起时显示在大屏右侧 `OUT` 框，若硬币通过该亮灯图案则分数池清零。
   - **JP 累计**：每投 1 币随机给 `JP1 / JP2 / JP3 / ALL` 之一内部累计 `0.5 ± 0.2`，外部仅按 `Math.floor` 满 1 显示且只派发整数奖。
   - **综合出奖率 & 总回报率**：`rollBalancedGrid()` 将综合出奖率（`奖励数 ÷ 投币数`）控制在 **`~300%`**；推盘侧挡片 `SIDE_BAFFLE_END_Y = deckFront - 235` 将前出币占比控制在 **`~22.5%`**，玩家长期总回报率（`出币数 ÷ 投币数`）约为 **`90%`**。

4. **三连机、实体币槽堵口、收币筐与存币机**
   - 游戏厅三台《大魔术师》并排独立运行，每台正前方 1 个座位，靠近按 `E` 直接坐下（无确认弹窗）。
   - 币槽内每枚均为实体币，堆高超过出币口下沿即物理堵口，后续返币在「机内待出」排队；可收币进筐并在大厅存币机数币存卡。
   - **关键卡死修复（`bd37fd7`）**：
     - 币槽改用 **2D 空间哈希网格 `trayGrid`**，`1400 → 1500` 满槽补 100 币耗时从数秒降至 `0.2ms`。
     - 修复 `MachineUnit` 中 `onOutletJam` 误调 `this.syncJamPanel()` 导致主循环崩溃卡死的 bug（改为 `if (this.isActive) game.syncJamPanel()`），并将 `requestAnimationFrame` 提前至 `loop()` 开头注册。
     - 统一抽取 `_removeTrayCoinAt()`，确保投币与收币进筐（`collectTrayToBasket`）均同步清理 `trayGrid`。

5. **多人联机大厅（最新工作区改动，待统一提交）**
   - 新增 `server/hall.py`、`js/hall-network.js`、`server/deploy/*`、`tests/test_hall.py`、`tests/outlet.test.mjs`，支持公网多游客同厅漫游与座位互斥占用。

6. **手机端性能与首屏网络专项优化（`v=mobile2`）**
   - **网络与资源压缩**：
     - `assets/cabinet-sides.png`（`504 KB`）转为 `assets/cabinet-sides.webp`（`62.5 KB`，-87.6%）；`assets/marquee-stage.webp` 压缩至 `92.5 KB`（-81.7%），首屏图片共省 `~854 KB`。
     - `server/deploy/nginx.conf` 开启 `gzip`（JS/CSS 从 `~1.3 MB` 压至 `~320 KB`）并由 Nginx 直接返回 `/assets/`、`/vendor/`、`/js/` 静态文件配 7 天 `Cache-Control`；`server/hall.py` 同步添加缓存头中间件（上线阿里云时需重载 Nginx 配置：`nginx -t && systemctl reload nginx`）。
   - **WebGL 渲染减负**：
     - `js/cabinet.js` 引入模块级共享纹理/材质单例 `getSharedAssets(compact)`（三连机不再重复生成 3 套贴图）与按材质合并静态网格 `mergeStaticCabinetMeshes()`，单台 Draw Call 由 `~115` 降至 `~24`（三连机减少约 5 倍）；移动端替换 `MeshPhysicalMaterial(clearcoat)` 为轻量透明材质。
     - `js/scene.js` 增强移动端检测、移动端跳过 PMREM 环境贴图采样、硬币实例化拆分为 `coins`（动态币）与 `staticCoins`（静止币槽/筐币，仅脏时重建上传）、底部亮灯与蓝盾闪烁增加脏检查避免无效 `texImage2D` 上传。
   - **移动端物理降负**：
     - `BoardPhysics.update()` 在钉板无币且无待发币时跳过 Planck 刚体求解（空闲 CPU 降为 0）；移动端发奖子步与求解迭代按 `compact` 降档；`PusherPhysics.update()` 移动端采用 `sub=2, iters=4`。

7. **画质平衡回调、奖励速率 0.9× 与真实硬币摩擦（`v=mobile3`）**
   - **手机端高清回调**：在保留纹理单例、网格合并、动静硬币分离与空闲跳过物理等核心优化的基础上，将手机端渲染像素比上调至最高 `1.65×`（`Math.sqrt(1500000 / (w * h))`），动态屏 `lcd / lanes / shield` 恢复 `2×` 分辨率，共享材质与代币贴图各向异性过滤 `anisotropy` 统一恢复为 `4`，消除放大模糊。
   - **奖励下放速度 × 0.72（较前版再调 0.8×）**：`PAYOUT_INTERVAL = 0.07 / 0.72`（约 `97.2ms`），奖励币入轨初速 `504 → 403`，导流速度 `864 → 691`。
   - **硬币真实摩擦与落盘停留**：
     - `releaseLandings()` 降低新落币水平初速（`vy: 140 → 52`，`vx` 收敛至 `×0.38, ±44`）并加入落盘触底瞬间非弹性碰撞吸能（`vx/vy × 0.32`），实测新落硬币 100% 稳稳停留在上层推盘随推盘推进，不再直接滑落到底盘；
     - `stepPhysics()` 采用真实材质分区摩擦：币叠币齿边咬合 `carrier = 0.42`（原 `0.17` 提升 2.5×）、上层推盘防滑顶面 `pusher = 0.45`、下层光滑不锈钢底盘 `deck = 0.34`，既稳重咬合又推力流畅不叠死山；
     - 同步微调隐藏侧挡片 `SIDE_BAFFLE_END_Y = CABINET.deckFront - 235`，保持前出币占比约 `22.5%`、玩家长期总回报率约 `90%`。

8. **实时纯云端权威三连机架构（`v=cloud1`）**
   - **零依赖 Node.js 权威服务端**：新增 `server/ws-lite.mjs`（原生 RFC 6455 WebSocket 服务端）与 `server/cloud-arcade.mjs`，直接复用 `js/physics.js`、`js/screen.js`、`js/config.js` 在阿里云 ECS 托管全部 3 台机 60Hz 权威物理（无人且空闲 10 秒自动休眠省 CPU，3 台满载仅占单核 ~25%），以 20Hz 紧凑差量流（动态硬币扁平定点数数组 + 变更触发的静态币槽/收币筐 + 大屏完整状态 + 特效/音效/全厅爆奖播报）同步给所有在线客户端。
   - **严格鉴权与换人捡漏**：`cmd` 指令严格校验 `guest.seat === unit`，观战者无法越权操作；玩家离座后机台状态与币海完整保留在云端，下一位玩家坐下直接接着推。
   - **客户端纯渲染 + 实时围观体验**：
     - 联机云端模式下，手机/PC 浏览器完全跳过本地 Planck.js / PBD 物理计算，仅做 60FPS 插值与 3D 高清渲染（大幅省电不发烫）；`?solo` 模式无缝保留本地单机物理。
     - 支持大厅直接走近他人机台按 `E` / 点「👁️ 围观」贴脸观看实况；顶部新增 `1号 / 2号 / 3号` 实时看台胶囊条（显示游玩者与 `🔥` 爆奖状态），坐着玩自己机台时也可一键切去围观别人（原座位保留）并一键切回；任意机台爆出 `>= 30` 币 / JP / 小游戏时全厅弹出可点击围观的金色播报条。
   - **回归测试**：新增 `tests/cloud-arcade.test.mjs`（双人 WebSocket 实时同步、越权拦截、大奖播报与 3 机 CPU 压测）。

---

9. **星光游戏厅外观与人物（`v=starlight1`）**
   - 重做大厅首屏的装饰艺术背景墙、三台机位的暖光、黄铜与紫红配色、走道和大厅操作面板。竖屏镜头把三台机位收入画面。
   - 本地和远端人物共享圆润的头身与关节模型，有发型、五官、夹克和鞋带。移动端使用较少的网格分段，沿用现有走路和入座状态。

10. **浏览器账户、出奖与机柜显示（`v=wallet1`）**
   - 同一浏览器自动复用账户。新账户有 200 枚，须从服务台取到随身余额后投币。机台返币、个人收币筐及存币余额由云端校验。公开联机的调试入口由后台开发选项控制。
   - 符号连线的随机命中率改为约 7.8%。侧挡片改用 `CABINET.deckFront - 154`，校准已离盘硬币的前槽与侧回收比例。
   - 大厅关掉远距离玻璃的细窄反光带，机柜屏幕贴图与边框拉开深度，调整大厅近裁剪面和透明玻璃顺序。

11. **账户登录、延时、机台休眠与推盘传力（`v=login1`）**
   - 公网先登录再进入大厅，旧浏览器账户可从登录页恢复。大厅读数为 WebSocket 往返时间。
   - 机台由有效投币唤醒，离座或连续 60 秒无投币进入休眠，先结算进行中的奖励和落币。各机台单独更新显示和灯光。
   - 同层硬币优先沿盘面分离。推板前进时，接触修正往前传递到下一枚；从上方落下的硬币保留竖直叠放。侧挡片校准为 `CABINET.deckFront - 225`，两次固定种子的 JP1 模拟合计掉入前槽 186 枚、侧方回收 92 枚。

12. **公网直接使用槽内代币（`main.js?v=traydrop1`）**
   - 云端机台投币优先从前槽取一枚实体币，槽空才消耗账户随身代币。叠叠乐免费投币继续独立处理。
   - 公网发布须同时更新机台 Worker 和前端入口，发布包包含根目录 `package.json` 以保留 Node ESM 配置。可将三台旧机的前槽数量写入状态目录中的一次性 `tray-seed.json` 数组，在切换后补回槽币。

13. **联机账本、共享 JP 与 SPIN 判定（`v=ledger1`）**
   - JP1、JP2、JP3、ALL 由三台机共享。Worker 按分单位原子累积，中奖原子领取并重置为 500 / 1000 / 3000 / 3500。
   - 投币和领奖按账号及入座场次写入服务器账本，晚结算仍归原触发场次。大厅和机台的「游玩记录」显示本人场次、连线和小游戏奖励，以及各台的投币、前槽出币、侧回收、奖励、收筐和 SPIN 统计。
   - 公网切换可一次性带入槽币、排队 SPIN 和正在转动的结果格；迁移的抽奖等有人入座后继续结算。
   - 奖励连续吐币速度为上一版的 0.9 倍；九宫格滚轮与回弹为 1.2 倍；硬币正面投影完整过开口才触发 SPIN。叠叠乐免费币可越过暂缓的普通币。

14. **连续投币、机台状态与小玛丽（`v=resume1`）**
   - 奖励币和普通币在同一轨道交错进场，以入口净空控制密度。叠叠乐的免费币优先；派奖期间旧有的 SPIN 与图案计分状态照常。
   - 各机按三秒保存，停服前立即保存奖灯、图案分数、推盘、槽币及未结算游戏和硬币。恢复后按正常机台逻辑继续运行，奖池由共享账本恢复。
   - 小玛丽每轮跑灯时间为原来的 70%，显示结果的停留时间保持现行规则。

15. **联机大厅聊天（`v=chat1`）**
   - 大厅和机台共用一个快捷聊天区。大厅消息发给所有在线玩家。漫游时右键点击在线玩家打开私聊，频道下拉框也可选择在线玩家。
   - 服务端决定消息发送者与接收者。私聊只路由到当前两个连接，最近 40 条大厅消息保存在内存中，供刚进入大厅的客户端显示。

16. **推盘堆叠与盘沿支撑（`v=rigid1`）**
   - 圆角圆柱与活动推板、固定刮板、扇形底盘和侧护栏进行三维接触求解。盘内币保留四元数和角速度，低于机内感应线后结算前槽或侧回收。旧快照从原有坐标和速度继续。
   - 云端动态帧在原有区段之后追加每枚更新币的四字节四元数，仅旋转也会发送增量。单机模式按需加载 Rapier。

17. **OUT 预警与清零时机（`v=out1`）**
   - 亮灯计数保留原阈值。每轮最多一个危险图案并保留一个不同的安全亮灯。先黄灯 1.5 秒再红灯，投币入队时绑定生效轮次，跨轮或提前投出的币受保护。派奖暂停并在结束后重新预告。快照保存轮次和预警进度。

18. **推盘运动和 OUT 概率（`contact2`）**
   - 推板周期 3.7 秒，轨道速度与币面朝向传给三维落币，首次支撑接触时播放碰撞声。金属侧翼与悬空挡裙共享内沿轮廓；币边倒角匹配刚体半径。新机台以 221 枚经过沉降的币开局，已有机台从快照恢复。
   - 每次对实际亮起的不同图案各抽 1% 的 OUT；同一灯只抽一次，两灯可同时成为 OUT。保留 1.5 秒预警和投币时机保护。旧存档继续当前亮灯轮次。

19. **动态 JP 水位概率（`v=jp1`）**
   - 在 `js/jackpots.js` 新增 `JACKPOT_ODDS` 与 `jackpotOdds(jackpots)`：按共享 JP 奖池高出底池的增量（`overflow * 8` 折算等效全厅投币数）线性提升单次 SPIN 概率并封顶：
     - `JP1`：`0.20%` + 每 100 币 `+0.15%`，上限 `5.0%`；
     - `JP2`：`0.08%` + 每 100 币 `+0.05%`，上限 `3.0%`；
     - `JP3`：`0.02%` + 每 100 币 `+0.015%`，上限 `2.0%`；
     - `ALL`：`0.01%` + 每 100 币 `+0.008%`，上限 `1.5%`（9 格随机同普通图案，不叠加魔术师连线）。
   - `CenterScreen.rollBalancedGrid()` 通过 `callbacks.getJackpots()` 实时读取 `JackpotBank`（云端）或本地 `jackpots`（单机），开出哪一档仅重置该档奖池与概率，其余档位继续上涨；新增 `tests/jackpot-odds.test.mjs`。

20. **修复云端 Rapier 步频错配与慢动作丢时 Bug（`v=jp2`）**
   - `PusherPhysics.update(dt, compact)` 在 `compact=true`（云端 Worker 与手机端）下固定采用 `30Hz`（`>300` 枚降为 `24Hz`）步进，避免盘面 `≤200` 枚时退回 `60Hz` 导致单帧双次 Rapier 求解吃满阿里云单核（165 枚 1s CPU 耗时由 `326.7ms` 降至 `104.5ms`）。
   - `server/machine-worker.mjs` 将物理主循环 `STEP` 同步对齐至 `1/30`（`setInterval(..., 16)`），移除单次 `≥18ms` 即 `acc = 0` 强制丢弃剩余时间的逻辑（改为放宽至 `28ms` 仅 `break` 保留 `acc` 余量在下帧追平），彻底解决线上整体 0.5×~0.7× 慢动作问题，恢复 `1.0×` 实时流速。

21. **联机聊天飘屏弹幕功能（`v=danmaku1`）**
   - 服务端 `server/cloud-arcade.mjs` 扩展 `chat_send` / `chat_message` 协议支持布尔字段 `danmaku: true`（大厅弹幕全员屏幕飘过；私聊弹幕仅双方屏幕飘过；历史回放不触发飘屏）。
   - 前端 `js/hall-chat.js`、`index.html`、`style.css` 新增发送框左侧「弹幕」模式切换按钮（`#chat-danmaku-mode`）、顶栏「弹幕 开/关」屏蔽开关（`#chat-danmaku-vis`）与全穿透 GPU 加速 6 泳道防重叠飘屏层（`#danmaku-layer`），私聊弹幕带独立粉紫霓虹徽章并在聊天记录里标注「弹幕」标签；`tests/cloud-arcade.test.mjs` 补充大厅弹幕与私聊弹幕路由校验。

22. **浏览器自动登录（`v=remember1`）**
   - 账号登录后本浏览器记住随机凭证，最近一次成功进入游戏厅后 30 天有效。服务端只持久化摘要和有效期。大厅「退出登录」会吊销此浏览器的凭证。

23. **OUT 概率调整（`v=out15`）**
   - 每个实际亮起的不同图案独立按 15% 概率抽取 OUT。同图案重合仍只抽一次，沿用黄灯预警、派奖暂停和投币时机保护。

## 5. 多 AI 协作约定与避坑指南

1. **模块版本号由脚本生成，不要手写 `?v=`**：`js/` 里的模块互相 import 时一律不带查询串，浏览器通过 `index.html` 里 `<!-- import-map:begin -->` 段的 import map 拿到按文件内容哈希生成的版本号。修改任何 `js/*.js` 或 `style.css` 后运行 `npm run versions`；`npm run check` 会在版本号过期时报错。这样服务器 Worker、测试与浏览器加载的都是同一份单例模块（以前带不同 `?v=` 会让 Node 加载两份 `audio.js`，导致联机音效丢失）。
2. **禁止直接 `trayCoins.splice()`**：任何增删币槽实体币的逻辑必须走 `addTrayCoin()` / `_removeTrayCoinAt()`，保证 `trayGrid` 空间网格不残留幽灵币。
3. **`MachineUnit` 与 `CoinPusherGame` 作用域边界**：在 `MachineUnit` 回调中访问全局 UI/DOM 方法时，一律通过 `this.game.xxx()` 且先判断 `this.isActive`。
4. **切勿随意破坏已校准数值**：不要无故改动 `PUSHER_THICKNESS`、`SIDE_BAFFLE_END_Y`、`rollBalancedGrid()` 概率表，或在 `feedCoin()` 中加回会导致吐币断流的回压门限。
5. **改动后必跑校验命令**：
   ```bash
   npm run check   # 语法检查
   npm test        # 全部回归测试（物理、出币口、奖池、云端大厅）
   ```
