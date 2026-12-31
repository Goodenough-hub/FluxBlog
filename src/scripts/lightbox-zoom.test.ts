import { describe, expect, it } from "vitest";
import { clampOffset, wheelScale } from "./lightbox-zoom";

function wheel(deltaY: number, deltaMode = 0) {
  return Object.assign(new Event("wheel", { cancelable: true }), { deltaY, deltaMode });
}

describe("文章图片预览滚轮缩放", () => {
  it.each([[0, 100], [1, 3], [2, 1]])(
    "滚轮模式 %i 上滚放大、反向滚动复原，均不滚动文章",
    (mode, step) => {
      const up = wheel(-step, mode);
      const down = wheel(step, mode);
      const scale = wheelScale(1, up);
      expect(scale).toBeGreaterThan(1);
      expect(wheelScale(scale, down)).toBeCloseTo(1);
      expect(up.defaultPrevented).toBe(true);
      expect(down.defaultPrevented).toBe(true);
    }
  );

  it.each([[1, 100], [4, -100], [2, 0]])(
    "倍率为 %i 时继续越界或水平滚动也不穿透到文章",
    (scale, delta) => {
      const event = wheel(delta);
      expect(wheelScale(scale, event)).toBe(scale);
      expect(event.defaultPrevented).toBe(true);
    }
  );

  it("快速滚动不会超过触屏缩放的上下限", () => {
    expect(wheelScale(2, wheel(-2000))).toBe(4);
    expect(wheelScale(2, wheel(2000))).toBe(1);
  });

  it("缩放时保留可见范围内的偏移，缩小时不露出图片边缘外的空白", () => {
    expect(clampOffset(100, 2, 900, 1200)).toBe(100);
    expect(clampOffset(-200, 2, 900, 1200)).toBe(-150);
    expect(clampOffset(200, 1, 900, 1200)).toBe(0);
  });
});
