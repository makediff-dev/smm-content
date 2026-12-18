"use client";

import { useRef } from "react";
import { Plus, Rectangle, TextT, Waveform } from "@phosphor-icons/react";
import { useAssetUrl } from "@/components/media-editor/use-asset-url";
import styles from "@/components/media-editor/media-editor.module.css";
import { ASSET_DRAG_TYPE } from "@/lib/media-editor/asset-drag";
import type { AssetKind } from "@/lib/media-editor/types";
import { useMediaEditorStore } from "@/stores/media-editor-store";

function AssetThumb({
  id,
  name,
  kind,
  disabled,
  onAdd,
}: {
  id: string;
  name: string;
  kind: AssetKind;
  disabled: boolean;
  onAdd: () => void;
}) {
  const url = useAssetUrl(id);
  return (
    <button
      type="button"
      className={kind === "audio" ? styles.assetAudio : styles.asset}
      disabled={disabled}
      draggable={!disabled}
      onDragStart={(event) => {
        event.dataTransfer.setData(ASSET_DRAG_TYPE[kind], id);
        event.dataTransfer.effectAllowed = "copy";
      }}
      onClick={onAdd}
      title={disabled ? name : `${name} — перетащите на дорожку или нажмите`}
    >
      {kind === "audio" ? <Waveform size={20} aria-hidden /> : url && <img src={url} alt="" draggable={false} />}
      <span className={kind === "audio" ? styles.audioAssetName : styles.assetName}>{name}</span>
    </button>
  );
}

export function LibraryPanel({ disabled }: { disabled: boolean }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const document = useMediaEditorStore((s) => s.document);
  const importFiles = useMediaEditorStore((s) => s.importFiles);
  const busy = useMediaEditorStore((s) => s.busy);
  const addAssetToTimeline = useMediaEditorStore((s) => s.addAssetToTimeline);
  const addText = useMediaEditorStore((s) => s.addText);
  const addShape = useMediaEditorStore((s) => s.addShape);

  if (!document) return null;

  return (
    <aside
      className={styles.library}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = disabled || busy ? "none" : "copy";
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        if (!disabled && !busy) void importFiles(event.dataTransfer.files);
      }}
    >
      <div className={styles.libraryBar}>
        <h3 className={styles.panelTitle}>Материалы</h3>
        <div className={styles.libraryActions}>
          <button
            type="button"
            className={styles.tab}
            disabled={disabled}
            onClick={addText}
          >
            <TextT size={14} />
            Текст
          </button>
          <button
            type="button"
            className={styles.tab}
            disabled={disabled}
            onClick={addShape}
          >
            <Rectangle size={14} />
            Фигура
          </button>
          <button
            type="button"
            className={styles.tab}
            disabled={disabled || Boolean(busy)}
            onClick={() => fileRef.current?.click()}
          >
            <Plus size={14} />
            Загрузить
          </button>
        </div>
      </div>
      <input
        ref={fileRef}
        className={styles.fileInput}
        type="file"
        accept="image/png,image/jpeg,image/webp,audio/mpeg,audio/wav,audio/mp4,.mp3,.wav,.m4a"
        multiple
        disabled={disabled || Boolean(busy)}
        onChange={(event) => {
          if (event.target.files) void importFiles(event.target.files);
          event.target.value = "";
        }}
      />
      <div className={styles.scroll}>
        {document.assets.length === 0 ? (
          <p className={styles.empty}>
            Загрузите PNG, JPG, WebP или аудио MP3, WAV, M4A, затем перетащите нужные файлы на дорожки.
          </p>
        ) : (
          <div className={styles.assetGrid}>
            {document.assets.map((asset) => (
              <AssetThumb
                key={asset.id}
                id={asset.id}
                name={asset.name}
                kind={asset.kind}
                disabled={disabled}
                onAdd={() => addAssetToTimeline(asset.id)}
              />
            ))}
          </div>
        )}
      </div>
    </aside>
  );
}
