import { useApi } from "../api";
import { Empty, ErrorBox, Loading, Panel } from "../components/ui";
import { ago } from "../format";

interface EndpointStatus {
  endpoint: string;
  last_ok: number | null;
  last_error: number | null;
  last_status: number | null;
  last_message: string | null;
}

export function DataSources() {
  const { data, error, reload } = useApi<EndpointStatus[]>("/api/status");
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (!data) return <Loading />;
  if (data.length === 0) return <Empty>No polls have run yet.</Empty>;
  return (
    <ul className="rows">
      {data.map((r) => {
        const healthy = (r.last_ok ?? 0) >= (r.last_error ?? 0);
        return (
          <li key={r.endpoint} className="row">
            <span className={`dot ${healthy ? "ok" : "bad"}`} aria-label={healthy ? "healthy" : "failing"} />
            <div className="row-main">
              <div className="row-title">
                <span className="mono">{r.endpoint}</span>
              </div>
              <div className="row-sub muted">
                ok {ago(r.last_ok)}
                {r.last_error ? ` · failed ${ago(r.last_error)}` : ""}
                {!healthy && r.last_status ? ` · HTTP ${r.last_status}` : ""}
              </div>
              {!healthy && r.last_message && <div className="row-sub small err-text">{r.last_message.slice(0, 160)}</div>}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function MorePage({ push }: { push: React.ReactNode }) {
  return (
    <div className="page">
      {push}
      <Panel title="Data sources" meta="per-endpoint health">
        <DataSources />
      </Panel>
      <Panel title="About">
        <p className="muted small">
          Ruut Ledger · character data polled hourly from the WoW: Forever API (undocumented; panels degrade independently) · auction prices hourly ·
          gold and bags from the RuutLedger addon.
        </p>
      </Panel>
    </div>
  );
}
