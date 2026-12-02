// 有理坐标：角色中心、移动端点、半边长与扫掠时刻全部用精确分数表示。
// 题目硬性约定“角色中心和移动端点用有理坐标”，且标准用例要求恰好得到 (7/4, 1/2)；
// 用 number 浮点做 slab 求交可能得到 1.7499999999999998，故这里用 BigInt 分数
// （分子/分母互质、分母恒正），所有比较与求交都是精确的，薄墙不会因采样或误差被漏过。

export class Rat {
  readonly n: bigint;
  readonly d: bigint; // 恒 > 0，且与 n 互质

  private constructor(n: bigint, d: bigint) {
    if (d <= 0n) throw new Error(`Rat 分母必须为正: ${d}`);
    this.n = n;
    this.d = d;
  }

  /** 由整数（或 BigInt）构造并约分。 */
  static of(n: number | bigint, d: number | bigint = 1): Rat {
    let nn = typeof n === 'bigint' ? n : BigInt(Math.trunc(n));
    let dd = typeof d === 'bigint' ? d : BigInt(Math.trunc(d));
    if (dd === 0n) throw new Error('Rat 分母不能为 0');
    if (dd < 0n) {
      nn = -nn;
      dd = -dd;
    }
    if (nn === 0n) return Rat.ZERO;
    const g = gcd(abs(nn), dd);
    return new Rat(nn / g, dd / g);
  }

  static readonly ZERO = new Rat(0n, 1n);
  static readonly ONE = new Rat(1n, 1n);
  static readonly HALF = Rat.of(1, 2);
  /** 方形角色半边长 1/4（格边长 1）。 */
  static readonly HALF_BODY = Rat.of(1, 4);

  /**
   * 解析有理文本：支持整数 `3`、小数 `1.75` / `-0.5`、分数 `7/4` / `-1/2`。
   * 面板输入与持久化脚本都走这里，避免 "1.75" 变成二进制近似。
   */
  static parse(text: string): Rat {
    const s = text.trim();
    if (!s) throw new Error('空有理坐标');
    if (s.includes('/')) {
      const [a, b] = s.split('/');
      if (!a || !b) throw new Error(`非法分数: ${s}`);
      return Rat.of(BigInt(a.trim()), BigInt(b.trim()));
    }
    if (s.includes('.') || s.startsWith('-.')) {
      const neg = s.startsWith('-');
      const body = neg ? s.slice(1) : s;
      const [intPart, fracPart = ''] = body.split('.');
      if (!/^\d*$/.test(intPart) || !/^\d*$/.test(fracPart)) {
        throw new Error(`非法小数: ${s}`);
      }
      const digits = `${intPart || '0'}${fracPart}`;
      const denom = 10n ** BigInt(fracPart.length);
      return Rat.of(neg ? -BigInt(digits) : BigInt(digits), denom);
    }
    return Rat.of(BigInt(s));
  }

  /** 把屏幕逆变换得到的浮点世界坐标吸附到 1/4 格网格（试玩点击用，仍产出精确分数）。 */
  static quarterSnap(x: number): Rat {
    return Rat.of(Math.round(x * 4), 4);
  }

  add(o: Rat): Rat {
    return Rat.of(this.n * o.d + o.n * this.d, this.d * o.d);
  }

  sub(o: Rat): Rat {
    return Rat.of(this.n * o.d - o.n * this.d, this.d * o.d);
  }

  mul(o: Rat): Rat {
    return Rat.of(this.n * o.n, this.d * o.d);
  }

  div(o: Rat): Rat {
    if (o.n === 0n) throw new Error('Rat 除以 0');
    return Rat.of(this.n * o.d, this.d * o.n);
  }

  neg(): Rat {
    return new Rat(-this.n, this.d);
  }

  cmp(o: Rat): -1 | 0 | 1 {
    const lhs = this.n * o.d;
    const rhs = o.n * this.d;
    if (lhs < rhs) return -1;
    if (lhs > rhs) return 1;
    return 0;
  }

  eq(o: Rat): boolean {
    return this.cmp(o) === 0;
  }

  lt(o: Rat): boolean {
    return this.cmp(o) < 0;
  }

  le(o: Rat): boolean {
    return this.cmp(o) <= 0;
  }

  gt(o: Rat): boolean {
    return this.cmp(o) > 0;
  }

  ge(o: Rat): boolean {
    return this.cmp(o) >= 0;
  }

  static min(a: Rat, b: Rat): Rat {
    return a.cmp(b) <= 0 ? a : b;
  }

  static max(a: Rat, b: Rat): Rat {
    return a.cmp(b) >= 0 ? a : b;
  }

  /** 向负无穷取整（与格子坐标 floor 语义一致）。 */
  floor(): bigint {
    // BigInt 除法向 0 截断；负数且有余数时再减 1。
    const q = this.n / this.d;
    const r = this.n % this.d;
    if (r !== 0n && this.n < 0n) return q - 1n;
    return q;
  }

  toNumber(): number {
    return Number(this.n) / Number(this.d);
  }

  /** 持久化 / 日志用的精确文本：整数不带分母，其余为 `n/d`。 */
  toString(): string {
    return this.d === 1n ? this.n.toString() : `${this.n}/${this.d}`;
  }

  toJSON(): string {
    return this.toString();
  }
}

function abs(n: bigint): bigint {
  return n < 0n ? -n : n;
}

function gcd(a: bigint, b: bigint): bigint {
  while (b !== 0n) {
    const t = a % b;
    a = b;
    b = t;
  }
  return a;
}

/** 有理二维向量（角色中心 / 端点）。 */
export interface RatVec {
  x: Rat;
  y: Rat;
}

export function rv(x: Rat | number | string, y: Rat | number | string): RatVec {
  return {
    x: x instanceof Rat ? x : Rat.parse(typeof x === 'number' ? String(x) : x),
    y: y instanceof Rat ? y : Rat.parse(typeof y === 'number' ? String(y) : y),
  };
}

export function rvInt(x: number, y: number): RatVec {
  return { x: Rat.of(x), y: Rat.of(y) };
}

export function vAdd(a: RatVec, b: RatVec): RatVec {
  return { x: a.x.add(b.x), y: a.y.add(b.y) };
}

export function vSub(a: RatVec, b: RatVec): RatVec {
  return { x: a.x.sub(b.x), y: a.y.sub(b.y) };
}

export function vScale(a: RatVec, s: Rat): RatVec {
  return { x: a.x.mul(s), y: a.y.mul(s) };
}

/** C(t) = from + t * (to - from)，t 为有理时刻。 */
export function vLerp(from: RatVec, to: RatVec, t: Rat): RatVec {
  return vAdd(from, vScale(vSub(to, from), t));
}

export function rvEq(a: RatVec, b: RatVec): boolean {
  return a.x.eq(b.x) && a.y.eq(b.y);
}

export function rvText(v: RatVec): string {
  return `(${v.x.toString()}, ${v.y.toString()})`;
}

/** 不带括号的精确文本，如 `7/4, 1/2`（报告/断言比较用）。 */
export function rvFlat(v: RatVec): string {
  return `${v.x.toString()}, ${v.y.toString()}`;
}

/** 有理轴对齐闭矩形（世界坐标）。 */
export interface RatRect {
  x0: Rat;
  y0: Rat;
  x1: Rat;
  y1: Rat;
}

export function ratRectInt(x0: number, y0: number, x1: number, y1: number): RatRect {
  return { x0: Rat.of(x0), y0: Rat.of(y0), x1: Rat.of(x1), y1: Rat.of(y1) };
}

/** 整数格 (x,y) 占据的世界矩形 [x,x+1] × [y,y+1]。 */
export function cellWorldRect(x: number, y: number): RatRect {
  return ratRectInt(x, y, x + 1, y + 1);
}

export function rectsIntersectClosed(a: RatRect, b: RatRect): boolean {
  return !a.x1.lt(b.x0) && !b.x1.lt(a.x0) && !a.y1.lt(b.y0) && !b.y1.lt(a.y0);
}
