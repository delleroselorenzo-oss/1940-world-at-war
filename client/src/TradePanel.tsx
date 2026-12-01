import { useEffect, useMemo, useState } from "react";
import {
  BUILDINGS,
  blockadeHolds,
  cargoAtSea,
  CONVOY,
  convoyPlan,
  planCost,
  seaImportsPerDay,
  straitControllers,
  portZone,
  zoneForces,
  convoysActive,
  importCapacityPerDay,
  seaFraction,
  importFlows,
  RESOURCE_NAMES,
  syntheticPerDay,
  TRADABLE,
  TRADE,
  type GameState,
  type Order,
  type ResourceId,
  effectiveBuildings,
} from "@waw/shared";
import type { LoadedMap } from "./map/loadMap.js";
import { MarketSection } from "./MarketSection.js";
import { formatAmount } from "./ui/format.js";
import { ResourceIcon } from "./ui/ResourceIcon.js";

// Commercio: borsa degli scambi tra nazioni, mercato estero (il resto del mondo, fuori dalla mappa) e carburante sintetico.

interface TradePanelProps {
  map: LoadedMap;
  game: GameState;
  error: string | null;
  onSetImport: (resource: ResourceId, perDay: number) => void;
  order(o: Order): string | null;
  onSelectProvince: (id: string) => void;
  onClose: () => void;
}

export function TradePanel({ map, game, error, onSetImport, order, onSelectProvince, onClose }: TradePanelProps) {
  const [tab, setTab] = useState<"market" | "foreign">("market");
  const nation = game.playerNation;
  const capacity = importCapacityPerDay(map.data, game, nation, map.nav);
  const flows = importFlows(map.data, game, nation, capacity);
  const byConvoy = convoysActive(map.nav);
  const seaShare = byConvoy ? seaFraction(flows, capacity) : 0;
  const atSea = cargoAtSea(game, nation);
  const atSeaTotal = Object.values(atSea.cargo).reduce((sum, v) => sum + v, 0);
  // Zone di mare bloccate con i loro porti e le navi che bloccano e che difendono.
  const forces = zoneForces(game, map.nav, nation);
  const blockades = [...new Set(capacity.blockaded.map((id) => portZone(map.nav, id)))]
    .filter((z) => forces.has(z) && blockadeHolds(forces.get(z)!))
    .map((z) => ({ zone: z, name: map.nav.sea?.zones[z]?.name ?? "", ports: capacity.blockaded.filter((id) => portZone(map.nav, id) === z), ...forces.get(z)! }));
  // Rotta del prossimo convoglio con i suoi costi (si ricalcola ogni mezz'ora di gioco o quando cambiano contratti e regole).
  const slot = Math.floor(game.time / 30);
  const plan = useMemo(
    () => (byConvoy ? convoyPlan(map.data, game, map.nav, nation, null, game.time) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [byConvoy, slot, game.nations[nation]?.imports, game.straitPolicies, game.relations, nation],
  );
  const seaToday = byConvoy ? seaImportsPerDay(map.data, game, nation, map.nav) : { cargo: {}, cost: 0 };
  const nationName = (id: string) => map.nations.get(id)?.name ?? id;
  const quota = map.nations.get(nation)?.oilConcessionPerDay ?? 0;
  const contracted = Object.values(game.nations[nation]?.imports ?? {}).reduce((sum, v) => sum + (v ?? 0), 0);
  const plants = map.data.provinces
    .filter((p) => game.provinces[p.id]?.owner === nation && (game.buildings[p.id]?.syntheticFuel ?? 0) > 0)
    .map((p) => ({ province: p, level: game.buildings[p.id]!.syntheticFuel!, ...syntheticPerDay(p, game.provinces[p.id]!, effectiveBuildings(game, p.id)) }));

  return (
    <aside className="panel" aria-label="Commercio">
      <header className="panel-header">
        <div>
          <p className="panel-kicker">Economia</p>
          <h2>Commercio</h2>
        </div>
        <button className="icon-button" onClick={onClose} aria-label="Chiudi">
          ×
        </button>
      </header>

      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === "market"} className={tab === "market" ? "active" : ""} onClick={() => setTab("market")}>
          Borsa tra nazioni
        </button>
        <button role="tab" aria-selected={tab === "foreign"} className={tab === "foreign" ? "active" : ""} onClick={() => setTab("foreign")}>
          Mercato estero
        </button>
      </div>

      <div className="panel-body">
        {tab === "market" ? (
          <MarketSection map={map} game={game} order={order} />
        ) : (
          <>
            <p className="muted">
              Il resto del mondo (Americhe, Medio Oriente, colonie) vende risorse a chi può farle arrivare: via mare dalle città costiere e
              dai porti, via terra attraverso i vicini con cui non sei in guerra e senza embargo.
              {byConvoy
                ? " Via terra si paga a ogni accredito; via mare il carico del giorno parte a mezzanotte con un convoglio, pagato alla partenza con il nolo, che le navi, i sottomarini e gli aerei nemici possono affondare e che negli stretti può pagare un pedaggio o essere sequestrato."
                : " Si paga in denaro a ogni accredito."}
            </p>

            <h3>Capacità di importazione</h3>
            <dl className="facts">
              <div>
                <dt>Via mare</dt>
                <dd className={capacity.blockadedPerDay > 0 ? "warning" : undefined}>
                  {formatAmount(capacity.sea)} al giorno
                  {capacity.blockadedPerDay > 0 && ` (−${formatAmount(capacity.blockadedPerDay)} per il blocco)`}
                </dd>
              </div>
              <div>
                <dt>Via terra</dt>
                <dd>{formatAmount(capacity.overland)} al giorno</dd>
              </div>
              <div className="wide">
                <dt>Impegnata dai contratti</dt>
                <dd className={contracted > capacity.total ? "warning" : undefined}>
                  {formatAmount(contracted)} su {formatAmount(capacity.total)} al giorno
                  {contracted > capacity.total && " · i contratti arrivano ridotti in proporzione"}
                </dd>
              </div>
            </dl>
            {blockades.map((b) => (
              <p key={b.zone} className="warning small">
                Blocco navale ({b.name}): {b.blockers} navi nemiche contro {b.defenders} tue o alleate. Porti chiusi:{" "}
                {b.ports.map((id, i) => (
                  <span key={id}>
                    {i > 0 && ", "}
                    <button className="link-button" onClick={() => onSelectProvince(id)}>
                      {map.provinces.get(id)?.name ?? id}
                    </button>
                  </span>
                ))}
                . Per romperlo affonda le navi che bloccano o porta nella zona almeno {b.blockers + 1} navi di superficie.
              </p>
            ))}
            {capacity.blockaded.length === 0 && (
              <p className="muted small">
                Un porto si blocca con almeno {CONVOY.blockadeMinShips} navi di superficie di chi è in guerra con te o ti ha messo l'embargo,
                nella zona di mare del porto.
              </p>
            )}
            {byConvoy && (flows.length > 0 || atSea.convoys > 0) && (
              <p className="muted small">
                Via mare {Math.round(seaShare * 100)}% dei contratti
                {atSea.convoys > 0
                  ? ` · in mare ${atSea.convoys === 1 ? "1 convoglio" : `${atSea.convoys} convogli`} con ${formatAmount(atSeaTotal)} di carico`
                  : " · nessun convoglio in mare"}
                .
              </p>
            )}
            {byConvoy && seaToday.cost > 0 && (
              <>
                <h3>Convoglio del giorno</h3>
                {plan ? (
                  <>
                    <p className="small">
                      Entra da <strong>{plan.gate?.name}</strong> e arriva a{" "}
                      <button className="link-button" onClick={() => onSelectProvince(plan.to)}>
                        {map.provinces.get(plan.to)?.name ?? plan.to}
                      </button>
                      : {formatAmount(Math.round(plan.km))} km in {Math.max(1, Math.round(plan.minutes / 60))} h. Parte a mezzanotte (e subito,
                      con la differenza, quando alzi un contratto) e arriva sempre entro {Math.round(CONVOY.maxMinutes / 60)} ore.
                    </p>
                    <ul className="convoy-route small">
                      <li>
                        Nolo: {(plan.freight * 100).toFixed(1)}% del carico ({formatAmount(Math.round(seaToday.cost * plan.freight))} di
                        denaro al giorno)
                      </li>
                      {plan.straits.map((x, i) => (
                        <li key={i}>
                          {x.strait.name} ({straitControllers(game, x.strait, game.time).map(nationName).join(", ") || "nessuno"}):{" "}
                          {x.charges.length === 0 ? (
                            <span className="good">libero</span>
                          ) : (
                            x.charges.map((c, k) => (
                              <span key={k} className="bad">
                                {k > 0 && ", "}
                                {c.policy.mode === "seize"
                                  ? `sequestro di ${nationName(c.by)}: perdi tutto il carico`
                                  : `pedaggio di ${nationName(c.by)} del ${Math.round(c.policy.rate * 100)}%`}
                              </span>
                            ))
                          )}
                        </li>
                      ))}
                      {plan.risk > 0 && (
                        <li className="bad">Rischio: navi o aerei nemici vicino alla rotta (conta come perdere il {Math.round(plan.risk * 100)}%)</li>
                      )}
                    </ul>
                    {plan.kept === 0 && (
                      <p className="warning small">
                        Tutte le rotte passano da uno stretto dove sequestrano i tuoi convogli: il carico pagato andrà perso. Riduci i contratti,
                        scorta i convogli prendendo lo stretto con la flotta, o tratta.
                      </p>
                    )}
                    <p className="muted small">
                      Tra le rotte possibili il convoglio prende quella che costa meno in tutto (nolo, pedaggi, rischio): adesso il{" "}
                      {Math.round(planCost(plan) * 100)}% del carico.
                    </p>
                  </>
                ) : (
                  <p className="warning small">Nessun porto raggiungibile dal mare: i convogli non partono.</p>
                )}
              </>
            )}
            <p className="muted small">
              Ogni città costiera vale {formatAmount(TRADE.portCityPerDay)}, ogni porto costruito dal genio {formatAmount(TRADE.portPerLevel)};
              ogni vicino in pace {formatAmount(TRADE.overlandPerNeighbor)} (al massimo {formatAmount(TRADE.overlandMax)}).
            </p>

            <h3>Contratti</h3>
            <p className="muted small">Tutti i contratti insieme non possono superare la capacità di importazione.</p>
            {TRADABLE.map((r) => (
              <ImportRow
                key={r}
                resource={r}
                requested={game.nations[nation]?.imports?.[r] ?? 0}
                flow={flows.find((f) => f.resource === r)}
                quota={r === "oil" ? quota : 0}
                onSet={(v) => onSetImport(r, v)}
              />
            ))}
            {error && (
              <p className="error-text" role="alert">
                {error}
              </p>
            )}

            <h3>Carburante sintetico</h3>
            {plants.length === 0 ? (
              <p className="muted small">
                Nessun impianto. Si costruisce nelle città: ogni livello trasforma {formatAmount(BUILDINGS.syntheticMetalPerLevel)} di metallo
                in {formatAmount(BUILDINGS.syntheticOilPerLevel)} di petrolio al giorno.
              </p>
            ) : (
              <ul className="plain-list">
                {plants.map((p) => (
                  <li key={p.province.id}>
                    <button className="link-button" onClick={() => onSelectProvince(p.province.id)}>
                      {p.province.name}
                    </button>{" "}
                    liv. {p.level}: −{formatAmount(p.metal)} metallo, +{formatAmount(p.oil)} petrolio al giorno
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </aside>
  );
}

interface ImportRowProps {
  resource: ResourceId;
  requested: number;
  flow: ReturnType<typeof importFlows>[number] | undefined;
  quota: number;
  onSet: (perDay: number) => void;
}

function ImportRow({ resource, requested, flow, quota, onSet }: ImportRowProps) {
  const [value, setValue] = useState(String(requested));
  useEffect(() => setValue(String(requested)), [requested]);
  const price = TRADE.prices[resource]!;
  const amount = Number(value);
  const valid = value.trim() !== "" && Number.isFinite(amount) && amount >= 0;

  return (
    <div className="import-row">
      <p>
        <ResourceIcon resource={resource} /> <strong>{RESOURCE_NAMES[resource]}</strong>{" "}
        <span className="muted">
          · {price.toLocaleString("it-IT")} di denaro l'uno
          {quota > 0 && ` (i primi ${formatAmount(quota)} al giorno dalle tue concessioni a ${TRADE.concessionPrice.toLocaleString("it-IT")})`}
        </span>
      </p>
      <form
        className="import-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) onSet(amount);
        }}
      >
        <label>
          Al giorno
          <input type="number" min={0} step={100} value={value} onChange={(e) => setValue(e.target.value)} />
        </label>
        <button className="button small" type="submit" disabled={!valid || amount === requested}>
          Firma
        </button>
        {requested > 0 && (
          <button className="link-button" type="button" onClick={() => onSet(0)}>
            Annulla contratto
          </button>
        )}
      </form>
      {flow && (
        <p className="small">
          Arrivano {formatAmount(flow.perDay)} al giorno per {formatAmount(flow.cost)} di denaro
          {flow.perDay < flow.requested && <span className="warning"> · la capacità non basta per tutto il contratto</span>}
        </p>
      )}
    </div>
  );
}
