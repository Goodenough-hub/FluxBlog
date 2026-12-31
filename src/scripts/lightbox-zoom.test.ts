import { describe, expect, it } from "vitest";
import { panOffset, wheelScale } from "./lightbox-zoom";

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
    expect(panOffset(100, 0, 2, 900, 1200)).toBe(100);
    expect(panOffset(-200, 0, 2, 900, 1200)).toBe(-150);
    expect(panOffset(200, 0, 1, 900, 1200)).toBe(0);
  });
});

describe("文章图片预览拖动平移", () => {
  it.each([2, 4])("放大到 %i 倍后，图片跟随鼠标移动相同的屏幕距离", scale => {
    const offset = panOffset(20, 80, scale, 900, 1200);
    expect((offset - 20) * scale).toBe(80);
    expect(panOffset(offset, -80, scale, 900, 1200)).toBe(20);
  });

  it("拖到两端不会露白，反向拖动立即生效", () => {
    const edge = panOffset(0, 1000, 2, 900, 1200);
    expect(edge).toBe(150);
    expect(panOffset(edge, -10, 2, 900, 1200)).toBe(145);
    expect(panOffset(edge, -1000, 2, 900, 1200)).toBe(-150);
  });

  it("未放大或图片在该方向未铺满时保持居中", () => {
    expect(panOffset(0, 100, 1, 900, 1200)).toBe(0);
    expect(panOffset(0, 100, 2, 300, 1200)).toBe(0);
  });
});
