"use client";

import { useCallback, useEffect, useState } from "react";
import { api, when } from "@/lib/api";
import { Icon } from "./icons";
import { Skeleton, useDialogFocus } from "./primitives";

interface Notice { id: string; subject: string; body: string; at: string; unread: boolean }
interface Feed { unread: number; items: Notice[] }

const MAX_BADGE = 9;

/** Bell with an unread count; refreshes whenever the route changes. */
export function NotificationBell({ path }: { path: string }) {
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    api<Feed>("/notifications")
      .then((f) => setUnread(f.unread))
      .catch(() => setUnread(0));
  }, [path]);

  const markSeen = useCallback(() => setUnread(0), []);
  const label = unread ? `Notifications, ${unread} unread` : "Notifications";
  return (
    <>
      <button className="btn quiet icon bell" aria-label={label} title="Notifications" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <Icon name="bell" />
        {unread > 0 && (
          <span className="bell-count tnum" aria-hidden="true">
            {unread > MAX_BADGE ? `${MAX_BADGE}+` : unread}
          </span>
        )}
      </button>
      {open && <Tray close={() => setOpen(false)} onSeen={markSeen} />}
    </>
  );
}

function Tray({ close, onSeen }: { close: () => void; onSeen: () => void }) {
  const ref = useDialogFocus(close);
  const [feed, setFeed] = useState<Feed | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api<Feed>("/notifications")
      .then((f) => {
        setFeed(f);
        if (f.unread) return api("/notifications/seen", { method: "POST" }).then(onSeen);
      })
      .catch((e: Error) => setError(e.message));
  }, [onSeen]);

  return (
    <div className="scrim tray-scrim" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="tray" role="dialog" aria-modal="true" aria-labelledby="tray-title" ref={ref}>
        <div className="tray-head">
          <h2 id="tray-title">Notifications</h2>
          <button className="btn quiet icon" aria-label="Close" onClick={close}>
            <Icon name="x" />
          </button>
        </div>
        {error ? (
          <p className="tray-empty">{error}</p>
        ) : feed === null ? (
          <div className="tray-empty">
            <Skeleton />
          </div>
        ) : feed.items.length === 0 ? (
          <p className="tray-empty">All Caught Up</p>
        ) : (
          <ul className="tray-list">
            {feed.items.map((n) => (
              <li key={n.id} data-unread={n.unread || undefined}>
                {n.unread && <span className="sr-only">Unread: </span>}
                <span className="strong">{n.subject}</span>
                <span className="small muted">{n.body}</span>
                <time className="small muted" dateTime={n.at}>
                  {when(n.at)}
                </time>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
