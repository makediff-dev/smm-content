"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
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
  Hand,
  LinkSimple,
  Minus,
  Plus,
  Sparkle,
  TextAlignCenter,
  TextAlignLeft,
  TextAlignRight,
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

type Toggle = "bold" | "italic" | "underline";

type Patches = Record<string, Partial<Card>>;

type FoldKey = "format" | "layers" | "plaque" | "gradient";

const EDITOR_TABS: { key: FoldKey; label: string }[] = [
  { key: "format", label: "Формат" },
  { key: "layers", label: "Текст" },
  { key: "plaque", label: "Плашка" },
  { key: "gradient", label: "Подложка" },
];

const PRESET_FRAME = { width: 1080, height: 1080 };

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
    "plaque",
    "Текст на плашке",
    {
      font: "Montserrat",
      fontSize: 42,
      color: "#ffffff",
      align: "left",
      bold: true,
      background: "#000000",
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

function StylePresetsPanel({
  disabled,
  canApply,
  presets,
  activePreset,
  onApply,
  onChangeColor,
  onDelete,
}: {
  disabled: boolean;
  canApply: boolean;
  presets: Array<{ id: string; label: string; design: CardDesign }>;
  activePreset: string | null;
  onApply: (design: CardDesign, id: string) => void;
  onChangeColor: (id: string, color: string) => void;
  onDelete: (preset: { id: string; label: string }) => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div className={styles.presetFold}>
      <div className={styles.presetFoldHead}>
        <button
          type="button"
          className={styles.presetFoldToggle}
          aria-expanded={open}
          onClick={() => setOpen((current) => !current)}
        >
          <span>Пресеты</span>
          <CaretDown
            size={16}
            weight="bold"
            aria-hidden
            className={`${styles.presetFoldCaret} ${
              open ? "" : styles.presetFoldCaretClosed
            }`}
          />
        </button>
      </div>
      {open ? (
        <ul className={styles.presetList} aria-label="Пресеты стиля">
          {presets.map((preset) => (
            <li
              key={preset.id}
              className={`${styles.presetRow} ${
                activePreset === preset.id ? styles.presetRowOn : ""
              }`}
            >
              <PresetColorSwatch
                color={preset.design.layers[0]?.color ?? "#ffffff"}
                disabled={disabled}
                onChange={(color) => onChangeColor(preset.id, color)}
              />
              <button
                type="button"
                className={styles.presetPick}
                disabled={disabled || !canApply}
                onClick={() => onApply(preset.design, preset.id)}
              >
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
      ) : null}
    </div>
  );
}

type ApplyScope = "all" | "one";

type PendingApply =
  | { type: "preset"; tab: FoldKey; design: CardDesign; id: string }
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
  if (pending.tab === "layers") {
    return {
      title: "Куда применить стиль текста?",
      body: "Поставить этот стиль на все тексты или только на выбранный слой.",
      all: "Ко всем текстам",
      one: "К выбранному",
    };
  }
  if (pending.tab === "plaque") {
    return {
      title: "Куда применить стиль плашки?",
      body: "Поставить этот стиль на все плашки или только на выбранную.",
      all: "Ко всем плашкам",
      one: "К выбранной",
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
  const [plaqueEdit, setPlaqueEdit] = useState<{
    assetId: string;
    imageUrl: string;
    width: number;
    height: number;
  } | null>(null);
  const [plaqueAssetToDelete, setPlaqueAssetToDelete] = useState<string | null>(
    null
  );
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
  const [presets, setPresets] = useState(() => STYLE_PRESETS);
  const [pendingApply, setPendingApply] = useState<PendingApply | null>(null);
  const [presetToDelete, setPresetToDelete] = useState<{
    id: string;
    label: string;
  } | null>(null);
  const canvasHostRef = useRef<HTMLDivElement>(null);
  const photoFileRef = useRef<HTMLInputElement>(null);
  const plaqueFileRef = useRef<HTMLInputElement>(null);
  const plaqueFileMode = useRef<"add" | "replace">("add");
  const photoFileCardId = useRef<string | null>(null);
  const drag = useRef<{ index: number; offsetX: number; offsetY: number } | null>(
    null
  );
  const [photoMenuId, setPhotoMenuId] = useState<string | null>(null);
  const [photoMenuPos, setPhotoMenuPos] = useState<{ top: number; left: number } | null>(
    null
  );
  const photoMenuRef = useRef<HTMLDivElement>(null);
  const [pagePhotoMenuKey, setPagePhotoMenuKey] = useState<string | null>(null);
  const [pagePhotoMenuPos, setPagePhotoMenuPos] = useState<{
    top: number;
    left: number;
  } | null>(null);
  const pagePhotoMenuRef = useRef<HTMLDivElement>(null);
  const [pagePhotoToDelete, setPagePhotoToDelete] = useState<number | null>(null);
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
  const [showSafeFields, setShowSafeFields] = useState(false);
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

  useLayoutEffect(() => {
    if (!pagePhotoMenuKey) {
      setPagePhotoMenuPos(null);
      return;
    }

    const place = () => {
      const trigger = document.querySelector(
        `[data-page-photo-menu="${pagePhotoMenuKey}"] [data-page-photo-more]`
      );
      if (!(trigger instanceof HTMLElement)) return;
      const rect = trigger.getBoundingClientRect();
      const menu = pagePhotoMenuRef.current;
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
      setPagePhotoMenuPos({ top, left });
    };

    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [pagePhotoMenuKey]);

  useEffect(() => {
    if (!pagePhotoMenuKey) return;

    const close = (event: Event) => {
      const target = event.target as Node | null;
      if (!target) return;
      const root = document.querySelector(
        `[data-page-photo-menu="${pagePhotoMenuKey}"]`
      );
      if (root?.contains(target)) return;
      if (pagePhotoMenuRef.current?.contains(target)) return;
      setPagePhotoMenuKey(null);
    };

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPagePhotoMenuKey(null);
    };

    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", onKey);
    };
  }, [pagePhotoMenuKey]);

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
  };

  const formatSpec = (kind: VisualKind) =>
    VISUAL_KINDS.find((item) => item.id === kind) ?? VISUAL_KINDS[0];

  const makeVisualCard = (patch: Partial<Card> = {}): Card => {
    const kind = patch.visualKind ?? visualKind;
    const spec = formatSpec(kind);
    return {
      id: patch.id ?? `card-visual-${Date.now()}`,
      shortText: patch.shortText ?? "",
      copyright: patch.copyright ?? project?.defaultCopyright ?? "",
      status: patch.status ?? "needs_edit",
      imageUrl: patch.imageUrl,
      visualKind: kind,
      design:
        patch.design ??
        createCardDesignForFrame(patch.shortText ?? "", spec),
    };
  };

  const addVisual = () => {
    if (disabled || cards.length >= MAX_CARDS_COUNT) return;
    const card = makeVisualCard();
    replaceCards([...cards, card]);
    setSelectedId(card.id);
    setActiveIndex(0);
    applyVisualKind(visualKind);
    photoFileCardId.current = card.id;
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
  const selected =
    cards.find((card) => card.id === selectedId) ?? cards[0];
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

  const applyPlaqueAssetImage = (
    assetId: string,
    imageUrl: string,
    meta?: { fileName?: string; width?: number; height?: number }
  ) => {
    const prev = plaqueAssets.find((item) => item.id === assetId);
    setPlaqueAssets((current) =>
      current.map((item) =>
        item.id === assetId
          ? {
              ...item,
              imageUrl,
              fileName: meta?.fileName ?? item.fileName,
              width: meta?.width ?? item.width,
              height: meta?.height ?? item.height,
            }
          : item
      )
    );
    if (!prev || !selected) return;
    patchPlaques(
      plaques.map((item) =>
        item.imageUrl === prev.imageUrl
          ? {
              ...item,
              imageUrl,
              fileName: meta?.fileName ?? item.fileName,
            }
          : item
      )
    );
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
    const reusable = plaques.find(
      (item) =>
        item.imageUrl === selectedAsset.imageUrl &&
        pointsOfPlaque(item).length < 4
    );
    if (reusable) {
      setSelectedPlaqueId(reusable.id);
      setPlacingPlaque(true);
      return;
    }
    const next = {
      ...createDefaultPlaque(
        plaques.length + 1,
        { imageUrl: selectedAsset.imageUrl, fileName: selectedAsset.fileName },
        []
      ),
      label: selectedAsset.label,
    };
    patchPlaques([...plaques, next]);
    setSelectedPlaqueId(next.id);
    setPlacingPlaque(true);
  };

  const generatePlaque = async () => {
    if (!selected || disabled || busy) return;
    setBusy(true);
    await simulateTask(() => undefined, ["queued", "in_progress", "done"], 400);
    const spec = formatSpec(isMeme || isSlideshow ? "stories" : visualKind);
    const height = Math.max(160, Math.round(spec.height * 0.22));
    addPlaqueAsset({
      label: "Сгенерированная",
      imageUrl: `https://picsum.photos/seed/plaque-${selected.id}-${Date.now()}/${spec.width}/${height}`,
      fileName: "generated.png",
      width: spec.width,
      height,
    });
    setBusy(false);
  };

  const openPlaqueFile = (mode: "add" | "replace" = "add") => {
    if (!selected || disabled) return;
    plaqueFileMode.current = mode;
    plaqueFileRef.current?.click();
  };

  const handlePlaqueFile = (list: FileList | null) => {
    const file = list?.[0];
    const mode = plaqueFileMode.current;
    plaqueFileMode.current = "add";
    if (plaqueFileRef.current) plaqueFileRef.current.value = "";
    if (!file || !selected || disabled) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== "string") return;
      const imageUrl = reader.result;
      const finish = (width?: number, height?: number) => {
        if (mode === "replace" && selectedAsset) {
          applyPlaqueAssetImage(selectedAsset.id, imageUrl, {
            fileName: file.name,
            width,
            height,
          });
          return;
        }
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

  const confirmDeletePlaqueAsset = () => {
    if (!plaqueAssetToDelete) return;
    const next = plaqueAssets.filter((item) => item.id !== plaqueAssetToDelete);
    setPlaqueAssets(next);
    if (selectedAssetId === plaqueAssetToDelete) {
      setSelectedAssetId(next[0]?.id ?? "");
    }
    setPlaqueAssetToDelete(null);
  };

  const matchPlaqueLight = () => {
    patchActivePlaque({ brightness: 100, tint: 0, lighting: 65 });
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

  const confirmDeletePagePhoto = () => {
    if (pagePhotoToDelete === null) return;
    const images = extractedImages.filter((_, index) => index !== pagePhotoToDelete);
    setField("extractedImages", images);
    if (contentId) {
      updateContentUnit(contentId, { extractedImages: images });
    }
    setPagePhotoToDelete(null);
  };

  const confirmDeletePreset = () => {
    if (!presetToDelete) return;
    setPresets((list) =>
      list.filter((item) => item.id !== presetToDelete.id)
    );
    setActivePreset((current) =>
      current === presetToDelete.id ? null : current
    );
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
                    own[index] ?? { ...item, text: card.shortText || item.text },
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
    if (scope === "one") {
      if (!design) return;
      const index = activeIndex ?? 0;
      const own = design.layers[index];
      if (!own) return;
      const ratio = design.width / source.width;
      commit({
        ...design,
        layers: design.layers.map((item, itemIndex) =>
          itemIndex === index ? withStyleOf(item, sourceLayer, ratio) : item
        ),
      });
      return;
    }
    patchCards(
      Object.fromEntries(
        cards.map((card) => {
          const current = ensureCardDesign(card, stageSize);
          const ratio = current.width / source.width;
          const layers = current.layers.length
            ? current.layers.map((item) => withStyleOf(item, sourceLayer, ratio))
            : [
                withStyleOf(
                  createTextLayer(card.shortText || sourceLayer.text, current),
                  sourceLayer,
                  ratio
                ),
              ];
          return [
            card.id,
            { design: { ...current, layers }, designDirty: true },
          ];
        })
      )
    );
  };

  const applyPlaqueFrom = (source: CardDesign, scope: ApplyScope) => {
    const look = plaqueLookFromDesign(source);
    if (scope === "one") {
      if (!activePlaque || !selected) return;
      patchPlaques(
        plaques.map((item) =>
          item.id === activePlaque.id ? { ...item, ...look } : item
        )
      );
      return;
    }
    patchCards(
      Object.fromEntries(
        cards.map((card) => {
          const list = card.plaques ?? [];
          if (!list.length) {
            return [card.id, {}];
          }
          return [
            card.id,
            {
              plaques: list.map((item) => ({ ...item, ...look })),
              designDirty: true,
            },
          ];
        })
      )
    );
  };

  const runPendingApply = (pending: PendingApply, scope: ApplyScope) => {
    if (pending.type === "overlay") {
      applyOverlayTo(pending.overlay, pending.source, scope);
      return;
    }
    setActivePreset(pending.id);
    if (pending.tab === "layers") applyTextFrom(pending.design, scope);
    else if (pending.tab === "plaque") applyPlaqueFrom(pending.design, scope);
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
    const pending: PendingApply = {
      type: "preset",
      tab: editorTab,
      design: source,
      id,
    };
    const count =
      editorTab === "layers"
        ? cards.reduce(
            (sum, card) =>
              sum + ensureCardDesign(card, stageSize).layers.length,
            0
          )
        : editorTab === "plaque"
          ? cards.reduce((sum, card) => sum + (card.plaques?.length ?? 0), 0)
          : cards.length;
    askOrApply(pending, count);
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

  const generationTargets = (kind = visualKind) => {
    const own = cards.filter((card) => visualKindOf(card) === kind);
    return own.length > 0 ? own : cards;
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
    openGenerateQueue(generationTargets());
  };

  const finishGeneratedPhoto = async (prompt: string, croppedUrl?: string) => {
    if (disabled || busy || !generateEdit) return;
    setBusy(true);
    await simulateTask(() => undefined, ["queued", "in_progress", "done"], 400);
    const url = croppedUrl || makeGeneratedPhotoUrl(prompt);
    const currentId = generateEdit.replaceCardId;
    if (currentId) setCardImage(currentId, url);
    else {
      addPagePhotoToKinds([{ kind: visualKind, imageUrl: url }]);
    }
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
      const spec = formatSpec(visualKind);
      const card = makeVisualCard({
        imageUrl,
        status: "ready",
        design: createCardDesignForFrame("", spec),
      });
      replaceCards([...cards, card]);
      setSelectedId(card.id);
      setActiveIndex(0);
      return;
    }
    setCardImage(target.id, imageUrl);
  };

  const openFreeEdit = (imageUrl: string, kinds: VisualKind[]) => {
    if (disabled || isMeme || !imageUrl || kinds.length === 0) return;
    setPhotoMenuId(null);
    setPagePhotoMenuKey(null);
    setFreeEdit({ imageUrl, kinds, index: 0 });
  };

  const addPagePhotoToKinds = (
    items: { kind: VisualKind; imageUrl: string }[]
  ) => {
    if (disabled || isMeme || items.length === 0) return;
    let next = cards;
    let lastId = selectedId;
    for (const item of items) {
      if (next.length >= MAX_CARDS_COUNT) break;
      const spec = formatSpec(item.kind);
      const card = makeVisualCard({
        id: `card-visual-${Date.now()}-${item.kind}`,
        imageUrl: item.imageUrl,
        visualKind: item.kind,
        status: "ready",
        design: createCardDesignForFrame("", spec),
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
      const images = extractedPagePhotoUrls(seeds, contentId || url, format);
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

  const openReplaceFile = (cardId?: string) => {
    if (cards.length === 0) {
      addVisual();
      return;
    }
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
    const file = list?.[0];
    const cardId = photoFileCardId.current;
    photoFileCardId.current = null;
    if (photoFileRef.current) photoFileRef.current.value = "";
    if (!file || !cardId) return;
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
    if (disabled || isMeme || !selected) return;
    if ((event.target as HTMLElement).closest("button")) return;
    const zoom = selected.photoZoom ?? 1;
    if (!photoMoveOn && zoom <= 1) return;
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
      disabled={disabled}
      canApply={
        editorTab === "plaque"
          ? plaques.length > 0
          : editorTab === "layers"
            ? Boolean(design?.layers.length || cards.length)
            : Boolean(withPhoto.length || cards.length)
      }
      presets={presets}
      activePreset={activePreset}
      onApply={requestPreset}
      onChangeColor={changePresetColor}
      onDelete={setPresetToDelete}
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
            onClick={() => openReplaceFile()}
            disabled={disabled || busy}
          >
            <UploadSimple size={16} weight="bold" aria-hidden />
            Загрузить с компьютера
          </Button>
        </div>
      )}

      {!isMeme && pagePhotos.length > 0 && (
        <div className={styles.sourcePhotos}>
          <p className={styles.sourcePhotosLabel}>Фото со страницы</p>
          <ul className={styles.sourcePhotoList} aria-label="Фотографии из источника">
            {pagePhotos.map((imageUrl, index) => {
              const menuKey = String(index);
              return (
              <li
                key={`${imageUrl}-${index}`}
                className={styles.sourcePhotoItem}
                data-page-photo-menu={menuKey}
              >
                <button
                  type="button"
                  className={styles.sourcePhoto}
                  disabled={disabled}
                  onClick={() => applyPagePhoto(imageUrl)}
                  aria-label={`Фото ${index + 1} со страницы`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={imageUrl} alt="" />
                </button>
                <button
                  type="button"
                  className={styles.sourcePhotoMore}
                  data-page-photo-more=""
                  aria-label={`Добавить фото ${index + 1} в формат`}
                  aria-haspopup="menu"
                  aria-expanded={pagePhotoMenuKey === menuKey}
                  disabled={disabled}
                  onClick={(event) => {
                    event.stopPropagation();
                    setPhotoMenuId(null);
                    setPagePhotoMenuKey((current) =>
                      current === menuKey ? null : menuKey
                    );
                  }}
                >
                  <DotsThree size={18} weight="bold" />
                </button>
              </li>
              );
            })}
          </ul>
          {pagePhotoMenuKey
            ? createPortal(
                <div
                  ref={pagePhotoMenuRef}
                  className={styles.photoMenu}
                  role="menu"
                  style={
                    pagePhotoMenuPos
                      ? { top: pagePhotoMenuPos.top, left: pagePhotoMenuPos.left }
                      : { visibility: "hidden" }
                  }
                >
                  <button
                    type="button"
                    className={styles.photoMenuItem}
                    role="menuitem"
                    onClick={() =>
                      openFreeEdit(pagePhotos[Number(pagePhotoMenuKey)], ["post"])
                    }
                  >
                    В посты
                  </button>
                  <button
                    type="button"
                    className={styles.photoMenuItem}
                    role="menuitem"
                    onClick={() =>
                      openFreeEdit(pagePhotos[Number(pagePhotoMenuKey)], [
                        "telegram",
                      ])
                    }
                  >
                    В ТГ
                  </button>
                  <button
                    type="button"
                    className={styles.photoMenuItem}
                    role="menuitem"
                    onClick={() =>
                      openFreeEdit(pagePhotos[Number(pagePhotoMenuKey)], [
                        "stories",
                      ])
                    }
                  >
                    В сторис
                  </button>
                  <button
                    type="button"
                    className={styles.photoMenuItem}
                    role="menuitem"
                    onClick={() =>
                      openFreeEdit(pagePhotos[Number(pagePhotoMenuKey)], [
                        "post",
                        "telegram",
                        "stories",
                      ])
                    }
                  >
                    Во все сразу
                  </button>
                  <button
                    type="button"
                    className={`${styles.photoMenuItem} ${styles.photoMenuItemDanger}`}
                    role="menuitem"
                    onClick={() => {
                      const index = Number(pagePhotoMenuKey);
                      setPagePhotoMenuKey(null);
                      if (!Number.isNaN(index)) setPagePhotoToDelete(index);
                    }}
                  >
                    Удалить
                  </button>
                </div>,
                document.body
              )
            : null}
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
              <div
                ref={canvasHostRef}
                className={`${styles.canvasHost} ${
                  placingPlaque && editorTab === "plaque"
                    ? styles.canvasPlacePlaque
                    : !isMeme && (photoMoveOn || (selected?.photoZoom ?? 1) > 1)
                    ? styles.canvasPannable
                    : styles.canvasZoomable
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
                {activePlaque
                  ? (() => {
                      const plaque = activePlaque;
                      const clipPath = plaquePolygonClip(plaque);
                      if (!clipPath) return null;
                      const trimHole =
                        plaque.trimMode === "erase"
                          ? Math.max(8, plaque.eraserSize / 2)
                          : 0;
                      return (
                        <span
                          key={plaque.id}
                          className={styles.plaqueShape}
                          style={{
                            clipPath,
                            background: plaque.imageUrl ? undefined : plaque.color,
                            opacity: plaque.opacity / 100,
                            filter: `blur(${plaque.blur}px) brightness(${plaque.brightness / 100}) hue-rotate(${plaque.tint}deg)`,
                            boxShadow:
                              plaque.trimMode === "erase"
                                ? `inset 0 0 ${trimHole}px rgba(255,255,255,${plaque.lighting / 200})`
                                : undefined,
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
                    })()
                  : null}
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
                      <span className={styles.layerFill}>{item.text}</span>
                    </button>
                  );
                })}
                {showSafeFields ? (
                  <span className={styles.fieldGuides} aria-hidden>
                    <span className={styles.fieldGuideFrame} />
                  </span>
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
                  className={styles.visualItem}
                  data-photo-menu={card.id}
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
                      setPagePhotoMenuKey(null);
                      setPhotoMenuId((current) =>
                        current === card.id ? null : card.id
                      );
                    }}
                  >
                    <DotsThree size={18} weight="bold" />
                  </button>
                </li>
              ))}
            <li className={styles.visualItem}>
              <button
                type="button"
                className={styles.visualAdd}
                disabled={disabled || cards.length >= MAX_CARDS_COUNT}
                onClick={addVisual}
              >
                <span className={styles.visualThumb}>
                  <span className={`${styles.visualThumbFrame} ${styles.visualAddThumb}`}>
                    <Plus size={22} weight="bold" aria-hidden />
                  </span>
                </span>
                <span className={styles.visualMeta}>
                  <span className={styles.visualName}>Добавить визуал</span>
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
                    {cards.find((card) => card.id === photoMenuId)?.imageUrl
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
          {presetsPanel}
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

          <h4 className={styles.blockTitle}>Тень текста</h4>
          {layer && layerShadow?.enabled ? (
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
              <label className={styles.checkRow}>
                <input
                  type="checkbox"
                  className={styles.check}
                  checked={layerShadow.antiAlias}
                  disabled={disabled}
                  onChange={() =>
                    changeShadow({ antiAlias: !layerShadow.antiAlias })
                  }
                />
                Сглаживание контура
              </label>
              <label className={styles.checkRow}>
                <input
                  type="checkbox"
                  className={styles.check}
                  checked={layerShadow.globalLight}
                  disabled={disabled}
                  onChange={() =>
                    changeShadow({
                      globalLight: !layerShadow.globalLight,
                      angle: !layerShadow.globalLight
                        ? (design?.globalLightAngle ?? 90)
                        : layerShadow.angle,
                    })
                  }
                />
                Глобальное освещение
              </label>
            </div>
          ) : layer ? (
            <Button
              type="button"
              variant="secondary"
              fullWidth
              disabled={disabled}
              onClick={() => changeShadow({ enabled: true })}
            >
              Включить тень
            </Button>
          ) : (
            <p className={styles.hint}>Сначала выберите текстовый слой</p>
          )}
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
              <div className={styles.plaqueHeadActions}>
                <Button
                  type="button"
                  variant="ghost"
                  size="small"
                  className={styles.plaqueHeadAction}
                  disabled={disabled || !selected || busy}
                  onClick={() => void generatePlaque()}
                >
                  <Sparkle size={16} weight="fill" aria-hidden />
                  {busy ? "Генерируем…" : "Сгенерировать"}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="small"
                  className={styles.plaqueHeadAction}
                  disabled={disabled || !selected}
                  onClick={() => openPlaqueFile("add")}
                >
                  <UploadSimple size={16} weight="bold" aria-hidden />
                  Загрузить плашку
                </Button>
              </div>
            }
          >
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
                  onChange={(event) => {
                    const id = event.target.value;
                    setSelectedAssetId(id);
                    const asset = plaqueAssets.find((item) => item.id === id);
                    const match = plaques.find(
                      (item) => item.imageUrl === asset?.imageUrl
                    );
                    if (match) setSelectedPlaqueId(match.id);
                  }}
                />
                {selectedAsset?.imageUrl ? (
                  <div className={styles.plaqueMini}>
                    <button
                      type="button"
                      className={styles.plaqueMiniOpen}
                      disabled={disabled || !selected}
                      aria-label="Редактировать плашку"
                      onClick={() =>
                        setPlaqueEdit({
                          assetId: selectedAsset.id,
                          imageUrl: selectedAsset.imageUrl,
                          width: selectedAsset.width ?? 1080,
                          height: selectedAsset.height ?? 400,
                        })
                      }
                    >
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
                    </button>
                    {selectedAsset.width && selectedAsset.height ? (
                      <p className={styles.plaqueMiniSize}>
                        {selectedAsset.width} × {selectedAsset.height} px
                      </p>
                    ) : null}
                  </div>
                ) : null}
                <div className={styles.plaquePickActions}>
                  <Button
                    type="button"
                    variant="secondary"
                    size="small"
                    disabled={disabled || !selected || !selectedAsset?.imageUrl}
                    onClick={() =>
                      selectedAsset
                        ? setPlaqueEdit({
                            assetId: selectedAsset.id,
                            imageUrl: selectedAsset.imageUrl,
                            width: selectedAsset.width ?? 1080,
                            height: selectedAsset.height ?? 400,
                          })
                        : undefined
                    }
                  >
                    Редактировать
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="small"
                    disabled={disabled || !selected || !selectedAsset}
                    onClick={() => openPlaqueFile("replace")}
                  >
                    Заменить
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="small"
                    disabled={disabled || !selectedAsset}
                    onClick={() =>
                      selectedAsset
                        ? setPlaqueAssetToDelete(selectedAsset.id)
                        : undefined
                    }
                  >
                    Удалить
                  </Button>
                </div>
              </div>
              {plaques.length > 0 ? (
                <div>
                  <p className={styles.sourcePhotosLabel}>На фото</p>
                  <div className={styles.plaqueOnPhoto} role="list">
                    {plaques.map((plaque, index) => (
                      <button
                        key={plaque.id}
                        type="button"
                        role="listitem"
                        className={`${styles.cornerBtn} ${
                          activePlaque?.id === plaque.id ? styles.cornerBtnOn : ""
                        }`}
                        disabled={disabled}
                        onClick={() => {
                          setSelectedPlaqueId(plaque.id);
                          const asset = plaqueAssets.find(
                            (item) => item.imageUrl === plaque.imageUrl
                          );
                          if (asset) setSelectedAssetId(asset.id);
                        }}
                      >
                        {plaque.label || `Плашка ${index + 1}`}
                      </button>
                    ))}
                    <button
                      type="button"
                      className={`${styles.cornerBtn} ${styles.plaqueOnPhotoRemove}`}
                      disabled={disabled || !activePlaque}
                      onClick={() => {
                        if (!activePlaque) return;
                        patchPlaques(
                          plaques.filter((item) => item.id !== activePlaque.id)
                        );
                        setSelectedPlaqueId(null);
                        setPlacingPlaque(false);
                      }}
                    >
                      Убрать с фото
                    </button>
                  </div>
                </div>
              ) : null}
            <Button
              type="button"
              variant="secondary"
              size="small"
              disabled={disabled || !selected || !selectedAsset?.imageUrl}
              onClick={startCustomPlaque}
            >
              <Plus size={16} weight="bold" aria-hidden />
              Добавить плашку
            </Button>
            <div className={styles.plaqueEditor}>
                <div>
                  <p className={styles.sourcePhotosLabel}>Точки</p>
                  <div className={styles.cornerRow} role="group" aria-label="Точки плашки">
                    {PLAQUE_CORNERS.map((corner) => {
                      const points = activePlaque ? pointsOfPlaque(activePlaque) : [];
                      const selected =
                        Boolean(activePlaque) &&
                        selectedPlaquePointId(activePlaque) === corner.id;
                      return (
                        <button
                          key={corner.id}
                          type="button"
                          className={`${styles.cornerBtn} ${
                            selected ? styles.cornerBtnOn : ""
                          }`}
                          disabled={disabled}
                          onClick={() => {
                            const points = activePlaque
                              ? pointsOfPlaque(activePlaque)
                              : [];
                            patchActivePlaque(withPlaquePoints(points, corner.id));
                          }}
                        >
                          {corner.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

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
                <Button
                  type="button"
                  variant="secondary"
                  disabled={disabled || (!activePlaque && !selectedAsset?.imageUrl)}
                  onClick={matchPlaqueLight}
                >
                  Подобрать по освещению фото
                </Button>
              </div>
          {presetsPanel}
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
              <>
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
              </>
            )}
          </div>
          ) : (
            <p className={styles.hint}>
              Сначала добавьте фото во вкладке Формат.
            </p>
          )}
          {presetsPanel}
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
        title="Удалить плашку?"
        open={Boolean(plaqueAssetToDelete)}
        onClose={() => setPlaqueAssetToDelete(null)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setPlaqueAssetToDelete(null)}>
              Отмена
            </Button>
            <Button variant="danger" onClick={confirmDeletePlaqueAsset}>
              Удалить
            </Button>
          </>
        }
      >
        <p>
          Точно удалить эту плашку из библиотеки? На фото она останется, если уже
          стоит.
        </p>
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
          Точно удалить это фото со страницы? Оно пропадёт из списка, но уже
          вставленные визуалы не изменятся.
        </p>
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

      {plaqueEdit ? (
        <DesignCropModal
          key={plaqueEdit.assetId}
          imageUrl={plaqueEdit.imageUrl}
          formats={[
            {
              id: "post",
              width: plaqueEdit.width,
              height: plaqueEdit.height,
            },
          ]}
          stepCaption="Кадр плашки"
          onCancel={() => setPlaqueEdit(null)}
          onApply={(results) => {
            const cropped = results[0];
            if (cropped) {
              applyPlaqueAssetImage(plaqueEdit.assetId, cropped.url, {
                width: cropped.size.width,
                height: cropped.size.height,
              });
            }
            setPlaqueEdit(null);
          }}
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
              : generateSpec.label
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
