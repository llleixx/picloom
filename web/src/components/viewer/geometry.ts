type ViewportOffset = { x: number; y: number };
export type Size = { width: number; height: number };
export type View = { x: number; y: number } & (
  { zoom: number } | { scale: number }
);
export const fit: View = { zoom: 1, x: 0.5, y: 0.5 };

function center(value: number, viewport: number, image: number) {
  const inset = Math.min(0.5, viewport / (2 * image));
  return Math.max(inset, Math.min(1 - inset, value));
}

export function layout(
  box: Size,
  image: Size,
  view: View,
  mode: "relative" | "absolute" = "relative",
) {
  const fitScale = Math.min(box.width / image.width, box.height / image.height);
  const scale = "scale" in view ? view.scale : fitScale * view.zoom;
  const width = scale * image.width,
    height = scale * image.height;
  const x = center(view.x, box.width, width),
    y = center(view.y, box.height, height);

  function move(
    factor: number,
    from: ViewportOffset = { x: 0, y: 0 },
    to = from,
  ): View {
    const next = Math.max(
      Math.min(0.1 * fitScale, 1, scale),
      Math.min(scale * factor, Math.max(8 * fitScale, 8, scale)),
    );
    const ratio = next / scale;
    return {
      ...(mode === "absolute" ? { scale: next } : { zoom: next / fitScale }),
      x: center(x + (from.x - to.x / ratio) / width, box.width, width * ratio),
      y: center(
        y + (from.y - to.y / ratio) / height,
        box.height,
        height * ratio,
      ),
    };
  }
  return { width, height, x, y, scale, canPan: scale > fitScale, move };
}
