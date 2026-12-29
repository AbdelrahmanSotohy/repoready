import type { Severity, Status } from "../core/types.ts";
import type { Theme } from "./theme.ts";

/** One file of the project. `size` is 0 to 1 on a logarithmic scale. */
export interface Pillar {
  size: number;
  severity: Severity | null;
}
/** Where the pillars stand, as fractions of the picture. The page uses the same numbers for its links. */
export interface Stage {
  left: number;
  right: number;
  water: number;
  tallest: number;
}

interface Palette {
  sky: string;
  haze: string;
  ridges: [string, string, string];
  tree: string;
  mist: string;
  stars: number;
  slab: [string, string];
  edge: string;
  deep: string;
  light: Record<Exclude<Severity, "info">, string>;
  glow: number;
}

const PALETTES: Record<Theme, Palette> = {
  dark: {
    sky: "9 12 18", haze: "58 74 92", ridges: ["31 41 53", "19 27 36", "12 17 23"], tree: "6 9 12", mist: "120 142 164", stars: 0.7,
    slab: ["150 170 190", "38 50 62"], edge: "222 232 240", deep: "8 10 14",
    light: { high: "255 92 70", medium: "255 178 66", low: "92 164 255" }, glow: 1,
  },
  light: {
    sky: "176 192 206", haze: "240 236 228", ridges: ["184 196 205", "150 166 177", "112 130 142"], tree: "62 78 88", mist: "250 249 246", stars: 0,
    slab: ["250 252 253", "146 162 174"], edge: "255 255 255", deep: "150 168 182",
    light: { high: "222 52 34", medium: "214 130 10", low: "36 108 214" }, glow: 0.55,
  },
};
/** The light on the horizon follows the result of the scan. */
const HORIZON: Record<Status, string> = { "not-ready": "214 72 48", "needs-attention": "226 150 58", incomplete: "150 150 160", ready: "96 206 158" };

const rgb = (color: string, alpha = 1): string => `rgb(${color} / ${alpha})`;

/** A repeatable random sequence, so the same project always gives the same picture. */
function sequence(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function ellipse(ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, color: string, alpha: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1, ry / rx);
  const fill = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
  fill.addColorStop(0, rgb(color, alpha));
  fill.addColorStop(0.45, rgb(color, alpha * 0.35));
  fill.addColorStop(1, rgb(color, 0));
  ctx.fillStyle = fill;
  ctx.fillRect(-rx, -rx, rx * 2, rx * 2);
  ctx.restore();
}

function ridgeAt(x: number, layer: number): number {
  const f = 1 + layer * 0.7;
  return Math.sin(x * 2.3 * f + layer * 2.1) * 0.5 + Math.sin(x * 5.9 * f + layer) * 0.24 + Math.sin(x * 13.7 * f + layer * 5) * 0.1 + Math.sin(x * 31 * f) * 0.035;
}

function conifer(ctx: CanvasRenderingContext2D, x: number, base: number, height: number, random: () => number): void {
  const tiers = Math.max(5, Math.round(height / 9));
  const half = height * 0.17;
  const side = (direction: 1 | -1): [number, number][] => {
    const points: [number, number][] = [];
    for (let tier = 1; tier <= tiers; tier++) {
      const y = base - height + (height * 0.96 * tier) / tiers;
      const reach = half * (tier / tiers) ** 0.85 * (0.72 + random() * 0.45);
      points.push([x + direction * reach, y], [x + direction * reach * 0.55, y - height * 0.006]);
    }
    return points;
  };
  ctx.beginPath();
  ctx.moveTo(x, base - height);
  for (const [px, py] of side(1)) ctx.lineTo(px, py);
  ctx.lineTo(x, base + 2);
  for (const [px, py] of side(-1).reverse()) ctx.lineTo(px, py);
  ctx.closePath();
  ctx.fill();
}

/** Draws everything above the water once. The water repeats it upside down on every frame. */
function drawLand(ctx: CanvasRenderingContext2D, width: number, shore: number, height: number, palette: Palette, status: Status, pillars: Pillar[], stage: Stage): void {
  const random = sequence(7);
  const center = ((stage.left + stage.right) / 2) * width;
  const sky = ctx.createLinearGradient(0, 0, 0, shore);
  sky.addColorStop(0, rgb(palette.sky));
  sky.addColorStop(1, rgb(palette.haze));
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, width, shore);
  for (let star = 0; palette.stars > 0 && star < width / 9; star++) {
    ctx.fillStyle = rgb("226 234 242", random() ** 3 * palette.stars);
    ctx.fillRect(random() * width, random() * shore * 0.62, 1.2, 1.2);
  }
  ellipse(ctx, center, shore, width * 0.52, height * 0.42, HORIZON[status], 0.85 * palette.glow);

  for (const [layer, color] of palette.ridges.entries()) {
    const level = shore - height * (0.2 - layer * 0.062);
    const swing = height * (0.1 - layer * 0.016);
    const y = (x: number): number => level - ridgeAt(x / Math.max(width, 900), layer) * swing;
    const fill = ctx.createLinearGradient(0, level - swing, 0, shore);
    fill.addColorStop(0, rgb(color));
    fill.addColorStop(1, rgb(color, 0.72));
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.moveTo(0, shore);
    for (let x = 0; x <= width + 3; x += 3) ctx.lineTo(x, y(x));
    ctx.lineTo(width, shore);
    ctx.fill();
    if (layer > 0) {
      ctx.fillStyle = rgb(color);
      for (let x = 0; x < width; x += 5 + random() * 9) conifer(ctx, x, y(x) + 4, (6 + random() * 13) * layer, random);
    }
    ellipse(ctx, width * (0.3 + layer * 0.24), shore - height * 0.03, width * 0.6, height * 0.09, palette.mist, 0.17);
  }

  // Large trees at both sides frame the lake. They stand behind the pillars, so no file is hidden.
  ctx.fillStyle = rgb(palette.tree);
  for (const [edge, direction] of [[0, 1], [width, -1]] as const) {
    for (let tree = 0; tree < 11; tree++) {
      const away = (tree / 11) ** 1.35;
      conifer(ctx, edge + direction * (away * Math.min(width * 0.24, 330) - 14 + random() * 14), shore + 3, height * (0.5 - away * 0.36) * (0.82 + random() * 0.3), random);
    }
  }

  const slot = ((stage.right - stage.left) * width) / Math.max(pillars.length, 1);
  const thick = Math.min(Math.max(slot * 0.52, 1.5), 22);
  const at = (index: number): number => stage.left * width + slot * (index + 0.5);
  const tall = (pillar: Pillar): number => stage.tallest * height * (0.16 + 0.84 * pillar.size);
  for (const [index, pillar] of pillars.entries()) {
    const light = pillar.severity && pillar.severity !== "info" ? palette.light[pillar.severity] : null;
    if (light) ellipse(ctx, at(index), shore - tall(pillar) * 0.42, Math.max(thick * 4.6, 36), tall(pillar) * 0.95, light, 0.5 * palette.glow);
  }
  for (const [index, pillar] of pillars.entries()) {
    const light = pillar.severity && pillar.severity !== "info" ? palette.light[pillar.severity] : null;
    const [x, top] = [at(index) - thick / 2, shore - tall(pillar)];
    const body = ctx.createLinearGradient(0, top, 0, shore);
    body.addColorStop(0, rgb(light ?? palette.slab[0], light ? 0.95 : 0.5));
    body.addColorStop(1, rgb(light ?? palette.slab[1], light ? 0.6 : 0.62));
    ctx.fillStyle = body;
    ctx.fillRect(x, top, thick, tall(pillar));
    // Light from the left: a pale edge on one side and a shadow plane on the other.
    ctx.fillStyle = rgb("0 0 0", light ? 0.22 : 0.3);
    ctx.fillRect(x + thick * 0.62, top, thick * 0.38, tall(pillar));
    ctx.fillStyle = rgb(palette.edge, light ? 0.85 : 0.5);
    ctx.fillRect(x, top, Math.max(1, thick * 0.09), tall(pillar));
    ctx.fillRect(x, top, thick, 1);
  }

  ellipse(ctx, center, shore, width * 0.55, height * 0.045, palette.mist, 0.34);
}

/** Starts the picture and returns a function that stops it. The water stands still when motion is reduced. */
export function startScene(canvas: HTMLCanvasElement, options: { theme: Theme; status: Status; pillars: Pillar[]; stage: () => Stage }): () => void {
  const ctx = canvas.getContext("2d");
  const land = document.createElement("canvas");
  const landCtx = land.getContext("2d");
  if (!ctx || !landCtx) return () => undefined;
  const palette = PALETTES[options.theme];
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  let [width, height, shore, ratio] = [0, 0, 0, 1];
  let frame = 0;
  let last = 0;
  let visible = true;

  const drawWater = (time: number): void => {
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.drawImage(land, 0, 0, width, shore);
    const depth = height - shore;
    ctx.fillStyle = rgb(palette.deep);
    ctx.fillRect(0, shore, width, depth);
    for (let y = 0; y < depth; y++) {
      const near = y / depth;
      const from = shore - 2 - y * 1.12;
      if (from < 0) break;
      // Ripples get wider and slower towards the viewer.
      const shift = Math.sin(46 * Math.log(1 + near * 7) - time * 1.3 + Math.sin(near * 9 + time * 0.4) * 1.6) * (0.4 + near * 5.5);
      ctx.globalAlpha = 0.8 - near * 0.62;
      ctx.drawImage(land, 0, from * ratio, width * ratio, ratio, shift - 8, shore + y, width + 16, 1);
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = rgb(palette.edge, 0.16);
    ctx.fillRect(0, shore, width, 1);
  };
  const resize = (): void => {
    ratio = Math.min(devicePixelRatio || 1, 2);
    [width, height] = [canvas.clientWidth, canvas.clientHeight];
    if (width === 0 || height === 0) return;
    const stage = options.stage();
    shore = Math.round(height * stage.water);
    [canvas.width, canvas.height] = [Math.round(width * ratio), Math.round(height * ratio)];
    [land.width, land.height] = [Math.round(width * ratio), Math.round(shore * ratio)];
    landCtx.setTransform(ratio, 0, 0, ratio, 0, 0);
    drawLand(landCtx, width, shore, height, palette, options.status, options.pillars, stage);
    drawWater(last / 1000);
  };
  const tick = (time: number): void => {
    frame = requestAnimationFrame(tick);
    // The water is calm enough for 25 pictures per second.
    if (!visible || still.matches || width === 0 || time - last < 40) return;
    // A running check needs the time more than the water does.
    if (canvas.closest("[aria-busy=true]")) return;
    last = time;
    drawWater(time / 1000);
  };
  const sizes = new ResizeObserver(resize);
  const views = new IntersectionObserver((entries) => { visible = entries.at(-1)?.isIntersecting ?? true; });
  sizes.observe(canvas);
  views.observe(canvas);
  resize();
  frame = requestAnimationFrame(tick);
  return () => {
    cancelAnimationFrame(frame);
    sizes.disconnect();
    views.disconnect();
  };
}
