"use client";

import { useEffect, useRef } from "react";
import {
  Minus,
  Pause,
  Play,
  Plus,
  SkipBack,
  SkipForward,
} from "@phosphor-icons/react";
import { InspectorPanel } from "@/components/media-editor/inspector-panel";
import { LibraryPanel } from "@/components/media-editor/library-panel";
import { PreviewCanvas } from "@/components/media-editor/preview-canvas";
import { Timeline } from "@/components/media-editor/timeline";
import styles from "@/components/media-editor/media-editor.module.css";
import { blobUrl } from "@/lib/media-editor/idb";
import { clipEnd, formatTimecode } from "@/lib/media-editor/helpers";
import type { MediaEditorDocument } from "@/lib/media-editor/types";
import { useMediaEditorStore } from "@/stores/media-editor-store";

interface MediaEditorProps {
  contentId: string;
  saved?: MediaEditorDocument | null;
  canEdit: boolean;
  seedImageUrls?: string[];
  onSave: (document: MediaEditorDocument) => void;
}

function usePlayback() {
  const playing = useMediaEditorStore((s) => s.playing);
  const setPlaying = useMediaEditorStore((s) => s.setPlaying);
  const setTime = useMediaEditorStore((s) => s.setTime);
  const timeRef = useRef(0);
  const audios = useRef<Map<string, HTMLAudioElement>>(new Map());

  useEffect(() => {
    timeRef.current = useMediaEditorStore.getState().currentTime;
  });

  useEffect(() => {
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const state = useMediaEditorStore.getState();
      const doc = state.document;
      if (!doc || !state.playing) return;
      const dt = (now - last) / 1000;
      last = now;
      const next = Math.min(doc.duration, timeRef.current + dt);
      timeRef.current = next;
      state.setTime(next);
      for (const clip of doc.clips.filter((item) => item.type === "audio")) {
        const el = audios.current.get(clip.id);
        if (!el) continue;
        const local = next - clip.start + clip.trimStart;
        const inside = next >= clip.start && next < clipEnd(clip);
        if (!inside) {
          if (!el.paused) el.pause();
          continue;
        }
        const fadeIn = clip.fadeIn > 0 ? Math.min(1, local / clip.fadeIn) : 1;
        const remain = clipEnd(clip) - next;
        const fadeOut = clip.fadeOut > 0 ? Math.min(1, remain / clip.fadeOut) : 1;
        el.volume = clip.muted ? 0 : clip.volume * fadeIn * fadeOut;
        if (el.paused) {
          el.currentTime = Math.max(0, local);
          void el.play().catch(() => undefined);
        }
      }
      if (next >= doc.duration) {
        state.setPlaying(false);
        return;
      }
      frame = requestAnimationFrame(tick);
    };
    if (playing) {
      last = performance.now();
      frame = requestAnimationFrame(tick);
    } else {
      audios.current.forEach((el) => el.pause());
    }
    return () => cancelAnimationFrame(frame);
  }, [playing, setPlaying, setTime]);

  useEffect(() => {
    const doc = useMediaEditorStore.getState().document;
    if (!doc) return;
    let cancelled = false;
    const sync = async () => {
      for (const clip of doc.clips.filter((item) => item.type === "audio" && item.assetId)) {
        if (audios.current.has(clip.id) || !clip.assetId) continue;
        const url = await blobUrl(clip.assetId);
        if (!url || cancelled) continue;
        const el = new Audio(url);
        el.preload = "auto";
        audios.current.set(clip.id, el);
      }
    };
    void sync();
    return () => {
      cancelled = true;
    };
  }, [playing]);
}

export function MediaEditor({
  contentId,
  saved,
  canEdit,
  seedImageUrls = [],
  onSave,
}: MediaEditorProps) {
  const load = useMediaEditorStore((s) => s.load);
  const importFiles = useMediaEditorStore((s) => s.importFiles);
  const document = useMediaEditorStore((s) => s.document);
  const currentTime = useMediaEditorStore((s) => s.currentTime);
  const playing = useMediaEditorStore((s) => s.playing);
  const setPlaying = useMediaEditorStore((s) => s.setPlaying);
  const setTime = useMediaEditorStore((s) => s.setTime);
  const setPreviewZoom = useMediaEditorStore((s) => s.setPreviewZoom);
  const previewZoom = useMediaEditorStore((s) => s.previewZoom);
  const undo = useMediaEditorStore((s) => s.undo);
  const redo = useMediaEditorStore((s) => s.redo);
  const duplicateClip = useMediaEditorStore((s) => s.duplicateClip);
  const splitClip = useMediaEditorStore((s) => s.splitClip);
  const removeClip = useMediaEditorStore((s) => s.removeClip);
  const error = useMediaEditorStore((s) => s.error);
  const busy = useMediaEditorStore((s) => s.busy);
  const dirty = useMediaEditorStore((s) => s.dirty);
  const markSaved = useMediaEditorStore((s) => s.markSaved);
  const clearError = useMediaEditorStore((s) => s.clearError);

  usePlayback();

  useEffect(() => {
    load(contentId, saved ?? null);
  }, [contentId, load]);

  const seeded = useRef(false);
  useEffect(() => {
    if (seeded.current || saved?.assets.length) return;
    if (seedImageUrls.length === 0) return;
    seeded.current = true;
    void (async () => {
      const files: File[] = [];
      for (const [index, url] of seedImageUrls.entries()) {
        try {
          const response = await fetch(url);
          const blob = await response.blob();
          const type = blob.type || "image/jpeg";
          if (!type.startsWith("image/")) continue;
          files.push(new File([blob], `кадр-${index + 1}.jpg`, { type }));
        } catch {
          /* skip broken seed */
        }
      }
      if (files.length) await importFiles(files, contentId);
    })();
  }, [contentId, importFiles, saved?.assets.length, seedImageUrls]);

  useEffect(() => {
    if (!dirty || !document) return;
    const timer = window.setTimeout(() => {
      onSave(document);
      markSaved();
    }, 700);
    return () => window.clearTimeout(timer);
  }, [dirty, document, markSaved, onSave]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const typing =
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLTextAreaElement;
      if (event.code === "Space" && !typing) {
        event.preventDefault();
        setPlaying(!useMediaEditorStore.getState().playing);
      }
      if ((event.metaKey || event.ctrlKey) && event.code === "KeyZ") {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
      }
      if ((event.metaKey || event.ctrlKey) && event.code === "KeyY") {
        event.preventDefault();
        redo();
      }
      if (event.code === "Delete" || event.code === "Backspace") {
        if (!typing && canEdit) removeClip();
      }
      if ((event.metaKey || event.ctrlKey) && event.code === "KeyD" && canEdit) {
        event.preventDefault();
        duplicateClip();
      }
      if (event.code === "KeyS" && !typing && canEdit && !event.metaKey && !event.ctrlKey) {
        splitClip();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [canEdit, duplicateClip, redo, removeClip, setPlaying, splitClip, undo]);

  const disabled = !canEdit;

  return (
    <div className={styles.root}>
      <section className={styles.stage}>
        {error ? (
          <div className={styles.error}>
            {error}
            <button type="button" className={styles.tab} onClick={clearError}>
              Закрыть
            </button>
          </div>
        ) : null}
        {busy ? <div className={styles.busy}>{busy}</div> : null}
        <PreviewCanvas disabled={disabled} />
        <div className={styles.toolbar}>
          <button
            type="button"
            className={styles.iconBtn}
            title="В начало"
            onClick={() => setTime(0)}
          >
            <SkipBack size={16} weight="fill" />
          </button>
          <button
            type="button"
            className={styles.iconBtn}
            title={playing ? "Пауза" : "Воспроизведение"}
            onClick={() => setPlaying(!playing)}
          >
            {playing ? <Pause size={18} weight="fill" /> : <Play size={18} weight="fill" />}
          </button>
          <button
            type="button"
            className={styles.iconBtn}
            title="В конец"
            onClick={() => setTime(document?.duration ?? 0)}
          >
            <SkipForward size={16} weight="fill" />
          </button>
          <span className={styles.time}>
            {formatTimecode(currentTime)} / {formatTimecode(document?.duration ?? 0)}
          </span>
          <span className={styles.grow} />
          <div className={styles.zoomGroup} role="group" aria-label="Масштаб">
            <button
              type="button"
              className={styles.zoomIcon}
              disabled={previewZoom <= 0.25}
              title="Уменьшить"
              aria-label="Уменьшить"
              onClick={() => setPreviewZoom(previewZoom - 0.1)}
            >
              <Minus size={14} weight="bold" />
            </button>
            <span className={styles.zoomValue} title="Масштаб">
              {Math.round(previewZoom * 100)}%
            </span>
            <button
              type="button"
              className={styles.zoomIcon}
              disabled={previewZoom >= 4}
              title="Увеличить"
              aria-label="Увеличить"
              onClick={() => setPreviewZoom(previewZoom + 0.1)}
            >
              <Plus size={14} weight="bold" />
            </button>
          </div>
        </div>
      </section>
      <InspectorPanel disabled={disabled} />
      <Timeline disabled={disabled} />
      <LibraryPanel disabled={disabled} />
    </div>
  );
}
