import { useEffect, useState } from "react";
import { T } from "./tokens";

type Tab = "character" | "auctions" | "gold" | "alerts";
const TABS: { id: Tab; label: string; phase: number }[] = [
  { id: "character", label: "Character", phase: 1 },
  { id: "auctions", label: "Auctions", phase: 2 },
  { id: "gold", label: "Gold", phase: 3 },
  { id: "alerts", label: "Alerts", phase: 4 },
];

interface EndpointStatus {
  endpoint: string;
  last_ok: number | null;
  last_error: number | null;
  last_status: number | null;
  last_message: string | null;
}

function ago(ts: number | null): string {
  if (!ts) return "never";
  const s = Math.floor(Date.now() / 1000) - ts;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

function StatusPanel() {
  const [rows, setRows] = useState<EndpointStatus[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    fetch("/api/status")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then(setRows, (e: Error) => setErr(e.message));
  }, []);
  if (err) return <p style={{ color: T.danger }}>Status unavailable: {err}</p>;
  if (!rows) return <p style={{ color: T.textMuted }}>Loading…</p>;
  if (rows.length === 0) return <p style={{ color: T.textMuted }}>No polls have run yet.</p>;
  return (
    <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
      {rows.map((r) => {
        const healthy = (r.last_ok ?? 0) >= (r.last_error ?? 0);
        return (
          <li key={r.endpoint} style={{ padding: "8px 0", borderBottom: `1px solid ${T.border}` }}>
            <span style={{ color: healthy ? T.ok : T.danger }}>●</span> {r.endpoint}
            <div style={{ color: T.textMuted, fontSize: 13 }}>
              ok {ago(r.last_ok)} · error {ago(r.last_error)}
              {!healthy && r.last_status ? ` · HTTP ${r.last_status}` : ""}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function App() {
  const [tab, setTab] = useState<Tab>("character");
  const current = TABS.find((t) => t.id === tab)!;
  return (
    <div style={{ display: "flex", flexDirection: "column", minHeight: "100dvh", background: T.bg }}>
      <header style={{ padding: "12px 16px", borderBottom: `1px solid ${T.border}`, color: T.gold, fontWeight: 600 }}>
        Ruut Ledger
      </header>
      <main style={{ flex: 1, padding: 16, paddingBottom: 80 }}>
        <h2 style={{ marginTop: 0 }}>{current.label}</h2>
        <p style={{ color: T.textMuted }}>Arrives in phase {current.phase}.</p>
        <h3>Data sources</h3>
        <StatusPanel />
      </main>
      <nav
        style={{
          position: "fixed", bottom: 0, left: 0, right: 0, display: "flex",
          background: T.surface, borderTop: `1px solid ${T.border}`,
          paddingBottom: "env(safe-area-inset-bottom)",
        }}
      >
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            style={{
              flex: 1, padding: "14px 0", background: "none", border: "none", font: "inherit",
              color: t.id === tab ? T.gold : T.textMuted, fontWeight: t.id === tab ? 600 : 400,
            }}
          >
            {t.label}
          </button>
        ))}
      </nav>
    </div>
  );
}
