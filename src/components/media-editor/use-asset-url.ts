"use client";

import { useEffect, useState } from "react";
import { blobUrl } from "@/lib/media-editor/idb";

export function useAssetUrl(id?: string | null) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!id) {
      setUrl(null);
      return;
    }
    let alive = true;
    void blobUrl(id).then((next) => {
      if (alive) setUrl(next);
    });
    return () => {
      alive = false;
    };
  }, [id]);
  return url;
}
