"use client";

import { create } from "zustand";
import { generateId } from "@/lib/simulate-generation";
import { deleteBlob, saveBlob } from "@/lib/media-editor/idb";
import {
  canPlayAudioType,
  clipEnd,
  cloneDocument,
  defaultClip,
  emptyDocument,
  ensureTrack,
  isVisualType,
  projectDuration,
  readAudioMeta,
  readImageSize,
  snapPoints,
  snapTime,
  trackAcceptsAsset,
} from "@/lib/media-editor/helpers";
import type {
  MediaAspect,
  MediaAsset,
  MediaClip,
  MediaEditorDocument,
  MediaTrack,
  TrackKind,
} from "@/lib/media-editor/types";

const MAX_HISTORY = 80;
const SNAP = 0.12;

type PatchClip = Partial<Omit<MediaClip, "id">>;
type AssetPlacement = { trackId: string; start: number };
let activeImport: symbol | undefined;

interface EditorStore {
  document: MediaEditorDocument | null;
  currentTime: number;
  playing: boolean;
  selectedClipId: string | null;
  selectedTrackId: string | null;
  pxPerSecond: number;
  timelineHeight: number;
  trackHeights: Partial<Record<string, number>>;
  metaWidth: number;
  previewZoom: number;
  error: string | null;
  busy: string | null;
  past: MediaEditorDocument[];
  future: MediaEditorDocument[];
  dirty: boolean;
  load: (contentId: string, saved?: MediaEditorDocument | null) => void;
  setTime: (time: number) => void;
  setPlaying: (playing: boolean) => void;
  selectClip: (id: string | null) => void;
  selectTrack: (id: string | null) => void;
  setPxPerSecond: (value: number) => void;
  setTimelineHeight: (value: number) => void;
  setTrackHeight: (trackId: string, value: number) => void;
  setMetaWidth: (value: number) => void;
  setPreviewZoom: (value: number) => void;
  setAspect: (aspect: MediaAspect) => void;
  undo: () => void;
  redo: () => void;
  commit: (next: MediaEditorDocument) => void;
  patchClip: (id: string, patch: PatchClip, record?: boolean) => void;
  moveClip: (id: string, start: number, trackId?: string, record?: boolean) => void;
  resizeClip: (id: string, edge: "start" | "end", time: number, record?: boolean) => void;
  addTrack: (kind: TrackKind) => void;
  removeTrack: (id: string) => void;
  renameTrack: (id: string, name: string) => void;
  toggleTrack: (id: string, field: "locked" | "hidden") => void;
  reorderTrack: (id: string, toIndex: number, record?: boolean) => void;
  addText: () => void;
  addShape: () => void;
  importFiles: (files: FileList | File[], seedForContentId?: string) => Promise<void>;
  addNarrationAsset: (contentId: string, file: File) => Promise<MediaEditorDocument>;
  addAssetToTimeline: (assetId: string, placement?: AssetPlacement) => void;
  replaceImage: (clipId: string, assetId: string) => void;
  duplicateClip: () => void;
  splitClip: () => void;
  removeClip: () => void;
  bring: (direction: "front" | "back") => void;
  markSaved: () => void;
  clearError: () => void;
}

function withDuration(doc: MediaEditorDocument): MediaEditorDocument {
  return { ...doc, duration: projectDuration(doc) };
}

function placeAsset(doc: MediaEditorDocument, asset: MediaAsset, start: number, trackId?: string) {
  const track = trackId === undefined
    ? doc.tracks.find((item) => trackAcceptsAsset(item, asset.kind))
    : doc.tracks.find((item) => item.id === trackId);
  if ((trackId !== undefined && !track) || (track && !trackAcceptsAsset(track, asset.kind))) return;
  if (!Number.isFinite(start)) return;

  const prepared = track
    ? { doc, trackId: track.id }
    : ensureTrack(doc, asset.kind === "audio" ? "audio" : "visual",
        asset.kind === "audio" ? "Аудио" : "Изображения");
  if (!track && doc.tracks.some((item) => item.id === prepared.trackId)) return;

  const clip = defaultClip(asset.kind, prepared.trackId, Math.max(0, start), doc.aspect);
  clip.assetId = asset.id;
  if (asset.kind === "audio" && asset.duration) clip.duration = asset.duration;
  if (asset.kind === "image" && asset.width && asset.height) {
    const height = clip.width * asset.height / asset.width;
    clip.y += (clip.height - height) / 2;
    clip.height = height;
  }
  return { document: { ...prepared.doc, clips: [...prepared.doc.clips, clip] }, clip };
}

export const useMediaEditorStore = create<EditorStore>((set, get) => ({
  document: null,
  currentTime: 0,
  playing: false,
  selectedClipId: null,
  selectedTrackId: null,
  pxPerSecond: 72,
  timelineHeight: 180,
  trackHeights: {},
  metaWidth: 188,
  previewZoom: 1,
  error: null,
  busy: null,
  past: [],
  future: [],
  dirty: false,

  load: (contentId, saved) => {
    activeImport = undefined;
    const doc =
      saved && saved.contentId === contentId ? saved : emptyDocument(contentId);
    set({
      document: withDuration(doc),
      currentTime: 0,
      playing: false,
      selectedClipId: null,
      selectedTrackId: doc.tracks[0]?.id ?? null,
      trackHeights: {},
      past: [],
      future: [],
      dirty: false,
      error: null,
      busy: null,
    });
  },

  setTime: (time) => {
    const doc = get().document;
    if (!doc) return;
    set({ currentTime: Math.min(Math.max(0, time), doc.duration) });
  },
  setPlaying: (playing) => set({ playing }),
  selectClip: (id) => {
    const clip = get().document?.clips.find((item) => item.id === id);
    set({
      selectedClipId: id,
      selectedTrackId: clip?.trackId ?? get().selectedTrackId,
    });
  },
  selectTrack: (id) => set({ selectedTrackId: id, selectedClipId: null }),
  setPxPerSecond: (value) => set({ pxPerSecond: Math.min(220, Math.max(24, value)) }),
  setTimelineHeight: (value) => set({ timelineHeight: Math.max(84, value) }),
  setTrackHeight: (trackId, value) =>
    set((state) => ({
      trackHeights: {
        ...state.trackHeights,
        [trackId]: Math.min(280, Math.max(40, value)),
      },
    })),
  setMetaWidth: (value) =>
    set({ metaWidth: Math.min(360, Math.max(132, value)) }),
  setPreviewZoom: (value) => set({ previewZoom: Math.min(4, Math.max(0.25, value)) }),
  setAspect: (aspect) => {
    const doc = get().document;
    if (!doc) return;
    get().commit({ ...doc, aspect });
  },

  undo: () => {
    const { past, document, future } = get();
    if (!document || past.length === 0) return;
    const previous = past[past.length - 1];
    set({
      document: previous,
      past: past.slice(0, -1),
      future: [cloneDocument(document), ...future].slice(0, MAX_HISTORY),
      dirty: true,
      playing: false,
    });
  },
  redo: () => {
    const { future, document, past } = get();
    if (!document || future.length === 0) return;
    const next = future[0];
    set({
      document: next,
      future: future.slice(1),
      past: [...past, cloneDocument(document)].slice(-MAX_HISTORY),
      dirty: true,
      playing: false,
    });
  },
  commit: (next) => {
    const { document, past } = get();
    if (!document) {
      set({ document: withDuration(next), dirty: true });
      return;
    }
    set({
      document: withDuration(next),
      past: [...past, cloneDocument(document)].slice(-MAX_HISTORY),
      future: [],
      dirty: true,
    });
  },

  patchClip: (id, patch, record = true) => {
    const doc = get().document;
    if (!doc) return;
    const next = {
      ...doc,
      clips: doc.clips.map((clip) => (clip.id === id ? { ...clip, ...patch } : clip)),
    };
    if (record) get().commit(next);
    else set({ document: withDuration(next), dirty: true });
  },

  moveClip: (id, start, trackId, record = true) => {
    const doc = get().document;
    if (!doc) return;
    const clip = doc.clips.find((item) => item.id === id);
    if (!clip) return;
    const track = doc.tracks.find((item) => item.id === (trackId ?? clip.trackId));
    if (!track) return;
    if (track.kind === "audio" && clip.type !== "audio") return;
    if (track.kind === "visual" && clip.type === "audio") return;
    const snapped = snapTime(start, [...snapPoints(doc, id), get().currentTime], SNAP);
    get().patchClip(id, { start: snapped, trackId: track.id }, record);
  },

  resizeClip: (id, edge, time, record = true) => {
    const doc = get().document;
    if (!doc) return;
    const clip = doc.clips.find((item) => item.id === id);
    if (!clip) return;
    const snapped = snapTime(time, [...snapPoints(doc, id), get().currentTime], SNAP);
    if (edge === "start") {
      const end = clipEnd(clip);
      const start = Math.min(snapped, end - 0.2);
      const delta = start - clip.start;
      get().patchClip(
        id,
        {
          start,
          duration: end - start,
          trimStart: Math.max(0, clip.trimStart + delta),
        },
        record
      );
      return;
    }
    const duration = Math.max(0.2, snapped - clip.start);
    get().patchClip(id, { duration }, record);
  },

  addTrack: (kind) => {
    const doc = get().document;
    if (!doc) return;
    const track: MediaTrack = {
      id: generateId("track"),
      name: kind === "audio" ? "Аудио" : "Слой",
      kind,
      locked: false,
      hidden: false,
    };
    const tracks =
      kind === "audio"
        ? [...doc.tracks, track]
        : [
            ...doc.tracks.filter((item) => item.kind === "visual"),
            track,
            ...doc.tracks.filter((item) => item.kind === "audio"),
          ];
    get().commit({ ...doc, tracks });
    set({ selectedTrackId: track.id });
  },

  removeTrack: (id) => {
    const doc = get().document;
    if (!doc || doc.tracks.length <= 1) return;
    get().commit({
      ...doc,
      tracks: doc.tracks.filter((track) => track.id !== id),
      clips: doc.clips.filter((clip) => clip.trackId !== id),
    });
  },

  renameTrack: (id, name) => {
    const doc = get().document;
    if (!doc) return;
    get().commit({
      ...doc,
      tracks: doc.tracks.map((track) =>
        track.id === id ? { ...track, name } : track
      ),
    });
  },

  toggleTrack: (id, field) => {
    const doc = get().document;
    if (!doc) return;
    get().commit({
      ...doc,
      tracks: doc.tracks.map((track) =>
        track.id === id ? { ...track, [field]: !track[field] } : track
      ),
    });
  },

  reorderTrack: (id, toIndex, record = true) => {
    const doc = get().document;
    if (!doc) return;
    const from = doc.tracks.findIndex((track) => track.id === id);
    if (from < 0 || toIndex < 0 || toIndex >= doc.tracks.length || from === toIndex) {
      return;
    }
    const tracks = [...doc.tracks];
    const [track] = tracks.splice(from, 1);
    tracks.splice(toIndex, 0, track);
    if (record) get().commit({ ...doc, tracks });
    else set({ document: withDuration({ ...doc, tracks }), dirty: true });
  },

  addText: () => {
    const doc = get().document;
    if (!doc) return;
    const prepared = ensureTrack(doc, "visual", "Текст");
    const clip = defaultClip("text", prepared.trackId, get().currentTime, prepared.doc.aspect);
    get().commit({ ...prepared.doc, clips: [...prepared.doc.clips, clip] });
    set({ selectedClipId: clip.id, selectedTrackId: clip.trackId });
  },

  addShape: () => {
    const doc = get().document;
    if (!doc) return;
    const prepared = ensureTrack(doc, "visual", "Графика");
    const clip = defaultClip("shape", prepared.trackId, get().currentTime, prepared.doc.aspect);
    get().commit({ ...prepared.doc, clips: [...prepared.doc.clips, clip] });
    set({ selectedClipId: clip.id, selectedTrackId: clip.trackId });
  },

  importFiles: async (files, seedForContentId) => {
    const list = Array.from(files);
    const contentId = get().document?.contentId;
    if (!contentId || list.length === 0 || activeImport) return;
    if (seedForContentId !== undefined && seedForContentId !== contentId) return;

    const operation = Symbol();
    activeImport = operation;
    set({ busy: "Загрузка…", error: null });
    try {
      for (const file of list) {
        if (activeImport !== operation) return;
        const isImage = /^image\/(png|jpeg|jpg|webp)$/i.test(file.type);
        const isAudio = /^audio\/(mpeg|wav|x-wav|mp4|x-m4a|aac)$/i.test(file.type) ||
          /\.(mp3|wav|m4a)$/i.test(file.name);
        if (!isImage && !isAudio) {
          set({ error: `Формат «${file.name}» не поддерживается` });
          continue;
        }
        if (isAudio && file.type && !canPlayAudioType(file.type)) {
          set({ error: `Браузер не играет «${file.name}»` });
          continue;
        }
        const asset: MediaAsset = {
          id: generateId("asset"),
          kind: isImage ? "image" : "audio",
          name: file.name,
          mime: file.type || (isImage ? "image/jpeg" : "audio/mpeg"),
        };
        try {
          Object.assign(asset, isImage ? await readImageSize(file) : await readAudioMeta(file));
          if (activeImport !== operation) return;
          await saveBlob(asset.id, file);
          const current = get().document;
          if (!current || activeImport !== operation) {
            await deleteBlob(asset.id).catch(() => undefined);
            return;
          }
          const withAsset = { ...current, assets: [...current.assets, asset] };
          // Source slides preserve the initial montage; manual uploads are library-only.
          const seeded = seedForContentId ? placeAsset(withAsset, asset, get().currentTime) : undefined;
          get().commit(seeded?.document ?? withAsset);
          if (seeded) set({ selectedClipId: seeded.clip.id, selectedTrackId: seeded.clip.trackId });
        } catch (error) {
          if (activeImport === operation) {
            const reason = error instanceof Error ? `: ${error.message}` : "";
            set({ error: `Не удалось загрузить «${file.name}»${reason}` });
          }
        }
      }
    } finally {
      if (activeImport === operation) {
        activeImport = undefined;
        set({ busy: null });
      }
    }
  },

  addNarrationAsset: async (contentId, file) => {
    const meta = await readAudioMeta(file);
    if (get().document?.contentId !== contentId) {
      throw new Error("Задача монтажа сменилась. Сгенерируйте озвучку ещё раз.");
    }

    const id = generateId("asset");
    await saveBlob(id, file);
    const current = get().document;
    if (!current || current.contentId !== contentId) {
      await deleteBlob(id).catch(() => undefined);
      throw new Error("Задача монтажа сменилась. Сгенерируйте озвучку ещё раз.");
    }

    let name = "Озвучка.wav";
    for (let index = 2; current.assets.some((asset) => asset.name === name); index++) {
      name = `Озвучка ${index}.wav`;
    }
    const asset: MediaAsset = {
      id,
      kind: "audio",
      source: "narration",
      name,
      mime: file.type,
      ...meta,
    };
    const next = { ...current, assets: [asset, ...current.assets] };
    get().commit(next);
    return next;
  },

  addAssetToTimeline: (assetId, placement) => {
    const doc = get().document;
    if (!doc) return;
    const asset = doc.assets.find((item) => item.id === assetId);
    if (!asset) return;
    const result = placeAsset(doc, asset, placement?.start ?? get().currentTime, placement?.trackId);
    if (!result) return;
    get().commit(result.document);
    set({ selectedClipId: result.clip.id, selectedTrackId: result.clip.trackId });
  },

  replaceImage: (clipId, assetId) => {
    const doc = get().document;
    if (!doc) return;
    const asset = doc.assets.find((item) => item.id === assetId && item.kind === "image");
    if (!asset) return;
    get().patchClip(clipId, { assetId });
  },

  duplicateClip: () => {
    const { document, selectedClipId } = get();
    if (!document || !selectedClipId) return;
    const clip = document.clips.find((item) => item.id === selectedClipId);
    if (!clip) return;
    const copy = { ...clip, id: generateId("clip"), start: clip.start + 0.2 };
    get().commit({ ...document, clips: [...document.clips, copy] });
    set({ selectedClipId: copy.id });
  },

  splitClip: () => {
    const { document, selectedClipId, currentTime } = get();
    if (!document || !selectedClipId) return;
    const clip = document.clips.find((item) => item.id === selectedClipId);
    if (!clip) return;
    if (currentTime <= clip.start + 0.15 || currentTime >= clipEnd(clip) - 0.15) return;
    const leftDur = currentTime - clip.start;
    const right: MediaClip = {
      ...clip,
      id: generateId("clip"),
      start: currentTime,
      duration: clip.duration - leftDur,
      trimStart: clip.trimStart + leftDur,
    };
    get().commit({
      ...document,
      clips: document.clips.flatMap((item) =>
        item.id === clip.id ? [{ ...clip, duration: leftDur }, right] : [item]
      ),
    });
  },

  removeClip: () => {
    const { document, selectedClipId } = get();
    if (!document || !selectedClipId) return;
    get().commit({
      ...document,
      clips: document.clips.filter((clip) => clip.id !== selectedClipId),
    });
    set({ selectedClipId: null });
  },

  bring: (direction) => {
    const { document, selectedClipId } = get();
    if (!document || !selectedClipId) return;
    const clip = document.clips.find((item) => item.id === selectedClipId);
    if (!clip || !isVisualType(clip.type)) return;
    const visual = document.tracks.filter((track) => track.kind === "visual");
    const index = visual.findIndex((track) => track.id === clip.trackId);
    const target = direction === "front" ? index - 1 : index + 1;
    if (target < 0 || target >= visual.length) return;
    get().patchClip(selectedClipId, { trackId: visual[target].id });
  },

  markSaved: () => set({ dirty: false }),
  clearError: () => set({ error: null }),
}));
