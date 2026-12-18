import { clipsAtTime, visualZIndex } from "@/lib/media-editor/helpers";
import type { MediaClip, MediaEditorDocument } from "@/lib/media-editor/types";

/** Layers visible at `time`, top-most last. Use this for canvas preview and later MP4 export. */
export function visualLayersAtTime(
  document: MediaEditorDocument,
  time: number
): MediaClip[] {
  return clipsAtTime(document, time)
    .filter((clip) => clip.type !== "audio")
    .sort(
      (a, b) => visualZIndex(document, a.trackId) - visualZIndex(document, b.trackId)
    );
}

export function audioLayersAtTime(
  document: MediaEditorDocument,
  time: number
): MediaClip[] {
  return clipsAtTime(document, time).filter((clip) => clip.type === "audio");
}
