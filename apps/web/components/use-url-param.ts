"use client";

import { useCallback, useEffect, useState } from "react";

/** A filter value mirrored into the query string so back, refresh and shared links keep it. */
export function useUrlParam<T extends string>(key: string, allowed: readonly T[], fallback: T): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(fallback);

  useEffect(() => {
    const fromUrl = new URLSearchParams(window.location.search).get(key);
    if (fromUrl && (allowed as readonly string[]).includes(fromUrl)) setValue(fromUrl as T);
  }, [key, allowed]);

  const update = useCallback(
    (next: T) => {
      setValue(next);
      const url = new URL(window.location.href);
      if (next === fallback) url.searchParams.delete(key);
      else url.searchParams.set(key, next);
      window.history.replaceState(window.history.state, "", url);
    },
    [key, fallback],
  );

  return [value, update];
}
