// 空间哈希（格 64px），碰撞与邻居查询走这里，不许 O(n²) 全配对。
// queryCircle 只做粗筛：返回圆覆盖到的格子里的全部实体，精确距离由调用方判。
import type { Vec } from './types';

export class SpatialHash<T extends { pos: Vec }> {
  private cellSize: number;
  private cells: Map<number, T[]>;

  constructor(cellSize: number) {
    this.cellSize = cellSize;
    this.cells = new Map();
  }

  clear(): void {
    for (const arr of this.cells.values()) arr.length = 0;
  }

  insert(item: T): void {
    const cx = Math.floor(item.pos.x / this.cellSize);
    const cy = Math.floor(item.pos.y / this.cellSize);
    const k = (cx + 64) * 256 + (cy + 64);
    let arr = this.cells.get(k);
    if (!arr) {
      arr = [];
      this.cells.set(k, arr);
    }
    arr.push(item);
  }

  queryCircle(x: number, y: number, r: number, out: T[]): void {
    const minCx = Math.floor((x - r) / this.cellSize);
    const maxCx = Math.floor((x + r) / this.cellSize);
    const minCy = Math.floor((y - r) / this.cellSize);
    const maxCy = Math.floor((y + r) / this.cellSize);
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cy = minCy; cy <= maxCy; cy++) {
        const arr = this.cells.get((cx + 64) * 256 + (cy + 64));
        if (arr) {
          for (const item of arr) out.push(item);
        }
      }
    }
  }
}
