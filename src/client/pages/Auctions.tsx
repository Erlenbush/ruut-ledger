import { useEffect, useMemo, useState, type FormEvent } from "react";
import type { HouseInfo, ItemDetail, ItemMeta, ProfitResponse, WatchRow } from "../../shared/api";
import { send, useApi } from "../api";
import { TimeChart } from "../components/charts";
import { Coins, Empty, ErrorBox, ItemIcon, ItemName, Loading, Panel, Segmented } from "../components/ui";
import { ago, moneyShort } from "../format";
import { go } from "../router";
import { SERIES } from "../tokens";

type Sub = "profit" | "watch";

export function useHouse(): [number | null, (h: number | null) => void, HouseInfo[] | null] {
  const houses = useApi<HouseInfo[]>("/api/houses");
  const [house, setHouse] = useState<number | null>(() => {
    const v = localStorage.getItem("ruut:house");
    return v ? Number(v) : null;
  });
  const set = (h: number | null) => {
    if (h == null) localStorage.removeItem("ruut:house");
    else localStorage.setItem("ruut:house", String(h));
    setHouse(h);
  };
  return [house, set, houses.data];
}

function HousePicker({ house, setHouse, houses, active }: { house: number | null; setHouse: (h: number | null) => void; houses: HouseInfo[] | null; active: number | null }) {
  if (!houses || houses.length === 0) return null;
  return (
    <label className="house-picker">
      <span className="muted small">House</span>
      <select className="select" value={house ?? ""} onChange={(e) => setHouse(e.target.value ? Number(e.target.value) : null)}>
        <option value="">Auto{active ? ` (#${active})` : ""}</option>
        {houses.map((h) => (
          <option key={h.house_id} value={h.house_id}>
            #{h.house_id} · {h.items_priced} items · {h.latest_hour ? ago(h.latest_hour) : "no data"}
          </option>
        ))}
      </select>
    </label>
  );
}

function ProfitTable({ house }: { house: number | null }) {
  const { data, error, loading, reload } = useApi<ProfitResponse>(`/api/profit${house ? `?house=${house}` : ""}`);
  const [open, setOpen] = useState<number | null>(null);
  const [onlyPriced, setOnlyPriced] = useState(true);
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (!data) return <Loading />;
  const rows = onlyPriced ? data.rows.filter((r) => r.profit != null) : data.rows;
  const name = (id: number) => data.names[id] ?? `Item #${id}`;
  return (
    <Panel
      title="Profit per craft"
      meta={data.hour ? `prices ${ago(data.hour)} · house #${data.house} · ${data.ahCutBps / 100}% AH cut` : "no prices yet"}
    >
      <label className="check">
        <input type="checkbox" checked={onlyPriced} onChange={(e) => setOnlyPriced(e.target.checked)} /> Only fully priced recipes
      </label>
      {loading && <Loading what="Refreshing" />}
      {rows.length === 0 ? (
        <Empty>{data.hour ? "No recipe has prices for all reagents and its output at this house yet." : "Waiting for the first hourly auction pull."}</Empty>
      ) : (
        <ul className="rows profit-list">
          {rows.map((r) => (
            <li key={r.recipeId} className="profit-item">
              <button className="profit-row" onClick={() => setOpen(open === r.recipeId ? null : r.recipeId)} aria-expanded={open === r.recipeId}>
                <span className="profit-name">
                  <ItemName item={{ name: r.craftedName ?? r.name, quality: r.craftedQuality, api_status: "ok" }} id={r.craftedItemId ?? 0} />
                  <span className="muted small">
                    {r.profession}
                    {r.estimated && " · vendor est."}
                    {r.missing.length > 0 && ` · ${r.missing.length} unpriced`}
                  </span>
                </span>
                <span className={`profit-value ${r.profit != null ? (r.profit >= 0 ? "pos" : "neg") : ""}`}>
                  <Coins copper={r.profit} />
                  {r.marginPct != null && <span className="small">{r.marginPct > 0 ? "+" : ""}{r.marginPct}%</span>}
                </span>
              </button>
              <div className="profit-sub muted small">
                cost <Coins copper={r.cost} /> → sells <Coins copper={r.value} />
              </div>
              {open === r.recipeId && (
                <ul className="list compact profit-detail">
                  {r.reagents.map((x) => (
                    <li key={x.itemId}>
                      <button className="link-plain" onClick={() => go(`item/${x.itemId}`)}>
                        {x.quantity} × {name(x.itemId)}
                      </button>
                      <span>
                        {x.unit != null ? <Coins copper={x.unit * x.quantity} /> : <span className="muted">no price</span>}
                        <span className="muted small"> {x.source === "vendor" ? "vendor" : x.source === "ah" ? "AH" : ""}</span>
                      </span>
                    </li>
                  ))}
                  {r.craftedItemId && (
                    <li>
                      <button className="link" onClick={() => go(`item/${r.craftedItemId}`)}>
                        Price history →
                      </button>
                    </li>
                  )}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

export function ItemSearch({ onPick }: { onPick: (item: ItemMeta) => void }) {
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);
  const { data } = useApi<ItemMeta[]>(debounced.length >= 2 ? `/api/items?q=${encodeURIComponent(debounced)}` : null);
  return (
    <div className="search">
      <input className="input" type="search" placeholder="Search known items (2+ letters)" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search items" />
      {debounced.length >= 2 && data && (
        <ul className="list search-results">
          {data.length === 0 && <li className="muted">No match among items seen so far.</li>}
          {data.map((i) => (
            <li key={i.item_id}>
              <button className="link-plain search-hit" onClick={() => { onPick(i); setQ(""); }}>
                <ItemIcon icon={i.icon} quality={i.quality} size={24} /> <ItemName item={i} id={i.item_id} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Watchlist({ house }: { house: number | null }) {
  const { data, error, reload } = useApi<WatchRow[]>(`/api/watchlist${house ? `?house=${house}` : ""}`);
  const [msg, setMsg] = useState<string | null>(null);
  const remove = async (w: WatchRow) => {
    await send(`/api/watchlist/${w.item_id}/${w.rule}`, "DELETE");
    reload();
  };
  if (error) return <ErrorBox error={error} retry={reload} />;
  return (
    <>
      <Panel title="Watch an item" meta="tracked items get hourly prices">
        <ItemSearch
          onPick={async (i) => {
            try {
              await send("/api/watchlist", "PUT", { item_id: i.item_id, rule: "track", price: 0 });
              setMsg(`Tracking ${i.name ?? `#${i.item_id}`}. Prices appear after the next hourly pull.`);
              reload();
            } catch (e) {
              setMsg((e as Error).message);
            }
          }}
        />
        {msg && <p className="note" role="status">{msg}</p>}
      </Panel>
      <Panel title="Watchlist" meta="alerts in phase 4">
        {!data ? (
          <Loading />
        ) : data.length === 0 ? (
          <Empty>Nothing watched yet. Equipped gear and your recipes' reagents are always tracked.</Empty>
        ) : (
          <ul className="rows">
            {data.map((w) => (
              <li key={`${w.item_id}-${w.rule}`} className="row">
                <ItemIcon icon={w.icon} quality={w.quality} />
                <div className="row-main">
                  <button className="link-plain" onClick={() => go(`item/${w.item_id}`)}>
                    <ItemName item={w} id={w.item_id} />
                  </button>
                  <div className="row-sub">
                    {w.rule === "track" ? <span className="muted">tracking</span> : <span>alert {w.rule} <Coins copper={w.price} /></span>}
                  </div>
                </div>
                <div className="num">
                  {w.current ? <Coins copper={w.current.p10} /> : <span className="muted small">no price yet</span>}
                  {w.current && <div className="muted small">p10 · {w.current.quantity} listed</div>}
                </div>
                <button className="icon-btn" onClick={() => remove(w)} aria-label={`Stop watching ${w.name ?? w.item_id}`}>
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </>
  );
}

export function AuctionsPage({ sub }: { sub: string | undefined }) {
  const tab: Sub = sub === "watch" ? "watch" : "profit";
  const [house, setHouse, houses] = useHouse();
  const active = useMemo(() => houses?.reduce<HouseInfo | null>((a, h) => (!a || h.units > a.units ? h : a), null)?.house_id ?? null, [houses]);
  return (
    <div className="page">
      <div className="toolbar">
        <Segmented<Sub> label="Auctions view" value={tab} onChange={(v) => go(`auctions/${v}`)} options={[{ id: "profit", label: "Profit" }, { id: "watch", label: "Watchlist" }]} />
        <HousePicker house={house} setHouse={setHouse} houses={houses} active={active} />
      </div>
      {tab === "profit" ? <ProfitTable house={house} /> : <Watchlist house={house} />}
    </div>
  );
}

export function ItemPage({ id }: { id: number }) {
  const [days, setDays] = useState<"1" | "7" | "30">("7");
  const [house] = useState<number | null>(() => {
    const v = localStorage.getItem("ruut:house");
    return v ? Number(v) : null;
  });
  const { data, error, reload } = useApi<ItemDetail>(`/api/items/${id}?days=${days}${house ? `&house=${house}` : ""}`);
  const [rule, setRule] = useState<"below" | "above">("below");
  const [gold, setGold] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (!data) return <Loading />;

  const chartHouse = house ?? data.latest.reduce<{ house_id: number; quantity: number } | null>((a, p) => (!a || p.quantity > a.quantity ? p : a), null)?.house_id;
  const hist = data.history.filter((p) => p.house_id === chartHouse);
  const series = [
    { name: "p10", color: SERIES.primary, points: hist.filter((p) => p.p10 != null).map((p) => ({ ts: p.hour, v: p.p10! })) },
    { name: "Min buyout", color: SERIES.secondary, points: hist.filter((p) => p.min_buyout != null).map((p) => ({ ts: p.hour, v: p.min_buyout! })) },
  ];

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const copper = Math.round(parseFloat(gold) * 10_000);
    if (!(copper > 0)) return setMsg("Enter a price in gold, e.g. 1.25 for 1g 25s.");
    try {
      await send("/api/watchlist", "PUT", { item_id: id, rule, price: copper });
      setMsg(`Alert saved: ${rule} ${moneyShort(copper)}.`);
    } catch (err) {
      setMsg((err as Error).message);
    }
  };

  return (
    <div className="page">
      <button className="link back" onClick={() => history.back()}>
        ← Back
      </button>
      <section className="hero item-hero">
        <ItemIcon icon={data.icon} quality={data.quality} size={48} />
        <div>
          <h1>
            <ItemName item={data} id={id} />
          </h1>
          <p className="muted">
            #{id}
            {data.item_level != null && data.inventory_type && data.inventory_type !== "NON_EQUIP" && ` · ilvl ${data.item_level}`}
            {data.api_status === "missing" && " · not in the item API"}
          </p>
        </div>
      </section>
      <Panel title="Price" meta={chartHouse ? `house #${chartHouse}` : undefined}>
        <Segmented<"1" | "7" | "30"> label="Range" value={days} onChange={setDays} options={[{ id: "1", label: "24h" }, { id: "7", label: "7d" }, { id: "30", label: "30d" }]} />
        {hist.length === 0 ? (
          <Empty>No prices recorded. Items are priced only while tracked (watchlist, gear, recipe reagents).</Empty>
        ) : (
          <TimeChart series={series} format={moneyShort} label={`Price of item ${id}`} />
        )}
      </Panel>
      <Panel title="Now, by house">
        {data.latest.length === 0 ? (
          <Empty>No current listings recorded.</Empty>
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>House</th>
                  <th className="num">Min</th>
                  <th className="num">p10</th>
                  <th className="num">Median</th>
                  <th className="num">Qty</th>
                </tr>
              </thead>
              <tbody>
                {data.latest.map((p) => (
                  <tr key={p.house_id}>
                    <td>
                      #{p.house_id} <span className="muted small">{ago(p.hour)}</span>
                    </td>
                    <td className="num"><Coins copper={p.min_buyout} /></td>
                    <td className="num"><Coins copper={p.p10} /></td>
                    <td className="num"><Coins copper={p.median} /></td>
                    <td className="num">{p.quantity}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      <Panel title="Price alert">
        <form className="alert-form" onSubmit={submit}>
          <select className="select" value={rule} onChange={(e) => setRule(e.target.value as "below" | "above")} aria-label="Rule">
            <option value="below">p10 drops below</option>
            <option value="above">p10 rises above</option>
          </select>
          <input className="input" inputMode="decimal" placeholder="gold, e.g. 1.25" value={gold} onChange={(e) => setGold(e.target.value)} aria-label="Price in gold" />
          <button className="btn primary" type="submit">
            Save
          </button>
        </form>
        {msg && <p className="note" role="status">{msg}</p>}
      </Panel>
    </div>
  );
}
