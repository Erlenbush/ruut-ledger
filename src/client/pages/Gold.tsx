import type { CharacterDetail } from "../../shared/api";
import { useApi } from "../api";
import { TimeChart } from "../components/charts";
import { Coins, Empty, ErrorBox, Loading, Panel } from "../components/ui";
import { ago, moneyShort } from "../format";
import { SERIES } from "../tokens";
import { useSelectedCharacter } from "./Character";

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
          <Empty>Gold comes from the RuutLedger addon. Install it and the uploader (see the repo's addon/ and uploader/ folders), then /reload in game.</Empty>
        )}
      </Panel>
    </div>
  );
}
