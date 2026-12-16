import { useState, type ReactNode } from "react";
import { splitCopper } from "../../shared/money";
import type { ItemMeta } from "../../shared/api";
import { QUALITY } from "../tokens";

export function Coins({ copper, className }: { copper: number | null | undefined; className?: string }) {
  if (copper == null) return <span className="muted">—</span>;
  const { gold, silver, copper: c, negative } = splitCopper(Math.round(copper));
  const parts: ReactNode[] = [];
  if (gold) parts.push(<span key="g" className="coin coin-g">{gold.toLocaleString()}</span>);
  if (gold || silver) parts.push(<span key="s" className="coin coin-s">{silver}</span>);
  parts.push(<span key="c" className="coin coin-c">{c}</span>);
  return (
    <span className={`coins ${className ?? ""}`} aria-label={`${negative ? "minus " : ""}${gold} gold ${silver} silver ${c} copper`}>
      {negative && "−"}
      {parts}
    </span>
  );
}

export function ItemIcon({ icon, quality, size = 36 }: { icon: string | null; quality: string | null; size?: number }) {
  const border = QUALITY[quality ?? ""] ?? "var(--border)";
  const [failed, setFailed] = useState(false);
  return icon && !failed ? (
    <img className="item-icon" src={icon} alt="" width={size} height={size} loading="lazy" style={{ borderColor: border }} onError={() => setFailed(true)} />
  ) : (
    <span className="item-icon item-icon-empty" style={{ width: size, height: size, borderColor: border }} aria-hidden />
  );
}

/** Item name in its quality color (the only place quality colors are used). */
export function ItemName({ item, id }: { item: Pick<ItemMeta, "name" | "quality" | "api_status"> | null; id: number }) {
  if (!item?.name) {
    return (
      <span className="item-name pending" title="No item data from the API yet">
        Item #{id} <span aria-hidden>⧗</span>
      </span>
    );
  }
  return (
    <span className="item-name" style={{ color: QUALITY[item.quality ?? ""] ?? "var(--text)" }}>
      {item.name}
    </span>
  );
}

export function Progress({ value, max, label }: { value: number; max: number; label?: string }) {
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return (
    <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} aria-label={label}>
      <div className="progress-fill" style={{ width: `${pct}%` }} />
    </div>
  );
}

export function Panel({ title, meta, children, id }: { title: string; meta?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <section className="panel" id={id}>
      <header className="panel-head">
        <h2>{title}</h2>
        {meta && <span className="panel-meta">{meta}</span>}
      </header>
      {children}
    </section>
  );
}

export function Loading({ what = "Loading" }: { what?: string }) {
  return <p className="muted loading">{what}…</p>;
}

export function ErrorBox({ error, retry }: { error: Error; retry?: () => void }) {
  const status = (error as { status?: number }).status;
  const hint =
    status === 403
      ? "Access denied: sign in through Cloudflare Access again."
      : status === 404
        ? "Nothing here yet. The hourly poll may not have run."
        : "The server or the Blizzard API had a problem.";
  return (
    <div className="error-box" role="alert">
      <strong>{error.message}</strong>
      <p>{hint}</p>
      {retry && (
        <button className="btn" onClick={retry}>
          Retry
        </button>
      )}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { id: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="segmented" role="tablist" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} role="tab" aria-selected={o.id === value} className={o.id === value ? "on" : ""} onClick={() => onChange(o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}
