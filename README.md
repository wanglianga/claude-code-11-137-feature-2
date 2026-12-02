# 正交瓦片场景编辑器 · Ortho Tile Scene Editor

用 **React 18 + TypeScript + Vite + Canvas 2D + IndexedDB** 实现的正交瓦片（tile）场景编辑器。
核心是题目要求的 **16 项邻接掩码自动接头**：沿草地画路时，转弯、十字、断头和接头会随四邻
自动换成正确贴片；擦掉一格后，相邻格不会再保留指向空格的路口。内置一套纯代码绘制的虚构地形
图集（4 种地形 × 16 个掩码变体），工程、图集、映射均可保存、重开、导入导出。

![主界面](docs/screenshots/01-editor.png)

- 同尺寸正方形贴片图集网格；**每种地形都有完整 16 项映射**（`mapping[mask] = 图集索引`）。
- 单元只保存**地形身份**；掩码与真实图集索引永远是渲染/检查时的派生值，不写进编辑来源。
- 坐标为**可负整数格**；鼠标经平移缩放逆变换后用 `Math.floor` 落格，负侧不会被截断到 0 格。
- **有序透明图层**：邻居只在同一图层、同一地形身份内计算，另一层的同类道路不算邻居。
- 工具：检查 / 地形笔 / 矩形填充 / 擦除 / 拾取 / 平移；笔划整条一次撤销，撤销恢复身份后重新求接头。
- 渲染二选一：**16×16 离屏分块缓存（脏块重建 + 指标）** 或 **逐格直绘（对照）**；
  实时显示贴片绘制量、块重建次数、缓存块数与保留/重建像素。
- PNG 按用户指定格矩形导出，导出后回读文件并与区域预览**逐格像素哈希核对**；隐藏图层不导出。
- JSON 保存地形身份、16 项映射与图集（dataURL 随工程）；IndexedDB 保存命名工程与自动保存。
- 内置「跨块验证工程」：跨 16 格分块边界的拐弯/十字、边界擦除点 `(0,16)`、水塘跨块、
  异质不相连的石板引道，以及一个默认隐藏的「跨层同类验证层」。
- **碰撞烘焙与方形角色试玩（本迭代新增）**：每种地形可由作者标记为**实心/可走**，每个图层可
  选为**碰撞层**；多个选中碰撞层的实心格取并集。烘焙产物保留每格来源，并可精确合并为
  「内部互不重叠、并集与格集合完全相等」的大矩形（另保留逐格查询路径，两条路径强制比对一致，
  禁止跨洞大包围盒冒充合并）。角色是轴对齐方形、半边长 `1/4`（格边长 1），角色中心、移动端点
  与接触时刻全部使用 **BigInt 有理分数**；一次移动是中心沿给定线段连续前进，用两轴有理 slab
  求交找「与实心区域内部将重叠」的最早时刻，停在接触边界、本次不滑移；接触后向外或沿边移动
  放行；已在内部的出生点拒绝；超长拖动（端点在墙后、高速）一次求交，不会靠小步采样漏掉 1 格薄墙。
- **试玩窗口**在画布上显示实际身体、完整请求线段、实际行进段、首接触标记与阻挡格来源
  （碰撞层名 + 格坐标 + 地形名），右侧面板给出候选形状、实际检查数、烘焙矩形数与本次编辑的
  重建量；内置「碰撞试玩场」工程准备了标准单格墙 `[2,3]×[0,1]`、角点双接触、16×9 大块墙体、
  61 格细长走廊与刚挖开的单格孔，并附带 6 条有理坐标验收移动脚本。
- 碰撞许可与画面显隐彻底解耦：隐藏绘制层但仍勾选碰撞层、切换图集像素、撤销挖孔、导出后重新
  载入/刷新恢复工程，都不会改变碰撞几何；图层眼睛、不透明度、图集 alpha 不参与烘焙。

![碰撞试玩：7/4 标准停止、首接触与阻挡格来源](docs/screenshots/08-collision-playtest.png)

![应用内自检 18/18（核心 15/15 含 3 组碰撞场景 + 浏览器 3/3）](docs/screenshots/09-selftest-collision-18.png)

---

## 一、本地启动

环境要求：Node.js ≥ 20（本工程在 Node 22.14 验证）、npm ≥ 10。仓库已带 `.npmrc`
（registry 指向 `https://registry.npmmirror.com`）。

```bash
# 1. 安装依赖
npm install

# 2. 本地开发（热更新），访问 http://localhost:5173
npm run dev

# 3. 生产构建（先 tsc 严格类型检查，再 Vite 打包到 dist/）
npm run build

# 4. 本地预览构建产物，访问 http://localhost:8080
npm run preview
```

> 容器内所有服务均监听 `0.0.0.0`；端口可在 `vite.config.ts` 调整。

## 二、Docker 一键启动（交付物含 Dockerfile / Compose）

```bash
# 方式 A：Docker Compose（推荐）
docker compose up --build
# 打开 http://localhost:8080 （宿主机 8080 -> 容器 nginx 80）

# 方式 B：原生 docker
docker build -t ortho-tile-editor:1.0.0 .
docker run -d --name ortho-tile-editor -p 8080:80 ortho-tile-editor:1.0.0
# 打开 http://localhost:8080
```

镜像为多阶段构建：`node:22-alpine` 内 `npm ci && npm run build`，产物由
`nginx:1.27-alpine` 托管（`nginx.conf` 含 gzip、哈希资源长缓存与 SPA 回退）。

## 三、测试账号

**本项目是纯前端单机应用，没有后端、没有登录与账号体系，因此不存在测试账号**——
启动后打开浏览器即可使用；首次进入自动载入内置「跨块验证工程」，并写入 IndexedDB 自动保存。

## 四、使用指南

| 操作 | 方式 |
| --- | --- |
| 选择工具 | 顶栏按钮或快捷键 `V` 检查 / `B` 地形笔 / `R` 矩形填充 / `E` 擦除 / `I` 拾取 / `H` 平移 |
| 绘制 / 擦除 | 左键拖拽；笔刷可选 1×1、3×3、5×5；一次拖拽 = 一条笔划 = 一条撤销记录 |
| 矩形批量 | 选「矩形填充/擦除」后左键拖出矩形，松手一次性提交整个格集合 |
| 平移视图 | 右键拖拽、中键拖拽、按住空格拖拽，或选「平移」工具 |
| 缩放 | 滚轮以光标为锚缩放（4–200 px/格）；顶栏 `+/−`、百分比、适应按钮（或按 `F`） |
| 检查格 | 选「检查」点击格子：右侧显示图层、地形身份、掩码位图、位权分解、真实图集索引（列/行） |
| 改映射 | 左侧「地形与 16 项映射」选地形 → 点 16 个掩码槽之一 → 点下方图集贴片（或直接填索引） |
| 换图集 | 「上传本地图集」需按网格填写列/行/单片像素并校验尺寸；也可一键恢复内置虚构图集 |
| 图层 | 增删、复制、双击改名、上下移动（数组顺序=自底向上渲染顺序）、眼睛显隐、不透明度滑块 |
| 撤销/重做 | `Ctrl/Cmd+Z`、`Ctrl+Shift+Z` 或 `Ctrl+Y`；顶栏按钮 |
| 保存 | 顶栏「保存」写入 IndexedDB（用当前工程名/输入名）；编辑后 0.9s 防抖自动保存 |
| 重开 | 刷新页面自动恢复自动保存；顶栏「工程」打开命名记录 / 新建 / 载入演示 / 删除 |
| JSON | 「导出JSON」下载 `.tileproj.json`；「导入JSON」选择文件即可恢复（含图集） |
| PNG | 「导出PNG」填写起点 X/Y 与宽高（格，可负）、倍率 1×/2×/4× → 导出并自动逐格核对 |
| 地形实心标记 | 左侧「地形与 16 项映射」面板顶部盾牌开关：该地形标为**实心**（碰撞阻挡）或**可走**；内置 `stone` 默认实心，其余默认可走，旧工程缺省可走 |
| 碰撞层选择 | 图层面板每行的**盾牌按钮**：亮=该层参与碰撞烘焙（其中实心地形格入并集）；与眼睛显隐、不透明度完全独立 |
| 碰撞试玩 | 顶栏「碰撞试玩」工具或按 `P`；右侧「方形角色试玩」面板：「载入碰撞试玩场」一键准备题目场景并自动重放验收脚本；画布点击/拖拽发线段、方向键/WASD 步进 1 格、面板输入有理坐标（`7/4`、`1.75`）；可指定出生点、回到出生点、导出碰撞烘焙 JSON |
| 自检 | 顶栏「自检」运行 **15 组核心规则**（含 3 组碰撞烘焙/扫掠场景）+ 3 项浏览器像素/存储检查，共 **18 项**；`npm test` 另跑 `test/collision.test.ts` 13 组碰撞专项断言 |

## 五、核心实现说明

### 1. 16 掩码接头（`src/core/masks.ts`）

位权严格按题目：**上方同类 = 1，右 = 2，下 = 4，左 = 8**，掩码和 `m ∈ 0..15`。
`atlasIndex = terrain.mapping[m]`，映射数组长度必须为 16、元素为图集行优先索引。
`computeMask(layer, x, y, terrainId)` 只查**同一个 `LayerData`** 的四个键，
键为 `` `${x},${y}` ``；该格为空或邻居地形身份不同都不置位。

内置图集 `src/atlas/defaultAtlas.ts` 为 16 列 × 4 行、单片 32px 的纯代码画布：
第 r 行是第 r 种地形（草地/泥土路/石板路/河水），行内第 m 格按掩码方向绘制连通臂、
外描边与确定性纹理；`mask=15` 铺满、`mask=0` 画孤立斑。默认映射
`mapping[m] = r*16 + m`，因此演示工程开箱即有正确的跨块拐弯/接头美术。

### 2. 负坐标与视图逆变换（`src/core/coords.ts`）

```
screenCss = worldCell * scale + offset
cell      = floor((screenCss - offset) / scale)   // Math.floor，向负无穷取整
```

`floorCell(-0.2) = -1`、`floorCell(-16.0001) = -17`；分块坐标同样用
`Math.floor(c / 16)`，所以 `(-1,-1)` 属于块 `(-1,-1)`，跨块边界语义一致。
滚轮缩放用 `zoomAt` 保持光标下的世界格不动。

### 3. 批量提交与撤销（`src/core/model.ts`、`history.ts`、`ops.ts`）

- 笔划段先用 Bresenham 连线 + 方形足迹在 `Map<key, terrainId|null>` 中**形成最终格集合**
  （同批去重、集合语义）；矩形同理。
- `SceneModel.commitBatch` 对整个集合做 diff 后统一写入，返回 `CellChange[]`
  （含 `before/after` 地形身份，`null` = 空格）。
- 一次指针拖拽的所有段变化由 `StrokeTransaction` 按格键合并（保留最早 before、最新 after），
  松手时压成**一条**历史；`Ctrl+Z` 整条回滚。
- 撤销/重做只调用 `applyChanges` 恢复地形身份，然后对「变化格 + 四邻」重新标记脏块；
  掩码与贴片在重建块时由当前模型/映射**重新派生**，从不恢复屏幕像素或旧接头索引。

### 4. 分块缓存渲染与指标（`src/render/ChunkRenderer.ts`、`src/core/chunkIndex.ts`）

- 块大小 `CHUNK_SIZE = 16` 格；每个图层一套离屏 canvas，原生分辨率 `16*atlas.tileSize`
  （与视图缩放无关）。主帧按图层顺序 `drawImage` 块画布并应用 `globalAlpha = opacity`。
- 格变化后 `affectedChunkKeys(layerId, changes)` 收集「变化格 + 四邻」所在块键
  （天然覆盖跨块：边界格的邻居在邻块），只重建脏块；重建时 `clearRect` 后按当前模型重算。
- 映射变更通过 `ChunkIndex.markTerrainDirty(terrainId)` **按块重建时记录的地形引用**精确失效；
  换图集/载工程则全量失效并清空块画布。
- 统计（`src/core/types.ts` 的 `RenderStats`，右侧面板 4Hz 刷新）：
  本帧/累计贴片绘制次数、本帧/累计块重建、本帧复用块数、缓存块数、
  本帧/累计保留像素（从缓存块 blit 的源像素）、累计重建像素、FPS、直绘可见格数。
- 「逐格直绘」模式每帧遍历可见格直接 `drawAtlasTile`，平移时贴片绘制量随可见格增长，
  可与分块模式的复用数据直接对比。两种模式共用同一套 `computeMask + drawAtlasTile`，
  接头正确性只有一套实现。

### 5. 持久化与导出（`src/core/storage.ts`、`serialize.ts`、`render/tileDraw.ts`）

- IndexedDB 库 `ortho-tile-scene-editor`，对象仓 `projects`（keyPath `id`）；
  命名工程用工程 id，自动保存固定记录 `__autosave__`（编辑防抖 900ms）。
  存储接口 `ProjectStorage` 另有 `MemoryStorage` 供 Node 测试与降级。
- 工程记录与 `.tileproj.json` 同构：`{ format, formatVersion, id, name, atlas{name,cols,rows,tileSize,dataUrl}, terrains[{id,name,color,mapping[16]}], layers[{id,name,visible,opacity,cells:{"x,y":terrainId}}] }`。
  **格数据中没有掩码/图集索引字段**；导入时严格校验 16 项映射、索引范围、格键整数坐标与地形引用。
- PNG 导出与对话框预览共用 `renderRegion`（按矩形遍历、跳过隐藏层、应用透明度）；
  导出后 `canvas.toBlob` → 下载 → 解码回 canvas → `compareCanvasesCellByCell`
  对每格 `tilePx×tilePx` 块做 FNV-1a 像素哈希逐格比对。

### 6. 碰撞烘焙与方形角色试玩（`src/core/collision/`、`src/render/playtestOverlay.ts`）

**作者模型与烘焙**

- `TerrainDef.solid: boolean`（地形实心/可走标记，旧 JSON 缺省 `false`）与 `LayerData.collision: boolean`
  （图层是否选为碰撞层，旧 JSON 缺省 `false`）随工程 JSON/IndexedDB 一起保存与严格校验。
- `collectSolidCells(data)` 只遍历 `collision===true` 的图层与 `solid===true` 的地形，按格取并集；
  同一格被多个碰撞层贡献时保留全部 `CellSource{layerId,layerName,x,y,terrainId,terrainName}`。
  全程不读 `layer.visible/opacity`，也不读图集图像 alpha——透明贴片对应的实心地形照样阻挡。
- `mergeSolidCells` 用确定性的「贪心行带扩张」把实心格集合划分为大矩形：扫描未分配格 → 向右扩展
  同排连续格 → 向下扩展整段均实心的行带 → 标记占用并发矩形。矩形内部两两不重叠、每个矩形的格
  都在并集中、所有格最终被分配，因此**并集与格集合完全相等**；挖孔会让长块自然拆成多个矩形
  （演练实测：11×9 墙挖 `(55,4)` 后 1 个矩形拆为 4 个，全局 9→12；9 格桥连通两条长墙时
  2 长块合并为 1，重建形状量按矩形 id diff 记录）。矩形 id 由边界确定性生成，编辑前后未变的块
  id 稳定，`diffBakeRebuild` 给出新增/删除/不变与 `rebuiltShapes`。
- `CollisionBake` 可单独序列化为 `.collision-bake.json`（`serializeCollisionBake/parseCollisionBake`），
  内含 `cells` 格来源表、`rects` 合并矩形与构建信息；工程 JSON 的 `playtest.script` 保存有理坐标
  验收移动脚本，导出再导入后用同一查询接口重放，逐步位置与阻挡格完全一致（有单测与浏览器 E2E 佐证）。

**有理几何与精确扫掠（无采样）**

- `rat.ts` 的 `Rat` 是归一化 BigInt 分数（分母恒正、gcd 约分），支持四则/比较/floor/精确文本
  （`7/4`、`1/2`、小数 `1.75`、分数输入）；`Rat.HALF_BODY = 1/4` 是角色半边长，格边长固定 1。
- 移动线段 `C(t)=from+t·(to-from), t∈[0,1]`。把每个实心矩形按 `h=1/4` 膨胀成 Minkowski 盒 Q，
  「角色与实心区域内部重叠」等价于中心进入 Q 的**严格内部**；`contactForShape` 对 x/y 两轴求
  严格 slab 时间开区间并取交，其进入端 `t*` 即首接触时刻，停止点 `C(t*)` 处身体恰好贴边界、
  内部不重叠。规则覆盖全部边界情形：
  - 标准墙格 `(2,0)`（世界矩形 `[2,3]×[0,1]`），从 `(0,1/2)` 到 `(5,1/2)`：
    `t*=7/20`，停止中心 `(7/4, 1/2)`（身体右缘恰为 x=2）；终点在墙后也不穿越；
    同样线段拉到 `(100,1/2)` 得 `t*=7/400`、停止点不变——长扫掠一次求交，薄墙不可能被采样漏掉。
  - 角点同时接触：格 `(11,1)` 与 `(12,2)` 围出的自由象限中，斜线 `(31/4,17/4)→(63/4,1/4)`
    在 `t=1/2` 同时接触两格，停于 `(47/4,9/4)`，`corner=true`、阻挡格 `['11,1','12,2']`。
  - 起始贴边界且向外（`(7/4,1/2)→(0,1/2)`）或沿墙面滑行（`→(7/4,5/4)`）时，严格内部区间不覆盖
    前进方向，返回不阻挡、整段放行；从贴边位置反向再入墙则 `t*=0` 立即停住、本次不滑移。
  - 起点已在实心内部时 `t*=0`，`checkPoint`/`PlaytestSession` 判定 invalid：出生点拒绝；
    编辑后重核发现当前位置被新墙覆盖则会话进入 `invalid` 并保留坐标（**不瞬移**），UI 红色暂停横幅。
- 两条查询路径共用同一扫掠核与同一阻挡格解析（停止构型下与身体闭矩形实际相交的实心格，
  不会把整个合并大矩形都报成来源）：
  - `createCellQuery`：直接查 `bake.cells`，用扫掠体 AABB 枚举整数格 + 精确相交过滤，候选是小盒；
    跨 16×9 大块墙的长扫掠实测候选/检查 **16/16**。
  - `createMergedQuery`：查精确合并矩形 + 均匀桶（size=4）空间索引去重，同一扫掠实测候选/检查 **1/1**
    （`rect[20,10..36,19]`），停止点同为 `(79/4,29/2)`、阻挡格 `['20,14']`。
  - `assertTwoPathsAgree` 与 `test/collision.test.ts` 在验收脚本 6 步及随机/构造场景上强制
    停止位置、阻挡格集合、阻挡状态三者一致。

**应用接线与呈现**

- `EditorStore` 持有 `collisionBake / collisionRebuild / drillReport / playSession / scriptRun`；
  格提交/撤销/重做（`invalidateChanges`）、碰撞层切换、地形实心切换、图层删除/复制、工程载入
  都会重烤并 `revalidate` 角色；`toggleLayerVisible` 故意不重烤（显隐与碰撞无关）。
- 试玩工具 `tool='play'`（快捷键 `P`，方向键/WASD 步进）下，画布指针事件转为 1/4 吸附有理点：
  点击/拖拽每个指针位置都是一条完整线段扫掠（拖拽不会退化成终点检查）。
- `render/playtestOverlay.ts` 每帧绘制：合并碰撞矩形、出生菱形、悬停幽灵身体、完整请求虚线与
  箭头、实际行进青色段、首接触环/接触点、阻挡格红框与「图层·格坐标·地形」来源标签、角色方形身体
  （边长 1/2 格）与坐标、invalid 红色暂停横幅。
- `components/PlaytestPanel.tsx` 提供状态、载入试玩场、6 步验收脚本逐条通过/失败、有理坐标输入、
  方向盘、指定出生点/回出生点、最近扫掠明细与候选形状逐项检查、重建 diff、演练指标、烘焙导出。
- 内置 `createCollisionPlaygroundProject`（应用内「载入碰撞试玩场」，复用程序化图集与石板行贴片）
  与无 DOM 的 `createCollisionDrillProject`（Node/自检共用同一份几何与 `ACCEPTANCE_SCRIPT`）；
  `runCollisionDrill + assertDrillReport` 是题目指标的单一事实来源，被 `npm test`、应用自检与
  浏览器 E2E 共同执行。

### 7. 目录结构

```
src/
  core/            纯逻辑（无 DOM 依赖，可被 node:test 直接执行）
    types.ts       数据模型与统计类型（含 TerrainDef.solid / LayerData.collision / playtest）
    coords.ts      整数格键、floor 落格、视图变换、分块坐标/脏键规划
    masks.ts       1/2/4/8 掩码、16 项映射校验与索引派生
    ops.ts         Bresenham 笔划、笔刷足迹、矩形最终格集合规划
    model.ts       SceneModel：批量提交、撤销重放、图层/地形操作、包围盒
    history.ts     历史栈与笔划事务（整条合并）
    chunkIndex.ts  块脏标记与地形引用追踪（DOM 无关账本）
    serialize.ts   ProjectData ↔ JSON 校验/序列化（含碰撞配置与试玩脚本）、文件下载
    storage.ts     IndexedDbStorage + MemoryStorage
    selftest.ts    15 组核心规则自检（Node 测试与应用面板共用，含 3 组碰撞场景）
    browserSelfTest.ts  浏览器附加检查（真实 Canvas/块像素/IDB）
    collision/     碰撞烘焙与试玩（本迭代新增，全部有理精确、无 DOM）
      rat.ts       BigInt 有理分数 / 有理向量与矩形
      bake.ts      实心格并集、精确矩形合并、来源追踪、烘焙 JSON、重建 diff
      sweep.ts     连续扫掠核 + 逐格/合并矩形两条查询路径 + 空间桶索引 + 指标
      playtest.ts  PlaytestSession 状态机、脚本重放与报告
      scenario.ts  题目验收几何、6 条脚本、大块墙/长廊/单格孔演练指标与工程构建
  atlas/defaultAtlas.ts  程序化虚构图集 + 跨块验证演示工程 + 碰撞试玩场工程
  render/
    tileDraw.ts    贴片绘制、区域渲染、PNG 回读、逐格哈希核对
    ChunkRenderer.ts     离屏分块缓存渲染器 + 直绘模式 + 指标
    playtestOverlay.ts   试玩叠加层（身体/请求段/首接触/阻挡来源/暂停横幅）
  editor/EditorStore.ts  中央仓库（订阅、指针手势、历史、持久化、碰撞烘焙与试玩动作）
  components/      TopBar / CanvasStage / LayerPanel（碰撞层盾牌）/ TerrainPanel（实心标记）/
                   PlaytestPanel（试玩窗口）/ InspectorPanel / StatsPanel / ExportDialog /
                   ProjectsDialog / SelfTestDialog / HelpDialog / Modal / Icon / TileThumb
  App.tsx          布局、全局快捷键（含 P/方向键）、启动初始化、模态与 Toast
test/core.test.ts      node:test 套件（聚合 15 组自检 + 基础坐标/批量断言）
test/collision.test.ts 碰撞专项 13 组断言（7/4 用例/角点/离开/出生/两路等价/指标/往返/独立性）
```

---

## 六、验证方式与本次实际执行结果

以下结果均为本仓库在当前隔离容器内**实际执行**得到（运行时：Node v22.14.0、
Python 3.12、Debian 12；无头浏览器为 chrome-headless-shell 131.0.6778.33 + Playwright 1.49）。

### 1. 单元/规则测试（`npm test`）

命令：`npm test`（=`node --import tsx --test test/core.test.ts test/collision.test.ts`）

本迭代在当前隔离容器内实际执行结果：**tests 17 / pass 17 / fail 0**
（`test/core.test.ts` 4 个顶层测试，其聚合的 **15 组核心场景**全部 PASS；
`test/collision.test.ts` 13 个碰撞专项测试全部 PASS）。下列为原有 12 组场景输出：

```
PASS negative-floor            floor(-0.178)=-1；(-1,-1) 属于块 (-1,-1)
PASS mask-bit-order            15→14→12→8→0 位权全部正确；mapping 长度 16
PASS different-terrain-no-connect  异质相邻掩码为 0
PASS cross-layer-isolation     同坐标重叠两层 road 各自掩码 1/2，互不串连
PASS batch-final-set           矩形 30 格一次性提交；重复提交幂等；笔划线段无断点
PASS stroke-undo-recompute     5 格笔划=1 条历史；撤销后相邻格掩码 1→0，重做 0→1
PASS boundary-chunk-invalidation  变化格+四邻脏块集合覆盖跨块左邻/上下邻
PASS chunk-ref-tracking        映射失效命中 1/2 引用块；边界擦除脏键正确
PASS mapping-change-derived    mask=2 真实索引 2→11，格身份与其他映射不变
PASS json-roundtrip            负键/映射/图集 dataURL 往返；非法文件被拒绝
PASS memory-storage            save/list/load/remove 全部通过
PASS demo-boundary-erase       擦除 (0,16) 后邻格掩码 10→8/2，跨块脏键齐备
```

另有断言：`zoomAt` 光标锚点、80×80 矩形 6400 格提交后脏块 ≤36 且角点掩码为 6、
`floorCell(-16.0001)=-17` 等。

本迭代新增 3 组共享自检（应用内「自检」面板与 `npm test` 执行同一份，实际输出）：

```
PASS collision-drill-metrics      跨 16×9 墙长扫掠：格路径候选/实查 16/16，合并路径 1/1，
                                  两路停止均为 79/4,29/2、阻挡 20,14；挖孔 9→12 矩形/重建形状 5；
                                  9 格连桥 12→11/重建形状 3；验收脚本两路各 6/6
PASS collision-persistence-replay 工程 JSON 与碰撞烘焙 JSON 双往返；6 条移动重载重放位置一致；
                                  旧工程缺省 collision=false/solid=false 兼容
PASS collision-selection-independence 隐藏碰撞层/换图集几何不变；同格两碰撞层保留 2 来源；
                                  对角两格为 2 个精确矩形无跨洞盒；挖孔撤销 12→9、重做 9→12
```

`test/collision.test.ts` 13 个专项测试逐条锁定题目数字：标准用例停止 `(7/4,1/2)`、
`t=7/20`、阻挡 `2,0`；`(0,1/2)→(100,1/2)` 仍停 `(7/4,1/2)`（`t=7/400`，验证高速长拖不穿薄墙）；
角点双接触停 `(47/4,9/4)`、阻挡 `['11,1','12,2']`；贴边反向离开/沿边滑行放行、反向入墙 `t=0`
立即停住；内部出生点拒绝、贴边合法；合并划分四不变量（矩形格全在并集、矩形内部不重叠、
并集格数相等、无跨洞包围盒）；把新墙盖到角色身上后 `revalidate` 为 `invalid` 且坐标保持
`5/2`（不瞬移）；工程/烘焙双往返与隐藏层独立性。

### 2. 类型检查与生产构建（`npm run build`）

`tsc -b`（strict + noUnusedLocals/Parameters，含 `src` 与 `test`）零错误；Vite 构建成功，
本迭代新增碰撞模块后为 67 个模块：

```
dist/index.html                   0.44 kB │ gzip:  0.34 kB
dist/assets/index-*.css         26.81 kB │ gzip:  5.97 kB
dist/assets/index-*.js          289.63 kB │ gzip: 100.28 kB
✓ built
```

`npm run dev` 启动后 `http://127.0.0.1:5173/` 返回 200，`/src/main.tsx`、`/src/App.tsx`
经 Vite 转换返回 200；`npm run preview` 在 8080 返回 200 且引用最新哈希产物（本迭代已实际起
preview 并用浏览器验证，见下）。
`docker-compose.yml` 已用 PyYAML 解析校验通过（服务 `tile-scene-editor`，端口 `8080:80`）。

> 说明：当前验证容器内没有 docker CLI / daemon，且执行用户非 root，因此**未实际构建/运行
> Docker 镜像**；Dockerfile 与 Compose 按标准多阶段/nginx 写法提供，在有 Docker 的环境执行
> `docker compose up --build` 即可一键启动。应用本身已通过下方真实浏览器端到端验证。

### 3. 真实浏览器端到端验证（Playwright + headless Chromium）

驱动脚本以 1440×900 打开 `http://127.0.0.1:8080/`（生产构建产物），全程监听
`pageerror` 与 `console.error`，结果 **8/8 步骤通过，pageErrors=0、consoleErrors=0**：

1. **app-boot**：应用就绪，自动载入「跨块验证工程（拐弯·边界擦除·反复平移）」。
2. **inapp-selftest**：打开应用内自检面板，**15/15 全部通过**（核心规则 12/12 +
   浏览器检查 3/3）。浏览器三项为：
   - `browser-export`：真实 Canvas 两次区域渲染逐格一致；覆盖隐藏跨层层的矩形在
     「含隐藏层/排除隐藏层」两种渲染下确实不同；当前工程导出冒烟一致。
   - `browser-chunk-stale`：用真实 `ChunkRenderer` + 真实块画布做像素级验证——
     擦除跨块边界格 `(0,16)` 后，自身块该格 tile 中心 alpha `255→0`，
     跨块左邻 `(-1,16)` tile 右缘 alpha `255→0`（掩码 10→8），
     证明旧块不会盖回新接头，且脏块确实重建。
   - `browser-idb`：独立自检库中保存含图集 dataURL 的记录并读回，图层格数据一致，随后删库。
3. **mouse-stroke-undo-group**：用真实鼠标事件在画布拖出 5 格笔划，
   `history.depth === 1` 且 5 格均为 `dirt`。
4. **undo-whole-stroke**：`Ctrl+Z` 后历史栈归零、5 格全部恢复为空（整条撤销）。
5. **export-cell-verify**：导出默认全内容矩形 `(-48,-36,96×72)`，
   生成 `scene_x-48_y-36_96x72_1x.png`（837.3 KB，下载事件触发），
   回读 PNG 与预览按 32px/格逐格哈希比对：**6912/6912 格完全一致**；
   核对框显示通过，隐藏层未参与渲染。
6. **projects-dialog**：工程库对话框显示 IndexedDB 自动保存记录（含时间与「重开恢复」）。
7. **reopen-from-indexeddb**：`page.reload()` 后应用从 IndexedDB 自动恢复同一工程，
   边界格 `(0,16)` 仍为 `dirt`、跨层验证层仍为隐藏。
8. **no-page-errors**：全程无未捕获异常、无 console error。

证据截图见 `docs/screenshots/`：

| 文件 | 内容 |
| --- | --- |
| `01-editor.png` | 主界面：演示工程渲染、图层、映射编辑器、统计指标 |
| `02-selftest.png` | 应用内自检 15/15 |
| `03-after-paint.png` | 鼠标手绘 5 格笔划后 |
| `04-export-dialog.png` | 导出对话框与区域预览（负坐标矩形） |
| `05-export-verify.png` | PNG 导出后逐格核对 6912/6912 通过 |
| `06-projects.png` | IndexedDB 工程库与自动保存 |
| `07-reopened.png` | 刷新重开后恢复的同一工程 |

### 3b. 碰撞功能真实浏览器 E2E（本迭代在当前容器实际执行）

容器内没有预装浏览器且无 docker/root，因此本次验证自行准备了浏览器运行时：从 npmmirror
二进制镜像下载 `chromium-headless-shell-linux.zip`（revision 1155，解压后
`headless_shell --version` = **Chromium 133.0.6943.16**），缺失的 9+2 个系统库
（libatk/libatk-bridge/libatspi/libgbm/libdrm/libxkbcommon/libXcomposite/libXdamage/
libXfixes/libXrandr/libXi/libwayland-server）以 `apt` 包形式从 mirrors.aliyun.com 下载、
`dpkg-deb -x` 解到 `/tmp/pw/libs` 并用 `LD_LIBRARY_PATH` 加载；驱动用临时目录里的
`playwright-core@1.55.0`（**未加入工程依赖**，`package.json` 依赖不变）。驱动脚本
`/tmp/pw/e2e.mjs` 以 1440×900 打开 `npm run preview` 的 `http://127.0.0.1:8080/`
（最新生产构建），全程监听 `pageerror`/`console.error`，结果 **全部断言通过，
pageErrors=0、consoleErrors=0**：

1. **boot**：应用就绪，顶栏出现「碰撞试玩 (P)」工具按钮。
2. **playground-load**：进入试玩工具 → 点「载入碰撞试玩场」→ 右侧脚本卡显示
   **6/6 通过 / 全部符合期望**；面板同时显示标准停止 `7/4, 1/2`、阻挡 `2,0`、
   演练指标「候选 16 / 候选 1」、挖孔重建 `9→12`；图层面板恰好 **2 个**碰撞层盾牌点亮。
   画布截图可见青色身体位于 `(7/4,1/2)`、黄色请求段贯穿到 `(5,1/2)`、青色实际段止于墙前、
   红色首接触环与「验收用例墙（单格墙/角点）· 碰撞墙（实心）」来源标签。
3. **manual-rational-move**：点「回到出生点」后在有理坐标输入框填 `X=5, Y=1/2` 点「移动」，
   扫掠卡显示「实际停止 7/4, 1/2 · 接触时刻 t=7/20 · 面 x-」，阻挡 chip 为
   `2,0 / 验收用例墙（单格墙/角点）`。
4. **inapp-selftest**：打开应用内自检面板，**核心规则 15/15、浏览器检查 3/3、通过 18/18**，
   其中三条碰撞场景（`collision-drill-metrics` / `collision-persistence-replay` /
   `collision-selection-independence`）在真实浏览器的 Vite 构建中同样 PASS。
5. **reload-restore**：`page.reload()` 后应用从 IndexedDB 自动恢复「碰撞试玩场」
   （左面板出现三个试玩场图层名，2 个碰撞盾牌仍亮——验证载入动作已防抖自动保存且碰撞选择
   随工程恢复）；再进试玩点「重放验收脚本」，绿色 Toast 与面板均为 **6/6**。

证据截图（已存入仓库 `docs/screenshots/`；截图中的中文因临时安装文泉驿字体才正常显示，
与应用逻辑无关）：

| 文件 | 内容 |
| --- | --- |
| `08-collision-playtest.png` | 碰撞试玩场主界面：画布叠加（身体/请求段/首接触/来源）、右侧 6/6 脚本与扫掠明细、碰撞层/实心地形标记 |
| `09-selftest-collision-18.png` | 应用内自检 18/18（核心 15/15 含碰撞三场景 + 浏览器 3/3） |
| `10-collision-after-reload.png` | 刷新恢复工程后重放验收脚本 6/6 的绿色提示 |

> 说明：该 E2E 驱动脚本与浏览器运行时位于容器 `/tmp`（一次性验证环境），未作为仓库文件提交；
> 可重复的仓库内自动化是 `npm test`（17 个顶层测试/28 个断言场景）与应用内「自检」面板。
> 容器内同样没有 docker CLI/daemon，Docker 镜像未在本会话实际构建；Dockerfile/Compose 与
> 依赖清单（`package.json`/`package-lock.json` 未新增依赖）保持基线可构建状态。

### 4. 题目验收点 → 验证对照

| 题目要求 | 落地位置 | 已执行的验证 |
| --- | --- | --- |
| 沿路画路、转弯接头随邻格自动换贴片 | `masks.ts` + 内置 16 变体图集 + 演示网络 | 单测位权序列；浏览器截图可见跨块拐弯/十字；自检像素级 |
| 擦一格后旁边不留通往空处的路口 | 脏块规划含四邻 + 重建重算掩码 | `demo-boundary-erase`（掩码 10→8/2）；`browser-chunk-stale` 像素断言 |
| React/TS/Canvas/IndexedDB | 全栈前端工程 | `tsc` strict + build 通过；浏览器 E2E 全流程 |
| 本地图集 + 虚构地形，可保存/重开/导出小场景，图集随工程 | `defaultAtlas.ts`、`storage.ts`、`serialize.ts` | IDB 往返单测 + 浏览器 reload 恢复 + JSON 往返单测 |
| 同尺寸正方形网格、每地形完整 16 项映射 | `TerrainDef.mapping[16]` + 映射编辑器 | 12 场景断言长度/范围；面板 16 槽可编辑 |
| 身份存储；上1右2下4左8求和；空格/异类不连 | `computeMask` | `mask-bit-order`、`different-terrain-no-connect` |
| 可负整数坐标 + 有序透明图层；跨层不邻居 | `coords.ts`、`LayerData[]` | `negative-floor`、`cross-layer-isolation`、reload 截图 |
| 逆变换后 floor 落格（负侧不用截断） | `screenToCell/floorCell` | 专门断言 `-0.178→-1` 等 |
| 地形笔/矩形/擦除/拾取/笔划撤销 | `EditorStore` 手势 + `HistoryStack` | 真实鼠标笔划 + Ctrl+Z E2E；撤销重算单测 |
| 批量先成最终集合再更新格与四邻；撤销恢复身份重求接头 | `ops.ts`/`commitBatch`/`invalidateChanges` | `batch-final-set`、`stroke-undo-recompute` |
| 分块/直绘二选一 + 绘制量/块重建/保留像素 | `ChunkRenderer` + `StatsPanel` | 主界面指标截图（首帧 256 块重建、稳态帧 0 重建、保留像素累计） |
| 跨块拐弯、边界擦除、反复平移同一工程 | `createDemoProject` | 演示工程含全部要素；E2E 截图与自检 |
| 图层顺序/显隐/透明决定画面；选格看地形/掩码/真实索引 | `LayerPanel`/`InspectorPanel` | 面板与检查器截图；`inspectSelected` 派生 |
| PNG 按指定矩形导出并与预览逐格核对；隐藏层不导出 | `ExportDialog` + `tileDraw` | 6912/6912 哈希一致 E2E；隐藏层差异自检 |
| JSON 保地形和图集引用，不冒充接头索引 | `serialize.ts` | `json-roundtrip` 断言无 `mask/atlasIndex` 字段 |
| 验证负坐标/跨层/换映射/整笔划撤销/关闭重开/旧块不盖新接头 | `selftest.ts` + `browserSelfTest.ts` | 全部在 `npm test` 与应用自检/E2E 中实际执行通过 |
| 地形标实心/可走；多个选中碰撞层实心格取并集；图集透明像素不改碰撞；不用装饰层扩展 | `types.ts`（`TerrainDef.solid`/`LayerData.collision`）、`collision/bake.ts` 的 `collectSolidCells` | `collision-selection-independence`（隐藏层/换图集几何不变、同格 2 来源）；浏览器 E2E 中 2 个碰撞盾牌点亮、烘焙 430 格/9 矩形 |
| 格边长 1、中心与端点有理坐标、方形半边长 1/4 | `collision/rat.ts`（BigInt 分数）、`Rat.HALF_BODY` | `Rat 有理运算精确` 测试；标准用例断言 `7/4`、`1/2` 精确相等而非浮点近似 |
| 连续线段扫掠求最早内部重叠、停接触边界不滑移；向外/沿边允许；内部出生拒绝；不靠采样漏薄墙 | `collision/sweep.ts`（有理 slab + 严格内部区间）、`collision/playtest.ts` | `collision.test.ts` 13 组：标准停止 `(7/4,1/2)`、`(100,1/2)` 长拖同点、贴边离开/滑行/反向 `t=0`、出生拒绝；`collision-drill-metrics` |
| 角点同时接触与贴边反向离开 | `sweep.ts` 多形状同 `t` 并列 + 双轴面检测 | 角点用例停 `(47/4,9/4)`、阻挡 `['11,1','12,2']`；E2E 脚本第③④⑤步 6/6 |
| 格查询 vs 合并矩形两路同一几何；不用跨洞大包围盒 | `createCellQuery`/`createMergedQuery`/`assertTwoPathsAgree`、`mergeSolidCells` | 验收脚本两路 `sameScriptPositions`；合并四不变量测试；演练 16/16 vs 1/1 且停止一致 |
| 大块墙体/细长走廊/刚挖单格孔；记录候选形状、实际检查数、编辑重建量 | `collision/scenario.ts`（`runCollisionDrill`）、`PlaytestPanel` 指标卡 | 实测 16→1 候选；挖孔 9→12 矩形/重建 5 形状；连桥 12→11/重建 3；面板与自检输出同一数字；截图 `08` |
| 试玩窗口显示实际身体、请求线段、首接触、阻挡格来源 | `render/playtestOverlay.ts` + `components/PlaytestPanel.tsx` + `CanvasStage` 接线 | 浏览器 E2E 断言面板文本与 `blocker-chip`；截图 `08/09` 可见全部要素 |
| 图层编辑后重核角色与障碍；被新墙覆盖则暂停标 invalid、不瞬移 | `EditorStore.rebuildCollisionBake`→`PlaytestSession.revalidate`、面板/画布横幅 | `编辑把角色当前位置盖住` 测试（status=invalid、坐标保持 5/2、撤墙恢复 ready）；store 在格编辑/碰撞切换后重烤 |
| 烘焙产物保格来源与查询接口；导出重载跑同一组移动位置相同 | `serializeCollisionBake/parseCollisionBake`、`ProjectData.playtest.script`、`serialize.ts` | `collision-persistence-replay` 自检 + `烘焙产物 JSON`/`工程导出导入` 单测；浏览器 reload 恢复试玩场后重放 6/6（截图 `10`） |
| 撤销开孔、隐藏绘制层但仍选碰撞层、恢复工程都不改碰撞许可 | 历史栈撤销重放 + `collision` 独立于 `visible` + 工程重载重烤 | `collision-selection-independence`（撤销 12→9/重做 9→12、隐藏后矩形 id 集合相同）；浏览器 reload 后 2 个碰撞层仍选中且 6/6 |

## 七、数据与隐私

- 所有数据仅保存在浏览器本地 IndexedDB（库名 `ortho-tile-scene-editor`）与你主动导出的
  JSON/PNG 文件中；应用不发起任何网络请求（依赖仅在构建期安装）。
- 内置图集由代码生成；上传的图集以 dataURL 嵌入工程记录与 JSON，因此工程文件自包含。
- 清除浏览器站点数据会删除 IndexedDB 工程；请用「导出JSON」做长期备份。

## 八、开发备注

- 核心逻辑（`src/core`）不依赖 DOM/React，`npm test` 直接用 tsx 执行；
  应用内「自检」面板复用同一套 `runCoreSelfTests()`，并追加浏览器像素/存储检查。
- 若在无桌面库的精简 Linux 容器中运行无头浏览器，需要 Chromium 依赖库
  （libatk、libgbm、libdrm、libxkbcommon、libXi 等）；本仓库的 Docker 镜像基于
  node/nginx，不包含浏览器，浏览器验证仅在开发容器中按需进行。
