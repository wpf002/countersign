import type { Complete } from "@countersign/core";

/** Minimal Messages API client. No SDK dependency; 60s timeout; JSON-only responses expected. */
export function anthropicComplete(apiKey: string, model: string): Complete {
  return async (system, user) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 60_000);
    try {
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        signal: ctrl.signal,
        headers: {
          "content-type": "application/json",
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({ model, max_tokens: 4096, temperature: 0, system, messages: [{ role: "user", content: user }] }),
      });
      if (!res.ok) throw new Error(`Anthropic API ${res.status}: ${(await res.text()).slice(0, 300)}`);
      const body = (await res.json()) as { content?: { type: string; text?: string }[] };
      return (body.content ?? []).filter((c) => c.type === "text").map((c) => c.text ?? "").join("");
    } finally {
      clearTimeout(timer);
    }
  };
}
