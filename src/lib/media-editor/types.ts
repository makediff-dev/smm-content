export type MediaAspect = "16:9" | "9:16" | "1:1";
export type TrackKind = "visual" | "audio";
export type ClipType = "image" | "text" | "shape" | "audio";
export type ObjectFitMode = "cover" | "contain";
export type TextAlign = "left" | "center" | "right";
export type AssetKind = "image" | "audio";

export interface MediaAsset {
  id: string;
  kind: AssetKind;
  name: string;
  mime: string;
  source?: "narration";
  duration?: number;
  width?: number;
  height?: number;
  peaks?: number[];
}

export interface MediaTrack {
  id: string;
  name: string;
  kind: TrackKind;
  locked: boolean;
  hidden: boolean;
}

export interface ClipTransform {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  opacity: number;
}

export interface TextPlaque {
  enabled: boolean;
  color: string;
  opacity: number;
  padX: number;
  padY: number;
  radius: number;
}

export interface MediaClip extends ClipTransform {
  id: string;
  trackId: string;
  type: ClipType;
  start: number;
  duration: number;
  trimStart: number;
  assetId?: string;
  objectFit: ObjectFitMode;
  crop: { x: number; y: number; w: number; h: number };
  text: string;
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  italic?: boolean;
  underline?: boolean;
  color: string;
  align: TextAlign;
  lineHeight: number;
  plaque: TextPlaque;
  fill: string;
  radius: number;
  volume: number;
  muted: boolean;
  fadeIn: number;
  fadeOut: number;
}

export interface MediaEditorDocument {
  contentId: string;
  aspect: MediaAspect;
  fps: number;
  duration: number;
  tracks: MediaTrack[];
  clips: MediaClip[];
  assets: MediaAsset[];
}

export interface MediaEditorState {
  document: MediaEditorDocument | null;
  currentTime: number;
  playing: boolean;
  selectedClipId: string | null;
  selectedTrackId: string | null;
  pxPerSecond: number;
  timelineHeight: number;
  previewZoom: number;
  error: string | null;
  busy: string | null;
}

export const ASPECT_SIZE: Record<MediaAspect, { width: number; height: number }> = {
  "16:9": { width: 1920, height: 1080 },
  "9:16": { width: 1080, height: 1920 },
  "1:1": { width: 1080, height: 1080 },
};

export const DEFAULT_PLAQUE: TextPlaque = {
  enabled: false,
  color: "#000000",
  opacity: 0.55,
  padX: 16,
  padY: 10,
  radius: 8,
};

export const DEFAULT_CROP = { x: 0, y: 0, w: 100, h: 100 };
