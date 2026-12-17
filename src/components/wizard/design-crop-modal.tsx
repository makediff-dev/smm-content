"use client";

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import type { VisualKind } from "@/types";
import styles from "./design-step.module.css";

type Rect = { x: number; y: number; width: number; height: number };

export interface CropFormatTarget {
  id: VisualKind;
  width: number;
  height: number;
}

interface DesignCropModalProps {
  imageUrl: string;
  formats: CropFormatTarget[];
  stepCaption?: string;
  title?: string;
  promptPlaceholder?: string;
  generation?: {
    prompt: string;
    busy?: boolean;
    onPromptChange: (value: string) => void;
    onGenerate: (croppedUrl?: string) => void;
  };
  onCancel: () => void;
  onApply: (results: { kind: VisualKind; url: string; size: { width: number; height: number } }[]) => void;
}

const MIN_FRAME = 72;
const PAD = 0;
const HANDLE = 18;
const FRAME_PAD = 8;

type Corner = "tl" | "tr" | "bl" | "br";

function hitCorner(point: { x: number; y: number }, frame: Rect): Corner | null {
  const spots: { id: Corner; x: number; y: number }[] = [
    { id: "tl", x: frame.x, y: frame.y },
    { id: "tr", x: frame.x + frame.width, y: frame.y },
    { id: "bl", x: frame.x, y: frame.y + frame.height },
    { id: "br", x: frame.x + frame.width, y: frame.y + frame.height },
  ];
  for (const spot of spots) {
    if (Math.abs(point.x - spot.x) <= HANDLE && Math.abs(point.y - spot.y) <= HANDLE) {
      return spot.id;
    }
  }
  return null;
}

function resizeFromCorner(
  start: Rect,
  corner: Corner,
  dx: number,
  dy: number,
  aspect: number,
  stage: { width: number; height: number }
): Rect {
  const right = start.x + start.width;
  const bottom = start.y + start.height;
  const maxRight = stage.width - FRAME_PAD;
  const maxBottom = stage.height - FRAME_PAD;
  let width = start.width;
  let height = start.height;
  let x = start.x;
  let y = start.y;

  if (corner === "br" || corner === "tr") {
    width = Math.max(MIN_FRAME, start.width + dx);
  } else {
    width = Math.max(MIN_FRAME, start.width - dx);
  }
  if (corner === "br" || corner === "bl") {
    height = Math.max(MIN_FRAME / aspect, start.height + dy);
  } else {
    height = Math.max(MIN_FRAME / aspect, start.height - dy);
  }
  if (width / height > aspect) {
    width = height * aspect;
  } else {
    height = width / aspect;
  }

  if (corner === "br") {
    x = start.x;
    y = start.y;
  } else if (corner === "bl") {
    x = right - width;
    y = start.y;
  } else if (corner === "tr") {
    x = start.x;
    y = bottom - height;
  } else {
    x = right - width;
    y = bottom - height;
  }

  if (x < FRAME_PAD) {
    x = FRAME_PAD;
    width = right - x;
    height = width / aspect;
    if (corner === "tr" || corner === "tl") y = bottom - height;
  }
  if (y < FRAME_PAD) {
    y = FRAME_PAD;
    height = bottom - y;
    width = height * aspect;
    if (corner === "bl" || corner === "tl") x = right - width;
  }
  if (x + width > maxRight) {
    width = maxRight - x;
    height = width / aspect;
    if (corner === "tr" || corner === "tl") y = bottom - height;
  }
  if (y + height > maxBottom) {
    height = maxBottom - y;
    width = height * aspect;
    if (corner === "bl" || corner === "tl") x = right - width;
  }
  if (width < MIN_FRAME || height < MIN_FRAME / aspect) return start;
  return { x, y, width, height };
}

const clamp = (value: number, min: number, max: number) =>
  Math.min(Math.max(value, min), max);

function coverSize(boxW: number, boxH: number, imageW: number, imageH: number) {
  const boxRatio = boxW / boxH;
  const imageRatio = imageW / imageH;
  if (imageRatio > boxRatio) {
    const height = boxH;
    const width = height * imageRatio;
    return { width, height };
  }
  const width = boxW;
  const height = width / imageRatio;
  return { width, height };
}

function coverDraw(
  context: CanvasRenderingContext2D,
  image: HTMLImageElement,
  width: number,
  height: number
) {
  const imageRatio = image.naturalWidth / image.naturalHeight;
  const canvasRatio = width / height;
  let dw = width;
  let dh = height;
  let dx = 0;
  let dy = 0;
  if (imageRatio > canvasRatio) {
    dh = height;
    dw = dh * imageRatio;
    dx = (width - dw) / 2;
  } else {
    dw = width;
    dh = dw / imageRatio;
    dy = (height - dh) / 2;
  }
  context.drawImage(image, dx, dy, dw, dh);
}

function renderFilled(
  image: HTMLImageElement,
  frame: Rect,
  photo: Rect,
  output: { width: number; height: number }
) {
  const canvas = document.createElement("canvas");
  canvas.width = output.width;
  canvas.height = output.height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("canvas");
  const sx = output.width / frame.width;
  const sy = output.height / frame.height;
  context.fillStyle = "#cfcfd4";
  context.fillRect(0, 0, output.width, output.height);
  context.filter = "blur(48px) saturate(1.05)";
  coverDraw(context, image, output.width, output.height);
  context.filter = "none";
  context.drawImage(
    image,
    (photo.x - frame.x) * sx,
    (photo.y - frame.y) * sy,
    photo.width * sx,
    photo.height * sy
  );
  return canvas.toDataURL("image/jpeg", 0.92);
}

function centeredFrame(stageW: number, stageH: number, aspect: number): Rect {
  const maxW = Math.max(120, stageW - PAD * 2);
  const maxH = Math.max(120, stageH - PAD * 2);
  let width = maxW;
  let height = width / aspect;
  if (height > maxH) {
    height = maxH;
    width = height * aspect;
  }
  return {
    x: (stageW - width) / 2,
    y: (stageH - height) / 2,
    width,
    height,
  };
}

function photoInFrame(frame: Rect, imageW: number, imageH: number, zoom: number): Rect {
  const fit = coverSize(frame.width, frame.height, imageW, imageH);
  const width = fit.width * (zoom / 100);
  const height = fit.height * (zoom / 100);
  return {
    x: frame.x + (frame.width - width) / 2,
    y: frame.y + (frame.height - height) / 2,
    width,
    height,
  };
}

export function DesignCropModal({
  imageUrl,
  formats,
  stepCaption,
  title,
  promptPlaceholder,
  generation,
  onCancel,
  onApply,
}: DesignCropModalProps) {
  const primary = formats[0];
  const aspect = primary ? primary.width / primary.height : 1;
  const stageRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const drag = useRef<{
    mode: "photo" | "frame" | "resize";
    corner?: Corner;
    x: number;
    y: number;
    start: Rect;
  } | null>(null);
  const [stage, setStage] = useState({ width: 640, height: 360 });
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null);
  const [frame, setFrame] = useState<Rect | null>(null);
  const [photo, setPhoto] = useState<Rect | null>(null);
  const [zoom, setZoom] = useState(100);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const node = stageRef.current;
    if (!node) return;
    const read = () => {
      const next = {
        width: Math.max(320, node.clientWidth),
        height: Math.max(240, node.clientHeight),
      };
      setStage(next);
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!natural) return;
    const nextFrame = centeredFrame(stage.width, stage.height, aspect);
    setFrame(nextFrame);
    setPhoto(photoInFrame(nextFrame, natural.width, natural.height, zoom));
  }, [natural, stage.width, stage.height, aspect]);

  const applyZoom = (nextZoom: number) => {
    if (!frame || !natural || !photo) return;
    const clamped = clamp(nextZoom, 40, 220);
    setZoom(clamped);
    const fit = coverSize(frame.width, frame.height, natural.width, natural.height);
    const width = fit.width * (clamped / 100);
    const height = fit.height * (clamped / 100);
    const cx = photo.x + photo.width / 2;
    const cy = photo.y + photo.height / 2;
    setPhoto({
      x: cx - width / 2,
      y: cy - height / 2,
      width,
      height,
    });
  };

  const pointInStage = (event: ReactPointerEvent<HTMLElement>) => {
    const bounds = stageRef.current!.getBoundingClientRect();
    return {
      x: event.clientX - bounds.left,
      y: event.clientY - bounds.top,
    };
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!frame || !photo) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = pointInStage(event);
    const corner = hitCorner(point, frame);
    if (corner) {
      drag.current = {
        mode: "resize",
        corner,
        x: point.x,
        y: point.y,
        start: frame,
      };
      return;
    }
    const insideFrame =
      point.x >= frame.x &&
      point.x <= frame.x + frame.width &&
      point.y >= frame.y &&
      point.y <= frame.y + frame.height;
    const nextMode = insideFrame ? "frame" : "photo";
    drag.current = {
      mode: nextMode,
      x: point.x,
      y: point.y,
      start: nextMode === "photo" ? photo : frame,
    };
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current || !frame || !photo) return;
    const point = pointInStage(event);
    const dx = point.x - current.x;
    const dy = point.y - current.y;
    if (current.mode === "photo") {
      setPhoto({ ...photo, x: current.start.x + dx, y: current.start.y + dy });
      return;
    }
    if (current.mode === "frame") {
      setFrame({
        ...frame,
        x: clamp(current.start.x + dx, 8, stage.width - frame.width - 8),
        y: clamp(current.start.y + dy, 8, stage.height - frame.height - 8),
      });
      return;
    }
    if (!current.corner) return;
    setFrame(
      resizeFromCorner(current.start, current.corner, dx, dy, aspect, stage)
    );
  };

  const cropResults = () => {
    const image = imageRef.current;
    if (!image || !frame || !photo || !primary) return null;
    return formats.map((format, index) => {
      const useFrame =
        index === 0
          ? frame
          : centeredFrame(stage.width, stage.height, format.width / format.height);
      const usePhoto =
        index === 0 && natural
          ? photo
          : natural
            ? photoInFrame(useFrame, natural.width, natural.height, zoom)
            : photo;
      const url = renderFilled(image, useFrame, usePhoto, {
        width: format.width,
        height: format.height,
      });
      return {
        kind: format.id,
        url,
        size: { width: format.width, height: format.height },
      };
    });
  };

  const apply = async () => {
    setSaving(true);
    try {
      const results = cropResults();
      if (!results) return;
      onApply(results);
    } catch {
      onApply(
        formats.map((format) => ({
          kind: format.id,
          url: imageUrl,
          size: { width: format.width, height: format.height },
        }))
      );
    } finally {
      setSaving(false);
    }
  };

  const isGenerate = Boolean(generation);

  return (
    <Modal
      title={
        title ?? (isGenerate ? "Сгенерировать фотографию" : "Обрезать фотографию")
      }
      open
      wide
      closeButton
      onClose={onCancel}
      footer={
        isGenerate ? undefined : (
        <>
          <Button type="button" variant="ghost" onClick={onCancel}>
            Отмена
          </Button>
          <Button
            type="button"
            onClick={() => apply()}
            disabled={!frame || !photo || saving}
          >
            {saving ? "Дорисовываем…" : "Применить"}
          </Button>
        </>
        )
      }
    >
      {isGenerate ? (
        stepCaption ? <p className={styles.cropLead}>{stepCaption}</p> : null
      ) : (
      <p className={styles.cropLead}>
        {stepCaption ? `${stepCaption}. ` : ""}
        Перетащите жёлтую рамку, чтобы выбрать область. Фото двигается за серое поле. Размер — за любой угол.
      </p>
      )}
      <div
        ref={stageRef}
        className={styles.cropStage}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={() => {
          drag.current = null;
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          ref={imageRef}
          className={styles.cropPhoto}
          src={imageUrl}
          alt=""
          draggable={false}
          crossOrigin="anonymous"
          style={
            photo
              ? {
                  left: photo.x,
                  top: photo.y,
                  width: photo.width,
                  height: photo.height,
                }
              : undefined
          }
          onLoad={(event) => {
            const next = event.currentTarget;
            setNatural({
              width: next.naturalWidth || 1080,
              height: next.naturalHeight || 1080,
            });
          }}
        />
        {frame ? (
          <span
            className={styles.cropFrame}
            style={{
              left: frame.x,
              top: frame.y,
              width: frame.width,
              height: frame.height,
            }}
          >
            <span className={`${styles.cropHandle} ${styles.cropHandleTl}`} />
            <span className={`${styles.cropHandle} ${styles.cropHandleTr}`} />
            <span className={`${styles.cropHandle} ${styles.cropHandleBl}`} />
            <span className={`${styles.cropHandle} ${styles.cropHandleBr}`} />
          </span>
        ) : null}
      </div>
      <label className={styles.cropZoom}>
        <span>Масштаб фото</span>
        <input
          type="range"
          min={40}
          max={220}
          value={zoom}
          onChange={(event) => applyZoom(Number(event.target.value))}
        />
        <span className={styles.cropZoomValue}>{Math.round(zoom)}%</span>
      </label>
      {isGenerate ? null : (
      <p className={styles.cropHint}>
        По кнопке «Применить» ИИ дорисует только пустые поля внутри рамки. Результат появится
        отдельным вариантом.
      </p>
      )}
      {generation ? (
        <div className={styles.cropPrompt}>
          <label className={styles.cropPromptField}>
            <span>Промпт</span>
            <textarea
              value={generation.prompt}
              rows={3}
              placeholder={
                promptPlaceholder ?? "Опишите, какое фото сгенерировать"
              }
              disabled={generation.busy}
              onChange={(event) => generation.onPromptChange(event.target.value)}
            />
          </label>
          <div className={styles.cropPromptActions}>
            <Button
              type="button"
              disabled={generation.busy}
              onClick={() => {
                try {
                  generation.onGenerate(cropResults()?.[0]?.url);
                } catch {
                  generation.onGenerate();
                }
              }}
            >
              {generation.busy ? "Генерируем…" : "Сгенерировать"}
            </Button>
          </div>
        </div>
      ) : null}
    </Modal>
  );
}
