"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { Me } from "@/lib/types";

let cachedMe: Me | null | undefined;
const listeners = new Set<(m: Me | null) => void>();

export function publish(m: Me | null) {
  cachedMe = m;
  listeners.forEach((l) => l(m));
}

export function useMe(enabled = true): Me | null | undefined {
  const [me, setMe] = useState<Me | null | undefined>(cachedMe);
  useEffect(() => {
    listeners.add(setMe);
    if (enabled && cachedMe === undefined) {
      api<Me | null>("/auth/me")
        .then(publish)
        .catch(() => publish(null));
    }
    return () => {
      listeners.delete(setMe);
    };
  }, [enabled]);
  return me;
}

export function useRequireLogin() {
  const me = useMe();
  const router = useRouter();
  useEffect(() => {
    if (me === null) router.replace("/login");
  }, [me, router]);
  return me;
}

export const isReviewer = (m: Me | null | undefined) => !!m && m.role !== "REQUESTER";
export const canDecide = (m: Me) => ["PROCUREMENT", "EXECUTIVE", "ADMIN"].includes(m.role);
