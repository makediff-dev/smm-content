import type { AssetKind } from "@/lib/media-editor/types";

export const ASSET_DRAG_TYPE: Record<AssetKind, string> = {
  image: "application/x-smm-media-image",
  audio: "application/x-smm-media-audio",
};

export function draggedAssetKind(transfer: DataTransfer): AssetKind | null {
  if (transfer.types.includes(ASSET_DRAG_TYPE.image)) return "image";
  if (transfer.types.includes(ASSET_DRAG_TYPE.audio)) return "audio";
  return null;
}
