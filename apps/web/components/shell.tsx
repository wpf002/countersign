"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { api, humanize } from "@/lib/api";
import type { ListRow, Me } from "@/lib/types";
import { Icon, SealMark, type IconName } from "./icons";
import { Avatar, useDialogFocus } from "./primitives";
import { NotificationBell } from "./notifications";
import { isReviewer, publish, useMe } from "./session";

interface NavItem { href: string; label: string; icon: IconName; reviewerOnly: boolean; adminOnly?: boolean }
const NAV: NavItem[] = [
  { href: "/", label: "Requests", icon: "list", reviewerOnly: false },
  { href: "/queue", label: "My Queue", icon: "inbox", reviewerOnly: true },
  { href: "/vendors", label: "Vendors", icon: "building", reviewerOnly: true },
  { href: "/playbook", label: "Playbook", icon: "book", reviewerOnly: true },
  { href: "/metrics", label: "Metrics", icon: "chart", reviewerOnly: true },
  { href: "/outbox", label: "Outbox", icon: "send", reviewerOnly: true },
  { href: "/settings", label: "Settings", icon: "sliders", reviewerOnly: true, adminOnly: true },
];
const canSee = (n: NavItem, me: Me | null | undefined) => (!n.reviewerOnly || isReviewer(me)) && (!n.adminOnly || me?.role === "ADMIN");
const BARE_ROUTES = ["/portal", "/login"];

const isActive = (href: string, path: string) => (href === "/" ? path === "/" || path.startsWith("/requests") : path.startsWith(href));

export function AppShell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const bare = BARE_ROUTES.some((r) => path.startsWith(r));
  const me = useMe(!bare);
  const [paletteOpen, setPaletteOpen] = useState(false);

  useEffect(() => {
    if (bare) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [bare]);

  if (bare) return <>{children}</>;
  const items = NAV.filter((n) => canSee(n, me));
  return (
    <div className="shell">
      <a href="#content" className="skip-link">
        Skip To Content
      </a>
      <Sidebar me={me} items={items} path={path} openPalette={() => setPaletteOpen(true)} />
      <div className="main" id="content" tabIndex={-1}>
        <div className="mobile-bar">
          <Link href="/" className="brand" aria-label="Countersign home">
            <SealMark />
          </Link>
          {me && <NotificationBell path={path} />}
          <NavLinks items={items} path={path} />
        </div>
        {children}
      </div>
      {paletteOpen && me && <CommandPalette me={me} close={() => setPaletteOpen(false)} />}
    </div>
  );
}

function NavLinks({ items, path, queueCount }: { items: NavItem[]; path: string; queueCount?: number }) {
  return (
    <nav className="nav" aria-label="Main">
      {items.map((n) => (
        <Link key={n.href} href={n.href} aria-current={isActive(n.href, path) ? "page" : undefined}>
          <Icon name={n.icon} />
          {n.label}
          {n.href === "/queue" && queueCount ? <span className="count">{queueCount}</span> : null}
        </Link>
      ))}
    </nav>
  );
}

function Sidebar({ me, items, path, openPalette }: { me: Me | null | undefined; items: NavItem[]; path: string; openPalette: () => void }) {
  const router = useRouter();
  const [queueCount, setQueueCount] = useState<number>();
  useEffect(() => {
    if (!isReviewer(me)) return;
    api<{ status: string }[]>("/queue")
      .then((q) => setQueueCount(q.filter((i) => i.status !== "WAITING_VENDOR").length))
      .catch(() => setQueueCount(undefined));
  }, [me, path]);

  return (
    <aside className="sidebar">
      <Link href="/" className="brand">
        <SealMark />
        Countersign
      </Link>
      {me && (
        <button className="search-btn" onClick={openPalette}>
          <Icon name="search" />
          Search
          <kbd>⌘K</kbd>
        </button>
      )}
      {me && <NavLinks items={items} path={path} queueCount={queueCount} />}
      {me && (
        <div className="whoami">
          <Avatar name={me.name} />
          <div className="who">
            <div className="strong">{me.name}</div>
            <div className="muted small">
              {humanize(me.role)} · {me.organization}
            </div>
          </div>
          <NotificationBell path={path} />
          <button
            className="btn quiet icon"
            aria-label="Sign Out"
            title="Sign Out"
            onClick={async () => {
              await api("/auth/logout", { method: "POST" });
              publish(null);
              router.push("/login");
            }}
          >
            <Icon name="logout" />
          </button>
        </div>
      )}
    </aside>
  );
}

interface PaletteItem { href: string; label: string; hint: string; group: "Pages" | "Requests" }

function paletteItems(me: Me, rows: ListRow[], query: string): PaletteItem[] {
  const pages: PaletteItem[] = [
    { href: "/requests/new", label: "New Request", hint: "Create", group: "Pages" },
    ...NAV.filter((n) => canSee(n, me)).map((n) => ({ href: n.href, label: n.label, hint: "Go To", group: "Pages" as const })),
  ];
  const requests: PaletteItem[] = rows.map((r) => ({ href: `/requests/${r.id}`, label: r.vendor, hint: `${r.reference} · ${humanize(r.status)}`, group: "Requests" }));
  const q = query.trim().toLowerCase();
  const all = [...pages, ...requests];
  return q ? all.filter((i) => `${i.label} ${i.hint}`.toLowerCase().includes(q)) : all;
}

function CommandPalette({ me, close }: { me: Me; close: () => void }) {
  const router = useRouter();
  const ref = useDialogFocus(close);
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<ListRow[]>([]);
  const [cursor, setCursor] = useState(0);

  useEffect(() => {
    api<ListRow[]>("/requests").then(setRows).catch(() => setRows([]));
  }, []);

  const results = useMemo(() => paletteItems(me, rows, query), [rows, query, me]);

  const go = (item: PaletteItem | undefined) => {
    if (!item) return;
    close();
    router.push(item.href);
  };

  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Search" ref={ref}>
        <input
          type="search"
          placeholder="Search vendors, references, pages"
          value={query}
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={results[cursor] ? `palette-${cursor}` : undefined}
          onChange={(e) => {
            setQuery(e.target.value);
            setCursor(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setCursor((c) => Math.min(c + 1, results.length - 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setCursor((c) => Math.max(c - 1, 0));
            } else if (e.key === "Enter") {
              e.preventDefault();
              go(results[cursor]);
            }
          }}
        />
        <PaletteList results={results} cursor={cursor} setCursor={setCursor} go={go} />
      </div>
    </div>
  );
}

function PaletteList({ results, cursor, setCursor, go }: { results: PaletteItem[]; cursor: number; setCursor: (i: number) => void; go: (item: PaletteItem) => void }) {
  return (
    <ul id="palette-list" role="listbox" aria-label="Results">
      {results.length === 0 && <li className="group">No Matches</li>}
      {results.map((item, i) => (
        <li key={item.href} role="presentation">
          {(i === 0 || results[i - 1]?.group !== item.group) && <div className="group">{item.group}</div>}
          <a
            id={`palette-${i}`}
            role="option"
            aria-selected={i === cursor}
            href={item.href}
            onMouseEnter={() => setCursor(i)}
            onClick={(e) => {
              e.preventDefault();
              go(item);
            }}
          >
            <Icon name={item.group === "Requests" ? "building" : "arrow"} />
            {item.label}
            <span className="hint">{item.hint}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}
