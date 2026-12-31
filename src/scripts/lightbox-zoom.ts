export function clampScale(scale: number) {
  return Math.min(4, Math.max(1, scale));
}

export function wheelScale(
  scale: number,
  event: Pick<WheelEvent, "deltaMode" | "deltaY" | "preventDefault">
) {
  // 到达缩放边界时也要拦截滚动，避免滚轮继续作用于正文。
  event.preventDefault();
  const { deltaMode, deltaY } = event;
  // 每 400 像素、约 12 行或 1 页缩放一倍，反向滚动可回到原倍率。
  const unit = deltaMode === 1 ? 32 : deltaMode === 2 ? 400 : 1;
  return clampScale(scale * 2 ** (-(deltaY * unit) / 400));
}

/** 拖动距离是屏幕像素，偏移量是缩放前的图片像素；未铺满的方向保持居中。 */
export function panOffset(
  offset: number,
  movement: number,
  scale: number,
  imageSize: number,
  viewportSize: number
) {
  const limit = Math.max(0, (imageSize - viewportSize / scale) / 2);
  return Math.min(limit, Math.max(-limit, offset + movement / scale));
}
