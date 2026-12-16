import { useMemo, useState } from "react";
import type { CharacterDetail, InventoryResponse, InventoryRow } from "../../shared/api";
import { dailyChanges, localDay } from "../../shared/gold";
import { useApi } from "../api";
import { TimeChart } from "../components/charts";
import { Coins, Empty, ErrorBox, ItemIcon, ItemName, Loading, Panel, Segmented } from "../components/ui";
import { ago, moneyShort, shortDate } from "../format";
import { SERIES } from "../tokens";
import { useHouse } from "./Auctions";
import { useSelectedCharacter } from "./Character";

const SETUP_HINT =
  "Gold, bags and bank come from the RuutLedger addon and uploader (see the repo's addon/ and uploader/ folders). They update when you log out or /reload.";

export function GoldPage() {
  const sel = useSelectedCharacter();
  const d = useApi<CharacterDetail>(sel.slug ? `/api/characters/${sel.slug}` : null);
  if (sel.error) return <ErrorBox error={sel.error} retry={sel.reload} />;
  if (d.error) return <ErrorBox error={d.error} retry={d.reload} />;
  if (!d.data) return sel.list?.length === 0 ? <Empty>No characters yet.</Empty> : <Loading />;
  const { gold, goldSeries } = d.data;
  return (
    <div className="page">
      <Panel title="Gold" meta={gold ? `as of ${ago(gold.ts)} (last logout or /reload)` : undefined}>
        {gold ? (
          <>
            <p className="big-number">
              <Coins copper={gold.copper} />
            </p>
            {goldSeries.length > 1 && (
              <TimeChart series={[{ name: "Gold", color: SERIES.primary, points: goldSeries }]} format={moneyShort} label="Gold over 30 days" height={160} />
            )}
          </>
        ) : (
          <Empty>{SETUP_HINT}</Empty>
        )}
      </Panel>
      {gold && <DailyChange points={goldSeries} />}
      {sel.slug && <Holdings slug={sel.slug} />}
    </div>
  );
}

function DailyChange({ points }: { points: CharacterDetail["goldSeries"] }) {
  const days = useMemo(
    () =>
      dailyChanges(points, localDay)
        .filter((d) => d.change != null)
        .reverse()
        .slice(0, 14),
    [points],
  );
  if (days.length === 0) return null;
  return (
    <Panel title="Daily net change" meta="closing balance vs the previous day with an upload">
      <ul className="list compact">
        {days.map((d) => (
          <li key={d.day}>
            <span className="muted">{shortDate(new Date(`${d.day}T12:00:00`).getTime() / 1000)}</span>
            <span className="num">
              {d.change! > 0 && "+"}
              <Coins copper={d.change} />
            </span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

type Box = "bags" | "bank";

function Holdings({ slug }: { slug: string }) {
  const [house] = useHouse();
  const inv = useApi<InventoryResponse>(`/api/characters/${slug}/inventory${house ? `?house=${house}` : ""}`);
  const [box, setBox] = useState<Box>("bags");
  if (inv.error) return <ErrorBox error={inv.error} retry={inv.reload} />;
  if (!inv.data) return <Loading />;
  const { snapshots, totals, rows, hour, house: usedHouse, ahCutBps } = inv.data;
  if (snapshots.bags == null && snapshots.bank == null) {
    return (
      <Panel title="Bags & bank">
        <Empty>{SETUP_HINT}</Empty>
      </Panel>
    );
  }
  const shown = rows.filter((r) => r.container === box);
  const ts = snapshots[box];
  return (
    <Panel
      title="Bags & bank"
      meta={
        hour
          ? `house #${usedHouse} prices ${ago(hour)} · AH p10 less ${ahCutBps / 100}% cut, or vendor price if higher`
          : "no AH prices yet: vendor prices only"
      }
    >
      <div className="stat-row">
        {(["bags", "bank"] as const).map((k) => (
          <div key={k}>
            <div className="muted small">{k === "bags" ? "Bags" : "Bank"}</div>
            <Coins copper={totals[k]} />
          </div>
        ))}
        <div>
          <div className="muted small">Total</div>
          <Coins copper={totals.bags + totals.bank} />
        </div>
      </div>
      {totals.unpriced > 0 && <p className="muted small">{totals.unpriced} item type(s) have no AH or vendor price and are not counted.</p>}
      <Segmented<Box>
        label="Container"
        value={box}
        onChange={setBox}
        options={[
          { id: "bags", label: "Bags" },
          { id: "bank", label: "Bank" },
        ]}
      />
      <p className="muted small">{ts ? `scanned ${ago(ts)}` : box === "bank" ? "Open your bank in game once to record it." : "No bag scan yet."}</p>
      {ts != null && shown.length === 0 && <Empty>Empty.</Empty>}
      <ul className="rows">
        {shown.map((r) => (
          <HoldingRow key={r.item_id} r={r} />
        ))}
      </ul>
    </Panel>
  );
}

function HoldingRow({ r }: { r: InventoryRow }) {
  return (
    <li className="row">
      <ItemIcon icon={r.icon} quality={r.quality} size={32} />
      <div className="row-main">
        <div className="row-title">
          <span>
            <ItemName item={r} id={r.item_id} /> <span className="muted">×{r.count}</span>
          </span>
          <Coins copper={r.unit_value == null ? null : r.unit_value * r.count} />
        </div>
        <div className="row-sub muted">
          {r.unit_value == null ? (
            "no price"
          ) : (
            <>
              <Coins copper={r.unit_value} /> each · {r.value_source === "ah" ? "AH" : "vendor"}
            </>
          )}
        </div>
      </div>
    </li>
  );
}
