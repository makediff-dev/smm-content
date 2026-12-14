import type { CSSProperties } from "react";
import type {
  Card,
  CardDesign,
  CardPlaque,
  GradientPlacement,
  PhotoGradient,
  PlaqueCornerId,
  PlaquePoint,
  TextLayer,
  TextShadow,
} from "@/types";

export const DESIGN_WIDTH = 1080;

export const PLAQUE_CORNERS: { id: PlaqueCornerId; label: string }[] = [
  { id: "tl", label: "ЛВ" },
  { id: "tr", label: "ПВ" },
  { id: "br", label: "ПН" },
  { id: "bl", label: "ЛН" },
];

export const DEFAULT_PLAQUE_CORNERS: CardPlaque["corners"] = {
  tl: { x: 18, y: 64 },
  tr: { x: 82, y: 64 },
  br: { x: 82, y: 80 },
  bl: { x: 18, y: 80 },
};

export function isPlaqueCornerId(id: string): id is PlaqueCornerId {
  return id === "tl" || id === "tr" || id === "br" || id === "bl";
}

export function pointsFromCorners(
  corners: CardPlaque["corners"]
): PlaquePoint[] {
  return PLAQUE_CORNERS.map((corner) => ({
    id: corner.id,
    x: corners[corner.id].x,
    y: corners[corner.id].y,
  }));
}

export function cornersFromPoints(
  points: PlaquePoint[]
): CardPlaque["corners"] {
  const corners = {
    tl: { ...DEFAULT_PLAQUE_CORNERS.tl },
    tr: { ...DEFAULT_PLAQUE_CORNERS.tr },
    br: { ...DEFAULT_PLAQUE_CORNERS.br },
    bl: { ...DEFAULT_PLAQUE_CORNERS.bl },
  };
  for (const point of points) {
    if (isPlaqueCornerId(point.id)) {
      corners[point.id] = { x: point.x, y: point.y };
    }
  }
  return corners;
}

export function pointsOfPlaque(plaque: CardPlaque): PlaquePoint[] {
  if (plaque.points) return plaque.points;
  return pointsFromCorners(plaque.corners);
}

export function plaquePolygonClip(plaque: CardPlaque): string | null {
  const points = pointsOfPlaque(plaque);
  if (points.length < 3) return null;
  return `polygon(${points.map((point) => `${point.x}% ${point.y}%`).join(", ")})`;
}

export function selectedPlaquePointId(plaque: CardPlaque): string {
  const points = pointsOfPlaque(plaque);
  if (plaque.selectedPointId && points.some((point) => point.id === plaque.selectedPointId)) {
    return plaque.selectedPointId;
  }
  if (points.some((point) => point.id === plaque.selectedCorner)) {
    return plaque.selectedCorner;
  }
  return points[0]?.id ?? "bl";
}

export function plaquePointLabel(point: PlaquePoint, index: number): string {
  return PLAQUE_CORNERS.find((corner) => corner.id === point.id)?.label ?? String(index + 1);
}

export function withPlaquePoints(
  points: PlaquePoint[],
  selectedPointId?: string
): Pick<CardPlaque, "points" | "corners" | "selectedCorner" | "selectedPointId"> {
  const selected =
    selectedPointId && points.some((point) => point.id === selectedPointId)
      ? selectedPointId
      : points[0]?.id;
  return {
    points,
    corners: cornersFromPoints(points),
    selectedPointId: selected,
    selectedCorner: selected && isPlaqueCornerId(selected) ? selected : "bl",
  };
}

export function createDefaultPlaque(
  index = 1,
  source?: { imageUrl?: string; fileName?: string },
  shape?: PlaquePoint[]
): CardPlaque {
  const fileName = source?.fileName?.trim();
  const points = shape ?? pointsFromCorners(DEFAULT_PLAQUE_CORNERS);
  return {
    id: `plaque-${Date.now()}-${index}`,
    label: fileName ? fileName.replace(/\.[^.]+$/, "") : `Плашка ${index}`,
    color: "#111111",
    imageUrl: source?.imageUrl,
    fileName,
    eraserSize: 20,
    hardness: 60,
    strength: 100,
    brightness: 100,
    tint: 0,
    lighting: 65,
    blur: 0.5,
    opacity: 100,
    trimMode: "off",
    ...withPlaquePoints(points, points[points.length - 1]?.id),
  };
}

export interface PlaqueAsset {
  id: string;
  label: string;
  imageUrl: string;
  fileName?: string;
  width?: number;
  height?: number;
}

export const PLAQUE_LIBRARY: PlaqueAsset[] = [
  {
    id: "plaque-asset-square",
    label: "Квадратная",
    imageUrl: "https://picsum.photos/seed/plaque-square/800/470",
    width: 800,
    height: 470,
  },
  {
    id: "plaque-asset-wide",
    label: "Широкая",
    imageUrl: "https://picsum.photos/seed/plaque-wide/1080/280",
    width: 1080,
    height: 280,
  },
];

export const PLAQUE_STARTERS: { label: string; points: PlaquePoint[] }[] = [
  {
    label: "Снизу",
    points: [
      { id: "tl", x: 10, y: 72 },
      { id: "tr", x: 90, y: 72 },
      { id: "br", x: 90, y: 90 },
      { id: "bl", x: 10, y: 90 },
    ],
  },
  {
    label: "Сверху",
    points: [
      { id: "tl", x: 10, y: 8 },
      { id: "tr", x: 90, y: 8 },
      { id: "br", x: 90, y: 24 },
      { id: "bl", x: 10, y: 24 },
    ],
  },
  {
    label: "Угол",
    points: [
      { id: "tl", x: 58, y: 70 },
      { id: "tr", x: 94, y: 70 },
      { id: "br", x: 94, y: 92 },
      { id: "bl", x: 58, y: 92 },
    ],
  },
];

export function createStarterPlaques(cardId: string): CardPlaque[] {
  return PLAQUE_STARTERS.map((preset, index) => ({
    ...createDefaultPlaque(index + 1, undefined, preset.points),
    id: `plaque-${cardId}-${index + 1}`,
    label: preset.label,
  }));
}

export function plaqueCornersCross(plaque: CardPlaque): boolean {
  const points = pointsOfPlaque(plaque);
  if (points.length !== 4) return false;
  const { tl, tr, br, bl } = cornersFromPoints(points);
  return tl.x >= tr.x || bl.x >= br.x || tl.y >= bl.y || tr.y >= br.y;
}

export const DESIGN_FONTS = [
  "Montserrat",
  "Inter",
  "Roboto",
  "Manrope",
  "Rubik",
  "Oswald",
  "Unbounded",
  "PT Sans",
  "PT Serif",
  "Playfair Display",
  "Lora",
  "Comfortaa",
] as const;

export function designFrame(photo: { width: number; height: number }) {
  return {
    width: DESIGN_WIDTH,
    height: Math.round((DESIGN_WIDTH * photo.height) / photo.width) || DESIGN_WIDTH,
  };
}

export function createTextLayer(
  text: string,
  frame: { width: number; height: number }
): TextLayer {
  return {
    text,
    font: "Montserrat",
    fontSize: 48,
    color: "#ffffff",
    align: "left",
    bold: true,
    italic: false,
    underline: false,
    left: 48,
    top: Math.max(64, frame.height - 240),
    width: frame.width - 96,
    opacity: 1,
    charSpacing: 0,
    lineHeight: 1.15,
    strokeWidth: 0,
    strokeColor: "#000000",
    shadow: { ...DEFAULT_TEXT_SHADOW },
    background: null,
    hidden: false,
  };
}

export function createCardDesign(
  text: string,
  photo: { width: number; height: number }
): CardDesign {
  const frame = designFrame(photo);
  return {
    ...frame,
    overlay: { ...DEFAULT_PHOTO_GRADIENT },
    globalLightAngle: 90,
    layers: [createTextLayer(text, frame)],
  };
}

export function createCardDesignForFrame(
  text: string,
  frame: { width: number; height: number }
): CardDesign {
  return resizeCardDesign(
    createCardDesign(text, { width: DESIGN_WIDTH, height: DESIGN_WIDTH }),
    frame
  );
}

export function resizeCardDesign(
  design: CardDesign,
  frame: { width: number; height: number }
): CardDesign {
  if (design.width === frame.width && design.height === frame.height) {
    return design;
  }
  const scaleX = frame.width / (design.width || frame.width);
  const scaleY = frame.height / (design.height || frame.height);
  const overlay = resolvePhotoGradient(design);
  return {
    ...design,
    width: frame.width,
    height: frame.height,
    overlay: {
      ...overlay,
      width: overlay.width * scaleX,
      height: overlay.height * scaleY,
      yStart: overlay.yStart * scaleY,
      yEnd: overlay.yEnd * scaleY,
    },
    layers: design.layers.map((layer) => ({
      ...layer,
      fontSize: Math.max(8, Math.round(layer.fontSize * scaleX)),
      left: Math.round(layer.left * scaleX),
      top: Math.round(layer.top * scaleY),
      width: Math.round(layer.width * scaleX),
      strokeWidth: Math.round(layer.strokeWidth * scaleX),
    })),
  };
}

export function ensureCardDesign(card: Card, photo?: { width: number; height: number }): CardDesign {
  if (!card.design) {
    return createCardDesignForFrame(
      card.shortText,
      photo ?? { width: DESIGN_WIDTH, height: DESIGN_WIDTH }
    );
  }
  return {
    ...card.design,
    overlay: resolvePhotoGradient(card.design),
    globalLightAngle: card.design.globalLightAngle ?? 90,
    layers: card.design.layers.map((layer) => ({
      ...layer,
      shadow: resolveTextShadow(layer.shadow),
    })),
  };
}

export function withStyleOf(
  target: TextLayer,
  source: TextLayer,
  scale: number
): TextLayer {
  const shadow = resolveTextShadow(source.shadow);
  return {
    ...source,
    text: target.text,
    fontSize: Math.round(source.fontSize * scale),
    strokeWidth: Math.round(source.strokeWidth * scale),
    left: Math.round(source.left * scale),
    top: Math.round(source.top * scale),
    width: Math.round(source.width * scale),
    shadow: {
      ...shadow,
      distance: Math.round(shadow.distance * scale * 10) / 10,
      size: Math.round(shadow.size * scale * 10) / 10,
    },
  };
}

export function fontFamily(font: string): string {
  return `"${font}", sans-serif`;
}

export const DEFAULT_TEXT_SHADOW: TextShadow = {
  enabled: true,
  blendMode: "multiply",
  color: "#000000",
  opacity: 1,
  globalLight: true,
  angle: 90,
  distance: 3,
  spread: 0,
  size: 0,
  noise: 0,
  contour: "linear",
  antiAlias: false,
};

export function resolveTextShadow(shadow: TextLayer["shadow"] | boolean | undefined): TextShadow {
  if (shadow === false || shadow == null) {
    return { ...DEFAULT_TEXT_SHADOW, enabled: false };
  }
  if (shadow === true) return { ...DEFAULT_TEXT_SHADOW };
  return { ...DEFAULT_TEXT_SHADOW, ...shadow };
}

export function textShadowLayerStyle(
  shadow: TextShadow,
  globalLightAngle: number,
  displayScale: number,
  noiseFilterId?: string
): CSSProperties {
  const angle = shadow.globalLight ? globalLightAngle : shadow.angle;
  const rad = (angle * Math.PI) / 180;
  const distance = shadow.distance * displayScale;
  const x = -Math.cos(rad) * distance;
  const y = Math.sin(rad) * distance;
  const blur = Math.max(0, shadow.size * displayScale);
  const spread = (shadow.spread / 100) * Math.max(blur, 6) * displayScale;
  const filters: string[] = [];
  if (blur > 0) filters.push(`blur(${(blur / 2).toFixed(2)}px)`);
  if (shadow.contour === "gaussian") {
    filters.push(`blur(${Math.max(0.35, blur / 3 + 0.35).toFixed(2)}px)`);
  }
  if (shadow.contour === "cone") filters.push("contrast(1.4)");
  if (!shadow.antiAlias) filters.push("contrast(1.12)");
  if (shadow.noise > 0 && noiseFilterId) {
    filters.push(`url(#${noiseFilterId})`);
  }

  return {
    color: shadow.color,
    opacity: shadow.opacity,
    mixBlendMode: shadow.blendMode,
    transform: `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px)`,
    filter: filters.length ? filters.join(" ") : undefined,
    WebkitTextStroke: spread > 0.2 ? `${spread.toFixed(2)}px ${shadow.color}` : undefined,
    WebkitFontSmoothing: shadow.antiAlias ? "antialiased" : "none",
  };
}

export const PHOTO_GRADIENT_REF = 1080;
export const PHOTO_GRADIENT_LAYER_OPACITY = 212 / 255;

export const DEFAULT_PHOTO_GRADIENT: PhotoGradient = {
  enabled: true,
  placement: "bottom",
  width: 1080,
  height: 519,
  yStart: 561,
  yEnd: 1080,
  color: "#000000",
  topOpacity: 0,
  bottomOpacity: 0.93,
  layerOpacity: PHOTO_GRADIENT_LAYER_OPACITY,
};

export function photoGradientForPlacement(placement: GradientPlacement): PhotoGradient {
  if (placement === "top") {
    return {
      ...DEFAULT_PHOTO_GRADIENT,
      placement: "top",
      yStart: 0,
      yEnd: DEFAULT_PHOTO_GRADIENT.height,
    };
  }
  return { ...DEFAULT_PHOTO_GRADIENT };
}

export function resolvePhotoGradient(design: CardDesign): PhotoGradient {
  const overlay = design.overlay;
  if (overlay && typeof overlay === "object") {
    return { ...DEFAULT_PHOTO_GRADIENT, ...overlay };
  }
  const legacy = design.gradient;
  if (legacy === "bottom" || legacy === "top") {
    return {
      ...photoGradientForPlacement(legacy),
      layerOpacity: design.gradientStrong ? 1 : PHOTO_GRADIENT_LAYER_OPACITY,
    };
  }
  return { ...DEFAULT_PHOTO_GRADIENT, enabled: false };
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const value = hex.replace("#", "").trim();
  const full =
    value.length === 3
      ? value
          .split("")
          .map((part) => part + part)
          .join("")
      : value.padEnd(6, "0").slice(0, 6);
  const n = parseInt(full, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

export function photoGradientStyle(overlay: PhotoGradient): CSSProperties {
  const yStart = Math.min(overlay.yStart, overlay.yEnd);
  const yEnd = Math.max(overlay.yStart, overlay.yEnd);
  const topPct = (yStart / PHOTO_GRADIENT_REF) * 100;
  const heightPct = (Math.max(1, yEnd - yStart) / PHOTO_GRADIENT_REF) * 100;
  const widthPct = (overlay.width / PHOTO_GRADIENT_REF) * 100;
  const leftPct = ((PHOTO_GRADIENT_REF - overlay.width) / 2 / PHOTO_GRADIENT_REF) * 100;
  const { r, g, b } = hexToRgb(overlay.color || "#000000");
  const fade = `rgba(${r}, ${g}, ${b}, ${overlay.topOpacity})`;
  const edge = `rgba(${r}, ${g}, ${b}, ${overlay.bottomOpacity})`;

  return {
    left: `${leftPct}%`,
    width: `${widthPct}%`,
    top: `${topPct}%`,
    height: `${heightPct}%`,
    background:
      overlay.placement === "bottom"
        ? `linear-gradient(to bottom, ${fade}, ${edge})`
        : `linear-gradient(to bottom, ${edge}, ${fade})`,
    opacity: overlay.layerOpacity,
  };
}
