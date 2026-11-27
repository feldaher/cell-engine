// When each cut plane first appeared on screen (v0.7.0): the renderer stamps a piece's planes when it first draws the
// piece, and a cut face's age is the frame time since then. A cut copies its parent's planes into new pieces, so
// planes match by value; a plane that bounds no live piece is forgotten, so the same cut made again later is new.

import type { Plane } from '../contracts';

const key = (p: Plane) => [p.n[0], p.n[1], p.n[2], p.d].map((x) => Math.round(x * 1e4)).join(',');

export class PlaneClock {
  private born = new Map<string, number>();

  /** The time each plane was first stamped (`time` for a plane not seen before). */
  stamp(planes: Plane[], time: number): number[] {
    return planes.map((p) => {
      const k = key(p);
      if (!this.born.has(k)) this.born.set(k, time);
      return this.born.get(k)!;
    });
  }

  /** Forgets every plane that bounds none of `live` (call once per frame, after stamping). */
  keep(live: Plane[][]) {
    const alive = new Set(live.flat().map(key));
    for (const k of this.born.keys()) if (!alive.has(k)) this.born.delete(k);
  }
}
