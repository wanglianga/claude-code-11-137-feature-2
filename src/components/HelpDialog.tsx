import { useStore } from '../editor/useStore';
import { Modal } from './Modal';

export function HelpDialog() {
  const store = useStore();
  return (
    <Modal title="使用说明与本题验证步骤" onClose={() => store.setModal(null)} wide>
      <div className="help">
        <h3>快速上手</h3>
        <ol>
          <li>顶栏选择工具：<code>V</code> 检查 / <code>B</code> 地形笔 / <code>R</code> 矩形填充 / <code>E</code> 擦除 / <code>I</code> 拾取 / <code>H</code> 平移。</li>
          <li>在左侧「地形与 16 项映射」选择地形；点击 16 个掩码槽之一，再点下方图集贴片即可修改该掩码对应的真实图集索引。</li>
          <li>左键在画布绘制；拖拽笔划整条合并为一次撤销（<code>Ctrl+Z</code>，重做 <code>Ctrl+Shift+Z</code>）。</li>
          <li>右键 / 中键 / 按住空格拖拽平移；滚轮以光标为锚缩放；「适应」按钮或 <code>F</code> 回到全图。</li>
          <li>右侧检查器点击任意格查看地形、邻接掩码位与真实图集索引；统计面板实时显示贴片绘制量、块重建与保留像素。</li>
          <li>「保存」写入 IndexedDB（图集随工程保存）；「导出JSON」得到可再导入的工程文件；「导出PNG」按指定格矩形导出并逐格核对。</li>
        </ol>

        <h3>接头规则（题目硬性约定）</h3>
        <p>
          每个单元只保存<strong>地形身份</strong>。同一图层内，上方同类=1、右=2、下=4、左=8，
          求和得到 0..15 掩码，作为该地形完整 16 项映射的下标取贴片。空格或相邻为不同地形不连；
          另一图层的同类格<strong>不参与</strong>邻居计算。擦除一格后，其四邻掩码立即重算，
          相邻贴片会换成封头/拐角，不会保留指向空格的路口。
        </p>

        <h3>碰撞烘焙与方形角色试玩（本题新增）</h3>
        <p>
          每个地形可在左侧地形面板用盾牌开关标记为<strong>实心</strong>或<strong>可走</strong>；
          每个图层可用图层面板的盾牌按钮选为<strong>碰撞层</strong>。多个选中碰撞层的实心格取并集，
          烘焙为「保留格来源的精确合并矩形」+ 逐格查询两条等价路径。碰撞只认这两个作者标记，
          <strong>与图层眼睛显隐、不透明度、图集透明像素完全无关</strong>；本功能不新增装饰层。
          角色是轴对齐方形、半边长 <code>1/4</code>（格边长 1），中心与端点全部用有理分数；
          一次移动是中心沿给定线段连续前进，slab 精确求交找最早的内部重叠时刻，
          停在接触边界、本次不滑移；贴边向外或沿边移动放行；出生点落在实心内部会被拒绝；
          超长拖动（端点在墙后）也不会穿过 1 格薄墙。
        </p>
        <div className="verify-step">
          <strong>⑧ 标准碰撞用例：</strong>点顶栏「碰撞试玩」(或按 <code>P</code>)，在右侧面板点
          「载入碰撞试玩场」，再点「重放验收脚本」：第①条 <code>(0,1/2)→(5,1/2)</code> 应停在
          <code>(7/4,1/2)</code>，画布显示青色身体、黄色请求虚线、青色实际段、红色首接触与
          阻挡格 <code>(2,0)</code> 来源；脚本 6/6 通过，含角点同时接触 <code>(11,1)/(12,2)</code>
          与贴边反向离开。
        </div>
        <div className="verify-step">
          <strong>⑨ 编辑后重核与显隐独立性：</strong>在试玩场用擦除工具挖开指标场景的单格孔
          <code>(55,4)</code>（或直接在面板看「演练指标」）：烘焙矩形 9→12、记录重建形状量；
          把碰撞层眼睛关掉（画面隐藏）但盾牌仍亮，角色碰撞不变；画一堵新墙盖住当前角色后，
          面板与画布出现红色暂停横幅并标 invalid，坐标不被瞬移；撤销 (Ctrl+Z) 后自动恢复。
          「导出JSON」含碰撞选择与验收脚本，导入后「重放验收脚本」位置完全一致；
          「导出碰撞烘焙」得到带格来源的 <code>.collision-bake.json</code>。
        </div>

        <h3>建议的手工验证路径（与内置自检/Node 测试一一对应）</h3>
        <div className="verify-step">
          <strong>① 负坐标：</strong>载入「跨块验证工程」，缩小后平移到左上角，草地基底延伸到
          <code> x=-48, y=-36</code>；在 <code>(-1,-1)</code> 附近用地形笔绘制，检查器显示坐标为负且掩码正确
          （逆变换用 <code>Math.floor</code>，不会把 -0.2 落到 0 格）。
        </div>
        <div className="verify-step">
          <strong>② 跨层同类不接：</strong>图层面板显示「跨层同类验证（默认隐藏）」层。
          该层在 <code>(16,0)/(17,0)/(16,-1)</code> 有三格泥路，与主干道同坐标重叠；
          用检查器分别查看两层同一格的掩码：道路层为十字/直连，验证层只在自身三格内求接头。
        </div>
        <div className="verify-step">
          <strong>③ 画完再换映射：</strong>选中「泥土路」，把掩码 <code>2</code>（仅右连）槽的映射改指向任意其他图集格
          （或点选图集里另一贴片）；所有对应贴片即时更换，格数据与撤销栈不变。可在统计中看到引用块重建数。
        </div>
        <div className="verify-step">
          <strong>④ 跨块拐弯与边界擦除：</strong>演示工程的 <code>(16,16)</code> 是跨块角点
          （自身块 <code>@1,1</code>，左邻在 <code>@0,1</code>，上邻在 <code>@1,0</code>）；
          边界格 <code>(0,16)</code> 原为水平直连（掩码 10）。用擦除工具点掉它，
          检查器看左邻 <code>(-1,16)</code> 掩码变为 8（只剩左）、右邻 <code>(1,16)</code> 变为 2（只剩右）；
          平移经过该区域，旧块不会盖回新接头（自检含像素级断言）。
        </div>
        <div className="verify-step">
          <strong>⑤ 撤销整条笔划：</strong>用地形笔拖一条穿过多个块的长线，一次 <code>Ctrl+Z</code> 全部恢复；
          撤销恢复的是地形身份，接头随之重算。
        </div>
        <div className="verify-step">
          <strong>⑥ 关闭后重开：</strong>点「保存」命名工程（或直接等待自动保存），刷新/关闭重开页面，
          应用自动恢复自动保存工程；也可在「工程」对话框打开命名记录或导入导出的 JSON。
        </div>
        <div className="verify-step">
          <strong>⑦ 性能对照：</strong>在大片已绘区域反复平移：分块模式下「累计贴片绘制」几乎不增长、
          「累计保留像素」持续增加；切到「逐格直绘」后每帧「本帧贴片绘制」等于可见格数。
          做一次跨块边缘编辑，观察「本帧块重建」只命中相关块（含邻块）。
        </div>

        <h3>自动化验证</h3>
        <p>
          工程内 <code>npm test</code> 使用 Node 22 + tsx 运行 15 组核心规则场景与
          <code>test/collision.test.ts</code> 的 13 组碰撞专项断言
          （7/4 标准停止、超长拖、角点双接触、贴边离开/滑行、出生拒绝、两路等价、
          合并精确划分、候选/检查数与重建量、烘焙/工程双往返重放、显隐无关、撤销恢复）。
          应用内「自检」面板复用同一套场景并追加浏览器像素/存储检查（共 18 项核心+浏览器检查）。
          构建验证：<code>npm run build</code>（tsc 严格类型检查 + Vite 打包）。
        </p>
      </div>
    </Modal>
  );
}
