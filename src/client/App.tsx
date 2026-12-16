import { useOffline } from "./api";
import { AuctionsPage, ItemPage } from "./pages/Auctions";
import { CharacterPage } from "./pages/Character";
import { GoldPage } from "./pages/Gold";
import { MorePage } from "./pages/More";
import { PushPanel } from "./push";
import { go, useRoute } from "./router";

const TABS = [
  { id: "character", label: "Character", icon: "⚔" },
  { id: "auctions", label: "Auctions", icon: "⚖" },
  { id: "gold", label: "Gold", icon: "◉" },
  { id: "more", label: "More", icon: "☰" },
] as const;

export function App() {
  const [section = "character", sub] = useRoute();
  const tab = section === "item" ? "auctions" : section;
  const offline = useOffline();
  let page;
  switch (section) {
    case "auctions":
      page = <AuctionsPage sub={sub} />;
      break;
    case "item":
      page = sub && /^\d+$/.test(sub) ? <ItemPage id={Number(sub)} key={sub} /> : <AuctionsPage sub={undefined} />;
      break;
    case "gold":
      page = <GoldPage />;
      break;
    case "more":
      page = <MorePage push={<PushPanel />} />;
      break;
    default:
      page = <CharacterPage />;
  }
  return (
    <div className="app">
      <header className="topbar">
        <span className="brand">Ruut Ledger</span>
        {offline && <span className="offline" role="status">offline · cached data</span>}
      </header>
      <main className="main">{page}</main>
      <nav className="tabbar" aria-label="Sections">
        {TABS.map((t) => (
          <button key={t.id} className={t.id === tab ? "on" : ""} aria-current={t.id === tab ? "page" : undefined} onClick={() => go(t.id)}>
            <span className="tab-icon" aria-hidden>
              {t.icon}
            </span>
            {t.label}
          </button>
        ))}
      </nav>
    </div>
  );
}
