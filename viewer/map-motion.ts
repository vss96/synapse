/**
 * FLIP animation math for live map updates: when cards move or appear, computes where they start from
 * and interpolates both cards and their Bezier tree edges together so nothing teleports.
 * Pure, so it is unit-tested without a DOM.
 */

export const MOTION_MS = 260;

export interface CardPose {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly parent?: string;
}

export interface CardTween {
  readonly fromDx: number;
  readonly fromDy: number;
  readonly fadeIn: boolean;
}

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

export function easeOutCubic(t: number): number {
  const k = clamp(t, 0, 1);
  return 1 - (1 - k) ** 3;
}

/** Cubic Bezier path string between a parent edge point and a child edge point. */
export function treeEdgeD(x1: number, y1: number, x2: number, y2: number): string {
  const mx = (x1 + x2) / 2;
  return `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`;
}

/**
 * Plans start offsets for cards that moved or were just added between two layouts.
 * Unchanged cards are omitted so only affected cards and edges animate.
 */
export function planCardTweens(prev: ReadonlyMap<string, CardPose>, next: ReadonlyMap<string, CardPose>): Map<string, CardTween> {
  const tweens = new Map<string, CardTween>();
  for (const [id, target] of next) {
    const before = prev.get(id);
    if (before) {
      const fromDx = before.x - target.x;
      const fromDy = before.y + before.h / 2 - (target.y + target.h / 2);
      if (Math.abs(fromDx) > 0.5 || Math.abs(fromDy) > 0.5) {
        tweens.set(id, { fromDx, fromDy, fadeIn: false });
      }
      continue;
    }
    const parent = target.parent !== undefined ? next.get(target.parent) : undefined;
    const fromDx = parent ? clamp((parent.x + parent.w / 2 - (target.x + target.w / 2)) * 0.16, -40, 40) : -14;
    const fromDy = parent ? clamp((parent.y + parent.h / 2 - (target.y + target.h / 2)) * 0.16, -24, 24) : 0;
    tweens.set(id, { fromDx, fromDy, fadeIn: true });
  }
  return tweens;
}

/** Each card's interpolated position at `progress` (0..1), used for mid-flight retargeting and edge updates. */
export function currentCardPoses(next: ReadonlyMap<string, CardPose>, tweens: ReadonlyMap<string, CardTween>, progress: number): Map<string, CardPose> {
  const remain = 1 - easeOutCubic(progress);
  const poses = new Map<string, CardPose>();
  for (const [id, target] of next) {
    const tween = tweens.get(id);
    poses.set(id, tween ? { ...target, x: target.x + tween.fromDx * remain, y: target.y + tween.fromDy * remain } : target);
  }
  return poses;
}
