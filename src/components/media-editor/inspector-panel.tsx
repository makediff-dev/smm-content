"use client";

import { useEffect, useState, type ReactNode } from "react";
import { TextAlignCenter, TextAlignLeft, TextAlignRight } from "@phosphor-icons/react";
import { Checkbox } from "@/components/ui/checkbox";
import { Select } from "@/components/ui/select";
import { DESIGN_FONTS } from "@/lib/card-design";
import styles from "@/components/media-editor/media-editor.module.css";
import { useMediaEditorStore } from "@/stores/media-editor-store";

const FONT_OPTIONS = DESIGN_FONTS.map((font) => ({ value: font, label: font }));
const SILENCE = -Infinity;

function formatNumberDraft(value: number) {
  return value === SILENCE ? "−∞" : String(value);
}

function toHex6(value: string) {
  const raw = value.replace("#", "").trim();
  if (/^[0-9a-fA-F]{3}$/.test(raw)) {
    return raw
      .split("")
      .map((ch) => ch + ch)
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
  silenceStep,
  onCommit,
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  disabled?: boolean;
  className?: string;
  ariaLabel?: string;
  silenceStep?: number;
  onCommit: (value: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);

  const parse = (raw: string) => {
    const text = raw.trim().replace(",", ".").replace("−", "-");
    if (silenceStep !== undefined && text === "-∞") return SILENCE;
    return text === "" ? NaN : Number(text);
  };

  const commit = (parsed: number) => {
    if (!Number.isFinite(parsed) && !(silenceStep !== undefined && parsed === SILENCE)) {
      return value;
    }
    const next = Math.min(max, Math.max(min, parsed));
    if (next !== value) onCommit(next);
    return next;
  };

  return (
    <input
      className={className}
      type="text"
      inputMode="decimal"
      aria-label={ariaLabel}
      value={draft ?? formatNumberDraft(value)}
      disabled={disabled}
      onFocus={() => setDraft(formatNumberDraft(value))}
      onBlur={(event) => {
        commit(parse(event.currentTarget.value));
        setDraft(null);
      }}
      onChange={(event) => {
        const next = event.target.value.replace(silenceStep === undefined ? /[^\d.,-]/g : /[^\d.,−∞-]/g, "");
        setDraft(next);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          event.currentTarget.blur();
        }
        if (event.key === "ArrowUp" || event.key === "ArrowDown") {
          event.preventDefault();
          const parsed = parse(event.currentTarget.value);
          const base = Number.isNaN(parsed) ? value : parsed;
          const up = event.key === "ArrowUp";
          let next = base + (step ?? 1) * (up ? 1 : -1);
          if (silenceStep !== undefined) {
            if (up && base === SILENCE) next = silenceStep;
            if (!up && base <= silenceStep) next = SILENCE;
          }
          setDraft(formatNumberDraft(commit(next)));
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
  disabled,
  className,
}: {
  label: string;
  display?: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
  scale?: number;
  disabled?: boolean;
  className?: string;
}) {
  const inputStep = step * scale;
  const inputValue = Number((value * scale).toFixed(decimalPlaces(inputStep)));

  return (
    <label className={`${styles.field} ${styles.rangeField} ${className ?? ""}`.trim()}>
      <span className={styles.label}>{label}</span>
      <span className={styles.rangeRow}>
        <NumberDraftInput
          className={styles.rangeInput}
          min={min * scale}
          max={max * scale}
          step={inputStep}
          value={inputValue}
          disabled={disabled}
          ariaLabel={display ?? label}
          onCommit={(next) => {
            const unscaled = scale === 1 ? next : next / scale;
            onChange(Math.min(max, Math.max(min, unscaled)));
          }}
        />
      </span>
    </label>
  );
}

function TransformFields({
  clipId,
  x,
  y,
  width,
  height,
  rotation,
  disabled,
}: {
  clipId: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  disabled: boolean;
}) {
  const patchClip = useMediaEditorStore((s) => s.patchClip);

  return (
    <>
      <div className={styles.rangeGrid}>
        <Range
          label="X"
          min={-4000}
          max={4000}
          step={1}
          value={Math.round(x)}
          disabled={disabled}
          onChange={(next) => patchClip(clipId, { x: next })}
        />
        <Range
          label="Y"
          min={-4000}
          max={4000}
          step={1}
          value={Math.round(y)}
          disabled={disabled}
          onChange={(next) => patchClip(clipId, { y: next })}
        />
        <Range
          label="Ширина"
          min={1}
          max={4000}
          step={1}
          value={Math.round(width)}
          disabled={disabled}
          onChange={(next) => patchClip(clipId, { width: next })}
        />
        <Range
          label="Высота"
          min={1}
          max={4000}
          step={1}
          value={Math.round(height)}
          disabled={disabled}
          onChange={(next) => patchClip(clipId, { height: next })}
        />
      </div>
      <Range
        className={styles.strokeField}
        label="Поворот"
        min={-180}
        max={180}
        step={1}
        value={Math.round(rotation)}
        disabled={disabled}
        onChange={(next) => patchClip(clipId, { rotation: next })}
      />
    </>
  );
}

export function InspectorPanel({ disabled }: { disabled: boolean }) {
  const document = useMediaEditorStore((s) => s.document);
  const selectedClipId = useMediaEditorStore((s) => s.selectedClipId);
  const patchClip = useMediaEditorStore((s) => s.patchClip);
  const clip = document?.clips.find((item) => item.id === selectedClipId);

  if (!clip) {
    return (
      <aside className={styles.inspector}>
        <div className={styles.panelHead}>
          <h3 className={styles.panelTitle}>Свойства</h3>
        </div>
        <p className={`${styles.empty} ${styles.scroll}`}>
          Выберите элемент на холсте или таймлайне.
        </p>
      </aside>
    );
  }

  return (
    <aside className={styles.inspector}>
      <div className={styles.panelHead}>
        <h3 className={styles.panelTitle}>
          {clip.type === "image"
            ? "Изображение"
            : clip.type === "text"
              ? "Текст"
              : clip.type === "shape"
                ? "Фигура"
                : "Аудио"}
        </h3>
      </div>
      <div className={styles.scroll}>
        {clip.type === "text" && (
          <>
            <Field label="Текст">
              <textarea
                className={styles.textarea}
                disabled={disabled}
                value={clip.text}
                onChange={(event) => patchClip(clip.id, { text: event.target.value })}
              />
            </Field>
            <div className={styles.fontRow}>
              <Select
                label="Шрифт"
                value={clip.fontFamily}
                options={FONT_OPTIONS}
                disabled={disabled}
                onChange={(event) =>
                  patchClip(clip.id, { fontFamily: event.target.value })
                }
              />
              <Range
                label="Размер"
                min={8}
                max={600}
                step={1}
                value={clip.fontSize}
                disabled={disabled}
                onChange={(fontSize) => patchClip(clip.id, { fontSize })}
              />
            </div>
            <div className={styles.field}>
              <span className={styles.label}>Цвет</span>
              <ColorLine
                color={clip.color}
                opacity={clip.opacity}
                disabled={disabled}
                onColor={(color) => patchClip(clip.id, { color })}
                onOpacity={(opacity) => patchClip(clip.id, { opacity })}
              />
            </div>
            <div className={styles.styleStack}>
              <div className={styles.field}>
                <span className={styles.label}>Начертание</span>
                <div className={styles.toggleRow} role="group" aria-label="Начертание">
                  <button
                    type="button"
                    className={`${styles.toggle} ${styles.toggleBold} ${
                      clip.fontWeight >= 600 ? styles.toggleOn : ""
                    }`}
                    disabled={disabled}
                    aria-pressed={clip.fontWeight >= 600}
                    aria-label="Жирный"
                    onClick={() =>
                      patchClip(clip.id, {
                        fontWeight: clip.fontWeight >= 600 ? 400 : 700,
                      })
                    }
                  >
                    Ж
                  </button>
                  <button
                    type="button"
                    className={`${styles.toggle} ${styles.toggleItalic} ${
                      clip.italic ? styles.toggleOn : ""
                    }`}
                    disabled={disabled}
                    aria-pressed={Boolean(clip.italic)}
                    aria-label="Курсив"
                    onClick={() => patchClip(clip.id, { italic: !clip.italic })}
                  >
                    К
                  </button>
                  <button
                    type="button"
                    className={`${styles.toggle} ${styles.toggleUnderline} ${
                      clip.underline ? styles.toggleOn : ""
                    }`}
                    disabled={disabled}
                    aria-pressed={Boolean(clip.underline)}
                    aria-label="Подчёркнутый"
                    onClick={() => patchClip(clip.id, { underline: !clip.underline })}
                  >
                    Ч
                  </button>
                </div>
              </div>
              <div className={styles.field}>
                <span className={styles.label}>Выравнивание</span>
                <div className={styles.toggleRow} role="group" aria-label="Выравнивание">
                  {(
                    [
                      ["left", TextAlignLeft, "По левому краю"],
                      ["center", TextAlignCenter, "По центру"],
                      ["right", TextAlignRight, "По правому краю"],
                    ] as const
                  ).map(([value, Icon, label]) => (
                    <button
                      key={value}
                      type="button"
                      className={`${styles.toggle} ${
                        clip.align === value ? styles.toggleOn : ""
                      }`}
                      disabled={disabled}
                      aria-label={label}
                      aria-pressed={clip.align === value}
                      onClick={() => patchClip(clip.id, { align: value })}
                    >
                      <Icon size={16} weight="bold" />
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <Range
              className={styles.strokeField}
              label="Межстрочный интервал"
              min={0.7}
              max={2.5}
              step={0.05}
              value={clip.lineHeight}
              disabled={disabled}
              onChange={(lineHeight) => patchClip(clip.id, { lineHeight })}
            />
            <Checkbox
              label="Подложка"
              disabled={disabled}
              checked={clip.plaque.enabled}
              onChange={(event) =>
                patchClip(clip.id, {
                  plaque: { ...clip.plaque, enabled: event.target.checked },
                })
              }
            />
            {clip.plaque.enabled && (
              <div className={styles.field}>
                <span className={styles.label}>Цвет подложки</span>
                <ColorLine
                  color={clip.plaque.color}
                  opacity={clip.plaque.opacity}
                  disabled={disabled}
                  onColor={(color) =>
                    patchClip(clip.id, {
                      plaque: { ...clip.plaque, color },
                    })
                  }
                  onOpacity={(opacity) =>
                    patchClip(clip.id, {
                      plaque: { ...clip.plaque, opacity },
                    })
                  }
                />
              </div>
            )}
          </>
        )}

        {clip.type === "image" && (
          <Range
            className={styles.strokeField}
            label="Непрозрачность"
            min={0}
            max={1}
            step={0.01}
            scale={100}
            value={clip.opacity}
            disabled={disabled}
            onChange={(opacity) => patchClip(clip.id, { opacity })}
          />
        )}

        {clip.type === "shape" && (
          <>
            <div className={styles.field}>
              <span className={styles.label}>Цвет</span>
              <ColorLine
                color={clip.fill}
                opacity={clip.opacity}
                disabled={disabled}
                onColor={(fill) => patchClip(clip.id, { fill })}
                onOpacity={(opacity) => patchClip(clip.id, { opacity })}
              />
            </div>
            <Range
              className={styles.strokeField}
              label="Скругление"
              min={0}
              max={400}
              step={1}
              value={clip.radius}
              disabled={disabled}
              onChange={(radius) => patchClip(clip.id, { radius })}
            />
          </>
        )}

        {clip.type !== "audio" && clip.type !== "text" && (
          <TransformFields
            clipId={clip.id}
            x={clip.x}
            y={clip.y}
            width={clip.width}
            height={clip.height}
            rotation={clip.rotation}
            disabled={disabled}
          />
        )}

        {clip.type === "audio" && (
          <>
            <label className={`${styles.field} ${styles.rangeField} ${styles.strokeField}`}>
              <span className={styles.label}>Громкость, дБ</span>
              <NumberDraftInput
                className={styles.rangeInput}
                min={SILENCE}
                max={0}
                silenceStep={-60}
                value={clip.muted || clip.volume === 0 ? SILENCE : Number((20 * Math.log10(clip.volume)).toFixed(1))}
                disabled={disabled}
                onCommit={(db) => patchClip(clip.id, {
                  volume: 10 ** (db / 20),
                  muted: false,
                })}
              />
            </label>
            <div className={styles.rangeGrid}>
              <Range
                label="Появление, с"
                min={0}
                max={10}
                step={0.1}
                value={clip.fadeIn}
                disabled={disabled}
                onChange={(fadeIn) => patchClip(clip.id, { fadeIn })}
              />
              <Range
                label="Затухание, с"
                min={0}
                max={10}
                step={0.1}
                value={clip.fadeOut}
                disabled={disabled}
                onChange={(fadeOut) => patchClip(clip.id, { fadeOut })}
              />
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
