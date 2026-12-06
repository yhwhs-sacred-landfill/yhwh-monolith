export function binnamonWindowShape(layout, width, height) {
  if (!layout) return [];
  const scaleX = width / layout.viewportWidth;
  const scaleY = height / layout.viewportHeight;
  const x = Math.max(0, Math.round(layout.x * scaleX));
  const y = Math.max(0, Math.round(layout.y * scaleY));
  const right = Math.min(width, Math.round((layout.x + layout.width) * scaleX));
  const bottom = Math.min(height, Math.round((layout.y + layout.height) * scaleY));
  if (right <= x || bottom <= y) return [];
  return [
    { x: 0, y: 0, width, height: y },
    { x: 0, y: bottom, width, height: height - bottom },
    { x: 0, y, width: x, height: bottom - y },
    { x: right, y, width: width - right, height: bottom - y },
  ].filter(rect => rect.width > 0 && rect.height > 0);
}
