"use client";

import { useEffect, useRef, useState } from "react";
import { useAssetUrl } from "@/components/media-editor/use-asset-url";
import styles from "@/components/media-editor/media-editor.module.css";
import {
  ASPECT_SIZE,
  type MediaClip,
  type MediaEditorDocument,
} from "@/lib/media-editor/types";
import { clipsAtTime, visualZIndex } from "@/lib/media-editor/helpers";
import { ensureGoogleFonts } from "@/lib/design-fonts";
import { useMediaEditorStore } from "@/stores/media-editor-store";

type DragMode =
  | "move"
  | "rotate"
  | "n"
  | "s"
  | "e"
  | "w"
  | "ne"
  | "nw"
  | "se"
  | "sw";

function Layer({
  clip,
  selected,
  disabled,
  onSelect,
  onDoubleText,
  onMove,
}: {
  clip: MediaClip;
  selected: boolean;
  disabled: boolean;
  onSelect: () => void;
  onDoubleText: () => void;
  onMove: (event: React.PointerEvent) => void;
}) {
  const url = useAssetUrl(clip.assetId);
  const crop = `inset(${clip.crop.y}% ${100 - clip.crop.x - clip.crop.w}% ${
    100 - clip.crop.y - clip.crop.h
  }% ${clip.crop.x}%)`;

  return (
    <div
      className={`${styles.layer} ${selected ? styles.selected : ""}`}
      data-clip={clip.id}
      style={{
        left: clip.x,
        top: clip.y,
        width: clip.width,
        height: clip.height,
        opacity: clip.opacity,
        transform: `rotate(${clip.rotation}deg)`,
        zIndex: visualZIndex(
          useMediaEditorStore.getState().document as MediaEditorDocument,
          clip.trackId
        ),
        background:
          clip.type === "shape"
            ? clip.fill
            : clip.type === "text" && clip.plaque.enabled
              ? undefined
              : "transparent",
        borderRadius: clip.type === "shape" ? clip.radius : clip.plaque.radius,
        padding:
          clip.type === "text" && clip.plaque.enabled
            ? `${clip.plaque.padY}px ${clip.plaque.padX}px`
            : 0,
        backgroundColor:
          clip.type === "text" && clip.plaque.enabled
            ? `${clip.plaque.color}${Math.round(clip.plaque.opacity * 255)
                .toString(16)
                .padStart(2, "0")}`
            : clip.type === "shape"
              ? clip.fill
              : undefined,
      }}
      onPointerDown={(event) => {
        if (disabled) return;
        event.stopPropagation();
        onSelect();
        onMove(event);
      }}
      onDoubleClick={() => {
        if (clip.type === "text") onDoubleText();
      }}
    >
      {clip.type === "image" && url ? (
        <img
          className={styles.layerImg}
          src={url}
          alt=""
          draggable={false}
          style={{ objectFit: clip.objectFit, clipPath: crop }}
        />
      ) : null}
      {clip.type === "text" ? (
        <div
          className={styles.layerText}
          style={{
            fontFamily: `"${clip.fontFamily}", sans-serif`,
            fontSize: clip.fontSize,
            fontWeight: clip.fontWeight,
            fontStyle: clip.italic ? "italic" : "normal",
            textDecoration: clip.underline ? "underline" : "none",
            color: clip.color,
            textAlign: clip.align,
            lineHeight: clip.lineHeight,
            justifyContent:
              clip.align === "left"
                ? "flex-start"
                : clip.align === "right"
                  ? "flex-end"
                  : "center",
          }}
        >
          {clip.text}
        </div>
      ) : null}
    </div>
  );
}

function Handles({
  onDown,
}: {
  onDown: (mode: DragMode, event: React.PointerEvent) => void;
}) {
  const corners: DragMode[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
  const pos: Record<string, { left: string; top: string }> = {
    nw: { left: "0%", top: "0%" },
    n: { left: "50%", top: "0%" },
    ne: { left: "100%", top: "0%" },
    e: { left: "100%", top: "50%" },
    se: { left: "100%", top: "100%" },
    s: { left: "50%", top: "100%" },
    sw: { left: "0%", top: "100%" },
    w: { left: "0%", top: "50%" },
  };
  return (
    <>
      {corners.map((mode) => (
        <span
          key={mode}
          className={styles.handle}
          style={{
            left: pos[mode].left,
            top: pos[mode].top,
            transform: "translate(-50%, -50%)",
            cursor: `${mode}-resize`,
          }}
          onPointerDown={(event) => {
            event.stopPropagation();
            onDown(mode, event);
          }}
        />
      ))}
      <span
        className={styles.rotateHandle}
        onPointerDown={(event) => {
          event.stopPropagation();
          onDown("rotate", event);
        }}
      />
    </>
  );
}

export function PreviewCanvas({
  disabled,
}: {
  disabled: boolean;
}) {
  const document = useMediaEditorStore((s) => s.document) as MediaEditorDocument | null;
  const currentTime = useMediaEditorStore((s) => s.currentTime);
  const selectedClipId = useMediaEditorStore((s) => s.selectedClipId);
  const previewZoom = useMediaEditorStore((s) => s.previewZoom);
  const selectClip = useMediaEditorStore((s) => s.selectClip);
  const patchClip = useMediaEditorStore((s) => s.patchClip);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(0.2);
  const [guides, setGuides] = useState<{ x?: number; y?: number }>({});
  const drag = useRef<{
    mode: DragMode;
    id: string;
    startX: number;
    startY: number;
    clip: MediaClip;
  } | null>(null);

  useEffect(() => {
    ensureGoogleFonts();
  }, []);

  useEffect(() => {
    const node = wrapRef.current;
    if (!node || !document) return;
    const frame = ASPECT_SIZE[document.aspect];
    const measure = () => {
      const rect = node.getBoundingClientRect();
      const scale = Math.min(rect.width / frame.width, rect.height / frame.height);
      setFit(Math.max(0.05, scale * previewZoom));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [document, previewZoom]);

  if (!document) return null;
  const frame = ASPECT_SIZE[document.aspect];
  const visible = clipsAtTime(document, currentTime)
    .filter((clip) => clip.type !== "audio")
    .sort(
      (a, b) => visualZIndex(document, a.trackId) - visualZIndex(document, b.trackId)
    );
  const selected = visible.find((clip) => clip.id === selectedClipId);

  const toLocal = (event: PointerEvent | React.PointerEvent) => {
    const node = wrapRef.current?.querySelector("[data-comp]") as HTMLElement | null;
    if (!node) return { x: 0, y: 0 };
    const rect = node.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) / fit,
      y: (event.clientY - rect.top) / fit,
    };
  };

  const startDrag = (mode: DragMode, id: string, event: React.PointerEvent) => {
    const clip = document.clips.find((item) => item.id === id);
    if (!clip || disabled) return;
    event.preventDefault();
    drag.current = {
      mode,
      id,
      startX: event.clientX,
      startY: event.clientY,
      clip: { ...clip },
    };
    const move = (next: PointerEvent) => {
      const origin = drag.current;
      if (!origin) return;
      const dx = (next.clientX - origin.startX) / fit;
      const dy = (next.clientY - origin.startY) / fit;
      const base = origin.clip;
      let patch: Partial<MediaClip> = {};
      if (origin.mode === "move") {
        let x = base.x + dx;
        let y = base.y + dy;
        const midX = frame.width / 2;
        const midY = frame.height / 2;
        const snap = 8;
        const gx: { x?: number; y?: number } = {};
        if (Math.abs(x + base.width / 2 - midX) < snap) {
          x = midX - base.width / 2;
          gx.x = midX;
        }
        if (Math.abs(y + base.height / 2 - midY) < snap) {
          y = midY - base.height / 2;
          gx.y = midY;
        }
        if (Math.abs(x) < snap) {
          x = 0;
          gx.x = 0;
        }
        if (Math.abs(y) < snap) {
          y = 0;
          gx.y = 0;
        }
        setGuides(gx);
        patch = { x, y };
      } else if (origin.mode === "rotate") {
        const cx = base.x + base.width / 2;
        const cy = base.y + base.height / 2;
        const local = toLocal(next);
        const angle = (Math.atan2(local.y - cy, local.x - cx) * 180) / Math.PI + 90;
        patch = { rotation: angle };
      } else {
        let { x, y, width, height } = base;
        if (origin.mode.includes("e")) width = Math.max(24, base.width + dx);
        if (origin.mode.includes("s")) height = Math.max(24, base.height + dy);
        if (origin.mode.includes("w")) {
          width = Math.max(24, base.width - dx);
          x = base.x + (base.width - width);
        }
        if (origin.mode.includes("n")) {
          height = Math.max(24, base.height - dy);
          y = base.y + (base.height - height);
        }
        patch = { x, y, width, height };
      }
      patchClip(id, patch, false);
    };
    const up = () => {
      const origin = drag.current;
      drag.current = null;
      setGuides({});
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      if (!origin) return;
      const latest = useMediaEditorStore
        .getState()
        .document?.clips.find((item) => item.id === origin.id);
      if (latest) patchClip(origin.id, latest, true);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  return (
    <div className={styles.stageBody} ref={wrapRef}>
      <div className={styles.stageFit}>
        <div
          data-comp
          className={styles.comp}
          style={{
            width: frame.width,
            height: frame.height,
            transform: `scale(${fit})`,
            transformOrigin: "center center",
          }}
          onPointerDown={() => selectClip(null)}
        >
          {visible.map((clip) => (
            <Layer
              key={clip.id}
              clip={{ ...clip }}
              selected={clip.id === selectedClipId}
              disabled={disabled}
              onSelect={() => selectClip(clip.id)}
              onMove={(event) => startDrag("move", clip.id, event)}
              onDoubleText={() => {
                const next = window.prompt("Текст", clip.text);
                if (next !== null) patchClip(clip.id, { text: next });
              }}
            />
          ))}
          {selected && !disabled ? (
            <div
              className={styles.layer}
              style={{
                left: selected.x,
                top: selected.y,
                width: selected.width,
                height: selected.height,
                transform: `rotate(${selected.rotation}deg)`,
                zIndex: 80,
                pointerEvents: "none",
                overflow: "visible",
              }}
            >
              <Handles
                onDown={(mode, event) => startDrag(mode, selected.id, event)}
              />
            </div>
          ) : null}
          {guides.x !== undefined ? (
            <span className={styles.guideX} style={{ left: guides.x }} />
          ) : null}
          {guides.y !== undefined ? (
            <span className={styles.guideY} style={{ top: guides.y }} />
          ) : null}
        </div>
      </div>
    </div>
  );
}
