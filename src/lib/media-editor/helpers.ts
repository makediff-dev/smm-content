import { generateId } from "@/lib/simulate-generation";
import {
  ASPECT_SIZE,
  DEFAULT_CROP,
  DEFAULT_PLAQUE,
  type AssetKind,
  type ClipType,
  type MediaAspect,
  type MediaClip,
  type MediaEditorDocument,
  type MediaTrack,
  type TrackKind,
} from "@/lib/media-editor/types";

export function emptyDocument(contentId: string): MediaEditorDocument {
  const overlay: MediaTrack = {
    id: generateId("track"),
    name: "Текст",
    kind: "visual",
    locked: false,
    hidden: false,
  };
  const images: MediaTrack = {
    id: generateId("track"),
    name: "Изображения",
    kind: "visual",
    locked: false,
    hidden: false,
  };
  const audio: MediaTrack = {
    id: generateId("track"),
    name: "Аудио",
    kind: "audio",
    locked: false,
    hidden: false,
  };
  return {
    contentId,
    aspect: "9:16",
    fps: 30,
    duration: 15,
    tracks: [overlay, images, audio],
    clips: [],
    assets: [],
  };
}

export function cloneDocument(doc: MediaEditorDocument): MediaEditorDocument {
  return structuredClone(doc);
}

export function clipEnd(clip: MediaClip) {
  return clip.start + clip.duration;
}

export function projectDuration(doc: MediaEditorDocument) {
  const last = doc.clips.reduce((max, clip) => Math.max(max, clipEnd(clip)), 0);
  return Math.max(doc.duration, last, 5);
}

export function formatTimecode(seconds: number) {
  const safe = Math.max(0, seconds);
  const m = Math.floor(safe / 60);
  const s = Math.floor(safe % 60);
  const cs = Math.floor((safe % 1) * 100);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}

export function visualTracks(doc: MediaEditorDocument) {
  return doc.tracks.filter((track) => track.kind === "visual");
}

export function clipsAtTime(doc: MediaEditorDocument, time: number) {
  const hidden = new Set(
    doc.tracks.filter((track) => track.hidden).map((track) => track.id)
  );
  return doc.clips.filter(
    (clip) =>
      !hidden.has(clip.trackId) &&
      time >= clip.start &&
      time < clip.start + clip.duration
  );
}

export function visualZIndex(doc: MediaEditorDocument, trackId: string) {
  const visual = visualTracks(doc);
  const index = visual.findIndex((track) => track.id === trackId);
  if (index < 0) return 0;
  return (visual.length - index) * 10;
}

export function defaultClip(
  type: ClipType,
  trackId: string,
  start: number,
  aspect: MediaAspect
): MediaClip {
  const frame = ASPECT_SIZE[aspect];
  const isText = type === "text";
  const isShape = type === "shape";
  const isAudio = type === "audio";
  const width = isAudio ? 0 : isText ? Math.round(frame.width * 0.7) : Math.round(frame.width * 0.42);
  const height = isAudio ? 0 : isText ? 120 : Math.round(frame.height * 0.28);
  return {
    id: generateId("clip"),
    trackId,
    type,
    start,
    duration: isAudio ? 4 : 4,
    trimStart: 0,
    objectFit: "cover",
    crop: { ...DEFAULT_CROP },
    x: isAudio ? 0 : Math.round((frame.width - width) / 2),
    y: isAudio ? 0 : isText ? Math.round(frame.height * 0.18) : Math.round((frame.height - height) / 2),
    width,
    height,
    rotation: 0,
    opacity: 1,
    text: isText ? "Новый текст" : "",
    fontFamily: "Inter",
    fontSize: 64,
    fontWeight: 600,
    italic: false,
    underline: false,
    color: "#ffffff",
    align: "center",
    lineHeight: 1.2,
    plaque: { ...DEFAULT_PLAQUE, enabled: isText },
    fill: isShape ? "#111111" : "#ffffff",
    radius: isShape ? 16 : 0,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
  };
}

export function snapTime(
  value: number,
  others: number[],
  threshold: number
) {
  let next = Math.max(0, value);
  let best = threshold;
  for (const edge of others) {
    const delta = Math.abs(next - edge);
    if (delta < best) {
      best = delta;
      next = edge;
    }
  }
  return next;
}

export function snapPoints(doc: MediaEditorDocument, exceptId?: string) {
  const points = [0];
  for (const clip of doc.clips) {
    if (clip.id === exceptId) continue;
    points.push(clip.start, clipEnd(clip));
  }
  return points;
}

export function ensureTrack(
  doc: MediaEditorDocument,
  kind: TrackKind,
  name: string
): { doc: MediaEditorDocument; trackId: string } {
  const existing = doc.tracks.find((track) => track.kind === kind);
  if (existing) return { doc, trackId: existing.id };
  const track: MediaTrack = {
    id: generateId("track"),
    name,
    kind,
    locked: false,
    hidden: false,
  };
  const tracks =
    kind === "audio"
      ? [...doc.tracks, track]
      : [...doc.tracks.filter((item) => item.kind === "visual"), track, ...doc.tracks.filter((item) => item.kind === "audio")];
  return { doc: { ...doc, tracks }, trackId: track.id };
}

export function isVisualType(type: ClipType) {
  return type === "image" || type === "text" || type === "shape";
}

export function trackAcceptsAsset(track: MediaTrack, kind: AssetKind) {
  return !track.locked && track.kind === (kind === "audio" ? "audio" : "visual");
}

export async function readImageSize(file: File) {
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const node = new Image();
      node.onload = () => resolve(node);
      node.onerror = () => reject(new Error("Не удалось прочитать изображение"));
      node.src = url;
    });
    return { width: image.naturalWidth, height: image.naturalHeight };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function readAudioMeta(file: File) {
  const buffer = await file.arrayBuffer();
  const ctx = new AudioContext();
  try {
    const audio = await ctx.decodeAudioData(buffer.slice(0));
    const channel = audio.getChannelData(0);
    const bins = 180;
    const size = Math.max(1, Math.floor(channel.length / bins));
    const peaks: number[] = [];
    for (let i = 0; i < bins; i += 1) {
      let max = 0;
      const start = i * size;
      for (let j = 0; j < size && start + j < channel.length; j += 1) {
        max = Math.max(max, Math.abs(channel[j + start]));
      }
      peaks.push(max);
    }
    return { duration: audio.duration, peaks };
  } finally {
    await ctx.close();
  }
}

export function canPlayAudioType(mime: string) {
  const audio = document.createElement("audio");
  const result = audio.canPlayType(mime);
  return result === "probably" || result === "maybe";
}
