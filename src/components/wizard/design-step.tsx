"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent as ReactDragEvent,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  ArrowClockwise,
  ArrowCounterClockwise,
  BoundingBox,
  CaretDown,
  DotsThree,
  Eye,
  EyeSlash,
  FloppyDisk,
  Hand,
  LinkSimple,
  Minus,
  Plus,
  Sparkle,
  TextAlignCenter,
  TextAlignLeft,
  TextAlignRight,
  Trash,
  UploadSimple,
} from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { Select } from "@/components/ui/select";
import { MemeDesignerStage } from "@/components/role-workspace/meme-designer-stage";
import { DesignCropModal } from "@/components/wizard/design-crop-modal";
import { useWizardStepDisabled } from "@/components/wizard/wizard-step-context";
import {
  createCardDesignForFrame,
  createDefaultPlaque,
  createTextLayer,
  plaquePointLabel,
  plaquePolygonClip,
  PLAQUE_CORNERS,
  PLAQUE_LIBRARY,
  pointsOfPlaque,
  type PlaqueAsset,
  selectedPlaquePointId,
  withPlaquePoints,
  DEFAULT_PHOTO_GRADIENT,
  DEFAULT_TEXT_SHADOW,
  DESIGN_FONTS,
  PHOTO_GRADIENT_REF,
  ensureCardDesign,
  fontFamily,
  resizeCardDesign,
  photoGradientForPlacement,
  photoGradientStyle,
  resolvePhotoGradient,
  resolveTextShadow,
  textShadowLayerStyle,
  withStyleOf,
} from "@/lib/card-design";
import { ensureGoogleFonts } from "@/lib/design-fonts";
import { getMockCards, getMockExtractionData } from "@/lib/mock-wizard-data";
import { simulateTask } from "@/lib/simulate-generation";
import {
  extractedPagePhotoUrls,
  pagePhotosFromSource,
} from "@/lib/workspace-generation";
import { useProjectsStore } from "@/stores/projects-store";
import { useWizardStore } from "@/stores/content-wizard-store";
import {
  MAX_CARDS_COUNT,
  type Card,
  type CardDesign,
  type CardPlaque,
  type VisualKind,
  type GradientPlacement,
  type PhotoGradient,
  type TextAlign,
  type TextLayer,
  type TextShadow,
  type TextShadowBlend,
  type TextShadowContour,
} from "@/types";
import styles from "./design-step.module.css";
import wizardStyles from "./wizard.module.css";

const STORIES_CROP_FORMAT = {
  label: "1080×1920",
  width: 1080,
  height: 1920,
} as const;

const CROP_FORMATS = [
  { label: "1080×1080", width: 1080, height: 1080 },
  STORIES_CROP_FORMAT,
  { label: "1000×700", width: 1000, height: 700 },
  { label: "1080×960", width: 1080, height: 960 },
  { label: "Свободная" },
] as const;

type CropFormatOption = (typeof CROP_FORMATS)[number];

const VISUAL_KINDS: {
  id: VisualKind;
  label: string;
  width: number;
  height: number;
}[] = [
  { id: "post", label: "Посты", width: 1080, height: 1080 },
  { id: "telegram", label: "ТГ", width: 1000, height: 700 },
  { id: "stories", label: "Сторис", width: 1080, height: 1920 },
];

function otherVisualKinds(kind: VisualKind) {
  return VISUAL_KINDS.filter((item) => item.id !== kind);
}

function copyKindLabel(kind: VisualKind) {
  if (kind === "telegram") return "Скопировать в ТГ";
  if (kind === "stories") return "Скопировать в сторис";
  return "Скопировать в посты";
}

function visualKindOf(card: Card): VisualKind {
  if (card.visualKind) return card.visualKind;
  const width = card.design?.width ?? 0;
  const height = card.design?.height ?? 0;
  if (height > 0 && width > 0) {
    if (height === 1920 && width === 1080) return "stories";
    if (width === 1000 && height === 700) return "telegram";
    if (width === 1080 && height === 1080) return "post";
    if (height / width >= 1.5) return "stories";
    if (width / height >= 1.25) return "telegram";
  }
  return "post";
}

function cropForVisualKind(kind: VisualKind): CropFormatOption {
  const spec = VISUAL_KINDS.find((item) => item.id === kind) ?? VISUAL_KINDS[0];
  return (
    CROP_FORMATS.find(
      (item) =>
        "width" in item &&
        item.width === spec.width &&
        item.height === spec.height
    ) ?? CROP_FORMATS[0]
  );
}

function formatSize(option: CropFormatOption) {
  return "width" in option ? { width: option.width, height: option.height } : null;
}

function isSameFrame(
  left: { width: number; height: number },
  right: { width: number; height: number }
) {
  return left.width === right.width && left.height === right.height;
}

const PHOTO_ZOOM_MIN = 0.25;
const PHOTO_ZOOM_MAX = 4;

function clampPhotoOffset(zoom: number, x: number, y: number) {
  const slack = Math.abs(zoom - 1);
  const max = 50 * Math.max(slack, 0.4);
  return {
    photoOffsetX: Math.min(max, Math.max(-max, x)),
    photoOffsetY: Math.min(max, Math.max(-max, y)),
  };
}

function cardHistorySnapshot(card: Card) {
  return JSON.stringify({
    imageUrl: card.imageUrl ?? "",
    photoZoom: card.photoZoom ?? 1,
    photoOffsetX: card.photoOffsetX ?? 0,
    photoOffsetY: card.photoOffsetY ?? 0,
    plaques: card.plaques ?? [],
    design: card.design ?? null,
    hasPlate: Boolean(card.hasPlate),
  });
}

function matchesFormat(
  option: CropFormatOption,
  frame: { width: number; height: number },
  options: readonly CropFormatOption[]
) {
  const sized = formatSize(option);
  if (sized) return isSameFrame(sized, frame);
  return !options.some((item) => {
    const size = formatSize(item);
    return Boolean(size && isSameFrame(size, frame));
  });
}

const GRADIENT_OPTIONS: { value: GradientPlacement | null; label: string }[] = [
  { value: null, label: "Нет" },
  { value: "bottom", label: "Снизу" },
  { value: "top", label: "Сверху" },
];

const ALIGN_OPTIONS: {
  value: TextAlign;
  label: string;
  Icon: typeof TextAlignLeft;
}[] = [
  { value: "left", label: "Слева", Icon: TextAlignLeft },
  { value: "center", label: "По центру", Icon: TextAlignCenter },
  { value: "right", label: "Справа", Icon: TextAlignRight },
];

const FONT_OPTIONS = DESIGN_FONTS.map((font) => ({ value: font, label: font }));

const SHADOW_BLEND_OPTIONS: { value: TextShadowBlend; label: string }[] = [
  { value: "multiply", label: "Multiply" },
  { value: "normal", label: "Normal" },
  { value: "darken", label: "Darken" },
  { value: "color-burn", label: "Color Burn" },
  { value: "overlay", label: "Overlay" },
  { value: "screen", label: "Screen" },
];

const SHADOW_CONTOUR_OPTIONS: { value: TextShadowContour; label: string }[] = [
  { value: "linear", label: "Линейный" },
  { value: "gaussian", label: "Гаусс" },
  { value: "cone", label: "Конус" },
];

function EyeIcon({ crossed }: { crossed?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M2.8 12S6.2 6 12 6s9.2 6 9.2 6-3.4 6-9.2 6S2.8 12 2.8 12Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="12" r="2.6" stroke="currentColor" strokeWidth="1.5" />
      {crossed && (
        <path
          d="M5 19 19 5"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      )}
    </svg>
  );
}

function TrashIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M5 7h14M10 7V5h4v2M8 7l.8 12h6.4L16 7"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

const LIBRARY_PHOTO_TYPE = "application/x-smm-library-photo";

function libraryPhotoFromDrag(event: ReactDragEvent) {
  return (
    event.dataTransfer.getData(LIBRARY_PHOTO_TYPE) ||
    event.dataTransfer.getData("text/uri-list").split("\n")[0]?.trim() ||
    event.dataTransfer.getData("text/plain")
  );
}

type Toggle = "bold" | "italic" | "underline";

type Patches = Record<string, Partial<Card>>;

type FoldKey = "format" | "layers" | "plaque" | "gradient";

const EDITOR_TABS: { key: FoldKey; label: string }[] = [
  { key: "format", label: "Формат" },
  { key: "plaque", label: "Плашка" },
  { key: "layers", label: "Текст" },
  { key: "gradient", label: "Подложка" },
];

const PRESET_FRAME = { width: 1080, height: 1080 };
const PRESET_FALLBACK_TEXT = "Текст";

const SAFE_FIELD_INSET = 0.035;

function layerTextForPreset(card: Card, layer?: TextLayer) {
  if (layer?.text?.trim()) return layer.text;
  if (card.shortText?.trim()) return card.shortText;
  return PRESET_FALLBACK_TEXT;
}

function makeStylePreset(
  id: string,
  label: string,
  layer: Partial<TextLayer>,
  overlay: Partial<PhotoGradient>
) {
  const base = createTextLayer("Aa", PRESET_FRAME);
  return {
    id,
    label,
    design: {
      ...PRESET_FRAME,
      overlay: { ...DEFAULT_PHOTO_GRADIENT, ...overlay },
      globalLightAngle: 90,
      layers: [{ ...base, ...layer }],
    } satisfies CardDesign,
  };
}

function withLayerColor(design: CardDesign, color: string): CardDesign {
  return {
    ...design,
    layers: design.layers.map((layer, index) =>
      index === 0 ? { ...layer, color } : layer
    ),
  };
}

function PresetColorSwatch({
  color,
  disabled,
  onChange,
}: {
  color: string;
  disabled?: boolean;
  onChange: (color: string) => void;
}) {
  const hex = toHex6(color);
  return (
    <label className={styles.presetSwatch} style={{ backgroundColor: `#${hex}` }}>
      <input
        className={styles.colorSwatchInput}
        type="color"
        value={`#${hex}`}
        disabled={disabled}
        aria-label="Цвет пресета"
        onClick={(event) => event.stopPropagation()}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

const STYLE_PRESETS = [
  makeStylePreset(
    "white-bottom",
    "Подпись снизу",
    { font: "Montserrat", fontSize: 48, color: "#ffffff", align: "left", bold: true },
    { enabled: true, placement: "bottom" }
  ),
  makeStylePreset(
    "center",
    "Заголовок по центру",
    {
      font: "Unbounded",
      fontSize: 56,
      color: "#dbe4f0",
      align: "center",
      bold: true,
      top: 420,
    },
    { enabled: false }
  ),
  makeStylePreset(
    "stroke",
    "Белый с обводкой",
    {
      font: "Oswald",
      fontSize: 54,
      color: "#cfd3dc",
      align: "left",
      bold: true,
      strokeWidth: 6,
      strokeColor: "#000000",
      shadow: { ...DEFAULT_TEXT_SHADOW, enabled: false },
    },
    { enabled: true, placement: "bottom" }
  ),
  makeStylePreset(
    "serif",
    "Книжный с засечками",
    {
      font: "PT Serif",
      fontSize: 44,
      color: "#e6d3af",
      align: "left",
      bold: false,
      italic: true,
    },
    { enabled: true, placement: "bottom" }
  ),
  makeStylePreset(
    "accent",
    "Жёлтый акцент",
    {
      font: "Oswald",
      fontSize: 52,
      color: "#f8bf00",
      align: "left",
      bold: true,
    },
    { enabled: true, placement: "bottom", color: "#1a1a1a" }
  ),
];

type PlaqueStyleLook = Pick<
  CardPlaque,
  "color" | "opacity" | "blur" | "brightness" | "tint" | "lighting" | "hardness" | "strength"
>;

const PLAQUE_STYLE_PRESETS: {
  id: string;
  label: string;
  look: PlaqueStyleLook;
}[] = [
  {
    id: "plaque-solid",
    label: "Тёмная плотная",
    look: {
      color: "#111111",
      opacity: 96,
      blur: 0.3,
      brightness: 100,
      tint: 0,
      lighting: 48,
      hardness: 86,
      strength: 100,
    },
  },
  {
    id: "plaque-soft",
    label: "Полупрозрачная",
    look: {
      color: "#0d0d0d",
      opacity: 42,
      blur: 1.4,
      brightness: 100,
      tint: 0,
      lighting: 60,
      hardness: 45,
      strength: 80,
    },
  },
  {
    id: "plaque-light",
    label: "Светлая",
    look: {
      color: "#f3f3f3",
      opacity: 88,
      blur: 0.4,
      brightness: 112,
      tint: 0,
      lighting: 72,
      hardness: 78,
      strength: 92,
    },
  },
  {
    id: "plaque-warm",
    label: "Тёплый тон",
    look: {
      color: "#4a3218",
      opacity: 90,
      blur: 0.6,
      brightness: 108,
      tint: 22,
      lighting: 70,
      hardness: 70,
      strength: 95,
    },
  },
  {
    id: "plaque-cold",
    label: "Холодный тон",
    look: {
      color: "#1b2838",
      opacity: 90,
      blur: 0.6,
      brightness: 98,
      tint: -18,
      lighting: 52,
      hardness: 74,
      strength: 95,
    },
  },
  {
    id: "plaque-glass",
    label: "Мягкое стекло",
    look: {
      color: "#ffffff",
      opacity: 28,
      blur: 7,
      brightness: 106,
      tint: 0,
      lighting: 64,
      hardness: 30,
      strength: 70,
    },
  },
];

const OVERLAY_STYLE_PRESETS: { id: string; label: string; overlay: PhotoGradient }[] = [
  {
    id: "overlay-bottom",
    label: "Тёмный низ",
    overlay: { ...DEFAULT_PHOTO_GRADIENT, enabled: true, placement: "bottom" },
  },
  {
    id: "overlay-top",
    label: "Тёмный верх",
    overlay: {
      ...photoGradientForPlacement("top"),
      enabled: true,
    },
  },
  {
    id: "overlay-soft",
    label: "Мягкий низ",
    overlay: {
      ...DEFAULT_PHOTO_GRADIENT,
      enabled: true,
      bottomOpacity: 0.62,
      layerOpacity: 0.48,
    },
  },
  {
    id: "overlay-dense",
    label: "Плотный низ",
    overlay: {
      ...DEFAULT_PHOTO_GRADIENT,
      enabled: true,
      bottomOpacity: 1,
      layerOpacity: 1,
    },
  },
  {
    id: "overlay-warm",
    label: "Тёплый низ",
    overlay: {
      ...DEFAULT_PHOTO_GRADIENT,
      enabled: true,
      color: "#3a2412",
      bottomOpacity: 0.9,
    },
  },
  {
    id: "overlay-high",
    label: "Узкая полоса",
    overlay: {
      ...DEFAULT_PHOTO_GRADIENT,
      enabled: true,
      height: 280,
      yStart: 800,
      yEnd: 1080,
      bottomOpacity: 0.88,
    },
  },
];

function overlayPresetPreview(overlay: PhotoGradient): CSSProperties {
  const fade = overlay.placement === "bottom" ? "transparent" : overlay.color;
  const edge = overlay.placement === "bottom" ? overlay.color : "transparent";
  return {
    background: `linear-gradient(to bottom, ${fade}, ${edge})`,
    opacity: overlay.layerOpacity,
  };
}

function presetLayerLook(layer: TextLayer | undefined): CSSProperties {
  if (!layer) return {};
  const stroke = layer.strokeWidth > 0 ? layer.strokeColor : undefined;
  return {
    fontFamily: fontFamily(layer.font),
    fontWeight: layer.bold ? 700 : 500,
    fontStyle: layer.italic ? "italic" : "normal",
    color: layer.color,
    background: layer.background || "#2b2b30",
    WebkitTextStroke: stroke ? `1.2px ${stroke}` : undefined,
  };
}

const PRESET_STORAGE = {
  text: "smm-content.design-presets.text",
  plaque: "smm-content.design-presets.plaque",
  overlay: "smm-content.design-presets.overlay",
} as const;

type SavePresetKind = "text" | "plaque" | "overlay";

function readStoredPresets<T>(key: string, fallback: T[]): T[] {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as T[]) : fallback;
  } catch {
    return fallback;
  }
}

function writeStoredPresets(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* ignore quota */
  }
}

function nextPresetName(prefix: string, labels: string[]) {
  const taken = new Set(labels);
  let index = 1;
  while (taken.has(`${prefix} ${index}`)) index += 1;
  return `${prefix} ${index}`;
}

function lookOfPlaque(plaque: CardPlaque): PlaqueStyleLook {
  return {
    color: plaque.color,
    opacity: plaque.opacity,
    blur: plaque.blur,
    brightness: plaque.brightness,
    tint: plaque.tint,
    lighting: plaque.lighting,
    hardness: plaque.hardness,
    strength: plaque.strength,
  };
}

function PresetFold({
  title,
  canSave,
  saveDisabled,
  onSave,
  revealKey,
  children,
}: {
  title: string;
  canSave: boolean;
  saveDisabled: boolean;
  onSave: () => void;
  revealKey: number;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (revealKey) setOpen(true);
  }, [revealKey]);

  return (
    <div className={styles.presetFold}>
      <div className={styles.presetFoldHead}>
        <button
          type="button"
          className={styles.presetFoldToggle}
          aria-expanded={open}
          onClick={() => setOpen((current) => !current)}
        >
          <span>{title}</span>
          <CaretDown
            size={16}
            weight="bold"
            aria-hidden
            className={`${styles.presetFoldCaret} ${
              open ? "" : styles.presetFoldCaretClosed
            }`}
          />
        </button>
        <button
          type="button"
          className={`${styles.iconBtn} ${styles.shadowFoldEye} ${styles.presetFoldSave}`}
          aria-label="Сохранить пресет"
          disabled={saveDisabled || !canSave}
          onClick={onSave}
        >
          <FloppyDisk size={20} weight="regular" aria-hidden />
        </button>
      </div>
      {open ? children : null}
    </div>
  );
}

function StylePresetsPanel({
  title = "Пресеты",
  disabled,
  canApply,
  canSave,
  revealKey,
  presets,
  activePreset,
  onApply,
  onChangeColor,
  onDelete,
  onSave,
}: {
  title?: string;
  disabled: boolean;
  canApply: boolean;
  canSave: boolean;
  revealKey: number;
  presets: Array<{ id: string; label: string; design: CardDesign }>;
  activePreset: string | null;
  onApply: (design: CardDesign, id: string) => void;
  onChangeColor: (id: string, color: string) => void;
  onDelete: (preset: { id: string; label: string }) => void;
  onSave: () => void;
}) {
  return (
    <PresetFold
      title={title}
      canSave={canSave}
      saveDisabled={disabled}
      onSave={onSave}
      revealKey={revealKey}
    >
        <ul className={styles.presetList} aria-label={title}>
          {presets.map((preset) => {
            const layer = preset.design.layers[0];
            return (
            <li
              key={preset.id}
              className={`${styles.presetRow} ${
                activePreset === preset.id ? styles.presetRowOn : ""
              } ${disabled || !canApply ? styles.presetRowDisabled : ""}`}
            >
              <PresetColorSwatch
                color={layer?.color ?? "#ffffff"}
                disabled={disabled || !canApply}
                onChange={(color) => onChangeColor(preset.id, color)}
              />
              <button
                type="button"
                className={styles.presetPick}
                disabled={disabled || !canApply}
                onClick={() => onApply(preset.design, preset.id)}
              >
                <span className={styles.presetLook} style={presetLayerLook(layer)}>
                  Aa
                </span>
                <span
                  className={styles.presetName}
                  style={{
                    fontFamily: layer ? fontFamily(layer.font) : undefined,
                    fontWeight: layer?.bold ? 700 : 500,
                    fontStyle: layer?.italic ? "italic" : "normal",
                  }}
                >
                  {preset.label}
                </span>
              </button>
              <button
                type="button"
                className={`${styles.iconBtn} ${styles.iconBtnDanger}`}
                aria-label={`Удалить пресет «${preset.label}»`}
                disabled={disabled}
                onClick={() => onDelete({ id: preset.id, label: preset.label })}
              >
                <TrashIcon />
              </button>
            </li>
            );
          })}
          {!presets.length ? (
            <li className={styles.hint}>Пресеты удалены</li>
          ) : null}
        </ul>
    </PresetFold>
  );
}

function PlaquePresetsPanel({
  disabled,
  canApply,
  canSave,
  revealKey,
  presets,
  activePreset,
  onApply,
  onChangeColor,
  onDelete,
  onSave,
}: {
  disabled: boolean;
  canApply: boolean;
  canSave: boolean;
  revealKey: number;
  presets: Array<{ id: string; label: string; look: PlaqueStyleLook }>;
  activePreset: string | null;
  onApply: (look: PlaqueStyleLook, id: string) => void;
  onChangeColor: (id: string, color: string) => void;
  onDelete: (preset: { id: string; label: string }) => void;
  onSave: () => void;
}) {
  return (
    <PresetFold
      title="Стили плашки"
      canSave={canSave}
      saveDisabled={disabled}
      onSave={onSave}
      revealKey={revealKey}
    >
        <ul className={styles.presetList} aria-label="Стили плашки">
          {presets.map((preset) => (
            <li
              key={preset.id}
              className={`${styles.presetRow} ${
                activePreset === preset.id ? styles.presetRowOn : ""
              } ${disabled || !canApply ? styles.presetRowDisabled : ""}`}
            >
              <PresetColorSwatch
                color={preset.look.color}
                disabled={disabled || !canApply}
                onChange={(color) => onChangeColor(preset.id, color)}
              />
              <button
                type="button"
                className={styles.presetPick}
                disabled={disabled || !canApply}
                onClick={() => onApply(preset.look, preset.id)}
              >
                <span
                  className={styles.presetLook}
                  style={{
                    background: preset.look.color,
                    opacity: preset.look.opacity / 100,
                    boxShadow: `inset 0 0 ${preset.look.blur}px rgba(255,255,255,0.35)`,
                  }}
                />
                <span className={styles.presetName}>{preset.label}</span>
              </button>
              <button
                type="button"
                className={`${styles.iconBtn} ${styles.iconBtnDanger}`}
                aria-label={`Удалить стиль «${preset.label}»`}
                disabled={disabled}
                onClick={() => onDelete({ id: preset.id, label: preset.label })}
              >
                <TrashIcon />
              </button>
            </li>
          ))}
          {!presets.length ? (
            <li className={styles.hint}>Стили удалены</li>
          ) : null}
        </ul>
    </PresetFold>
  );
}

function OverlayPresetsPanel({
  disabled,
  canApply,
  canSave,
  revealKey,
  presets,
  activePreset,
  onApply,
  onChangeColor,
  onDelete,
  onSave,
}: {
  disabled: boolean;
  canApply: boolean;
  canSave: boolean;
  revealKey: number;
  presets: Array<{ id: string; label: string; overlay: PhotoGradient }>;
  activePreset: string | null;
  onApply: (overlay: PhotoGradient, id: string) => void;
  onChangeColor: (id: string, color: string) => void;
  onDelete: (preset: { id: string; label: string }) => void;
  onSave: () => void;
}) {
  return (
    <PresetFold
      title="Стили подложки"
      canSave={canSave}
      saveDisabled={disabled}
      onSave={onSave}
      revealKey={revealKey}
    >
        <ul className={styles.presetList} aria-label="Стили подложки">
          {presets.map((preset) => (
            <li
              key={preset.id}
              className={`${styles.presetRow} ${
                activePreset === preset.id ? styles.presetRowOn : ""
              } ${disabled || !canApply ? styles.presetRowDisabled : ""}`}
            >
              <PresetColorSwatch
                color={preset.overlay.color}
                disabled={disabled || !canApply}
                onChange={(color) => onChangeColor(preset.id, color)}
              />
              <button
                type="button"
                className={styles.presetPick}
                disabled={disabled || !canApply}
                onClick={() => onApply(preset.overlay, preset.id)}
              >
                <span
                  className={styles.presetLook}
                  style={overlayPresetPreview(preset.overlay)}
                />
                <span className={styles.presetName}>{preset.label}</span>
              </button>
              <button
                type="button"
                className={`${styles.iconBtn} ${styles.iconBtnDanger}`}
                aria-label={`Удалить пресет «${preset.label}»`}
                disabled={disabled}
                onClick={() => onDelete({ id: preset.id, label: preset.label })}
              >
                <TrashIcon />
              </button>
            </li>
          ))}
          {!presets.length ? (
            <li className={styles.hint}>Пресеты удалены</li>
          ) : null}
        </ul>
    </PresetFold>
  );
}

type ApplyScope = "all" | "one";

type PendingApply =
  | { type: "preset"; tab: FoldKey; design: CardDesign; id: string }
  | { type: "plaque-preset"; look: PlaqueStyleLook; id: string }
  | {
      type: "overlay";
      overlay: PhotoGradient;
      source: { width: number; height: number };
    };

function applyScopeCopy(pending: PendingApply) {
  if (pending.type === "overlay") {
    return {
      title: "Куда применить подложку?",
      body: "Поставить эту подложку на все кадры или только на выбранный.",
      all: "Ко всем подложкам",
      one: "К выбранной",
    };
  }
  if (pending.type === "plaque-preset") {
    return {
      title: "Куда применить стиль плашки?",
      body: "Поставить этот стиль на все плашки этой картинки или только на выбранную.",
      all: "Ко всем плашкам",
      one: "К выбранной плашке",
    };
  }
  if (pending.tab === "layers") {
    return {
      title: "Куда применить стиль текста?",
      body: "Поставить этот стиль на все тексты этой картинки или только на выбранный текст.",
      all: "Ко всем текстам",
      one: "К выбранному тексту",
    };
  }
  return {
    title: "Куда применить стиль?",
    body: "Поставить этот стиль на все картинки или только на выбранную.",
    all: "Ко всем картинкам",
    one: "К выбранной",
  };
}

function scaleOverlayToFrame(
  overlay: PhotoGradient,
  from: { width: number; height: number },
  to: { width: number; height: number }
): PhotoGradient {
  const scaleX = to.width / (from.width || to.width);
  const scaleY = to.height / (from.height || to.height);
  return {
    ...overlay,
    width: overlay.width * scaleX,
    height: overlay.height * scaleY,
    yStart: overlay.yStart * scaleY,
    yEnd: overlay.yEnd * scaleY,
  };
}

function plaqueLookFromDesign(source: CardDesign): Partial<CardPlaque> {
  const overlay = resolvePhotoGradient(source);
  const layer = source.layers[0];
  return {
    color: layer?.background || overlay.color || "#111111",
    opacity: Math.round((layer?.opacity ?? overlay.layerOpacity ?? 1) * 100),
  };
}

function EditorPane({
  title,
  extra,
  children,
}: {
  title: string;
  extra?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className={styles.tabPanel} aria-label={title}>
      <div className={styles.tabPanelHead}>
        <h3 className={styles.tabPanelTitle}>{title}</h3>
        {extra}
      </div>
      {children}
    </section>
  );
}

function EditorTabList({ children }: { children: ReactNode }) {
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth) return;
      el.scrollLeft += event.deltaY + event.deltaX;
      event.preventDefault();
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  return (
    <div
      ref={scroller}
      className={styles.editorTabs}
      role="tablist"
      aria-label="Разделы оформления"
    >
      {children}
    </div>
  );
}

function toHex6(value: string) {
  const raw = value.replace("#", "").trim();
  if (/^[0-9a-fA-F]{3}$/.test(raw)) {
    return raw
      .split("")
      .map((char) => `${char}${char}`)
      .join("")
      .toUpperCase();
  }
  if (/^[0-9a-fA-F]{6}$/.test(raw)) return raw.toUpperCase();
  return "FFFFFF";
}

function ColorLine({
  color,
  opacity,
  disabled,
  onColor,
  onOpacity,
}: {
  color: string;
  opacity?: number;
  disabled?: boolean;
  onColor: (hex: string) => void;
  onOpacity?: (value: number) => void;
}) {
  const hex = toHex6(color);
  const [draft, setDraft] = useState(hex);
  const percent = Math.round((opacity ?? 1) * 100);

  useEffect(() => {
    setDraft(hex);
  }, [hex]);

  return (
    <div className={styles.colorLine}>
      <label className={styles.colorSwatch} style={{ backgroundColor: `#${hex}` }}>
        <input
          className={styles.colorSwatchInput}
          type="color"
          value={`#${hex}`}
          disabled={disabled}
          aria-label="Цвет"
          onChange={(event) => onColor(event.target.value)}
        />
      </label>
      <input
        className={styles.hexInput}
        value={draft}
        maxLength={6}
        disabled={disabled}
        aria-label="HEX"
        spellCheck={false}
        onChange={(event) => {
          const next = event.target.value.replace(/[^0-9a-fA-F]/g, "").slice(0, 6);
          setDraft(next);
          if (next.length === 3 || next.length === 6) {
            onColor(`#${toHex6(next)}`);
          }
        }}
      />
      {onOpacity ? (
        <span className={styles.opacityField}>
          <NumberDraftInput
            className={styles.opacityInput}
            min={0}
            max={100}
            value={percent}
            disabled={disabled}
            ariaLabel="Непрозрачность"
            onCommit={(next) => onOpacity(next / 100)}
          />
          <span>%</span>
        </span>
      ) : null}
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className={styles.field}>
      <span className={styles.label}>{label}</span>
      {children}
    </label>
  );
}

function NumberDraftInput({
  value,
  min,
  max,
  step,
  disabled,
  className,
  ariaLabel,
  onCommit,
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  disabled?: boolean;
  className?: string;
  ariaLabel?: string;
  onCommit: (value: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) setDraft(String(value));
  }, [value, focused]);

  const commit = (raw: string) => {
    const parsed = Number(raw.replace(",", "."));
    if (!Number.isFinite(parsed) || raw.trim() === "") {
      setDraft(String(value));
      return;
    }
    const next = Math.min(max, Math.max(min, parsed));
    setDraft(String(next));
    if (next !== value) onCommit(next);
  };

  return (
    <input
      className={className}
      type="text"
      inputMode="decimal"
      aria-label={ariaLabel}
      value={draft}
      disabled={disabled}
      onFocus={() => setFocused(true)}
      onBlur={() => {
        setFocused(false);
        commit(draft);
      }}
      onChange={(event) => {
        const next = event.target.value.replace(/[^\d.,-]/g, "");
        setDraft(next);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          commit(draft);
          event.currentTarget.blur();
        }
        if (event.key === "ArrowUp" || event.key === "ArrowDown") {
          event.preventDefault();
          const parsed = Number(draft.replace(",", "."));
          const base = Number.isFinite(parsed) ? parsed : value;
          const delta = (step ?? 1) * (event.key === "ArrowUp" ? 1 : -1);
          const next = Math.min(max, Math.max(min, base + delta));
          setDraft(String(next));
          onCommit(next);
        }
      }}
    />
  );
}

function decimalPlaces(value: number) {
  const text = String(value);
  if (!text.includes(".")) return 0;
  return text.split(".")[1]?.length ?? 0;
}

function Range({
  label,
  display,
  value,
  min,
  max,
  step,
  onChange,
  scale = 1,
  slider = true,
  className,
  children,
}: {
  label: string;
  display?: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
  scale?: number;
  slider?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  const fill = ((value - min) / (max - min)) * 100;
  const inputStep = step * scale;
  const inputValue = Number((value * scale).toFixed(decimalPlaces(inputStep)));

  return (
    <label className={`${styles.field} ${styles.rangeField} ${className ?? ""}`.trim()}>
      <span className={styles.label}>{label}</span>
      <span className={styles.rangeRow}>
        {slider ? (
          <input
            className={styles.range}
            type="range"
            min={min}
            max={max}
            step={step}
            value={value}
            style={{ "--range-fill": `${fill}%` } as CSSProperties}
            onChange={(event) => onChange(Number(event.target.value))}
          />
        ) : null}
        <NumberDraftInput
          className={styles.rangeInput}
          min={min * scale}
          max={max * scale}
          step={inputStep}
          value={inputValue}
          ariaLabel={display ?? label}
          onCommit={(next) => {
            const unscaled = scale === 1 ? next : next / scale;
            onChange(Math.min(max, Math.max(min, unscaled)));
          }}
        />
        {children}
      </span>
    </label>
  );
}

export function DesignStep() {
  const disabled = useWizardStepDisabled();
  const cards = useWizardStore((s) => s.cards);
  const format = useWizardStore((s) => s.format);
  const sourceUrl = useWizardStore((s) => s.sourceUrl);
  const sourceType = useWizardStore((s) => s.sourceType);
  const extractedImages = useWizardStore((s) => s.extractedImages);
  const contentId = useWizardStore((s) => s.contentId);
  const projectId = useWizardStore((s) => s.projectId);
  const setField = useWizardStore((s) => s.setField);
  const updateContentUnit = useProjectsStore((s) => s.updateContentUnit);
  const project = useProjectsStore((s) =>
    projectId ? s.getProject(projectId) : undefined
  );
  const isMeme = format === "video_meme";
  const isSlideshow = format === "slideshow";

  const [selectedId, setSelectedId] = useState("");
  const [activeIndex, setActiveIndex] = useState<number | null>(0);
  const [freeEdit, setFreeEdit] = useState<{
    imageUrl: string;
    kinds: VisualKind[];
    index: number;
  } | null>(null);
  const [generateEdit, setGenerateEdit] = useState<{
    imageUrl: string;
    prompt: string;
    replaceCardId?: string;
    queue: string[];
    index: number;
  } | null>(null);
  const [plaqueGenerate, setPlaqueGenerate] = useState<{
    imageUrl: string;
    prompt: string;
    width: number;
    height: number;
  } | null>(null);
  const [frameFormat, setFrameFormat] = useState<CropFormatOption>(
    isSlideshow ? STORIES_CROP_FORMAT : CROP_FORMATS[0]
  );
  const [originals, setOriginals] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [editorTab, setEditorTab] = useState<FoldKey>("format");
  const [visualKind, setVisualKind] = useState<VisualKind>(
    isMeme || isSlideshow ? "stories" : "post"
  );
  const visibleTabs = EDITOR_TABS;
  const [stageSize, setStageSize] = useState({ width: 1080, height: 1080 });
  const [displayWidth, setDisplayWidth] = useState(0);
  const [activePreset, setActivePreset] = useState<string | null>(null);
  const [presets, setPresets] = useState(() =>
    readStoredPresets(PRESET_STORAGE.text, STYLE_PRESETS)
  );
  const [plaquePresets, setPlaquePresets] = useState(() =>
    readStoredPresets(PRESET_STORAGE.plaque, PLAQUE_STYLE_PRESETS)
  );
  const [activePlaquePreset, setActivePlaquePreset] = useState<string | null>(
    null
  );
  const [overlayPresets, setOverlayPresets] = useState(() =>
    readStoredPresets(PRESET_STORAGE.overlay, OVERLAY_STYLE_PRESETS)
  );
  const [activeOverlayPreset, setActiveOverlayPreset] = useState<string | null>(
    null
  );
  const [savePreset, setSavePreset] = useState<{
    kind: SavePresetKind;
    name: string;
  } | null>(null);
  const [presetReveal, setPresetReveal] = useState({
    text: 0,
    plaque: 0,
    overlay: 0,
  });
  const [pendingApply, setPendingApply] = useState<PendingApply | null>(null);
  const [presetToDelete, setPresetToDelete] = useState<{
    id: string;
    label: string;
    kind?: "text" | "plaque" | "overlay";
  } | null>(null);
  const canvasHostRef = useRef<HTMLDivElement>(null);
  const photoFileRef = useRef<HTMLInputElement>(null);
  const plaqueFileRef = useRef<HTMLInputElement>(null);
  const photoFileCardId = useRef<string | null>(null);
  const photoFileToLibrary = useRef(false);
  const photoFileAddVisual = useRef(false);
  const drag = useRef<{ index: number; offsetX: number; offsetY: number } | null>(
    null
  );
  const layerResize = useRef<{
    index: number;
    edge: "left" | "right";
    startX: number;
    startLeft: number;
    startWidth: number;
  } | null>(null);
  const [photoMenuId, setPhotoMenuId] = useState<string | null>(null);
  const [photoMenuPos, setPhotoMenuPos] = useState<{ top: number; left: number } | null>(
    null
  );
  const photoMenuRef = useRef<HTMLDivElement>(null);
  const [pagePhotoToDelete, setPagePhotoToDelete] = useState<number | null>(null);
  const [photoDropId, setPhotoDropId] = useState<string | null>(null);
  const [visualToDelete, setVisualToDelete] = useState<string | null>(null);
  const [replaceLinkCardId, setReplaceLinkCardId] = useState<string | null>(null);
  const [replaceLinkOpen, setReplaceLinkOpen] = useState(false);
  const [replaceLinkKind, setReplaceLinkKind] = useState<"page" | "photo">("photo");
  const [replaceLink, setReplaceLink] = useState("");
  const [photoBusyId, setPhotoBusyId] = useState<string | null>(null);
  const [selectedPlaqueId, setSelectedPlaqueId] = useState<string | null>(null);
  const [placingPlaque, setPlacingPlaque] = useState(false);
  const [plaqueAssets, setPlaqueAssets] = useState<PlaqueAsset[]>(PLAQUE_LIBRARY);
  const [selectedAssetId, setSelectedAssetId] = useState<string>(
    PLAQUE_LIBRARY[0]?.id ?? ""
  );
  const plaqueDrag = useRef<{ plaqueId: string; pointId: string } | null>(null);
  const skipCardHistory = useRef(false);
  const cardHistoryPast = useRef<Record<string, string[]>>({});
  const cardHistoryFuture = useRef<Record<string, string[]>>({});
  const cardHistoryLast = useRef<Record<string, string>>({});
  const cardHistoryBurst = useRef<string | null>(null);
  const cardHistoryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [historyTick, setHistoryTick] = useState(0);
  const [photoMoveOn, setPhotoMoveOn] = useState(false);
  const [shadowFoldOpen, setShadowFoldOpen] = useState(false);
  const [showSafeFields, setShowSafeFields] = useState(false);
  const [safeZoneNotice, setSafeZoneNotice] = useState(false);
  const [safeZoneNoticeHidden, setSafeZoneNoticeHidden] = useState(false);
  const photoPan = useRef<{
    pointerId: number;
    x: number;
    y: number;
    ox: number;
    oy: number;
  } | null>(null);

  useEffect(() => {
    ensureGoogleFonts();
  }, []);

  useLayoutEffect(() => {
    if (!photoMenuId) {
      setPhotoMenuPos(null);
      return;
    }

    const place = () => {
      const trigger = document.querySelector(
        `[data-photo-menu="${photoMenuId}"] [data-photo-more]`
      );
      if (!(trigger instanceof HTMLElement)) return;
      const rect = trigger.getBoundingClientRect();
      const menu = photoMenuRef.current;
      const width = menu?.offsetWidth ?? 220;
      const height = menu?.offsetHeight ?? 0;
      const left = Math.min(
        Math.max(12, rect.right - width),
        window.innerWidth - width - 12
      );
      const top =
        rect.bottom + 8 + height > window.innerHeight - 12
          ? Math.max(12, rect.top - height - 8)
          : rect.bottom + 8;
      setPhotoMenuPos({ top, left });
    };

    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [photoMenuId]);

  useEffect(() => {
    if (!photoMenuId) return;

    const close = (event: Event) => {
      const target = event.target as Node | null;
      if (!target) return;
      const root = document.querySelector(`[data-photo-menu="${photoMenuId}"]`);
      if (root?.contains(target)) return;
      if (photoMenuRef.current?.contains(target)) return;
      setPhotoMenuId(null);
    };

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPhotoMenuId(null);
    };

    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", onKey);
    };
  }, [photoMenuId]);

  useEffect(() => {
    if (isSlideshow) {
      setFrameFormat(STORIES_CROP_FORMAT);
    }
  }, [isSlideshow]);

  useEffect(() => {
    if (isMeme || isSlideshow) {
      setStageSize({ width: 1080, height: 1920 });
      return;
    }
    if ("width" in frameFormat) {
      setStageSize({ width: frameFormat.width, height: frameFormat.height });
    }
  }, [frameFormat, isMeme, isSlideshow]);

  const patchCards = useCallback(
    (patches: Patches) => {
      const next = cards.map((card) =>
        patches[card.id] ? { ...card, ...patches[card.id] } : card
      );
      setField("cards", next);
      if (contentId) updateContentUnit(contentId, { cards: next });
    },
    [cards, contentId, setField, updateContentUnit]
  );

  const replaceCards = useCallback(
    (next: Card[]) => {
      setField("cards", next);
      if (contentId) updateContentUnit(contentId, { cards: next });
    },
    [contentId, setField, updateContentUnit]
  );

  const applyVisualKind = (kind: VisualKind) => {
    setVisualKind(kind);
    setFrameFormat(cropForVisualKind(kind));
    const inKind = cards.filter((card) => visualKindOf(card) === kind);
    const keep = inKind.find((card) => card.id === selectedId);
    setSelectedId(keep?.id ?? inKind[0]?.id ?? "");
  };

  const formatSpec = (kind: VisualKind) =>
    VISUAL_KINDS.find((item) => item.id === kind) ?? VISUAL_KINDS[0];

  const createVisualDesign = (text: string, kind: VisualKind) => {
    const spec = formatSpec(kind);
    const design = createCardDesignForFrame(text, spec);
    if (kind !== "telegram") return design;
    return {
      ...design,
      overlay: { ...resolvePhotoGradient(design), enabled: false },
      layers: design.layers.map((layer) => ({
        ...layer,
        shadow: { ...resolveTextShadow(layer.shadow), enabled: false },
      })),
    };
  };

  const makeVisualCard = (patch: Partial<Card> = {}): Card => {
    const kind = patch.visualKind ?? visualKind;
    return {
      id: patch.id ?? `card-visual-${Date.now()}`,
      shortText: patch.shortText ?? "",
      copyright: patch.copyright ?? project?.defaultCopyright ?? "",
      status: patch.status ?? "needs_edit",
      imageUrl: patch.imageUrl,
      visualKind: kind,
      design: patch.design ?? createVisualDesign(patch.shortText ?? "", kind),
    };
  };

  const addVisual = () => {
    if (disabled || cards.length >= MAX_CARDS_COUNT) return;
    setPhotoMenuId(null);
    photoFileToLibrary.current = false;
    photoFileCardId.current = null;
    photoFileAddVisual.current = true;
    if (photoFileRef.current) photoFileRef.current.multiple = true;
    photoFileRef.current?.click();
  };

  const withPhoto = cards.filter((card) => card.imageUrl);
  const pagePhotos = pagePhotosFromSource({
    sourceType,
    sourceUrl,
    extractedImages,
    seed: contentId ?? sourceUrl,
    format,
  });
  const kindCards = cards.filter((card) => visualKindOf(card) === visualKind);
  const selected =
    kindCards.find((card) => card.id === selectedId) ?? kindCards[0];
  const photoMenuCard = photoMenuId
    ? cards.find((card) => card.id === photoMenuId)
    : undefined;
  const canvasSelected =
    isMeme || isSlideshow || editorTab !== "format" || !selected
      ? selected
      : visualKindOf(selected) === visualKind
        ? selected
        : undefined;
  const hasPhoto = Boolean(selected?.imageUrl);
  const plaques = selected?.plaques ?? [];
  const activePlaque =
    plaques.find((item) => item.id === selectedPlaqueId) ?? plaques[0];
  const selectedAsset =
    plaqueAssets.find((item) => item.id === selectedAssetId) ?? plaqueAssets[0];
  const plaqueSelectOptions = plaqueAssets.map((item) => ({
    value: item.id,
    label: item.label,
  }));

  const patchPlaques = (next: CardPlaque[]) => {
    if (!selected) return;
    patchCards({
      [selected.id]: {
        plaques: next,
        hasPlate: next.length > 0,
        designDirty: true,
      },
    });
  };

  const patchPlaque = (plaqueId: string, patch: Partial<CardPlaque>) => {
    if (!selected) return;
    patchPlaques(
      plaques.map((item) => (item.id === plaqueId ? { ...item, ...patch } : item))
    );
  };

  const patchActivePlaque = (patch: Partial<CardPlaque>) => {
    if (!selected) return;
    if (activePlaque) {
      patchPlaque(activePlaque.id, patch);
      return;
    }
    if (!selectedAsset?.imageUrl) return;
    const next = {
      ...createDefaultPlaque(
        plaques.length + 1,
        { imageUrl: selectedAsset.imageUrl, fileName: selectedAsset.fileName },
        []
      ),
      label: selectedAsset.label,
      ...patch,
    };
    patchPlaques([...plaques, next]);
    setSelectedPlaqueId(next.id);
  };

  const addPlaqueAsset = (asset: Omit<PlaqueAsset, "id"> & { id?: string }) => {
    const next: PlaqueAsset = {
      id: asset.id ?? `plaque-asset-${Date.now()}`,
      label: asset.label,
      imageUrl: asset.imageUrl,
      fileName: asset.fileName,
      width: asset.width,
      height: asset.height,
    };
    setPlaqueAssets((current) => [...current, next]);
    setSelectedAssetId(next.id);
  };

  const startCustomPlaque = () => {
    if (!selected || disabled || !selectedAsset?.imageUrl) return;
    const next = {
      ...createDefaultPlaque(
        plaques.length + 1,
        { imageUrl: selectedAsset.imageUrl, fileName: selectedAsset.fileName },
        []
      ),
      label: selectedAsset.label || `Плашка ${plaques.length + 1}`,
    };
    patchPlaques([...plaques, next]);
    setSelectedPlaqueId(next.id);
    setPlacingPlaque(true);
  };

  const removePlaque = (plaqueId: string) => {
    if (!selected || disabled) return;
    const next = plaques.filter((item) => item.id !== plaqueId);
    patchPlaques(next);
    if (selectedPlaqueId === plaqueId) {
      setSelectedPlaqueId(next[0]?.id ?? null);
    }
  };

  const plaqueFormat = () => {
    const spec = formatSpec(isMeme || isSlideshow ? "stories" : visualKind);
    const height = Math.max(160, Math.round(spec.height * 0.22));
    return { width: spec.width, height };
  };

  const openPlaqueGenerate = () => {
    if (!selected || disabled || busy) return;
    const size = plaqueFormat();
    setPlaqueGenerate({
      imageUrl: `https://picsum.photos/seed/plaque-preview-${selected.id}-${Date.now()}/${size.width}/${size.height}`,
      prompt: "",
      width: size.width,
      height: size.height,
    });
  };

  const finishGeneratedPlaque = async (prompt: string, croppedUrl?: string) => {
    if (!selected || disabled || busy || !plaqueGenerate) return;
    setBusy(true);
    await simulateTask(() => undefined, ["queued", "in_progress", "done"], 400);
    const slug = prompt.trim().replace(/\s+/g, "-").slice(0, 40) || "plaque";
    addPlaqueAsset({
      label: prompt.trim().slice(0, 32) || "Сгенерированная",
      imageUrl:
        croppedUrl ||
        `https://picsum.photos/seed/plaque-${selected.id}-${slug}-${Date.now()}/${plaqueGenerate.width}/${plaqueGenerate.height}`,
      fileName: "generated.png",
      width: plaqueGenerate.width,
      height: plaqueGenerate.height,
    });
    setPlaqueGenerate(null);
    setBusy(false);
  };

  const openPlaqueFile = () => {
    if (!selected || disabled) return;
    plaqueFileRef.current?.click();
  };

  const handlePlaqueFile = (list: FileList | null) => {
    const file = list?.[0];
    if (plaqueFileRef.current) plaqueFileRef.current.value = "";
    if (!file || !selected || disabled) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== "string") return;
      const imageUrl = reader.result;
      const finish = (width?: number, height?: number) => {
        addPlaqueAsset({
          label: file.name.replace(/\.[^.]+$/, "") || "Загруженная",
          imageUrl,
          fileName: file.name,
          width,
          height,
        });
      };
      const probe = new Image();
      probe.onload = () =>
        finish(probe.naturalWidth || undefined, probe.naturalHeight || undefined);
      probe.onerror = () => finish();
      probe.src = imageUrl;
    };
    reader.readAsDataURL(file);
  };

  const applyCardHistory = (cardId: string, raw: string) => {
    let parsed: {
      imageUrl?: string;
      photoZoom?: number;
      photoOffsetX?: number;
      photoOffsetY?: number;
      plaques?: CardPlaque[];
      design?: CardDesign | null;
      hasPlate?: boolean;
    };
    try {
      parsed = JSON.parse(raw) as typeof parsed;
    } catch {
      return;
    }
    skipCardHistory.current = true;
    patchCards({
      [cardId]: {
        imageUrl: parsed.imageUrl || undefined,
        photoZoom: parsed.photoZoom ?? 1,
        photoOffsetX: parsed.photoOffsetX ?? 0,
        photoOffsetY: parsed.photoOffsetY ?? 0,
        plaques: parsed.plaques ?? [],
        design: parsed.design ?? undefined,
        hasPlate: parsed.hasPlate,
        designDirty: true,
      },
    });
    cardHistoryLast.current[cardId] = raw;
    setHistoryTick((tick) => tick + 1);
  };

  const undoCardHistory = () => {
    if (!selected) return;
    const id = selected.id;
    const past = cardHistoryPast.current[id] ?? [];
    if (!past.length) return;
    const current = cardHistorySnapshot(selected);
    const prev = past[past.length - 1];
    cardHistoryPast.current[id] = past.slice(0, -1);
    cardHistoryFuture.current[id] = [
      current,
      ...(cardHistoryFuture.current[id] ?? []),
    ].slice(0, 40);
    applyCardHistory(id, prev);
  };

  const redoCardHistory = () => {
    if (!selected) return;
    const id = selected.id;
    const future = cardHistoryFuture.current[id] ?? [];
    if (!future.length) return;
    const current = cardHistorySnapshot(selected);
    const next = future[0];
    cardHistoryFuture.current[id] = future.slice(1);
    cardHistoryPast.current[id] = [
      ...(cardHistoryPast.current[id] ?? []),
      current,
    ].slice(-40);
    applyCardHistory(id, next);
  };

  const bumpPhotoZoom = (direction: 1 | -1) => {
    if (!selected || disabled || isMeme) return;
    applyPhotoView(
      selected.id,
      (selected.photoZoom ?? 1) + direction * 0.1,
      selected.photoOffsetX ?? 0,
      selected.photoOffsetY ?? 0
    );
  };

  const applyPhotoView = (
    cardId: string,
    zoom: number,
    offsetX: number,
    offsetY: number
  ) => {
    const nextZoom = Math.min(PHOTO_ZOOM_MAX, Math.max(PHOTO_ZOOM_MIN, zoom));
    const offset = clampPhotoOffset(nextZoom, offsetX, offsetY);
    const latest = useWizardStore.getState().cards;
    const next = latest.map((card) =>
      card.id === cardId
        ? {
            ...card,
            photoZoom: nextZoom,
            ...offset,
            designDirty: true,
          }
        : card
    );
    setField("cards", next);
    if (contentId) updateContentUnit(contentId, { cards: next });
  };

  useEffect(() => {
    const host = canvasHostRef.current;
    if (!host) return;
    const measure = () => {
      const shown = host.clientWidth;
      setDisplayWidth((current) => (current === shown ? current : shown));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    return () => observer.disconnect();
  }, [selected?.id, frameFormat]);

  useEffect(() => {
    const host = canvasHostRef.current;
    const cardId = selected?.id;
    if (!host || disabled || isMeme || !cardId) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const card = useWizardStore.getState().cards.find((item) => item.id === cardId);
      if (!card) return;
      const current = card.photoZoom ?? 1;
      const factor = Math.exp(-event.deltaY * 0.0015);
      const nextZoom = Math.min(
        PHOTO_ZOOM_MAX,
        Math.max(PHOTO_ZOOM_MIN, current * factor)
      );
      if (Math.abs(nextZoom - current) < 0.001) return;
      const bounds = host.getBoundingClientRect();
      const mx = bounds.width ? (event.clientX - bounds.left) / bounds.width : 0.5;
      const my = bounds.height
        ? (event.clientY - bounds.top) / bounds.height
        : 0.5;
      const k = nextZoom / current;
      const ox = card.photoOffsetX ?? 0;
      const oy = card.photoOffsetY ?? 0;
      applyPhotoView(
        cardId,
        nextZoom,
        nextZoom === 1 ? 0 : ox * k + (mx - 0.5) * 100 * (1 - k),
        nextZoom === 1 ? 0 : oy * k + (my - 0.5) * 100 * (1 - k)
      );
    };
    host.addEventListener("wheel", onWheel, { passive: false });
    return () => host.removeEventListener("wheel", onWheel);
  }, [disabled, isMeme, selected?.id, contentId, setField, updateContentUnit]);

  useEffect(() => {
    if (selected && selected.id !== selectedId) {
      setSelectedId(selected.id);
      setActiveIndex(0);
    }
  }, [selected, selectedId]);

  useEffect(() => {
    if (!selected) return;
    const id = selected.id;
    const snap = cardHistorySnapshot(selected);
    if (skipCardHistory.current) {
      skipCardHistory.current = false;
      cardHistoryLast.current[id] = snap;
      cardHistoryBurst.current = null;
      return;
    }
    if (cardHistoryLast.current[id] === undefined) {
      cardHistoryLast.current[id] = snap;
      return;
    }
    if (snap === cardHistoryLast.current[id]) return;
    if (!cardHistoryBurst.current) {
      cardHistoryBurst.current = cardHistoryLast.current[id];
    }
    if (cardHistoryTimer.current) clearTimeout(cardHistoryTimer.current);
    cardHistoryTimer.current = setTimeout(() => {
      const baseline = cardHistoryBurst.current;
      cardHistoryBurst.current = null;
      const latest = useWizardStore.getState().cards.find((card) => card.id === id);
      if (!latest || !baseline) return;
      const nextSnap = cardHistorySnapshot(latest);
      if (nextSnap === baseline) {
        cardHistoryLast.current[id] = nextSnap;
        return;
      }
      cardHistoryPast.current[id] = [
        ...(cardHistoryPast.current[id] ?? []),
        baseline,
      ].slice(-40);
      cardHistoryFuture.current[id] = [];
      cardHistoryLast.current[id] = nextSnap;
      setHistoryTick((tick) => tick + 1);
    }, 280);
  }, [selected]);

  useEffect(
    () => () => {
      if (cardHistoryTimer.current) clearTimeout(cardHistoryTimer.current);
    },
    []
  );

  const design = selected ? ensureCardDesign(selected, stageSize.width
    ? stageSize
    : undefined) : null;

  useLayoutEffect(() => {
    if (!showSafeFields) {
      setSafeZoneNotice(false);
      setSafeZoneNoticeHidden(false);
      return;
    }
    const host = canvasHostRef.current;
    if (!host) {
      setSafeZoneNotice(false);
      return;
    }
    const check = () => {
      const bounds = host.getBoundingClientRect();
      if (!bounds.width) return;
      const padX = bounds.width * SAFE_FIELD_INSET;
      const padY = bounds.height * SAFE_FIELD_INSET;
      const minX = bounds.left + padX;
      const maxX = bounds.right - padX;
      const minY = bounds.top + padY;
      const maxY = bounds.bottom - padY;
      const slack = 1;
      let overflow = false;
      host.querySelectorAll("[data-text-layer-fill]").forEach((node) => {
        if (overflow || !(node instanceof HTMLElement) || !node.textContent?.trim()) {
          return;
        }
        const range = document.createRange();
        range.selectNodeContents(node);
        const rects = Array.from(range.getClientRects());
        const layer = node.closest("button");
        const extra = layer instanceof HTMLElement ? [layer.getBoundingClientRect()] : [];
        const boxes = rects.length ? [...rects, ...extra] : extra;
        for (const box of boxes) {
          if (
            box.left < minX - slack ||
            box.right > maxX + slack ||
            box.top < minY - slack ||
            box.bottom > maxY + slack
          ) {
            overflow = true;
            break;
          }
        }
      });
      setSafeZoneNotice(overflow);
      if (!overflow) setSafeZoneNoticeHidden(false);
    };
    const frame = window.requestAnimationFrame(check);
    const observer = new ResizeObserver(check);
    observer.observe(host);
    window.addEventListener("resize", check);
    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", check);
    };
  }, [showSafeFields, design, displayWidth, selected?.id, historyTick, visualKind]);

  useEffect(() => {
    if (!selectedId || !stageSize.width) return;
    const card = useWizardStore.getState().cards.find((item) => item.id === selectedId);
    if (!card || card.design) return;
    patchCards({
      [card.id]: { design: createCardDesignForFrame(card.shortText, stageSize) },
    });
  }, [patchCards, selectedId, stageSize]);

  const layer =
    design && activeIndex !== null ? design.layers[activeIndex] : undefined;
  const layerShadow = layer ? resolveTextShadow(layer.shadow) : null;
  const overlay = design ? resolvePhotoGradient(design) : null;
  const scale = design && stageSize.width ? stageSize.width / design.width : 1;

  const commit = (next: CardDesign) => {
    if (!selected) return;
    patchCards({ [selected.id]: { design: next, designDirty: true } });
  };

  const changeLayer = (patch: Partial<TextLayer>) => {
    if (!design || activeIndex === null || !layer) return;
    commit({
      ...design,
      layers: design.layers.map((item, index) =>
        index === activeIndex ? { ...item, ...patch } : item
      ),
    });
  };

  const changeOverlay = (patch: Partial<PhotoGradient>) => {
    if (!design) return;
    const current = resolvePhotoGradient(design);
    const next = { ...current, ...patch };
    if (patch.height !== undefined && patch.yStart === undefined && patch.yEnd === undefined) {
      if (next.placement === "bottom") next.yStart = next.yEnd - patch.height;
      else next.yEnd = next.yStart + patch.height;
    }
    if (patch.yStart !== undefined || patch.yEnd !== undefined) {
      next.height = Math.abs(next.yEnd - next.yStart);
    }
    commit({ ...design, overlay: next });
  };

  const changeShadow = (patch: Partial<TextShadow>) => {
    if (!design || activeIndex === null || !layer) return;
    const current = resolveTextShadow(layer.shadow);
    const next = { ...current, ...patch };
    const angle = next.globalLight
      ? (patch.angle ?? design.globalLightAngle ?? current.angle)
      : next.angle;
    const shadow = next.globalLight ? { ...next, angle } : next;
    commit({
      ...design,
      globalLightAngle: next.globalLight ? angle : design.globalLightAngle,
      layers: design.layers.map((item, index) => {
        if (index === activeIndex) return { ...item, shadow };
        if (next.globalLight && patch.angle !== undefined) {
          const other = resolveTextShadow(item.shadow);
          if (other.globalLight) return { ...item, shadow: { ...other, angle } };
        }
        return item;
      }),
    });
  };

  const addLayer = () => {
    if (!design) return;
    const next = createTextLayer("Текст", design);
    commit({ ...design, layers: [...design.layers, next] });
    setActiveIndex(design.layers.length);
  };

  const removeLayerAt = (index: number) => {
    if (!design) return;
    const remaining = design.layers.length - 1;
    commit({
      ...design,
      layers: design.layers.filter((_, itemIndex) => itemIndex !== index),
    });
    setActiveIndex((current) => {
      if (remaining <= 0) return null;
      if (current === null) return 0;
      if (current === index) return Math.min(index, remaining - 1);
      if (current > index) return current - 1;
      return current;
    });
  };

  const toggleLayerHidden = (index: number) => {
    if (!design) return;
    commit({
      ...design,
      layers: design.layers.map((item, itemIndex) =>
        itemIndex === index ? { ...item, hidden: !item.hidden } : item
      ),
    });
  };

  const appendLibraryPhotos = (urls: string[]) => {
    const extra = urls.filter(Boolean);
    if (extra.length === 0) return;
    const current = useWizardStore.getState().extractedImages;
    const images = [...current, ...extra];
    setField("extractedImages", images);
    if (contentId) updateContentUnit(contentId, { extractedImages: images });
  };

  const confirmDeletePagePhoto = () => {
    if (pagePhotoToDelete === null) return;
    const images = extractedImages.filter((_, index) => index !== pagePhotoToDelete);
    setField("extractedImages", images);
    if (contentId) {
      updateContentUnit(contentId, { extractedImages: images });
    }
    setPagePhotoToDelete(null);
  };

  const confirmDeleteVisual = () => {
    if (!visualToDelete) return;
    const next = cards.filter((card) => card.id !== visualToDelete);
    replaceCards(next);
    if (selectedId === visualToDelete) {
      const fallback = next.find((card) => visualKindOf(card) === visualKind) ?? next[0];
      setSelectedId(fallback?.id ?? "");
      setActiveIndex(0);
    }
    setOriginals((map) => {
      if (!map[visualToDelete]) return map;
      const copy = { ...map };
      delete copy[visualToDelete];
      return copy;
    });
    setVisualToDelete(null);
  };

  useEffect(() => {
    writeStoredPresets(PRESET_STORAGE.text, presets);
  }, [presets]);
  useEffect(() => {
    writeStoredPresets(PRESET_STORAGE.plaque, plaquePresets);
  }, [plaquePresets]);
  useEffect(() => {
    writeStoredPresets(PRESET_STORAGE.overlay, overlayPresets);
  }, [overlayPresets]);

  const openSavePreset = (kind: SavePresetKind) => {
    const labels =
      kind === "plaque"
        ? plaquePresets.map((item) => item.label)
        : kind === "overlay"
          ? overlayPresets.map((item) => item.label)
          : presets.map((item) => item.label);
    const prefix =
      kind === "plaque"
        ? "Моя плашка"
        : kind === "overlay"
          ? "Моя подложка"
          : "Мой текст";
    setSavePreset({ kind, name: nextPresetName(prefix, labels) });
  };

  const confirmSavePreset = () => {
    if (!savePreset) return;
    const name = savePreset.name.trim();
    if (!name) return;
    const id = `custom-${savePreset.kind}-${Date.now()}`;
    if (savePreset.kind === "text") {
      if (!design) return;
      const index = activeIndex ?? 0;
      const currentLayer = design.layers[index] ?? design.layers[0];
      if (!currentLayer) return;
      setPresets((list) => [
        ...list,
        {
          id,
          label: name,
          design: {
            width: design.width,
            height: design.height,
            overlay: design.overlay,
            globalLightAngle: design.globalLightAngle,
            layers: [{ ...currentLayer, text: "Aa" }],
          },
        },
      ]);
      setActivePreset(id);
      setPresetReveal((current) => ({ ...current, text: current.text + 1 }));
    } else if (savePreset.kind === "plaque") {
      if (!activePlaque) return;
      setPlaquePresets((list) => [
        ...list,
        { id, label: name, look: lookOfPlaque(activePlaque) },
      ]);
      setActivePlaquePreset(id);
      setPresetReveal((current) => ({ ...current, plaque: current.plaque + 1 }));
    } else if (overlay) {
      setOverlayPresets((list) => [
        ...list,
        { id, label: name, overlay: { ...overlay } },
      ]);
      setActiveOverlayPreset(id);
      setPresetReveal((current) => ({
        ...current,
        overlay: current.overlay + 1,
      }));
    }
    setSavePreset(null);
  };

  const confirmDeletePreset = () => {
    if (!presetToDelete) return;
    if (presetToDelete.kind === "plaque") {
      setPlaquePresets((list) =>
        list.filter((item) => item.id !== presetToDelete.id)
      );
      setActivePlaquePreset((current) =>
        current === presetToDelete.id ? null : current
      );
    } else if (presetToDelete.kind === "overlay") {
      setOverlayPresets((list) =>
        list.filter((item) => item.id !== presetToDelete.id)
      );
      setActiveOverlayPreset((current) =>
        current === presetToDelete.id ? null : current
      );
    } else {
      setPresets((list) =>
        list.filter((item) => item.id !== presetToDelete.id)
      );
      setActivePreset((current) =>
        current === presetToDelete.id ? null : current
      );
    }
    setPresetToDelete(null);
  };

  const changePresetColor = (id: string, color: string) => {
    setPresets((list) =>
      list.map((preset) =>
        preset.id === id
          ? { ...preset, design: withLayerColor(preset.design, color) }
          : preset
      )
    );
  };

  const changePlaquePresetColor = (id: string, color: string) => {
    setPlaquePresets((list) =>
      list.map((preset) =>
        preset.id === id ? { ...preset, look: { ...preset.look, color } } : preset
      )
    );
  };

  const changeOverlayPresetColor = (id: string, color: string) => {
    setOverlayPresets((list) =>
      list.map((preset) =>
        preset.id === id
          ? { ...preset, overlay: { ...preset.overlay, color } }
          : preset
      )
    );
  };

  const applySourceToCards = (source: CardDesign, targets: Card[]) => {
    if (!targets.length) return;
    const patches: Patches = Object.fromEntries(
      targets.map((card) => {
        const current = ensureCardDesign(card, stageSize);
        const own = current.layers;
        const ratio = current.width / source.width;
        return [
          card.id,
          {
            design: {
              ...current,
              overlay: scaleOverlayToFrame(resolvePhotoGradient(source), source, current),
              globalLightAngle: source.globalLightAngle,
              layers: [
                ...source.layers.map((item, index) =>
                  withStyleOf(
                    {
                      ...(own[index] ?? item),
                      text: layerTextForPreset(card, own[index]),
                      hidden: false,
                    },
                    item,
                    ratio
                  )
                ),
                ...own.slice(source.layers.length),
              ],
            },
            designDirty: true,
          },
        ];
      })
    );
    patchCards(patches);
  };

  const applyOverlayTo = (
    overlay: PhotoGradient,
    source: { width: number; height: number },
    scope: ApplyScope
  ) => {
    const targets = scope === "one" ? (selected ? [selected] : []) : cards;
    if (!targets.length) return;
    patchCards(
      Object.fromEntries(
        targets.map((card) => {
          const current = ensureCardDesign(card, stageSize);
          return [
            card.id,
            {
              design: {
                ...current,
                overlay: scaleOverlayToFrame(overlay, source, current),
              },
              designDirty: true,
            },
          ];
        })
      )
    );
  };

  const applyTextFrom = (source: CardDesign, scope: ApplyScope) => {
    const sourceLayer = source.layers[0];
    if (!sourceLayer) return;
    if (!selected || !design) return;
    const ratio = design.width / source.width;
    const styled = (item: TextLayer) =>
      withStyleOf(
        {
          ...item,
          text: layerTextForPreset(selected, item),
          hidden: false,
        },
        sourceLayer,
        ratio
      );
    if (scope === "one") {
      const index = activeIndex ?? 0;
      const own = design.layers[index];
      if (!own) return;
      commit({
        ...design,
        layers: design.layers.map((item, itemIndex) =>
          itemIndex === index ? styled(item) : item
        ),
      });
      return;
    }
    const layers = design.layers.length
      ? design.layers.map(styled)
      : [
          styled(
            createTextLayer(layerTextForPreset(selected, sourceLayer), design)
          ),
        ];
    commit({ ...design, layers });
  };

  const applyPlaqueFrom = (look: Partial<CardPlaque>, scope: ApplyScope) => {
    if (!selected) return;
    if (scope === "one") {
      if (!activePlaque) return;
      patchPlaques(
        plaques.map((item) =>
          item.id === activePlaque.id ? { ...item, ...look } : item
        )
      );
      return;
    }
    if (!plaques.length) return;
    patchPlaques(plaques.map((item) => ({ ...item, ...look })));
  };

  const runPendingApply = (pending: PendingApply, scope: ApplyScope) => {
    if (pending.type === "overlay") {
      applyOverlayTo(pending.overlay, pending.source, scope);
      return;
    }
    if (pending.type === "plaque-preset") {
      setActivePlaquePreset(pending.id);
      applyPlaqueFrom(pending.look, scope);
      return;
    }
    setActivePreset(pending.id);
    if (pending.tab === "layers") applyTextFrom(pending.design, scope);
    else if (pending.tab === "plaque") applyPlaqueFrom(plaqueLookFromDesign(pending.design), scope);
    else if (pending.tab === "gradient") {
      applyOverlayTo(
        resolvePhotoGradient(pending.design),
        pending.design,
        scope
      );
    } else {
      const targets =
        scope === "one"
          ? selected
            ? [selected]
            : []
          : withPhoto.length
            ? withPhoto
            : cards;
      applySourceToCards(pending.design, targets);
    }
  };

  const askOrApply = (pending: PendingApply, count: number) => {
    if (count <= 1) {
      runPendingApply(pending, "one");
      return;
    }
    setPendingApply(pending);
  };

  const requestFormatKind = (kind: VisualKind) => {
    applyVisualKind(kind);
  };

  const requestPreset = (source: CardDesign, id: string) => {
    setPendingApply({
      type: "preset",
      tab: editorTab === "layers" ? "layers" : "format",
      design: source,
      id,
    });
  };

  const requestPlaquePreset = (look: PlaqueStyleLook, id: string) => {
    setPendingApply({
      type: "plaque-preset",
      look,
      id,
    });
  };

  const requestOverlayPreset = (overlay: PhotoGradient, id: string) => {
    setActiveOverlayPreset(id);
    askOrApply(
      {
        type: "overlay",
        overlay,
        source: { width: PHOTO_GRADIENT_REF, height: PHOTO_GRADIENT_REF },
      },
      cards.length
    );
  };

  const requestOverlay = (next: PhotoGradient) => {
    if (!design) return;
    askOrApply(
      {
        type: "overlay",
        overlay: next,
        source: { width: design.width, height: design.height },
      },
      cards.length
    );
  };

  const makeGeneratedPhotoUrl = (prompt: string, kind = visualKind) => {
    const spec = formatSpec(isMeme || isSlideshow ? "stories" : kind);
    const slug = prompt.trim().replace(/\s+/g, "-").slice(0, 40) || "photo";
    return `https://picsum.photos/seed/${contentId ?? "design"}-${slug}-${Date.now()}/${spec.width}/${spec.height}`;
  };

  const openGenerateQueue = (queue: Card[], startIndex = 0) => {
    const card = queue[startIndex];
    const kind = card ? visualKindOf(card) : visualKind;
    applyVisualKind(kind);
    if (card) setSelectedId(card.id);
    setGenerateEdit({
      imageUrl: card?.imageUrl || makeGeneratedPhotoUrl(card?.shortText ?? "", kind),
      prompt: card?.shortText ?? "",
      replaceCardId: card?.id,
      queue: queue.map((item) => item.id),
      index: startIndex,
    });
  };

  const handleGeneratePhotos = () => {
    if (disabled || busy || isMeme) return;
    setGenerateEdit({
      imageUrl: makeGeneratedPhotoUrl(""),
      prompt: "",
      queue: [],
      index: 0,
    });
  };

  const finishGeneratedPhoto = async (prompt: string, croppedUrl?: string) => {
    if (disabled || busy || !generateEdit) return;
    setBusy(true);
    await simulateTask(() => undefined, ["queued", "in_progress", "done"], 400);
    const url = croppedUrl || makeGeneratedPhotoUrl(prompt);
    const currentId = generateEdit.replaceCardId;
    if (currentId) setCardImage(currentId, url);
    else appendLibraryPhotos([url]);
    const nextIndex = generateEdit.index + 1;
    if (nextIndex < generateEdit.queue.length) {
      const nextCard = cards.find((card) => card.id === generateEdit.queue[nextIndex]);
      const kind = nextCard ? visualKindOf(nextCard) : visualKind;
      applyVisualKind(kind);
      if (nextCard) setSelectedId(nextCard.id);
      setGenerateEdit({
        imageUrl:
          nextCard?.imageUrl || makeGeneratedPhotoUrl(nextCard?.shortText ?? "", kind),
        prompt: nextCard?.shortText ?? "",
        replaceCardId: nextCard?.id,
        queue: generateEdit.queue,
        index: nextIndex,
      });
    } else {
      setGenerateEdit(null);
    }
    setBusy(false);
  };

  const applyPagePhoto = (imageUrl: string) => {
    if (disabled || isMeme) return;
    const inKind = cards.filter((card) => visualKindOf(card) === visualKind);
    const target =
      inKind.find((card) => card.id === selectedId) ??
      inKind.find((card) => !card.imageUrl) ??
      inKind[0];
    if (!target) {
      const card = makeVisualCard({
        imageUrl,
        status: "ready",
        design: createVisualDesign("", visualKind),
      });
      replaceCards([...cards, card]);
      setSelectedId(card.id);
      setActiveIndex(0);
      return;
    }
    setCardImage(target.id, imageUrl);
  };

  const allowLibraryPhotoDrop = (event: ReactDragEvent) => {
    if (disabled || isMeme) return false;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    return true;
  };

  const dropLibraryPhotoOnVisual = (cardId: string, event: ReactDragEvent) => {
    event.preventDefault();
    setPhotoDropId(null);
    const url = libraryPhotoFromDrag(event);
    if (!url || disabled || isMeme) return;
    setSelectedId(cardId);
    setActiveIndex(0);
    setCardImage(cardId, url);
  };

  const dropLibraryPhotoAsNewVisual = (event: ReactDragEvent) => {
    event.preventDefault();
    setPhotoDropId(null);
    const url = libraryPhotoFromDrag(event);
    if (!url || disabled || isMeme || cards.length >= MAX_CARDS_COUNT) return;
    const card = makeVisualCard({
      imageUrl: url,
      status: "ready",
      design: createVisualDesign("", visualKind),
    });
    replaceCards([...cards, card]);
    setSelectedId(card.id);
    setActiveIndex(0);
  };

  const addPagePhotoToKinds = (
    items: { kind: VisualKind; imageUrl: string }[]
  ) => {
    if (disabled || isMeme || items.length === 0) return;
    let next = cards;
    let lastId = selectedId;
    for (const item of items) {
      if (next.length >= MAX_CARDS_COUNT) break;
      const card = makeVisualCard({
        id: `card-visual-${Date.now()}-${item.kind}`,
        imageUrl: item.imageUrl,
        visualKind: item.kind,
        status: "ready",
        design: createVisualDesign("", item.kind),
      });
      next = [...next, card];
      lastId = card.id;
    }
    replaceCards(next);
    if (lastId) {
      setSelectedId(lastId);
      setActiveIndex(0);
    }
    applyVisualKind(items[items.length - 1].kind);
  };

  const copyVisualToKind = (cardId: string, kind: VisualKind) => {
    if (disabled || isMeme || cards.length >= MAX_CARDS_COUNT) return;
    const source = cards.find((card) => card.id === cardId);
    if (!source?.imageUrl) return;
    setPhotoMenuId(null);
    const card = makeVisualCard({
      id: `card-visual-${Date.now()}-${kind}`,
      imageUrl: source.imageUrl,
      visualKind: kind,
      status: "ready",
      photoZoom: source.photoZoom,
      photoOffsetX: source.photoOffsetX,
      photoOffsetY: source.photoOffsetY,
      design: createVisualDesign(source.shortText ?? "", kind),
    });
    replaceCards([...cards, card]);
  };

  const setCardImage = (cardId: string, imageUrl: string, base: Card[] = cards) => {
    if (base.length === 0) {
      applyPagePhoto(imageUrl);
      return;
    }
    const inKind = base.filter((card) => visualKindOf(card) === visualKind);
    const targetId = base.some((card) => card.id === cardId)
      ? cardId
      : (inKind.find((card) => !card.imageUrl)?.id ??
        inKind[0]?.id ??
        "");
    if (!targetId) {
      applyPagePhoto(imageUrl);
      return;
    }
    const existing = base.find((card) => card.id === targetId);
    const kind = existing ? visualKindOf(existing) : visualKind;
    const spec = formatSpec(kind);
    const current = ensureCardDesign(
      existing ?? makeVisualCard({ id: targetId, visualKind: kind }),
      spec
    );
    replaceCards(
      base.map((card) =>
        card.id === targetId
          ? {
              ...card,
              imageUrl,
              visualKind: kind,
              status: "ready",
              designDirty: true,
              design: resizeCardDesign(current, spec),
              photoZoom: 1,
              photoOffsetX: 0,
              photoOffsetY: 0,
            }
          : card
      )
    );
    setSelectedId(targetId);
    setActiveIndex(0);
    setOriginals((map) => {
      if (!map[targetId]) return map;
      const next = { ...map };
      delete next[targetId];
      return next;
    });
  };

  const regenerateCardPhoto = (cardId?: string) => {
    if (disabled) return;
    const target =
      (cardId ? cards.find((card) => card.id === cardId) : undefined) ??
      cards.find((card) => card.id === selectedId) ??
      cards[0];
    if (!target) return;
    const kind = visualKindOf(target);
    setPhotoMenuId(null);
    setSelectedId(target.id);
    applyVisualKind(kind);
    openGenerateQueue([target], 0);
  };

  const closeReplaceLink = () => {
    setReplaceLinkOpen(false);
    setReplaceLinkCardId(null);
    setReplaceLink("");
  };

  const openReplaceLink = (cardId?: string) => {
    setPhotoMenuId(null);
    setReplaceLink("");
    if (!cardId) {
      setReplaceLinkKind("page");
      setReplaceLinkCardId(null);
      setReplaceLinkOpen(true);
      return;
    }
    setReplaceLinkKind("photo");
    if (cards.length === 0) {
      const card = makeVisualCard();
      replaceCards([card]);
      setSelectedId(card.id);
      setReplaceLinkCardId(card.id);
      setReplaceLinkOpen(true);
      return;
    }
    const inKind = cards.filter((item) => visualKindOf(item) === visualKind);
    const targetId =
      (cardId && cards.some((card) => card.id === cardId) ? cardId : "") ||
      inKind.find((card) => !card.imageUrl)?.id ||
      inKind[0]?.id;
    if (!targetId) {
      const card = makeVisualCard();
      replaceCards([...cards, card]);
      setSelectedId(card.id);
      setReplaceLinkCardId(card.id);
      setReplaceLinkOpen(true);
      return;
    }
    setReplaceLinkCardId(targetId);
    setReplaceLinkOpen(true);
  };

  const confirmReplaceLink = async () => {
    const url = replaceLink.trim();
    if (!/^https?:\/\//i.test(url) || busy) return;
    if (replaceLinkKind === "page") {
      setBusy(true);
      await simulateTask(() => undefined, ["queued", "in_progress"], 500);
      const mock = getMockExtractionData(format);
      const seeds =
        mock.images.length > 0 ? mock.images : ["img-a", "img-b", "img-c", "img-d"];
      const pulled = extractedPagePhotoUrls(seeds, contentId || url, format);
      const current = useWizardStore.getState().extractedImages;
      const images = [...current, ...pulled.filter((item) => !current.includes(item))];
      setField("sourceUrl", url);
      setField("sourceType", "url");
      setField("sourceUseLink", true);
      setField("extractedImages", images);
      setField("extractedTitle", mock.title);
      setField("extractedText", mock.text);
      setField("isExtracted", true);
      if (contentId) {
        updateContentUnit(contentId, {
          sourceUrl: url,
          sourceType: "url",
          extractedImages: images,
          extractedTitle: mock.title,
          extractedText: mock.text,
        });
      }
      setBusy(false);
      closeReplaceLink();
      return;
    }
    if (!replaceLinkCardId) {
      appendLibraryPhotos([url]);
      closeReplaceLink();
      return;
    }
    const base =
      cards.length > 0
        ? cards
        : getMockCards(format, project?.defaultCopyright ?? "");
    let targetId = replaceLinkCardId;
    if (!targetId || !base.some((card) => card.id === targetId)) {
      const card = makeVisualCard();
      replaceCards([...base, card]);
      setSelectedId(card.id);
      setCardImage(card.id, url, [...base, card]);
    } else {
      setCardImage(targetId, url, base);
    }
    closeReplaceLink();
  };

  const openLibraryFile = () => {
    if (disabled || busy || isMeme) return;
    setPhotoMenuId(null);
    photoFileCardId.current = null;
    photoFileToLibrary.current = true;
    photoFileAddVisual.current = false;
    if (photoFileRef.current) photoFileRef.current.multiple = true;
    photoFileRef.current?.click();
  };

  const openReplaceFile = (cardId?: string) => {
    photoFileToLibrary.current = false;
    photoFileAddVisual.current = false;
    if (photoFileRef.current) photoFileRef.current.multiple = false;
    const inKind = cards.filter((item) => visualKindOf(item) === visualKind);
    const targetId =
      (cardId && cards.some((card) => card.id === cardId) ? cardId : "") ||
      inKind.find((card) => !card.imageUrl)?.id ||
      inKind[0]?.id;
    if (!targetId) {
      addVisual();
      return;
    }
    setPhotoMenuId(null);
    photoFileCardId.current = targetId;
    photoFileRef.current?.click();
  };

  const handlePhotoFile = (list: FileList | null) => {
    const files = list ? Array.from(list) : [];
    const cardId = photoFileCardId.current;
    const toLibrary = photoFileToLibrary.current;
    const addNew = photoFileAddVisual.current;
    photoFileCardId.current = null;
    photoFileToLibrary.current = false;
    photoFileAddVisual.current = false;
    if (photoFileRef.current) {
      photoFileRef.current.value = "";
      photoFileRef.current.multiple = false;
    }
    if (files.length === 0) return;
    if (addNew) {
      const room =
        MAX_CARDS_COUNT - useWizardStore.getState().cards.length;
      files.slice(0, Math.max(0, room)).forEach((file, index) => {
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result !== "string") return;
          const latest = useWizardStore.getState().cards;
          if (latest.length >= MAX_CARDS_COUNT) return;
          const card = makeVisualCard({
            id: `card-visual-${Date.now()}-${index}`,
            imageUrl: reader.result,
            status: "ready",
          });
          replaceCards([...latest, card]);
          setSelectedId(card.id);
          setActiveIndex(0);
          applyVisualKind(visualKind);
        };
        reader.readAsDataURL(file);
      });
      return;
    }
    if (toLibrary || !cardId) {
      files.forEach((file) => {
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === "string") {
            appendLibraryPhotos([reader.result]);
          }
        };
        reader.readAsDataURL(file);
      });
      return;
    }
    const file = files[0];
    const latest = useWizardStore.getState().cards;
    const base =
      latest.length > 0
        ? latest
        : getMockCards(format, project?.defaultCopyright ?? "");
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setCardImage(cardId, reader.result, base);
      }
    };
    reader.readAsDataURL(file);
  };

  const startDrag = (index: number, event: ReactPointerEvent<HTMLButtonElement>) => {
    if (disabled || editorTab !== "layers") return;
    const bounds = event.currentTarget.parentElement?.getBoundingClientRect();
    if (!bounds) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const current = design?.layers[index];
    if (!current) return;
    drag.current = {
      index,
      offsetX: event.clientX - bounds.left - current.left * scale,
      offsetY: event.clientY - bounds.top - current.top * scale,
    };
    setActiveIndex(index);
  };

  const startLayerResize = (
    index: number,
    edge: "left" | "right",
    event: ReactPointerEvent<HTMLSpanElement>
  ) => {
    event.preventDefault();
    event.stopPropagation();
    if (disabled || editorTab !== "layers" || !design) return;
    const current = design.layers[index];
    if (!current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    layerResize.current = {
      index,
      edge,
      startX: event.clientX,
      startLeft: current.left,
      startWidth: current.width,
    };
    drag.current = null;
    setActiveIndex(index);
  };

  const moveLayerResize = (event: ReactPointerEvent<HTMLSpanElement>) => {
    const current = layerResize.current;
    if (!current || !design) return;
    const bounds = canvasHostRef.current?.getBoundingClientRect();
    if (!bounds?.width) return;
    const dx = ((event.clientX - current.startX) / bounds.width) * design.width;
    let left = current.startLeft;
    let width = current.startWidth;
    if (current.edge === "right") {
      width = Math.max(
        72,
        Math.min(design.width - current.startLeft, current.startWidth + dx)
      );
    } else {
      left = Math.min(
        current.startLeft + current.startWidth - 72,
        Math.max(0, current.startLeft + dx)
      );
      width = current.startLeft + current.startWidth - left;
    }
    commit({
      ...design,
      layers: design.layers.map((item, itemIndex) =>
        itemIndex === current.index
          ? { ...item, left: Math.round(left), width: Math.round(width) }
          : item
      ),
    });
  };

  const moveDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const corner = plaqueDrag.current;
    const draggingPlaque = corner
      ? plaques.find((item) => item.id === corner.plaqueId)
      : undefined;
    if (corner && draggingPlaque) {
      const bounds = event.currentTarget.getBoundingClientRect();
      const x = Math.min(
        100,
        Math.max(0, ((event.clientX - bounds.left) / bounds.width) * 100)
      );
      const y = Math.min(
        100,
        Math.max(0, ((event.clientY - bounds.top) / bounds.height) * 100)
      );
      const next = pointsOfPlaque(draggingPlaque).map((point) =>
        point.id === corner.pointId
          ? { ...point, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 }
          : point
      );
      patchPlaque(draggingPlaque.id, withPlaquePoints(next, corner.pointId));
      return;
    }
    const current = drag.current;
    if (current && design) {
    const bounds = event.currentTarget.getBoundingClientRect();
    const left = Math.round((event.clientX - bounds.left - current.offsetX) / scale);
    const top = Math.round((event.clientY - bounds.top - current.offsetY) / scale);
    commit({
      ...design,
      layers: design.layers.map((item, index) =>
        index === current.index ? { ...item, left, top } : item
      ),
    });
    return;
    }
    const pan = photoPan.current;
    if (!pan || !selected) return;
    const view = event.currentTarget.getBoundingClientRect();
    const dx = view.width ? ((event.clientX - pan.x) / view.width) * 100 : 0;
    const dy = view.height ? ((event.clientY - pan.y) / view.height) * 100 : 0;
    applyPhotoView(
      selected.id,
      selected.photoZoom ?? 1,
      pan.ox + dx,
      pan.oy + dy
    );
  };

  const startPhotoPan = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (
      placingPlaque &&
      editorTab === "plaque" &&
      !disabled &&
      selected &&
      activePlaque
    ) {
      if ((event.target as HTMLElement).closest("button")) return;
      event.preventDefault();
      const bounds = event.currentTarget.getBoundingClientRect();
      const x =
        Math.round(
          Math.min(
            100,
            Math.max(0, ((event.clientX - bounds.left) / bounds.width) * 100)
          ) * 10
        ) / 10;
      const y =
        Math.round(
          Math.min(
            100,
            Math.max(0, ((event.clientY - bounds.top) / bounds.height) * 100)
          ) * 10
        ) / 10;
      const points = pointsOfPlaque(activePlaque);
      const id = PLAQUE_CORNERS[points.length]?.id ?? `p-${Date.now()}`;
      const nextPoints = [...points, { id, x, y }];
      patchActivePlaque(withPlaquePoints(nextPoints, id));
      if (nextPoints.length >= 4) setPlacingPlaque(false);
      return;
    }
    if (disabled || isMeme || !selected || !photoMoveOn) return;
    if ((event.target as HTMLElement).closest("button")) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    photoPan.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      ox: selected.photoOffsetX ?? 0,
      oy: selected.photoOffsetY ?? 0,
    };
  };

  const keepFocus = (event: MouseEvent) => event.preventDefault();

  const kindFrame = formatSpec(isMeme || isSlideshow ? "stories" : visualKind);
  const previewFrame = { width: kindFrame.width, height: kindFrame.height };
  const frameAspect =
    previewFrame.width && previewFrame.height
      ? previewFrame.width / previewFrame.height
      : 1;
  const isVerticalPreview = frameAspect < 0.85;
  const isLandscapePreview = frameAspect > 1.15;
  const canUndoCard = Boolean(
    historyTick >= 0 && selected && (cardHistoryPast.current[selected.id]?.length ?? 0)
  );
  const canRedoCard = Boolean(
    historyTick >= 0 && selected && (cardHistoryFuture.current[selected.id]?.length ?? 0)
  );
  const presetsPanel = (
    <StylePresetsPanel
      title="Стили текста"
      disabled={disabled}
      canApply={Boolean(selected && hasPhoto)}
      canSave={Boolean(hasPhoto && layer)}
      revealKey={presetReveal.text}
      presets={presets}
      activePreset={activePreset}
      onApply={requestPreset}
      onChangeColor={changePresetColor}
      onDelete={setPresetToDelete}
      onSave={() => openSavePreset("text")}
    />
  );
  const plaquePresetsPanel = (
    <PlaquePresetsPanel
      disabled={disabled}
      canApply={Boolean(selected && hasPhoto)}
      canSave={Boolean(hasPhoto && activePlaque)}
      revealKey={presetReveal.plaque}
      presets={plaquePresets}
      activePreset={activePlaquePreset}
      onApply={requestPlaquePreset}
      onChangeColor={changePlaquePresetColor}
      onDelete={(preset) => setPresetToDelete({ ...preset, kind: "plaque" })}
      onSave={() => openSavePreset("plaque")}
    />
  );
  const overlayPresetsPanel = (
    <OverlayPresetsPanel
      disabled={disabled}
      canApply={Boolean(selected && hasPhoto)}
      canSave={Boolean(hasPhoto && overlay)}
      revealKey={presetReveal.overlay}
      presets={overlayPresets}
      activePreset={activeOverlayPreset}
      onApply={requestOverlayPreset}
      onChangeColor={changeOverlayPresetColor}
      onDelete={(preset) => setPresetToDelete({ ...preset, kind: "overlay" })}
      onSave={() => openSavePreset("overlay")}
    />
  );
  const generateSpec = formatSpec(visualKind);

  return (
    <section className={`${wizardStyles.section} ${styles.workspace}`} aria-label="Оформление">
      <h2 className={styles.heading}>Оформление текста</h2>
      <p className={styles.subtitle}>
        {isMeme
          ? "Текст ставится на ролик. Перетащите подпись по кадру; выделенный слой правится справа."
          : "Текст на фото ставится здесь, а не нейросетью. Перетащите подпись по кадру; выделенный слой правится справа."}
      </p>

      {!isMeme && (
        <div className={styles.generateBar}>
          <Button type="button" onClick={handleGeneratePhotos} disabled={disabled || busy}>
            <Sparkle size={16} weight="fill" aria-hidden />
            {busy ? "Генерируем…" : "Сгенерировать фотографии"}
          </Button>
          <Button
            type="button"
            variant="secondary"
            className={styles.generateChip}
            onClick={() => openReplaceLink()}
            disabled={disabled || busy}
          >
            <LinkSimple size={16} weight="bold" aria-hidden />
            Добавить ссылку
          </Button>
          <Button
            type="button"
            variant="secondary"
            className={styles.generateChip}
            onClick={() => openLibraryFile()}
            disabled={disabled || busy}
          >
            <UploadSimple size={16} weight="bold" aria-hidden />
            Загрузить с компьютера
          </Button>
        </div>
      )}

      {!isMeme && pagePhotos.length > 0 && (
        <div className={styles.sourcePhotos}>
          <p className={styles.sourcePhotosLabel}>Фотографии</p>
          <ul className={styles.sourcePhotoList} aria-label="Фотографии">
            {pagePhotos.map((imageUrl, index) => (
              <li
                key={`${imageUrl}-${index}`}
                className={styles.sourcePhotoItem}
                draggable={!disabled}
                onDragStart={(event) => {
                  event.dataTransfer.setData(LIBRARY_PHOTO_TYPE, imageUrl);
                  event.dataTransfer.setData("text/plain", imageUrl);
                  event.dataTransfer.setData("text/uri-list", imageUrl);
                  event.dataTransfer.effectAllowed = "copy";
                }}
              >
                <div className={styles.sourcePhoto} aria-label={`Фото ${index + 1} со страницы`}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={imageUrl} alt="" draggable={false} />
                </div>
                <button
                  type="button"
                  className={`${styles.sourcePhotoMore} ${styles.sourcePhotoDelete}`}
                  aria-label={`Удалить фото ${index + 1}`}
                  disabled={disabled}
                  onClick={(event) => {
                    event.stopPropagation();
                    setPhotoMenuId(null);
                    setPagePhotoToDelete(index);
                  }}
                >
                  <Trash size={14} weight="bold" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className={styles.layout}>
        <div
          className={`${styles.previewColumn} ${
            isVerticalPreview
              ? styles.previewVertical
              : isLandscapePreview
                ? styles.previewLandscape
                : styles.previewSquare
          } ${
            isMeme
              ? selected && design
                ? ""
                : styles.previewEmpty
              : canvasSelected?.imageUrl && design
                ? ""
                : styles.previewEmpty
          }`}
          style={
            {
              "--frame-aspect": String(frameAspect),
            } as CSSProperties
          }
        >
          <div className={styles.stage}>
            <div className={styles.canvasStack}>
            {(isMeme
              ? Boolean(selected && design)
              : Boolean(canvasSelected?.imageUrl && design)) ? (
              <div className={styles.canvasWell}>
              <div className={styles.canvasFrame}>
              <div
                ref={canvasHostRef}
                className={`${styles.canvasHost} ${
                  placingPlaque && editorTab === "plaque"
                    ? styles.canvasPlacePlaque
                    : !isMeme && photoMoveOn
                    ? styles.canvasPannable
                    : ""
                }`}
                onPointerDown={startPhotoPan}
                onPointerMove={moveDrag}
                onPointerUp={() => {
                  drag.current = null;
                  plaqueDrag.current = null;
                  photoPan.current = null;
                }}
              >
                {isMeme ? (
                  sourceUrl ? (
                    <video
                      className={styles.photoImg}
                      src={sourceUrl}
                      muted
                      playsInline
                      loop
                      autoPlay
                    />
                  ) : (
                    <div className={styles.videoFallback} aria-hidden>
                      ▶
                    </div>
                  )
                ) : (
                <>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  className={styles.photoFill}
                  src={selected?.imageUrl}
                  alt=""
                  aria-hidden
                />
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  className={styles.photoImg}
                  src={selected?.imageUrl}
                  alt=""
                  style={{
                    transform: `translate(${selected?.photoOffsetX ?? 0}%, ${
                      selected?.photoOffsetY ?? 0
                    }%) scale(${selected?.photoZoom ?? 1})`,
                  }}
                  onLoad={(event) => {
                    if ("width" in frameFormat) return;
                    const image = event.currentTarget;
                    const width = image.naturalWidth;
                    const height = image.naturalHeight;
                    setStageSize((current) =>
                      current.width === width && current.height === height
                        ? current
                        : { width, height }
                    );
                  }}
                />
                </>
                )}
                {overlay?.enabled && (
                  <span
                    className={styles.gradient}
                    style={photoGradientStyle(overlay)}
                  />
                )}
                {plaques.map((plaque) => {
                      const clipPath = plaquePolygonClip(plaque);
                      if (!clipPath) return null;
                      const trimHole =
                        plaque.trimMode === "erase"
                          ? Math.max(8, plaque.eraserSize / 2)
                          : 0;
                      const isActive = plaque.id === activePlaque?.id;
                      return (
                        <span
                          key={plaque.id}
                          className={`${styles.plaqueShape} ${
                            editorTab === "plaque" ? styles.plaqueShapeLive : ""
                          } ${isActive ? styles.plaqueShapeOn : ""}`}
                          style={{
                            clipPath,
                            zIndex: isActive ? 4 : 3,
                            background: plaque.imageUrl ? undefined : plaque.color,
                            opacity: plaque.opacity / 100,
                            filter: `blur(${plaque.blur}px) brightness(${plaque.brightness / 100}) hue-rotate(${plaque.tint}deg)`,
                            boxShadow:
                              plaque.trimMode === "erase"
                                ? `inset 0 0 ${trimHole}px rgba(255,255,255,${plaque.lighting / 200})`
                                : undefined,
                          }}
                          onPointerDown={(event) => {
                            if (disabled || editorTab !== "plaque") return;
                            event.stopPropagation();
                            setSelectedPlaqueId(plaque.id);
                          }}
                        >
                          {plaque.imageUrl ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              className={styles.plaqueImg}
                              src={plaque.imageUrl}
                              alt=""
                            />
                          ) : null}
                        </span>
                      );
                    })}
                {activePlaque &&
                  editorTab === "plaque" &&
                  pointsOfPlaque(activePlaque).map((point, index) => {
                    const selected = selectedPlaquePointId(activePlaque) === point.id;
                    return (
                      <button
                        key={point.id}
                        type="button"
                        className={`${styles.plaqueHandle} ${
                          selected ? styles.plaqueHandleOn : ""
                        }`}
                        style={{ left: `${point.x}%`, top: `${point.y}%` }}
                        aria-label={plaquePointLabel(point, index)}
                        disabled={disabled}
                        onPointerDown={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          event.currentTarget.setPointerCapture(event.pointerId);
                          plaqueDrag.current = {
                            plaqueId: activePlaque.id,
                            pointId: point.id,
                          };
                          patchActivePlaque(
                            withPlaquePoints(pointsOfPlaque(activePlaque), point.id)
                          );
                        }}
                        onPointerMove={(event) => {
                          if (
                            plaqueDrag.current?.plaqueId !== activePlaque.id ||
                            plaqueDrag.current?.pointId !== point.id
                          ) {
                            return;
                          }
                          const bounds = canvasHostRef.current?.getBoundingClientRect();
                          if (!bounds) return;
                          const x = Math.min(
                            100,
                            Math.max(
                              0,
                              ((event.clientX - bounds.left) / bounds.width) * 100
                            )
                          );
                          const y = Math.min(
                            100,
                            Math.max(
                              0,
                              ((event.clientY - bounds.top) / bounds.height) * 100
                            )
                          );
                          const next = pointsOfPlaque(activePlaque).map((item) =>
                            item.id === point.id
                              ? {
                                  ...item,
                                  x: Math.round(x * 10) / 10,
                                  y: Math.round(y * 10) / 10,
                                }
                              : item
                          );
                          patchActivePlaque(withPlaquePoints(next, point.id));
                        }}
                        onPointerUp={() => {
                          plaqueDrag.current = null;
                        }}
                      />
                    );
                  })}
                {design && design.layers.map((item, index) => {
                  if (item.hidden && index !== activeIndex) return null;
                  const shadow = resolveTextShadow(item.shadow);
                  const displayScale = displayWidth / design.width || scale;
                  const noiseId = `text-shadow-noise-${index}`;
                  const canMoveText = editorTab === "layers";
                  return (
                    <button
                      key={`${item.left}-${item.top}-${index}`}
                      type="button"
                      className={`${styles.layer} ${
                        canMoveText && index === activeIndex ? styles.layerActive : ""
                      } ${canMoveText ? "" : styles.layerStatic}`}
                      style={{
                        left: `${(item.left / design.width) * 100}%`,
                        top: `${(item.top / design.height) * 100}%`,
                        width: `${(item.width / design.width) * 100}%`,
                        color: item.color,
                        fontFamily: fontFamily(item.font),
                        fontSize: `${Math.max(12, item.fontSize * (displayWidth / design.width || scale))}px`,
                        fontWeight: item.bold ? 700 : 400,
                        fontStyle: item.italic ? "italic" : "normal",
                        textDecoration: item.underline ? "underline" : "none",
                        textAlign: item.align,
                        opacity: item.hidden ? Math.min(item.opacity, 0.35) : item.opacity,
                        letterSpacing: `${item.charSpacing / 1000}em`,
                        lineHeight: item.lineHeight,
                        WebkitTextStroke:
                          item.strokeWidth > 0
                            ? `${item.strokeWidth / 12}px ${item.strokeColor}`
                            : undefined,
                        background: item.background ?? "transparent",
                      }}
                      disabled={disabled}
                      tabIndex={canMoveText ? 0 : -1}
                      onPointerDown={(event) => {
                        if (!canMoveText) return;
                        startDrag(index, event);
                      }}
                      onClick={() => {
                        if (!canMoveText) return;
                        setActiveIndex(index);
                      }}
                    >
                      {canMoveText && index === activeIndex ? (
                        <>
                          <span
                            className={`${styles.layerHandle} ${styles.layerHandleW}`}
                            onPointerDown={(event) =>
                              startLayerResize(index, "left", event)
                            }
                            onPointerMove={moveLayerResize}
                            onPointerUp={() => {
                              layerResize.current = null;
                            }}
                          />
                          <span
                            className={`${styles.layerHandle} ${styles.layerHandleE}`}
                            onPointerDown={(event) =>
                              startLayerResize(index, "right", event)
                            }
                            onPointerMove={moveLayerResize}
                            onPointerUp={() => {
                              layerResize.current = null;
                            }}
                          />
                        </>
                      ) : null}
                      {shadow.enabled && (
                        <>
                          {shadow.noise > 0 && (
                            <svg width="0" height="0" aria-hidden className={styles.noiseSvg}>
                              <filter
                                id={noiseId}
                                x="-50%"
                                y="-50%"
                                width="200%"
                                height="200%"
                              >
                                <feTurbulence
                                  type="fractalNoise"
                                  baseFrequency="0.85"
                                  numOctaves="2"
                                  result="noise"
                                />
                                <feDisplacementMap
                                  in="SourceGraphic"
                                  in2="noise"
                                  scale={shadow.noise * 0.12}
                                  xChannelSelector="R"
                                  yChannelSelector="G"
                                />
                              </filter>
                            </svg>
                          )}
                          <span
                            className={styles.layerShadow}
                            aria-hidden
                            style={textShadowLayerStyle(
                              shadow,
                              design.globalLightAngle ?? 90,
                              displayScale,
                              shadow.noise > 0 ? noiseId : undefined
                            )}
                          >
                            {item.text}
                          </span>
                        </>
                      )}
                      <span className={styles.layerFill} data-text-layer-fill="">
                        {item.text}
                      </span>
                    </button>
                  );
                })}
                {showSafeFields ? (
                  <span className={styles.fieldGuides} aria-hidden>
                    <span className={styles.fieldGuideFrame} />
                  </span>
                ) : null}
              </div>
              {showSafeFields && safeZoneNotice && !safeZoneNoticeHidden ? (
                <div className={styles.safeZoneNotice} role="status">
                  <p className={styles.safeZoneNoticeText}>
                    Текст вышел за рамку — публикация его обрежет.
                  </p>
                  <button
                    type="button"
                    className={styles.safeZoneNoticeClose}
                    aria-label="Скрыть"
                    onClick={() => setSafeZoneNoticeHidden(true)}
                  >
                    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden>
                      <path
                        d="M3.2 3.2l9.6 9.6M12.8 3.2l-9.6 9.6"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.7"
                        strokeLinecap="round"
                      />
                    </svg>
                  </button>
                </div>
              ) : null}
              </div>
              </div>
            ) : (
              <div className={styles.canvasWell}>
              <div
                ref={canvasHostRef}
                className={`${styles.canvasHost} ${styles.emptyStage}`}
              >
                {isMeme
                  ? "Нет ролика для оформления"
                  : "Нет фото — добавьте ссылку, файл или перегенерируйте кадр"}
              </div>
              </div>
            )}
          <div className={styles.canvasBar}>
            <div className={styles.canvasBarGroup} role="group" aria-label="История правок">
              <button
                type="button"
                className={styles.canvasBarIcon}
                disabled={disabled || !canUndoCard}
                title="Отменить последнее изменение"
                aria-label="Отменить последнее изменение"
                onClick={undoCardHistory}
              >
                <ArrowCounterClockwise size={16} weight="bold" aria-hidden />
              </button>
              <button
                type="button"
                className={styles.canvasBarIcon}
                disabled={disabled || !canRedoCard}
                title="Вернуть отменённое изменение"
                aria-label="Вернуть отменённое изменение"
                onClick={redoCardHistory}
              >
                <ArrowClockwise size={16} weight="bold" aria-hidden />
              </button>
            </div>
            <button
              type="button"
              className={`${styles.canvasBarSolo} ${
                photoMoveOn ? styles.canvasBarIconOn : ""
              }`}
              disabled={disabled || isMeme || !hasPhoto}
              title="Двигать фото"
              aria-label="Двигать фото"
              aria-pressed={photoMoveOn}
              onClick={() => setPhotoMoveOn((on) => !on)}
            >
              <Hand size={16} weight="bold" aria-hidden />
            </button>
            <div className={styles.canvasBarEnd}>
              <button
                type="button"
                className={`${styles.canvasBarSolo} ${
                  showSafeFields ? styles.canvasBarIconOn : ""
                }`}
                disabled={disabled || (!hasPhoto && !isMeme)}
                title="Рабочая область"
                aria-label="Рабочая область"
                aria-pressed={showSafeFields}
                onClick={() => setShowSafeFields((on) => !on)}
              >
                <BoundingBox size={16} weight="bold" aria-hidden />
              </button>
              <div className={styles.canvasBarGroup} role="group" aria-label="Масштаб фото">
                <button
                  type="button"
                  className={styles.canvasBarIcon}
                  disabled={
                    disabled ||
                    isMeme ||
                    !hasPhoto ||
                    (selected?.photoZoom ?? 1) <= PHOTO_ZOOM_MIN
                  }
                  title="Уменьшить фото"
                  aria-label="Уменьшить фото"
                  onClick={() => bumpPhotoZoom(-1)}
                >
                  <Minus size={14} weight="bold" aria-hidden />
                </button>
                <span className={styles.canvasBarValue} title="Масштаб фото">
                  {Math.round((selected?.photoZoom ?? 1) * 100)}%
                </span>
                <button
                  type="button"
                  className={styles.canvasBarIcon}
                  disabled={
                    disabled ||
                    isMeme ||
                    !hasPhoto ||
                    (selected?.photoZoom ?? 1) >= PHOTO_ZOOM_MAX
                  }
                  title="Увеличить фото"
                  aria-label="Увеличить фото"
                  onClick={() => bumpPhotoZoom(1)}
                >
                  <Plus size={14} weight="bold" aria-hidden />
                </button>
              </div>
            </div>
          </div>
            </div>
          </div>
        </div>

          <aside className={styles.editorColumn} aria-label="Параметры оформления">
          <EditorTabList>
            {visibleTabs.map((tab) => (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={editorTab === tab.key}
                className={`${styles.editorTab} ${
                  editorTab === tab.key ? styles.editorTabOn : ""
                }`}
                onClick={() => setEditorTab(tab.key)}
              >
                {tab.label}
              </button>
            ))}
          </EditorTabList>

          <div className={styles.editorScroll}>
          {isMeme && editorTab === "format" && (
            <EditorPane title="Формат">
              {contentId ? (
                <MemeDesignerStage contentId={contentId} canEdit={!disabled} />
              ) : (
                <p className={styles.hint}>Нет ролика — откройте задачу из очереди.</p>
              )}
            </EditorPane>
          )}
          {!isMeme && editorTab === "format" && (
          <EditorPane title="Формат">
          <div className={styles.visualKinds} role="tablist" aria-label="Тип визуала">
            {VISUAL_KINDS.map((kind) => {
              const count = cards.filter(
                (card) => visualKindOf(card) === kind.id
              ).length;
              return (
                <button
                  key={kind.id}
                  type="button"
                  role="tab"
                  aria-selected={visualKind === kind.id}
                  className={`${styles.visualKind} ${
                    visualKind === kind.id ? styles.visualKindOn : ""
                  }`}
                  disabled={disabled}
                  aria-label={`${kind.label}, ${kind.width} × ${kind.height}`}
                  onClick={() => requestFormatKind(kind.id)}
                >
                  {kind.label}
                  <span className={styles.visualKindCount}>{count}</span>
                </button>
              );
            })}
          </div>
          <ul
            className={styles.visualGrid}
            aria-label="Визуалы"
            style={
              {
                "--visual-kind-aspect": String(frameAspect),
              } as CSSProperties
            }
          >
            {cards
              .filter((card) => visualKindOf(card) === visualKind)
              .map((card, index) => (
                <li
                  key={card.id}
                  className={`${styles.visualItem} ${
                    photoDropId === card.id ? styles.visualItemDrop : ""
                  }`}
                  data-photo-menu={card.id}
                  onDragOver={(event) => {
                    if (!allowLibraryPhotoDrop(event)) return;
                    setPhotoDropId(card.id);
                  }}
                  onDragLeave={(event) => {
                    if (event.currentTarget.contains(event.relatedTarget as Node)) {
                      return;
                    }
                    setPhotoDropId((current) =>
                      current === card.id ? null : current
                    );
                  }}
                  onDrop={(event) => dropLibraryPhotoOnVisual(card.id, event)}
                >
                  <button
                    type="button"
                    className={`${styles.visualTile} ${
                      card.id === selected?.id ? styles.visualTileOn : ""
                    }`}
                    aria-pressed={card.id === selected?.id}
                    disabled={disabled}
                    onClick={() => {
                      setSelectedId(card.id);
                      setActiveIndex(0);
                      applyVisualKind(visualKindOf(card));
                    }}
                  >
                    <span className={styles.visualThumb}>
                      <span
                        className={styles.visualThumbFrame}
                        style={
                          card.imageUrl
                            ? { backgroundImage: `url(${card.imageUrl})` }
                            : undefined
                        }
                      />
                    </span>
                    <span className={styles.visualMeta}>
                      <span className={styles.visualName}>
                        {String(index + 1).padStart(2, "0")} · Визуал
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    className={styles.photoMore}
                    data-photo-more=""
                    aria-label={`Действия с фото ${index + 1}`}
                    aria-haspopup="menu"
                    aria-expanded={photoMenuId === card.id}
                    disabled={disabled || photoBusyId === card.id}
                    onClick={(event) => {
                      event.stopPropagation();
                      setSelectedId(card.id);
                      setActiveIndex(0);
                      applyVisualKind(visualKindOf(card));
                      setPhotoMenuId((current) =>
                        current === card.id ? null : card.id
                      );
                    }}
                  >
                    <DotsThree size={18} weight="bold" />
                  </button>
                </li>
              ))}
            <li
              className={`${styles.visualItem} ${
                photoDropId === "new" ? styles.visualItemDrop : ""
              }`}
              onDragOver={(event) => {
                if (cards.length >= MAX_CARDS_COUNT) return;
                if (!allowLibraryPhotoDrop(event)) return;
                setPhotoDropId("new");
              }}
              onDragLeave={(event) => {
                if (event.currentTarget.contains(event.relatedTarget as Node)) {
                  return;
                }
                setPhotoDropId((current) => (current === "new" ? null : current));
              }}
              onDrop={dropLibraryPhotoAsNewVisual}
            >
              <button
                type="button"
                className={styles.visualAdd}
                disabled={disabled || cards.length >= MAX_CARDS_COUNT}
                onClick={addVisual}
              >
                <span className={`${styles.visualThumb} ${styles.visualAddThumb}`} aria-hidden />
                <span className={`${styles.visualMeta} ${styles.visualAddMeta}`} aria-hidden>
                  <span className={styles.visualName}>Добавить визуал</span>
                </span>
                <span className={styles.visualAddContent}>
                  <Plus size={36} weight="regular" aria-hidden />
                  <span className={styles.visualAddLabel}>Добавить визуал</span>
                </span>
              </button>
            </li>
          </ul>
          {photoMenuId
            ? createPortal(
                <div
                  ref={photoMenuRef}
                  className={styles.photoMenu}
                  role="menu"
                  style={
                    photoMenuPos
                      ? { top: photoMenuPos.top, left: photoMenuPos.left }
                      : { visibility: "hidden" }
                  }
                >
                  <button
                    type="button"
                    className={styles.photoMenuItem}
                    role="menuitem"
                    onClick={() => openReplaceLink(photoMenuId)}
                  >
                    {photoMenuCard?.imageUrl
                      ? "Заменить по ссылке"
                      : "Добавить ссылку"}
                  </button>
                  <button
                    type="button"
                    className={styles.photoMenuItem}
                    role="menuitem"
                    onClick={() => regenerateCardPhoto(photoMenuId)}
                  >
                    Перегенерировать
                  </button>
                  <button
                    type="button"
                    className={styles.photoMenuItem}
                    role="menuitem"
                    onClick={() => openReplaceFile(photoMenuId)}
                  >
                    Загрузить с компьютера
                  </button>
                  {otherVisualKinds(
                    photoMenuCard ? visualKindOf(photoMenuCard) : visualKind
                  ).map((kind) => {
                    const canCopy =
                      Boolean(photoMenuCard?.imageUrl) &&
                      cards.length < MAX_CARDS_COUNT;
                    return (
                      <button
                        key={kind.id}
                        type="button"
                        className={styles.photoMenuItem}
                        role="menuitem"
                        disabled={!canCopy}
                        onClick={() => copyVisualToKind(photoMenuId, kind.id)}
                      >
                        {copyKindLabel(kind.id)}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    className={`${styles.photoMenuItem} ${styles.photoMenuItemDanger}`}
                    role="menuitem"
                    onClick={() => {
                      setPhotoMenuId(null);
                      setVisualToDelete(photoMenuId);
                    }}
                  >
                    Удалить
                  </button>
                </div>,
                document.body
              )
            : null}
          {selected && originals[selected.id] ? (
            <button
              type="button"
              className={styles.formatButton}
              disabled={disabled}
              onClick={() => {
                patchCards({ [selected.id]: { imageUrl: originals[selected.id] } });
                setOriginals((map) => {
                  const next = { ...map };
                  delete next[selected.id];
                  return next;
                });
              }}
            >
              Вернуть фото
            </button>
          ) : null}
          </EditorPane>
          )}

          {editorTab === "layers" && (
          <EditorPane
            title="Текст"
            extra={
              hasPhoto ? (
              <Button
                type="button"
                variant="ghost"
                size="small"
                className={styles.editorHeadAction}
                disabled={disabled || !design}
                onClick={addLayer}
              >
                Добавить текст
              </Button>
              ) : undefined
            }
          >
          {hasPhoto ? (
          <>
          <div className={styles.field}>
            {design?.layers.length ? (
              <ul className={styles.layerList} aria-label="Текстовые слои">
                {design.layers.map((item, index) => (
                  <li
                    key={`${index}-${item.left}-${item.top}`}
                    className={`${styles.layerRow} ${
                      index === activeIndex ? styles.layerRowActive : ""
                    } ${item.hidden ? styles.layerRowHidden : ""}`}
                  >
                    <button
                      type="button"
                      className={styles.layerPick}
                      aria-pressed={index === activeIndex}
                      disabled={disabled}
                      onClick={() => setActiveIndex(index)}
                    >
                      <span className={styles.layerPickIndex}>#{index + 1}</span>
                      <span className={styles.layerPickText}>
                        {item.text.trim() || "Пустой слой"}
                      </span>
                    </button>
                    <button
                      type="button"
                      className={`${styles.iconBtn} ${item.hidden ? styles.iconBtnOn : ""}`}
                      aria-pressed={Boolean(item.hidden)}
                      aria-label={item.hidden ? "Показать слой" : "Скрыть слой"}
                      disabled={disabled}
                      onClick={() => toggleLayerHidden(index)}
                    >
                      <EyeIcon crossed={item.hidden} />
                    </button>
                    <button
                      type="button"
                      className={`${styles.iconBtn} ${styles.iconBtnDanger}`}
                      aria-label={`Удалить слой ${index + 1}`}
                      disabled={disabled}
                      onClick={() => removeLayerAt(index)}
                    >
                      <TrashIcon />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className={styles.hint}>На кадре пока нет текста — добавьте слой</p>
            )}
          </div>

          {layer ? (
            <div className={styles.layerEditor}>
              <div className={styles.layerCol}>
                <Field label="Текст">
                  <textarea
                    className={styles.number}
                    rows={3}
                    value={layer.text}
                    disabled={disabled}
                    onChange={(event) => changeLayer({ text: event.target.value })}
                  />
                </Field>

                <div className={styles.fontRow}>
                  <Select
                    label="Шрифт"
                    value={layer.font}
                    options={FONT_OPTIONS}
                    disabled={disabled}
                    onChange={(event) => changeLayer({ font: event.target.value })}
                  />
                  <Field label="Размер">
                    <NumberDraftInput
                      className={styles.number}
                      min={8}
                      max={600}
                      value={layer.fontSize}
                      disabled={disabled}
                      ariaLabel="Размер"
                      onCommit={(fontSize) => changeLayer({ fontSize })}
                    />
                  </Field>
                </div>

                <div className={styles.field}>
                  <span className={styles.label}>Цвет</span>
                  <ColorLine
                    color={layer.color}
                    opacity={layer.opacity}
                    disabled={disabled}
                    onColor={(color) => changeLayer({ color })}
                    onOpacity={(opacity) => changeLayer({ opacity })}
                  />
                </div>

                <div className={styles.styleRow}>
                  <div className={styles.field}>
                    <span className={styles.label}>Начертание</span>
                    <div className={styles.row} role="group" aria-label="Начертание">
                      {(["bold", "italic", "underline"] as Toggle[]).map((key) => (
                        <button
                          key={key}
                          type="button"
                          aria-pressed={layer[key]}
                          className={`${styles.toggle} ${styles[key]} ${
                            layer[key] ? styles.toggleOn : ""
                          }`}
                          disabled={disabled}
                          onMouseDown={keepFocus}
                          onClick={() => changeLayer({ [key]: !layer[key] })}
                        >
                          {key === "bold" ? "Ж" : key === "italic" ? "К" : "Ч"}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className={styles.field}>
                    <span className={styles.label}>Выравнивание</span>
                    <div className={styles.row} role="group" aria-label="Выравнивание">
                      {ALIGN_OPTIONS.map((option) => (
                        <button
                          key={option.value}
                          type="button"
                          aria-label={option.label}
                          aria-pressed={layer.align === option.value}
                          className={`${styles.toggle} ${styles.iconToggle} ${
                            layer.align === option.value ? styles.toggleOn : ""
                          }`}
                          disabled={disabled}
                          onClick={() => changeLayer({ align: option.value })}
                        >
                          <option.Icon size={16} weight="bold" />
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              <div className={styles.layerCol}>
                <div className={styles.rangeGrid}>
                  <Range
                    label="Межбуквенный интервал"
                    min={-100}
                    max={800}
                    step={10}
                    slider={false}
                    value={layer.charSpacing}
                    onChange={(charSpacing) => changeLayer({ charSpacing })}
                  />
                  <Range
                    label="Межстрочный интервал"
                    min={0.7}
                    max={2.5}
                    step={0.05}
                    slider={false}
                    value={layer.lineHeight}
                    onChange={(lineHeight) => changeLayer({ lineHeight })}
                  />
                </div>
                <Range
                  className={styles.strokeField}
                  label="Ширина рамки"
                  min={72}
                  max={design?.width ?? 1080}
                  step={1}
                  slider={false}
                  value={layer.width}
                  onChange={(width) =>
                    changeLayer({
                      width,
                      left: Math.min(
                        layer.left,
                        Math.max(0, (design?.width ?? 1080) - width)
                      ),
                    })
                  }
                />
                <Range
                  className={styles.strokeField}
                  label="Обводка"
                  min={0}
                  max={30}
                  step={1}
                  slider={false}
                  value={layer.strokeWidth}
                  onChange={(strokeWidth) => changeLayer({ strokeWidth })}
                >
                  <input
                    className={styles.color}
                    type="color"
                    aria-label="Цвет обводки"
                    value={layer.strokeColor}
                    disabled={disabled}
                    onChange={(event) =>
                      changeLayer({ strokeColor: event.target.value })
                    }
                  />
                </Range>
              </div>
            </div>
          ) : (
            <p className={styles.hint}>Выберите текст на кадре или добавьте новый</p>
          )}

          <div className={styles.presetFold}>
            <div className={styles.presetFoldHead}>
            <button
              type="button"
              className={styles.presetFoldToggle}
              aria-expanded={shadowFoldOpen}
              onClick={() => setShadowFoldOpen((open) => !open)}
            >
              <span>Тень текста</span>
              <CaretDown
                size={16}
                weight="bold"
                aria-hidden
                className={`${styles.presetFoldCaret} ${
                  shadowFoldOpen ? "" : styles.presetFoldCaretClosed
                }`}
              />
            </button>
            <button
              type="button"
              className={`${styles.iconBtn} ${styles.shadowFoldEye} ${
                layerShadow?.enabled ? styles.iconBtnOn : ""
              }`}
              aria-label={
                layerShadow?.enabled ? "Выключить тень" : "Включить тень"
              }
              aria-pressed={Boolean(layerShadow?.enabled)}
              disabled={disabled || !layer}
              onClick={() => {
                if (!layer) return;
                changeShadow({ enabled: !layerShadow?.enabled });
                if (!layerShadow?.enabled) setShadowFoldOpen(true);
              }}
            >
              {layerShadow?.enabled ? (
                <Eye size={20} weight="regular" aria-hidden />
              ) : (
                <EyeSlash size={20} weight="regular" aria-hidden />
              )}
            </button>
            </div>
          {shadowFoldOpen && layer && layerShadow?.enabled ? (
            <div className={styles.shadowPanel} aria-label="Параметры тени">
              <Select
                label="Режим наложения"
                options={SHADOW_BLEND_OPTIONS}
                value={layerShadow.blendMode}
                disabled={disabled}
                onChange={(event) =>
                  changeShadow({
                    blendMode: event.target.value as TextShadowBlend,
                  })
                }
              />
              <div className={styles.rangeGrid}>
                <Range
                  className={styles.strokeField}
                  label="Непрозрачность"
                  min={0}
                  max={1}
                  step={0.01}
                  scale={100}
                  slider={false}
                  value={layerShadow.opacity}
                  onChange={(opacity) => changeShadow({ opacity })}
                >
                  <input
                    className={styles.color}
                    type="color"
                    aria-label="Цвет тени"
                    value={layerShadow.color}
                    disabled={disabled}
                    onChange={(event) =>
                      changeShadow({ color: event.target.value })
                    }
                  />
                </Range>
                <Range
                  label="Угол"
                  min={0}
                  max={360}
                  step={1}
                  slider={false}
                  value={
                    layerShadow.globalLight
                      ? (design?.globalLightAngle ?? layerShadow.angle)
                      : layerShadow.angle
                  }
                  onChange={(angle) => changeShadow({ angle })}
                />
                <Range
                  label="Смещение"
                  min={0}
                  max={40}
                  step={1}
                  slider={false}
                  value={layerShadow.distance}
                  onChange={(distance) => changeShadow({ distance })}
                />
                <Range
                  label="Размах"
                  min={0}
                  max={100}
                  step={1}
                  slider={false}
                  value={layerShadow.spread}
                  onChange={(spread) => changeShadow({ spread })}
                />
                <Range
                  label="Размер"
                  min={0}
                  max={40}
                  step={1}
                  slider={false}
                  value={layerShadow.size}
                  onChange={(size) => changeShadow({ size })}
                />
                <Range
                  label="Шум"
                  min={0}
                  max={100}
                  step={1}
                  slider={false}
                  value={layerShadow.noise}
                  onChange={(noise) => changeShadow({ noise })}
                />
              </div>
              <Select
                label="Контур"
                options={SHADOW_CONTOUR_OPTIONS}
                value={layerShadow.contour}
                disabled={disabled}
                onChange={(event) =>
                  changeShadow({
                    contour: event.target.value as TextShadowContour,
                  })
                }
              />
            </div>
          ) : shadowFoldOpen && !layer ? (
            <p className={styles.hint}>Сначала выберите текстовый слой</p>
          ) : null}
          </div>
          </>
          ) : (
            <p className={styles.hint}>
              Сначала добавьте фото во вкладке Формат.
            </p>
          )}
          {presetsPanel}
          </EditorPane>
          )}

          {editorTab === "plaque" && (
          <EditorPane
            title="Плашка"
            extra={
              hasPhoto ? (
              <div className={styles.plaqueHeadActions}>
                <Button
                  type="button"
                  variant="ghost"
                  size="small"
                  className={styles.plaqueHeadAction}
                  disabled={disabled || !selected}
                  onClick={() => openPlaqueFile()}
                >
                  <UploadSimple size={16} weight="bold" aria-hidden />
                  Загрузить плашку
                </Button>
              </div>
              ) : null
            }
          >
            {hasPhoto ? (
              <>
            <div className={styles.plaquePick}>
                <Select
                  label="Плашка"
                  value={selectedAsset?.id ?? ""}
                  disabled={disabled || !selected || plaqueAssets.length === 0}
                  options={
                    plaqueSelectOptions.length > 0
                      ? plaqueSelectOptions
                      : [{ value: "", label: "Выберите плашку" }]
                  }
                  onChange={(event) => setSelectedAssetId(event.target.value)}
                />
                {selectedAsset?.imageUrl ? (
                  <div className={styles.plaqueMini}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      className={styles.plaqueMiniImg}
                      src={selectedAsset.imageUrl}
                      alt=""
                      onLoad={(event) => {
                        const image = event.currentTarget;
                        if (
                          selectedAsset.width === image.naturalWidth &&
                          selectedAsset.height === image.naturalHeight
                        ) {
                          return;
                        }
                        setPlaqueAssets((current) =>
                          current.map((item) =>
                            item.id === selectedAsset.id
                              ? {
                                  ...item,
                                  width: image.naturalWidth,
                                  height: image.naturalHeight,
                                }
                              : item
                          )
                        );
                      }}
                    />
                    {selectedAsset.width && selectedAsset.height ? (
                      <p className={styles.plaqueMiniSize}>
                        {selectedAsset.width} × {selectedAsset.height} px
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>
            <div className={styles.plaqueAddRow}>
            <Button
              type="button"
              variant="secondary"
              size="small"
              className={styles.plaqueAddBtn}
              disabled={disabled || !selected || !selectedAsset?.imageUrl}
              onClick={startCustomPlaque}
            >
              Добавить плашку
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="small"
              className={`${styles.plaqueHeadAction} ${styles.plaqueGenerateBtn}`}
              disabled={disabled || !selected || busy}
              onClick={openPlaqueGenerate}
            >
              {busy ? "Генерируем…" : "Сгенерировать"}
            </Button>
            </div>
            {plaques.length ? (
              <ul className={styles.layerList} aria-label="Плашки на кадре">
                {plaques.map((item, index) => (
                  <li
                    key={item.id}
                    className={`${styles.layerRow} ${styles.layerRowActions} ${
                      item.id === activePlaque?.id ? styles.layerRowActive : ""
                    }`}
                  >
                    <button
                      type="button"
                      className={styles.layerPick}
                      aria-pressed={item.id === activePlaque?.id}
                      disabled={disabled}
                      onClick={() => setSelectedPlaqueId(item.id)}
                    >
                      <span className={styles.layerPickIndex}>#{index + 1}</span>
                      <span className={styles.layerPickText}>
                        {item.label || `Плашка ${index + 1}`}
                      </span>
                    </button>
                    <button
                      type="button"
                      className={`${styles.iconBtn} ${styles.iconBtnDanger}`}
                      aria-label={`Удалить плашку ${index + 1}`}
                      disabled={disabled}
                      onClick={() => removePlaque(item.id)}
                    >
                      <TrashIcon />
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            <div className={styles.plaqueEditor}>
                <Range
                  label="Жёсткость"
                  min={0}
                  max={100}
                  step={1}
                  value={activePlaque?.hardness ?? 60}
                  onChange={(hardness) => patchActivePlaque({ hardness })}
                />
                <Range
                  label="Сила"
                  min={0}
                  max={100}
                  step={1}
                  value={activePlaque?.strength ?? 100}
                  onChange={(strength) => patchActivePlaque({ strength })}
                />
                <Range
                  label="Яркость"
                  min={40}
                  max={160}
                  step={1}
                  value={activePlaque?.brightness ?? 100}
                  onChange={(brightness) => patchActivePlaque({ brightness })}
                />
                <Range
                  label="Оттенок: холоднее / теплее"
                  min={-40}
                  max={40}
                  step={1}
                  value={activePlaque?.tint ?? 0}
                  onChange={(tint) => patchActivePlaque({ tint })}
                />
                <Range
                  label="Светотень исходного номера"
                  min={0}
                  max={100}
                  step={1}
                  value={activePlaque?.lighting ?? 65}
                  onChange={(lighting) => patchActivePlaque({ lighting })}
                />
                <Range
                  label="Размытие"
                  min={0}
                  max={12}
                  step={0.1}
                  value={activePlaque?.blur ?? 0.5}
                  onChange={(blur) => patchActivePlaque({ blur })}
                />
                <Range
                  label="Непрозрачность"
                  min={0}
                  max={100}
                  step={1}
                  value={activePlaque?.opacity ?? 100}
                  onChange={(opacity) => patchActivePlaque({ opacity })}
                />
              </div>
              </>
            ) : (
              <p className={styles.hint}>
                Сначала добавьте фото во вкладке Формат.
              </p>
            )}
          {plaquePresetsPanel}
          </EditorPane>
          )}

          {editorTab === "gradient" && (
          <EditorPane title="Подложка">
          {hasPhoto ? (
          <div className={styles.field}>
            <div className={styles.row} role="group" aria-label="Градиент под текст">
              {GRADIENT_OPTIONS.map((option) => {
                const active =
                  option.value === null
                    ? !overlay?.enabled
                    : Boolean(overlay?.enabled && overlay.placement === option.value);
                return (
                  <button
                    key={option.label}
                    type="button"
                    className={`${styles.toggle} ${styles.gradientToggle} ${
                      active ? styles.toggleOn : ""
                    }`}
                    disabled={disabled || !design}
                    onClick={() => {
                      if (!design) return;
                      const current = resolvePhotoGradient(design);
                      if (option.value === null) {
                        requestOverlay({ ...current, enabled: false });
                        return;
                      }
                      const preset = photoGradientForPlacement(option.value);
                      requestOverlay({
                        ...preset,
                        color: overlay?.color ?? preset.color,
                        topOpacity: overlay?.topOpacity ?? preset.topOpacity,
                        bottomOpacity: overlay?.bottomOpacity ?? preset.bottomOpacity,
                        layerOpacity: overlay?.layerOpacity ?? preset.layerOpacity,
                        enabled: true,
                      });
                    }}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
            {overlay?.enabled && (
              <div className={styles.overlayParams}>
                <Range
                  label="Интенсивность"
                  min={0}
                  max={1}
                  step={0.01}
                  scale={100}
                  value={overlay.layerOpacity}
                  onChange={(layerOpacity) => changeOverlay({ layerOpacity })}
                />
                <Range
                  label="Высота подложки"
                  min={40}
                  max={design?.height ?? 1080}
                  step={1}
                  value={overlay.height}
                  onChange={(height) => changeOverlay({ height })}
                />
              <div className={styles.shadowPanel}>
                <div className={styles.rangeGrid}>
                <Range
                  label="Ширина слоя"
                  min={200}
                  max={1080}
                  step={1}
                  slider={false}
                  value={overlay.width}
                  onChange={(width) => changeOverlay({ width })}
                />
                <Range
                  label="Высота слоя"
                  min={40}
                  max={1080}
                  step={1}
                  slider={false}
                  value={overlay.height}
                  onChange={(height) => changeOverlay({ height })}
                />
                <Range
                  label="Y от"
                  min={0}
                  max={1080}
                  step={1}
                  slider={false}
                  value={overlay.yStart}
                  onChange={(yStart) => changeOverlay({ yStart })}
                />
                <Range
                  label="Y до"
                  min={0}
                  max={1080}
                  step={1}
                  slider={false}
                  value={overlay.yEnd}
                  onChange={(yEnd) => changeOverlay({ yEnd })}
                />
                <Range
                  className={styles.strokeField}
                  label="Верхняя непрозрачность"
                  min={0}
                  max={1}
                  step={0.01}
                  scale={100}
                  slider={false}
                  value={overlay.topOpacity}
                  onChange={(topOpacity) => changeOverlay({ topOpacity })}
                >
                  <input
                    className={styles.color}
                    type="color"
                    aria-label="Цвет градиента"
                    value={overlay.color}
                    disabled={disabled}
                    onChange={(event) => changeOverlay({ color: event.target.value })}
                  />
                </Range>
                <Range
                  label="Непрозрачность у края"
                  min={0}
                  max={1}
                  step={0.01}
                  scale={100}
                  slider={false}
                  value={overlay.bottomOpacity}
                  onChange={(bottomOpacity) => changeOverlay({ bottomOpacity })}
                />
                <Range
                  className={`${styles.strokeField} ${styles.spanAll}`}
                  label="Непрозрачность слоя"
                  min={0}
                  max={1}
                  step={0.01}
                  scale={100}
                  slider={false}
                  value={overlay.layerOpacity}
                  onChange={(layerOpacity) => changeOverlay({ layerOpacity })}
                />
                </div>
              </div>
              </div>
            )}
          </div>
          ) : (
            <p className={styles.hint}>
              Сначала добавьте фото во вкладке Формат.
            </p>
          )}
          {overlayPresetsPanel}
          </EditorPane>
          )}
          </div>
          </aside>
      </div>

      <input
        ref={photoFileRef}
        type="file"
        accept="image/*"
        className={styles.fileHidden}
        onChange={(event) => handlePhotoFile(event.target.files)}
      />
      <input
        ref={plaqueFileRef}
        type="file"
        accept="image/*"
        className={styles.fileHidden}
        onChange={(event) => handlePlaqueFile(event.target.files)}
      />

      <Modal
        title={
          replaceLinkKind === "page"
            ? "Добавить по ссылке"
            : cards.find((card) => card.id === replaceLinkCardId)?.imageUrl
              ? "Заменить фото по ссылке"
              : "Добавить фото по ссылке"
        }
        open={replaceLinkOpen}
        onClose={closeReplaceLink}
        closeButton
        footer={
          <>
            <Button variant="ghost" onClick={closeReplaceLink}>
              Отмена
            </Button>
            <Button
              onClick={() => void confirmReplaceLink()}
              disabled={busy || !/^https?:\/\//i.test(replaceLink.trim())}
            >
              {busy ? "Подставляем…" : "Подставить"}
            </Button>
          </>
        }
      >
        <div className={styles.linkModalFields}>
          <Select
            label="Тип ссылки"
            value={replaceLinkKind}
            options={[
              { value: "page", label: "Ссылка на страницу" },
              { value: "photo", label: "Ссылка на фото" },
            ]}
            onChange={(event) =>
              setReplaceLinkKind(event.target.value === "page" ? "page" : "photo")
            }
          />
          <Input
            label={
              replaceLinkKind === "page" ? "Ссылка на страницу" : "Ссылка на фото"
            }
            value={replaceLink}
            placeholder="https://"
            onChange={(event) => setReplaceLink(event.target.value)}
          />
        </div>
      </Modal>

      <Modal
        title={pendingApply ? applyScopeCopy(pendingApply).title : "Куда применить?"}
        open={Boolean(pendingApply)}
        onClose={() => setPendingApply(null)}
        closeButton
        footer={
          pendingApply ? (
            <>
              <Button
                variant="secondary"
                onClick={() => {
                  const pending = pendingApply;
                  setPendingApply(null);
                  runPendingApply(pending, "one");
                }}
              >
                {applyScopeCopy(pendingApply).one}
              </Button>
              <Button
                onClick={() => {
                  const pending = pendingApply;
                  setPendingApply(null);
                  runPendingApply(pending, "all");
                }}
              >
                {applyScopeCopy(pendingApply).all}
              </Button>
            </>
          ) : null
        }
      >
        <p>{pendingApply ? applyScopeCopy(pendingApply).body : ""}</p>
      </Modal>

      <Modal
        title="Удалить фото?"
        open={pagePhotoToDelete !== null}
        onClose={() => setPagePhotoToDelete(null)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setPagePhotoToDelete(null)}>
              Отмена
            </Button>
            <Button variant="danger" onClick={confirmDeletePagePhoto}>
              Удалить
            </Button>
          </>
        }
      >
        <p>
          Точно удалить это фото из списка? Уже вставленные визуалы не изменятся.
        </p>
      </Modal>

      <Modal
        title="Удалить визуал?"
        open={visualToDelete !== null}
        onClose={() => setVisualToDelete(null)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setVisualToDelete(null)}>
              Отмена
            </Button>
            <Button variant="danger" onClick={confirmDeleteVisual}>
              Удалить
            </Button>
          </>
        }
      >
        <p>Точно удалить этот визуал? Фото в списке сверху останется.</p>
      </Modal>

      <Modal
        title="Сохранить пресет?"
        open={Boolean(savePreset)}
        onClose={() => setSavePreset(null)}
        closeButton
        footer={
          <>
            <Button variant="ghost" onClick={() => setSavePreset(null)}>
              Отмена
            </Button>
            <Button
              disabled={!savePreset?.name.trim()}
              onClick={confirmSavePreset}
            >
              Сохранить
            </Button>
          </>
        }
      >
        <p>
          {savePreset?.kind === "plaque"
            ? "В пресеты уйдёт текущая настройка выбранной плашки."
            : savePreset?.kind === "overlay"
              ? "В пресеты уйдёт текущая настройка подложки."
              : "В пресеты уйдёт текущая настройка выбранного текста."}
        </p>
        <Input
          label="Название"
          value={savePreset?.name ?? ""}
          onChange={(event) =>
            setSavePreset((current) =>
              current ? { ...current, name: event.target.value } : current
            )
          }
        />
      </Modal>

      <Modal
        title="Удалить пресет?"
        open={Boolean(presetToDelete)}
        onClose={() => setPresetToDelete(null)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setPresetToDelete(null)}>
              Отмена
            </Button>
            <Button variant="danger" onClick={confirmDeletePreset}>
              Удалить
            </Button>
          </>
        }
      >
        <p>
          Точно удалить пресет
          {presetToDelete ? ` «${presetToDelete.label}»` : ""}? Это нельзя отменить.
        </p>
      </Modal>

      {plaqueGenerate ? (
        <DesignCropModal
          key={plaqueGenerate.imageUrl}
          title="Сгенерировать плашку"
          promptPlaceholder="Опишите, какую плашку сгенерировать"
          imageUrl={plaqueGenerate.imageUrl}
          formats={[
            {
              id: isMeme || isSlideshow ? "stories" : visualKind,
              width: plaqueGenerate.width,
              height: plaqueGenerate.height,
            },
          ]}
          generation={{
            prompt: plaqueGenerate.prompt,
            busy,
            onPromptChange: (nextPrompt) => {
              setPlaqueGenerate((current) =>
                current ? { ...current, prompt: nextPrompt } : current
              );
            },
            onGenerate: (croppedUrl) => {
              void finishGeneratedPlaque(plaqueGenerate.prompt, croppedUrl);
            },
          }}
          onCancel={() => setPlaqueGenerate(null)}
          onApply={() => setPlaqueGenerate(null)}
        />
      ) : null}

      {generateEdit ? (
        <DesignCropModal
          key={`${generateEdit.replaceCardId ?? "new"}-${generateEdit.index}`}
          imageUrl={generateEdit.imageUrl}
          formats={[generateSpec]}
          stepCaption={
            generateEdit.queue.length > 1
              ? `Сообщение ${generateEdit.index + 1} из ${generateEdit.queue.length}`
              : undefined
          }
          generation={{
            prompt: generateEdit.prompt,
            busy,
            onPromptChange: (nextPrompt) => {
              setGenerateEdit((current) =>
                current ? { ...current, prompt: nextPrompt } : current
              );
            },
            onGenerate: (croppedUrl) => {
              void finishGeneratedPhoto(generateEdit.prompt, croppedUrl);
            },
          }}
          onCancel={() => setGenerateEdit(null)}
          onApply={() => setGenerateEdit(null)}
        />
      ) : null}

      {freeEdit ? (
        <DesignCropModal
          key={`${freeEdit.imageUrl}-${freeEdit.kinds[freeEdit.index] ?? "post"}-${freeEdit.index}`}
          imageUrl={freeEdit.imageUrl}
          formats={(() => {
            const kind = freeEdit.kinds[freeEdit.index] ?? freeEdit.kinds[0];
            const spec = VISUAL_KINDS.find((item) => item.id === kind) ?? VISUAL_KINDS[0];
            return [{ id: spec.id, width: spec.width, height: spec.height }];
          })()}
          stepCaption={
            freeEdit.kinds.length > 1
              ? `${VISUAL_KINDS.find((item) => item.id === freeEdit.kinds[freeEdit.index])?.label ?? "Формат"} · шаг ${freeEdit.index + 1} из ${freeEdit.kinds.length}`
              : VISUAL_KINDS.find((item) => item.id === freeEdit.kinds[0])?.label
          }
          onCancel={() => setFreeEdit(null)}
          onApply={(results) => {
            addPagePhotoToKinds(
              results.map((item) => ({ kind: item.kind, imageUrl: item.url }))
            );
            const nextIndex = freeEdit.index + 1;
            if (nextIndex < freeEdit.kinds.length) {
              setFreeEdit({ ...freeEdit, index: nextIndex });
              return;
            }
            setFreeEdit(null);
          }}
        />
      ) : null}
    </section>
  );
}
