import { useEffect, useState } from "react";
import type { CharacterDetail, CharacterListItem, GearSlot } from "../../shared/api";
import { useApi } from "../api";
import { TimeChart, Sparkline } from "../components/charts";
import { Coins, Empty, ErrorBox, ItemIcon, ItemName, Loading, Panel, Progress } from "../components/ui";
import { ago, dateTime, SLOT_LABEL } from "../format";
import { go } from "../router";
import { SERIES } from "../tokens";

const LEFT = ["HEAD", "NECK", "SHOULDER", "BACK", "CHEST", "SHIRT", "TABARD", "WRIST"];
const RIGHT = ["HANDS", "WAIST", "LEGS", "FEET", "FINGER_1", "FINGER_2", "TRINKET_1", "TRINKET_2"];
const BOTTOM = ["MAIN_HAND", "OFF_HAND", "RANGED"];
const DAY = 86400;

export function useSelectedCharacter(): { list: CharacterListItem[] | null; slug: string | null; setSlug: (s: string) => void; error: Error | null; reload: () => void } {
  const list = useApi<CharacterListItem[]>("/api/characters");
  const [slug, setSlugState] = useState<string | null>(() => localStorage.getItem("ruut:character"));
  const setSlug = (s: string) => {
    localStorage.setItem("ruut:character", s);
    setSlugState(s);
  };
  const valid = list.data?.some((c) => c.slug === slug) ? slug : (list.data?.[0]?.slug ?? null);
  return { list: list.data, slug: valid, setSlug, error: list.error, reload: list.reload };
}

function Slot({ slot, g }: { slot: string; g: GearSlot | undefined }) {
  return (
    <li className={`slot ${g ? "" : "slot-empty"}`}>
      <ItemIcon icon={g?.icon ?? null} quality={g?.quality ?? null} />
      <div className="slot-text">
        <span className="slot-label">{SLOT_LABEL[slot] ?? slot}</span>
        {g ? (
          <button className="link-plain" onClick={() => go(`item/${g.item_id}`)}>
            <ItemName item={g} id={g.item_id} />
          </button>
        ) : (
          <span className="muted">Empty</span>
        )}
        {g?.item_level != null && <span className="slot-ilvl">ilvl {g.item_level}</span>}
        {g?.enchant && <span className="slot-enchant">{g.enchant}</span>}
      </div>
    </li>
  );
}

function Gear({ gear }: { gear: GearSlot[] }) {
  const by = new Map(gear.map((g) => [g.slot, g]));
  // Shirt and tabard are cosmetic; the game's own average excludes them.
  const known = gear.filter((g) => g.item_level != null && g.slot !== "SHIRT" && g.slot !== "TABARD");
  const counted = gear.filter((g) => g.slot !== "SHIRT" && g.slot !== "TABARD").length;
  const avg = known.length ? Math.round(known.reduce((s, g) => s + g.item_level!, 0) / known.length) : null;
  const meta = avg != null ? `avg ilvl ${avg} (${known.length} of ${counted} known)` : "item levels unavailable";
  return (
    <Panel title="Gear" meta={meta}>
      <div className="paperdoll">
        <ul className="slots">{LEFT.map((s) => <Slot key={s} slot={s} g={by.get(s)} />)}</ul>
        <ul className="slots">{RIGHT.map((s) => <Slot key={s} slot={s} g={by.get(s)} />)}</ul>
      </div>
      <ul className="slots slots-bottom">{BOTTOM.map((s) => <Slot key={s} slot={s} g={by.get(s)} />)}</ul>
    </Panel>
  );
}

export function CharacterPage() {
  const sel = useSelectedCharacter();
  const detail = useApi<CharacterDetail>(sel.slug ? `/api/characters/${sel.slug}` : null);
  useEffect(() => {
    const t = setInterval(detail.reload, 5 * 60_000);
    return () => clearInterval(t);
  }, [detail.reload]);

  if (sel.error) return <ErrorBox error={sel.error} retry={sel.reload} />;
  if (!sel.list) return <Loading />;
  if (sel.list.length === 0)
    return <Empty>No characters yet. The hourly poll adds them once the Blizzard profile is visible (privacy toggle on, logged out once at level 10+).</Empty>;
  if (detail.error) return <ErrorBox error={detail.error} retry={detail.reload} />;
  const d = detail.data;
  if (!d) return <Loading />;
  const c = d.character;
  const since = Date.now() / 1000 - 30 * DAY;

  return (
    <div className="page">
      <section className="hero">
        <div>
          <h1>
            {c.name} {c.surname}
          </h1>
          <p className="muted">
            Level {c.level ?? "?"} {c.race} {c.class} · {c.faction === "ALLIANCE" ? "Alliance" : c.faction}
          </p>
        </div>
        {sel.list.length > 1 && (
          <select className="select" value={sel.slug ?? ""} onChange={(e) => sel.setSlug(e.target.value)} aria-label="Character">
            {sel.list.map((x) => (
              <option key={x.slug} value={x.slug}>
                {x.name} {x.surname}
              </option>
            ))}
          </select>
        )}
        <dl className="hero-stats">
          <div>
            <dt>Gold</dt>
            <dd>{d.gold ? <Coins copper={d.gold.copper} /> : <span className="muted">addon not set up</span>}</dd>
            {d.gold && <dd className="muted small">as of {ago(d.gold.ts)}</dd>}
          </div>
          <div>
            <dt>Quests</dt>
            <dd>{d.questCount.toLocaleString()}</dd>
          </div>
          <div>
            <dt>Updated</dt>
            <dd>{ago(d.lastPolled)}</dd>
            <dd className="muted small">changed {ago(d.lastChanged)}</dd>
          </div>
        </dl>
      </section>

      <Gear gear={d.gear} />

      <Panel title="Level" meta={d.levelSeries.length > 1 ? `${d.levelSeries.length} changes` : "tracking since first poll"}>
        {d.levelSeries.length > 1 ? (
          <TimeChart series={[{ name: "Level", color: SERIES.primary, points: d.levelSeries }]} format={(v) => String(Math.round(v))} height={140} label="Character level over time" />
        ) : (
          <p className="muted">Level {c.level}. The timeline fills in as Ruut levels up.</p>
        )}
      </Panel>

      <Panel title="Reputation" meta="30-day trend">
        {d.reputations.length === 0 ? (
          <Empty>No reputation data.</Empty>
        ) : (
          <ul className="rows">
            {d.reputations.map((r) => (
              <li key={r.faction_id} className="row">
                <div className="row-main">
                  <div className="row-title">
                    <span>{r.faction_name}</span>
                    <span className={`standing standing-${r.tier}`}>{r.standing}</span>
                  </div>
                  <Progress value={r.value} max={r.max} label={`${r.faction_name} ${r.value} of ${r.max}`} />
                  <div className="row-sub muted">
                    {r.value.toLocaleString()} / {r.max.toLocaleString()}
                  </div>
                </div>
                <Sparkline points={r.series} since={since} label={`${r.faction_name} reputation`} format={(v) => v.toLocaleString()} />
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel title="Professions">
        <ul className="rows">
          {d.professions.map((p) => (
            <li key={p.profession_id} className="row">
              <div className="row-main">
                <div className="row-title">
                  <span>{p.name}</span>
                  <span className="muted small">{p.kind === "primary" ? `${p.recipes} recipes` : "secondary"}</span>
                </div>
                <Progress value={p.skill} max={p.max_skill} label={`${p.name} ${p.skill} of ${p.max_skill}`} />
                <div className="row-sub muted">
                  {p.skill} / {p.max_skill}
                </div>
              </div>
              <Sparkline points={p.series} since={since} label={`${p.name} skill`} />
            </li>
          ))}
        </ul>
      </Panel>

      <Panel title="Recent quests" meta={`${d.questCount.toLocaleString()} completed`}>
        {d.recentQuests.length === 0 ? (
          <Empty>No new completions since tracking started. Quests completed before that count in the total only.</Empty>
        ) : (
          <ul className="list">
            {d.recentQuests.map((q) => (
              <li key={q.quest_id}>
                <span>{q.name ?? `Quest #${q.quest_id}`}</span>
                <span className="muted small">{ago(q.first_seen_ts)}</span>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      {d.gearChanges.length > 0 && (
        <Panel title="Gear changes">
          <ul className="list">
            {d.gearChanges.map((g) => (
              <li key={`${g.slot}-${g.valid_from}`}>
                <span>
                  {SLOT_LABEL[g.slot] ?? g.slot}: <ItemName item={g} id={g.item_id} />
                </span>
                <span className="muted small">{dateTime(g.valid_from)}</span>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}
