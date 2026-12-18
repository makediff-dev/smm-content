"use client";

import { useId, useRef, useState, type CSSProperties, type DragEvent } from "react";
import { DotsSixVertical, Eye, EyeSlash, Plus, Trash } from "@phosphor-icons/react";
import { useAssetUrl } from "@/components/media-editor/use-asset-url";
import styles from "@/components/media-editor/media-editor.module.css";
import { ASSET_DRAG_TYPE, draggedAssetKind } from "@/lib/media-editor/asset-drag";
import { clipEnd, cloneDocument, formatTimecode, trackAcceptsAsset } from "@/lib/media-editor/helpers";
import type { MediaClip, MediaTrack } from "@/lib/media-editor/types";
import { useMediaEditorStore } from "@/stores/media-editor-store";

function trackIdAtPoint(x: number, y: number) {
  const node = document.elementFromPoint(x, y);
  return node?.closest("[data-track-id]")?.getAttribute("data-track-id") ?? null;
}

function highlightTrack(id: string | null) {
  document.querySelectorAll("[data-track-id]").forEach((el) => {
    el.classList.toggle(styles.laneDrop, el.getAttribute("data-track-id") === id);
  });
}

function Wave({ peaks }: { peaks: number[] }) {
  const d = peaks
    .map((peak, index) => {
      const x = (index / peaks.length) * 100;
      const y = 50 - peak * 42;
      return `${index === 0 ? "M" : "L"}${x} ${y}`;
    })
    .join(" ");
  return (
    <svg className={styles.wave} viewBox="0 0 100 100" preserveAspectRatio="none">
      <path d={d} fill="none" stroke="#166534" strokeWidth="2" />
    </svg>
  );
}

function ClipView({
  clip,
  pps,
  selected,
  disabled,
}: {
  clip: MediaClip;
  pps: number;
  selected: boolean;
  disabled: boolean;
}) {
  const url = useAssetUrl(clip.type === "image" ? clip.assetId : null);
  const asset = useMediaEditorStore((s) =>
    s.document?.assets.find((item) => item.id === clip.assetId)
  );
  const selectClip = useMediaEditorStore((s) => s.selectClip);
  const moveClip = useMediaEditorStore((s) => s.moveClip);
  const resizeClip = useMediaEditorStore((s) => s.resizeClip);
  const kind =
    clip.type === "image"
      ? styles.clipImage
      : clip.type === "text"
        ? styles.clipText
        : clip.type === "shape"
          ? styles.clipShape
          : styles.clipAudio;
  const label =
    clip.type === "text"
      ? clip.text
      : clip.type === "shape"
        ? "Фигура"
        : asset?.name ?? "Клип";

  const startDrag = (mode: "move" | "start" | "end", event: React.PointerEvent) => {
    if (disabled) return;
    event.stopPropagation();
    event.preventDefault();
    selectClip(clip.id);
    const originX = event.clientX;
    const start = clip.start;
    const end = clipEnd(clip);
    const originDoc = cloneDocument(useMediaEditorStore.getState().document!);
    const target = event.currentTarget as HTMLElement;
    target.classList.add(styles.clipDragging);
    target.setPointerCapture(event.pointerId);

    const move = (next: PointerEvent) => {
      const dt = (next.clientX - originX) / pps;
      if (mode === "start") {
        resizeClip(clip.id, "start", start + dt, false);
        return;
      }
      if (mode === "end") {
        resizeClip(clip.id, "end", end + dt, false);
        return;
      }
      target.style.pointerEvents = "none";
      const overId = trackIdAtPoint(next.clientX, next.clientY) ?? clip.trackId;
      target.style.pointerEvents = "";
      highlightTrack(overId);
      moveClip(clip.id, start + dt, overId, false);
    };
    const up = () => {
      target.classList.remove(styles.clipDragging);
      highlightTrack(null);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      const latest = useMediaEditorStore
        .getState()
        .document?.clips.find((item) => item.id === clip.id);
      if (!latest) return;
      const changed =
        latest.start !== originDoc.clips.find((item) => item.id === clip.id)?.start ||
        latest.trackId !== clip.trackId;
      if (changed) {
        useMediaEditorStore.setState((state) => ({
          past: [...state.past, originDoc].slice(-80),
          future: [],
          dirty: true,
        }));
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  return (
    <div
      className={`${styles.clip} ${kind} ${selected ? styles.clipSelected : ""}`}
      style={{ left: clip.start * pps, width: Math.max(12, clip.duration * pps) }}
      onPointerDown={(event) => startDrag("move", event)}
    >
      {clip.type === "image" && url ? (
        <img className={styles.thumb} src={url} alt="" draggable={false} />
      ) : null}
      {clip.type === "audio" && asset?.peaks ? <Wave peaks={asset.peaks} /> : null}
      <span className={styles.clipLabel}>{label}</span>
      <span
        className={`${styles.edge} ${styles.edgeStart}`}
        onPointerDown={(event) => startDrag("start", event)}
      />
      <span
        className={`${styles.edge} ${styles.edgeEnd}`}
        onPointerDown={(event) => startDrag("end", event)}
      />
    </div>
  );
}

const DEFAULT_TRACK_HEIGHT = 56;

function TrackHeightHandle({ track, height }: { track: MediaTrack; height: number }) {
  const setTrackHeight = useMediaEditorStore((s) => s.setTrackHeight);
  const drag = useRef<{ pointerId: number; y: number; height: number } | null>(null);

  return (
    <div
      className={styles.rowSplit}
      role="separator"
      tabIndex={0}
      aria-orientation="horizontal"
      aria-label={`Высота дорожки «${track.name}»`}
      title={`Высота дорожки «${track.name}»`}
      onPointerDown={(event) => {
        event.stopPropagation();
        if (!event.isPrimary || event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.focus({ preventScroll: true });
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { pointerId: event.pointerId, y: event.clientY, height };
      }}
      onPointerMove={(event) => {
        const origin = drag.current;
        if (origin?.pointerId === event.pointerId) {
          setTrackHeight(track.id, origin.height + event.clientY - origin.y);
        }
      }}
      onLostPointerCapture={() => { drag.current = null; }}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
        event.preventDefault();
        setTrackHeight(track.id, height + (event.key === "ArrowDown" ? 8 : -8));
      }}
    />
  );
}

function TrackMeta({
  track,
  height,
  disabled,
  assetOver,
}: {
  track: MediaTrack;
  height: number;
  disabled: boolean;
  assetOver: boolean;
}) {
  const selectedTrackId = useMediaEditorStore((s) => s.selectedTrackId);
  const selectTrack = useMediaEditorStore((s) => s.selectTrack);
  const renameTrack = useMediaEditorStore((s) => s.renameTrack);
  const toggleTrack = useMediaEditorStore((s) => s.toggleTrack);
  const removeTrack = useMediaEditorStore((s) => s.removeTrack);
  const reorderTrack = useMediaEditorStore((s) => s.reorderTrack);
  const [renaming, setRenaming] = useState(false);
  const dragging = useRef(false);

  const startReorder = (event: React.PointerEvent) => {
    if (disabled) return;
    if (event.target instanceof HTMLInputElement) return;
    if ((event.target as HTMLElement).closest("button")) return;
    event.preventDefault();
    event.stopPropagation();
    selectTrack(track.id);
    dragging.current = true;
    const snapshot = useMediaEditorStore.getState().document;
    const originDoc = snapshot ? cloneDocument(snapshot) : null;
    const originIndex =
      snapshot?.tracks.findIndex((item) => item.id === track.id) ?? 0;
    const row = event.currentTarget as HTMLElement;
    row.classList.add(styles.trackDragging);
    row.setPointerCapture(event.pointerId);

    const move = (next: PointerEvent) => {
      row.style.pointerEvents = "none";
      const overId = trackIdAtPoint(next.clientX, next.clientY);
      row.style.pointerEvents = "";
      if (!overId || overId === track.id) return;
      highlightTrack(overId);
      const toIndex =
        useMediaEditorStore
          .getState()
          .document?.tracks.findIndex((item) => item.id === overId) ?? -1;
      if (toIndex >= 0) reorderTrack(track.id, toIndex, false);
    };
    const up = () => {
      dragging.current = false;
      row.classList.remove(styles.trackDragging);
      highlightTrack(null);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      const now =
        useMediaEditorStore
          .getState()
          .document?.tracks.findIndex((item) => item.id === track.id) ?? originIndex;
      if (originDoc && now !== originIndex) {
        useMediaEditorStore.setState((state) => ({
          past: [...state.past, originDoc].slice(-80),
          future: [],
          dirty: true,
        }));
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  return (
    <div
      className={`${styles.trackRow}${assetOver ? ` ${styles.assetDrop}` : ""}`}
      data-track-id={track.id}
      onPointerDown={startReorder}
      onClick={() => selectTrack(track.id)}
      style={{
        height,
        background: selectedTrackId === track.id ? "var(--accent-muted)" : undefined,
      }}
    >
      <DotsSixVertical size={16} weight="bold" aria-hidden />
      {renaming ? (
        <input
          className={styles.trackName}
          value={track.name}
          autoFocus
          disabled={disabled}
          onChange={(event) => renameTrack(track.id, event.target.value)}
          onBlur={() => setRenaming(false)}
          onKeyDown={(event) => {
            if (event.key === "Enter") setRenaming(false);
          }}
        />
      ) : (
        <span
          className={styles.trackName}
          title="Перетащите дорожку. Двойной клик — имя"
          onDoubleClick={() => {
            if (!disabled) setRenaming(true);
          }}
        >
          {track.name}
        </span>
      )}
      <button
        type="button"
        className={styles.iconBtn}
        title={track.hidden ? "Показать" : "Скрыть"}
        disabled={disabled}
        onClick={() => toggleTrack(track.id, "hidden")}
      >
        {track.hidden ? <EyeSlash size={14} /> : <Eye size={14} />}
      </button>
      <button
        type="button"
        className={styles.iconBtn}
        title="Удалить дорожку"
        disabled={disabled}
        onClick={() => removeTrack(track.id)}
      >
        <Trash size={14} />
      </button>
      <TrackHeightHandle track={track} height={height} />
    </div>
  );
}

export function Timeline({ disabled }: { disabled: boolean }) {
  const document = useMediaEditorStore((s) => s.document);
  const currentTime = useMediaEditorStore((s) => s.currentTime);
  const pxPerSecond = useMediaEditorStore((s) => s.pxPerSecond);
  const selectedClipId = useMediaEditorStore((s) => s.selectedClipId);
  const setTime = useMediaEditorStore((s) => s.setTime);
  const setPxPerSecond = useMediaEditorStore((s) => s.setPxPerSecond);
  const timelineHeight = useMediaEditorStore((s) => s.timelineHeight);
  const setTimelineHeight = useMediaEditorStore((s) => s.setTimelineHeight);
  const trackHeights = useMediaEditorStore((s) => s.trackHeights);
  const metaWidth = useMediaEditorStore((s) => s.metaWidth);
  const setMetaWidth = useMediaEditorStore((s) => s.setMetaWidth);
  const addTrack = useMediaEditorStore((s) => s.addTrack);
  const addAssetToTimeline = useMediaEditorStore((s) => s.addAssetToTimeline);
  const [assetOver, setAssetOver] = useState<string | null>(null);
  const bodyId = useId();
  const bodyRef = useRef<HTMLDivElement>(null);
  const lanesRef = useRef<HTMLDivElement>(null);
  const dockDrag = useRef<{ pointerId: number; y: number; height: number } | null>(null);

  const resizeBody = (height: number) => {
    const body = bodyRef.current;
    if (!body) return;
    const scrollbarHeight = body.offsetHeight - body.clientHeight;
    setTimelineHeight(Math.min(height, body.scrollHeight + scrollbarHeight));
  };

  const dragMetaWidth = (startX: number) => {
    const move = (event: PointerEvent) => setMetaWidth(metaWidth + event.clientX - startX);
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  if (!document) return null;
  const tracks = document.tracks.map((track) => ({
    track,
    height: trackHeights[track.id] ?? DEFAULT_TRACK_HEIGHT,
  }));
  const width = Math.max(640, document.duration * pxPerSecond + 80);
  const marks = [];
  for (let t = 0; t <= document.duration + 0.01; t += 1) {
    marks.push(t);
  }

  const timeAtX = (clientX: number) => {
    const node = lanesRef.current;
    if (!node) return 0;
    return Math.max(0, (clientX - node.getBoundingClientRect().left) / pxPerSecond);
  };

  const dropTrackId = (target: EventTarget) => {
    const row = target instanceof Element ? target.closest("[data-track-id]") : null;
    return row?.getAttribute("data-track-id");
  };

  const handleAssetDrop = (event: DragEvent<HTMLDivElement>, dropping: boolean) => {
    const kind = draggedAssetKind(event.dataTransfer);
    if (!kind && !event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    const trackId = dropTrackId(event.target);
    const track = document.tracks.find((item) => item.id === trackId);
    if (disabled || !kind || !track || !trackAcceptsAsset(track, kind)) {
      event.dataTransfer.dropEffect = "none";
      setAssetOver(null);
      return;
    }

    event.dataTransfer.dropEffect = "copy";
    if (!dropping) {
      setAssetOver(track.id);
      return;
    }
    setAssetOver(null);
    const assetId = event.dataTransfer.getData(ASSET_DRAG_TYPE[kind]);
    if (assetId) {
      const start = lanesRef.current?.contains(event.target as Node)
        ? timeAtX(event.clientX)
        : currentTime;
      addAssetToTimeline(assetId, { trackId: track.id, start });
    }
  };

  return (
    <section className={styles.timeline}>
      <div className={styles.timelineBar}>
        <button
          type="button"
          className={styles.tab}
          disabled={disabled}
          onClick={() => addTrack("visual")}
        >
          <Plus size={12} />
          Слой
        </button>
        <button
          type="button"
          className={styles.tab}
          disabled={disabled}
          onClick={() => addTrack("audio")}
        >
          <Plus size={12} />
          Аудио
        </button>
        <span className={styles.grow} />
        <div className={styles.zoomScale}>
          <span className={styles.label}>Масштаб</span>
          <input
            className={styles.zoomRange}
            type="range"
            min={24}
            max={180}
            value={pxPerSecond}
            aria-valuetext={`${Math.round((pxPerSecond / 72) * 100)}%`}
            style={
              {
                "--range-fill": `${((pxPerSecond - 24) / (180 - 24)) * 100}%`,
              } as CSSProperties
            }
            onChange={(event) => setPxPerSecond(Number(event.target.value))}
          />
          <span className={styles.zoomReadout}>
            {Math.round((pxPerSecond / 72) * 100)}%
          </span>
        </div>
      </div>
      <div
        id={bodyId}
        ref={bodyRef}
        className={styles.timelineBody}
        role="region"
        aria-label="Дорожки таймлайна"
        tabIndex={0}
        onDragOver={(event) => handleAssetDrop(event, false)}
        onDrop={(event) => handleAssetDrop(event, true)}
        onDragLeave={(event) => {
          if (!(event.relatedTarget instanceof Node) ||
              !event.currentTarget.contains(event.relatedTarget)) setAssetOver(null);
        }}
        style={
          {
            "--meta-w": `${metaWidth}px`,
            "--timeline-h": `${timelineHeight}px`,
          } as CSSProperties
        }
      >
        <div className={styles.trackMeta}>
          <div className={styles.ruler} />
          {tracks.map(({ track, height }) => (
            <TrackMeta key={track.id} track={track} height={height} disabled={disabled} assetOver={assetOver === track.id} />
          ))}
          <div
            className={styles.metaSplit}
            title="Ширина списка дорожек"
            onPointerDown={(event) => {
              event.preventDefault();
              event.stopPropagation();
              dragMetaWidth(event.clientX);
            }}
          />
        </div>
        <div
          className={styles.lanes}
          ref={lanesRef}
          style={{ width, ["--pps" as string]: `${pxPerSecond}px` }}
          onPointerDown={(event) => {
            if ((event.target as HTMLElement).closest(`.${styles.clip}`)) return;
            setTime(timeAtX(event.clientX));
          }}
        >
          <div className={styles.ruler} style={{ width }}>
            {marks.map((mark) => (
              <span
                key={mark}
                className={styles.rulerMark}
                style={{ left: mark * pxPerSecond }}
              >
                {formatTimecode(mark).slice(0, 5)}
              </span>
            ))}
          </div>
          {tracks.map(({ track, height }) => (
            <div
              key={track.id}
              className={`${styles.lane}${assetOver === track.id ? ` ${styles.assetDrop}` : ""}`}
              data-track-id={track.id}
              style={{ width, height }}
            >
              <TrackHeightHandle track={track} height={height} />
              {document.clips
                .filter((clip) => clip.trackId === track.id)
                .map((clip) => (
                  <ClipView
                    key={clip.id}
                    clip={clip}
                    pps={pxPerSecond}
                    selected={clip.id === selectedClipId}
                    disabled={disabled}
                  />
                ))}
            </div>
          ))}
          <div
            className={styles.playhead}
            style={{ left: currentTime * pxPerSecond }}
          >
            <span className={styles.playheadHead} />
          </div>
        </div>
      </div>
      <div
        className={styles.dockSplit}
        role="separator"
        tabIndex={0}
        aria-orientation="horizontal"
        aria-label="Высота области дорожек"
        aria-controls={bodyId}
        title="Высота области дорожек"
        onPointerDown={(event) => {
          if (!event.isPrimary || event.button !== 0 || !bodyRef.current) return;
          event.preventDefault();
          event.currentTarget.setPointerCapture(event.pointerId);
          dockDrag.current = {
            pointerId: event.pointerId,
            y: event.clientY,
            height: bodyRef.current.offsetHeight,
          };
        }}
        onPointerMove={(event) => {
          const drag = dockDrag.current;
          if (drag?.pointerId === event.pointerId) {
            resizeBody(drag.height + event.clientY - drag.y);
          }
        }}
        onLostPointerCapture={() => { dockDrag.current = null; }}
        onKeyDown={(event) => {
          if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
          event.preventDefault();
          if (bodyRef.current) {
            resizeBody(bodyRef.current.offsetHeight + (event.key === "ArrowDown" ? 16 : -16));
          }
        }}
      />
    </section>
  );
}
