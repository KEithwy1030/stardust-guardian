// mulberry32 种子随机。模拟内全部随机（刷怪角度、重锤者判定、暴击、
// 升级抽选、宝石合并）都走这里；同一种子 + 同一串输入 = 完全相同的结果。
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
