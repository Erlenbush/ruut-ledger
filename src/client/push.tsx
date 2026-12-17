import { useCallback, useEffect, useState } from "react";
import type { AlertRow, PushStatus } from "../shared/api";
import { formatCopper } from "../shared/money";
import { send, useApi } from "./api";
import { Empty, ErrorBox, ItemName, Loading, Panel } from "./components/ui";
import { ago } from "./format";
import { go } from "./router";

type DeviceState =
  | { kind: "checking" }
  | { kind: "unsupported"; reason: string }
  | { kind: "denied" }
  | { kind: "off" }
  | { kind: "on"; sub: PushSubscription };

const b64uToBytes = (s: string) => {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "="));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};
const sameKey = (a: ArrayBuffer | null | undefined, b: Uint8Array) => !!a && a.byteLength === b.length && new Uint8Array(a).every((x, i) => x === b[i]);

function unsupportedReason(): string | null {
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
  if (ios && !standalone) return "On iPhone, notifications work only from the Home Screen app: Share → Add to Home Screen, open it from there, then enable here (iOS 16.4 or later).";
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return "This browser does not support Web Push.";
  if (!import.meta.env.PROD) return "Notifications need the production build (the service worker is not registered in dev).";
  return null;
}

function useDevice(publicKey: string | null) {
  const [state, setState] = useState<DeviceState>({ kind: "checking" });
  const refresh = useCallback(async () => {
    const reason = unsupportedReason();
    if (reason) return setState({ kind: "unsupported", reason });
    if (Notification.permission === "denied") return setState({ kind: "denied" });
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    // Server keys rotated: this subscription can no longer be sent to.
    if (sub && publicKey && !sameKey(sub.options.applicationServerKey, b64uToBytes(publicKey))) {
      await sub.unsubscribe();
      sub = null;
    }
    setState(sub ? { kind: "on", sub } : { kind: "off" });
  }, [publicKey]);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  return [state, refresh] as const;
}

export function PushPanel() {
  const status = useApi<PushStatus>("/api/push");
  const publicKey = status.data?.publicKey ?? null;
  const [device, refresh] = useDevice(publicKey);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const run = async (f: () => Promise<string | void>) => {
    setBusy(true);
    setMsg(null);
    try {
      const m = await f();
      if (m) setMsg(m);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      await refresh();
      status.reload();
    }
  };

  const enable = () =>
    run(async () => {
      if ((await Notification.requestPermission()) !== "granted") return "Permission was not granted.";
      const reg = await navigator.serviceWorker.ready;
      // Browsers can wait indefinitely when their push service is unreachable.
      const sub = await Promise.race([
        reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToBytes(publicKey!) }),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("The browser's push service did not respond in 30 s. Check the connection (or a VPN/ad blocker) and try again.")), 30_000),
        ),
      ]);
      await send("/api/push/subscription", "PUT", sub.toJSON());
    });
  const disable = (sub: PushSubscription) =>
    run(async () => {
      await send("/api/push/subscription", "DELETE", { endpoint: sub.endpoint });
      await sub.unsubscribe();
    });
  const test = () =>
    run(async () => {
      const res = await fetch("/api/push/test", { method: "POST", credentials: "same-origin" });
      const j = (await res.json()) as { sent?: number; error?: string };
      if (!res.ok) throw new Error(j.error ?? `HTTP ${res.status}`);
      return `Sent to ${j.sent} device(s).`;
    });

  let body;
  if (status.error) body = <ErrorBox error={status.error} retry={status.reload} />;
  else if (!status.data || device.kind === "checking") body = <Loading />;
  else if (device.kind === "unsupported") body = <p className="muted small">{device.reason}</p>;
  else if (!publicKey) body = <p className="muted small">The server has no VAPID keys yet (see docs/tasks.md: npm run vapid:keys).</p>;
  else if (device.kind === "denied") body = <p className="muted small">Notifications are blocked for this site. Allow them in the browser or system settings, then reload.</p>;
  else
    body = (
      <>
        <p className="small">
          {device.kind === "on" ? "On for this device." : "Off for this device."}{" "}
          <span className="muted">
            {status.data.devices} device(s) registered. Alerts fire when the cheapest listing crosses a watchlist price, at most once per 6 hours per rule.
          </span>
        </p>
        <div className="button-row">
          {device.kind === "on" ? (
            <>
              <button className="btn" disabled={busy} onClick={test}>
                Send test
              </button>
              <button className="btn" disabled={busy} onClick={() => disable(device.sub)}>
                Turn off
              </button>
            </>
          ) : (
            <button className="btn primary" disabled={busy} onClick={enable}>
              Enable notifications
            </button>
          )}
        </div>
      </>
    );

  return (
    <>
      <Panel title="Notifications">
        {body}
        {msg && <p className="small" role="status">{msg}</p>}
      </Panel>
      <AlertHistory />
    </>
  );
}

function AlertHistory() {
  const { data, error, reload } = useApi<AlertRow[]>("/api/alerts");
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (!data) return null;
  return (
    <Panel title="Recent alerts">
      {data.length === 0 ? (
        <Empty>No alerts yet. Add a below/above price to an item from Auctions → Watchlist.</Empty>
      ) : (
        <ul className="rows">
          {data.map((a) => (
            <li key={`${a.item_id}-${a.rule}-${a.ts}`} className="row">
              <div className="row-main">
                <div className="row-title">
                  <button className="link-plain" onClick={() => go(`item/${a.item_id}`)}>
                    <ItemName item={{ name: a.name, quality: null, api_status: a.name ? "ok" : "pending" }} id={a.item_id} />
                  </button>
                  <span className="num">{formatCopper(a.price)}</span>
                </div>
                <div className="row-sub muted">
                  {a.rule} · house #{a.house_id} · {ago(a.ts)} · {a.sent ? `sent to ${a.sent}` : "no device received it"}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
