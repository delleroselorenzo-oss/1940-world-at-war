import { useEffect, useState, type ReactNode, type Ref } from "react";
import {
  ARMOR_CLASSES,
  ARMOR_CLASS_NAMES,
  armyAntiAir,
  armyDamage,
  armyHealth,
  armyPosition,
  armyRangeKm,
  armySpeedKmh,
  armyTerrainSpeeds,
  canFireAtRange,
  COMBAT,
  arrivalTime,
  availableWorks,
  destination,
  formatGameTime,
  isAttacking,
  MOVEMENT,
  provinceIdAt,
  RESOURCE_IDS,
  RESOURCE_NAMES,
  TERRAIN_NAMES,
  terrainAt,
  UNIT_TYPES,
  VISION,
  WORK_NAMES,
  doctrineOf,
  type Army,
  type GameState,
  type Terrain,
  type UnitTypeId,
  type LngLat,
  type WorkType,
  travelKmh,
  remainingVia,
} from "@waw/shared";
import type { LoadedMap } from "./map/loadMap.js";
import { CostList } from "./ui/CostList.js";
import { formatAmount, formatCountdown, formatDelay } from "./ui/format.js";
import { Flag } from "./ui/Flag.js";
import { SplitForm } from "./ui/SplitForm.js";
import { unitImageUrl } from "./ui/unitImages.js";
import { UnitSheet } from "./UnitSheet.js";
import { groupUnits } from "./ui/units.js";

/**
 * Cosa farà il prossimo tocco sulla mappa (barra degli ordini, `ui/ArmyOrderBar.tsx`): muoversi, attaccare, o aggiungere
 * una tappa in fondo alla marcia in corso ("append": la meta di adesso diventa una tappa e si prosegue fin lì).
 */
export type ArmyMode = "move" | "attack" | "append" | null;

/** Ritardi proposti per "Ritarda", in minuti di gioco. */
const DELAYS = [0, 30, 60, 120, 240, 480, 720, 1440];

interface ArmyPanelProps {
  map: LoadedMap;
  army: Army;
  game: GameState;
  now: number;
  error: string | null;
  /** Armate nemiche a contatto in questo momento. */
  foes: Army[];
  /** Si conosce la composizione (armata propria, o nemica vista da vicino). */
  known: boolean;
  delayMinutes: number;
  /** Il prossimo ordine di marcia può usare il treno. */
  useRail: boolean;
  onDelay(minutes: number): void;
  onUseRail(useRail: boolean): void;
  onStop(): void;
  /** Ritirata: come Muovi, il prossimo tocco sulla mappa dà la meta. */
  onRetreat(): void;
  onWork(work: WorkType): void;
  onCancelWork(): void;
  /** Stacca le unità indicate in un'armata nuova. */
  onSplit(units: string[]): void;
  onSelectArmy(id: string): void;
  onSelectProvince(id: string): void;
  onClose(): void;
  /** Barra degli ordini, sopra il pannello. */
  commands?: ReactNode;
  ref?: Ref<HTMLElement>;
}

export function ArmyPanel(props: ArmyPanelProps) {
  const { map, army, game, now, error, foes, known, delayMinutes, useRail, onDelay, onUseRail, onRetreat, onWork, onCancelWork, onSplit, onSelectArmy, onSelectProvince, onClose, commands, ref } =
    props;
  const [info, setInfo] = useState(false);
  const [sheet, setSheet] = useState<UnitTypeId | null>(null);
  const [showWorks, setShowWorks] = useState(false);
  const nation = map.nations.get(army.owner);
  const mine = army.owner === game.playerNation;
  const health = armyHealth(army);
  const hp = army.units.reduce((n, u) => n + u.hp, 0);
  const maxHp = army.units.reduce((n, u) => n + UNIT_TYPES[u.type].hp, 0);
  const range = armyRangeKm(army);
  const fighting = foes.length > 0;
  const speed = armySpeedKmh(army);
  const doctrine = doctrineOf(army.owner);
  // Terreno dove si trova adesso: cambia la velocità fuori strada e la forza.
  const terrain = terrainAt(map.nav, armyPosition(army, now));
  const terrainSpeed = terrain ? Math.round(speed * armyTerrainSpeeds(army)[terrain] * 10) / 10 : speed;
  // Tempo reale che manca a un minuto di gioco.
  const countdown = (t: number) => formatCountdown(((t - now) * 60) / game.clock.speed);
  const target = destination(army);
  const eta = army.move ? arrivalTime(army) : null;

  // Nome della provincia sotto un punto, cliccabile.
  const place = (at: LngLat) => {
    const id = provinceIdAt(map.nav, at);
    const p = id ? map.provinces.get(id) : undefined;
    return p ? (
      <button className="link" onClick={() => onSelectProvince(p.id)}>
        {p.name}
      </button>
    ) : (
      <span className="muted">—</span>
    );
  };

  // I lavori sui pozzi compaiono solo dove c'è un giacimento.
  const works = mine
    ? availableWorks(game, { map: map.data, nav: map.nav }, army, now).filter(
        (w) => !((w.work === "sabotageWells" || w.work === "repairWells") && !w.target),
      )
    : [];

  return (
    <div className="army-dock">
      {commands}
      <section className="panel army-banner" aria-label="Dettagli armata" ref={ref}>
        <header className="army-banner-header" style={{ ["--nation" as string]: nation?.color ?? "#888" }}>
          <Flag nation={army.owner} />
          <div className="army-banner-title">
            <h2>{known ? `Armata · ${army.units.length} unità` : "Armata"}</h2>
            <p>
              {nation?.name ?? army.owner}
              {mine && <span className="tag">la tua armata</span>}
            </p>
          </div>
          {known && (
            <button className="icon-button" onClick={() => setInfo(true)} aria-label="Info armata" title="Info armata: forza contro ogni bersaglio">
              i
            </button>
          )}
          <button className="icon-button" onClick={onClose} aria-label="Chiudi">
            ×
          </button>
        </header>

        <p className="army-banner-status">{statusLine(army, now, fighting, foes.length, place, countdown)}</p>

        <div className="army-banner-body">
          {/* Unità: una casella per tipo con la foto, il numero e la salute; toccandola si apre la scheda. */}
          {known ? (
            <ul className="unit-tiles" aria-label="Composizione">
              {groupUnits(army.units).map((g) => {
                const share = g.hp / (g.count * UNIT_TYPES[g.type].hp);
                const src = unitImageUrl(doctrine, g.type);
                return (
                  <li key={g.type}>
                    <button className="unit-tile" onClick={() => setSheet(g.type)} title={`${g.count}× ${g.name} · salute ${Math.round(share * 100)}%`}>
                      <span className="unit-tile-photo">{src ? <img src={src} alt="" /> : <span className="muted">{g.name}</span>}</span>
                      <span className="progress health mini" aria-hidden>
                        <span style={{ width: `${share * 100}%` }} />
                      </span>
                      <span className="unit-tile-foot">
                        <span className="unit-tile-name">{g.name}</span>
                        <strong>{g.count}</strong>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="fog-note">Composizione sconosciuta: si vede solo da vicino, con una tua armata entro {VISION.revealKm} km.</p>
          )}

          {known && (
            <div className="army-banner-health">
              <span className="progress health" aria-hidden>
                <span style={{ width: `${health * 100}%` }} />
              </span>
              <strong>
                {formatAmount(Math.round(hp * 10) / 10)}/{maxHp}
              </strong>
              <span className="muted small">
                {isAttacking(army) ? "assalto" : "difesa"} · {terrainSpeed.toLocaleString("it-IT")} km/h
                {terrain ? ` · ${TERRAIN_NAMES[terrain].toLowerCase()}` : ""}
              </span>
            </div>
          )}

          <dl className="army-banner-facts">
            <dt>Dove</dt>
            <dd>{place(armyPosition(army, now))}</dd>
            {target && (
              <>
                <dt>Meta</dt>
                <dd>{place(target)}</dd>
              </>
            )}
            {eta !== null && (
              <>
                <dt>Arrivo</dt>
                <dd>
                  {formatGameTime(eta)} <span className="muted">(tra {countdown(eta)})</span>
                </dd>
              </>
            )}
          </dl>
        </div>

        {fighting && (
          <ul className="army-foes" aria-label="In combattimento con">
            {foes.map((f) => (
              <li key={f.id}>
                <button onClick={() => onSelectArmy(f.id)}>
                  <span className="swatch" style={{ background: map.nations.get(f.owner)?.color }} />
                  {map.nations.get(f.owner)?.name ?? f.owner} · {f.units.length} unità · {Math.round(armyHealth(f) * 100)}%
                </button>
              </li>
            ))}
          </ul>
        )}

        {known && range > 0 && (
          <p className="muted small">
            {army.move
              ? `Artiglieria in marcia: sparerà da ferma, dopo ${COMBAT.setupMinutes} minuti di messa in batteria.`
              : canFireAtRange(army, now)
                ? `Artiglieria in batteria: colpisce il nemico più vicino entro ${range} km, se non è a contatto.`
                : `Artiglieria in messa in batteria: pronta tra ${countdown(army.settledAt! + COMBAT.setupMinutes)}.`}
          </p>
        )}
        {mine && army.move && remainingVia(army, now).length > 0 && (
          <p className="small muted">
            Passa ancora per {remainingVia(army, now).length === 1 ? "una tappa" : `${remainingVia(army, now).length} tappe`} (i numeri sulla mappa).
          </p>
        )}
        {army.seaPlan && (
          <p className="small muted">
            Oltre il mare: va al porto di {map.provinces.get(army.seaPlan.embark)?.name ?? army.seaPlan.embark}, si imbarca e sbarca sulla costa più vicina
            alla meta.
          </p>
        )}

        {/* Azioni che non stanno nella barra degli ordini (Ritarda e Dividi ci andranno con le loro finestre). */}
        {mine && (
          <div className="army-banner-actions">
            <label className="delay">
              Ritarda
              <select value={delayMinutes} onChange={(e) => onDelay(Number(e.target.value))}>
                {DELAYS.map((d) => (
                  <option key={d} value={d}>
                    {d === 0 ? "parti subito" : `parti tra ${formatDelay(d)}`}
                  </option>
                ))}
              </select>
            </label>
            <label
              className="rail-toggle"
              title={`In treno: ${travelKmh(MOVEMENT.railHomeSpeedKmh)} km/h nel tuo territorio con morale almeno ${MOVEMENT.railHomeMinMorale}%, altrimenti ${travelKmh(MOVEMENT.railSpeedKmh)} km/h. Salire e scendere: ${MOVEMENT.railBoardMinutesPerUnit / MOVEMENT.speedFactor} min per unità (max ${MOVEMENT.railBoardMaxMinutes / MOVEMENT.speedFactor} min).`}
            >
              <input type="checkbox" checked={useRail} onChange={(e) => onUseRail(e.target.checked)} />
              Treno
            </label>
            {fighting && (
              <button className="button small" onClick={onRetreat} title="Scegli un punto lontano dal nemico">
                Ritirati
              </button>
            )}
            <SplitForm
              items={army.units.map((u) => ({ id: u.id, type: u.type, name: UNIT_TYPES[u.type].name }))}
              disabledReason={fighting ? "In battaglia non si può dividere l'armata." : army.task ? "L'armata sta lavorando: prima annulla il lavoro." : null}
              onSplit={onSplit}
            />
            {army.task ? (
              <span className="army-task">
                {WORK_NAMES[army.task.work]} · finisce tra {countdown(army.task.finishesAt)}
                <span className="progress" aria-hidden>
                  <span style={{ width: `${Math.min(100, ((now - army.task.startedAt) / (army.task.finishesAt - army.task.startedAt)) * 100)}%` }} />
                </span>
                <button className="button small" onClick={onCancelWork}>
                  Interrompi
                </button>
              </span>
            ) : (
              works.length > 0 && (
                <button className="button small" aria-expanded={showWorks} onClick={() => setShowWorks(!showWorks)}>
                  Lavori {showWorks ? "▴" : "▾"}
                </button>
              )
            )}
          </div>
        )}
        {mine && !army.task && showWorks && (
          <ul className="works">
            {works.map((w) => (
              <li key={w.work}>
                <button
                  className="button small"
                  disabled={w.missing !== null}
                  onClick={() => {
                    onWork(w.work);
                    setShowWorks(false);
                  }}
                >
                  {WORK_NAMES[w.work]}
                </button>
                <span className="muted">
                  {w.missing ?? `${formatDelay(w.minutes)}${w.river ? ` · ${w.river}` : ""}${w.level && w.level > 1 ? ` · livello ${w.level}` : ""}`}
                </span>
                {w.cost && w.missing === null && <CostList cost={w.cost} stock={game.nations[army.owner]?.stock} />}
              </li>
            ))}
          </ul>
        )}

        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
      </section>

      {info && <ArmyInfo army={army} terrain={terrain} speed={speed} onClose={() => setInfo(false)} />}
      {sheet && <UnitSheet unit={sheet} image={unitImageUrl(doctrine, sheet)} onClose={() => setSheet(null)} />}
    </div>
  );
}

/**
 * Info armata (tasto "i"): forza dell'armata contro ogni classe di bersaglio, in attacco e in difesa, con il terreno dove
 * si trova; contraerea; tabella delle unità; mantenimento.
 */
function ArmyInfo({ army, terrain, speed, onClose }: { army: Army; terrain: Terrain | null; speed: number; onClose(): void }) {
  useEffect(() => {
    // In cattura e senza propagare: Esc chiude solo questa finestra, non il pannello sotto.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <article className="sheet" role="dialog" aria-modal="true" aria-label="Info armata" onClick={(e) => e.stopPropagation()}>
        <header className="sheet-header">
          <h2>Info armata</h2>
          <button className="icon-button" onClick={onClose} aria-label="Chiudi">
            ×
          </button>
        </header>
        <div className="sheet-body">
          <h3>Forza{terrain && <span className="muted"> · terreno: {TERRAIN_NAMES[terrain].toLowerCase()}</span>}</h3>
          <table className="stats">
            <thead>
              <tr>
                <th>Contro</th>
                <th>Attacco</th>
                <th>Difesa</th>
              </tr>
            </thead>
            <tbody>
              {ARMOR_CLASSES.map((c) => (
                <tr key={c}>
                  <td>{ARMOR_CLASS_NAMES[c]}</td>
                  <td>{round1(armyDamage(army, c, true, terrain))}</td>
                  <td>{round1(armyDamage(army, c, false, terrain))}</td>
                </tr>
              ))}
              <tr>
                <td>Aerei (contraerea)</td>
                <td>—</td>
                <td>{round1(armyAntiAir(army))}</td>
              </tr>
            </tbody>
          </table>
          <p className="muted small-print">
            Danno ogni 30 minuti di combattimento, con il limite di gruppo e la salute di adesso. L'attacco vale quando marcia o va all'assalto, la
            difesa quando resta ferma.
          </p>

          <h3>Unità</h3>
          <table className="composition">
            <thead>
              <tr>
                <th>Unità</th>
                <th>Salute</th>
                <th title="Velocità in km/h">km/h</th>
                <th title="Attacco contro non corazzati / armatura leggera / armatura pesante">Att.</th>
                <th title="Difesa contro non corazzati / armatura leggera / armatura pesante">Dif.</th>
                <th title="Contraerea: danno agli aerei che attaccano">AA</th>
              </tr>
            </thead>
            <tbody>
              {groupUnits(army.units).map((g) => {
                const t = UNIT_TYPES[g.type];
                const hp = g.hp / (g.count * t.hp);
                return (
                  <tr key={g.type}>
                    <td>
                      {g.count}× {g.name}
                    </td>
                    <td>
                      <span className="progress health mini" title={`${Math.round(hp * 100)}%`}>
                        <span style={{ width: `${hp * 100}%` }} />
                      </span>
                    </td>
                    <td className={travelKmh(t.speedKmh) === speed && army.units.some((u) => travelKmh(UNIT_TYPES[u.type].speedKmh) > speed) ? "slowest" : undefined}>
                      {travelKmh(t.speedKmh)}
                    </td>
                    <td>{ARMOR_CLASSES.map((c) => t.attack[c].toLocaleString("it-IT")).join(" / ")}</td>
                    <td>{ARMOR_CLASSES.map((c) => t.defense[c].toLocaleString("it-IT")).join(" / ")}</td>
                    <td>{t.antiAir}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {army.units.some((u) => travelKmh(UNIT_TYPES[u.type].speedKmh) > speed) && (
            <p className="muted small-print">In evidenza l'unità più lenta: l'armata va alla sua velocità.</p>
          )}

          <h3>Mantenimento al giorno</h3>
          <p>{upkeep(army) || "—"}</p>
        </div>
      </article>
    </div>
  );
}

/** Una frase su cosa sta facendo l'armata. */
function statusLine(
  army: Army,
  now: number,
  fighting: boolean,
  foes: number,
  place: (at: LngLat) => ReactNode,
  countdown: (t: number) => string,
): ReactNode {
  const target = destination(army);
  if (army.task) return <>Lavora: {WORK_NAMES[army.task.work].toLowerCase()}.</>;
  if (army.departure && !army.move)
    return (
      <>
        Parte tra {countdown(army.departure.at)} verso {place(army.departure.target)}.
      </>
    );
  if (fighting) return <>In combattimento con {foes === 1 ? "un'armata" : `${foes} armate`}.</>;
  if (army.halted && target) return <>Marcia verso {place(target)} sospesa: riprenderà da sola a fine scontro.</>;
  if (army.move && target) {
    const eta = arrivalTime(army)!;
    const leg = currentLeg(army, now);
    const how =
      leg === "boarding"
        ? "Sale sul treno"
        : leg === "unloading"
          ? "Scende dal treno"
          : leg === "rail"
            ? "In treno"
            : leg === "ferryBoarding"
              ? "Si imbarca sul traghetto"
              : leg === "ferry"
                ? "In traghetto"
                : "In marcia";
    return (
      <>
        {how} verso {place(target)}, arrivo {formatGameTime(eta)} (tra {countdown(eta)}).
      </>
    );
  }
  return <>Ferma a {place(armyPosition(army, now))}.</>;
}

/** Tratto della marcia in corso: a piedi, in treno o in sosta per salire o scendere. */
function currentLeg(army: Army, now: number): "march" | "rail" | "boarding" | "unloading" | "ferry" | "ferryBoarding" {
  const move = army.move!;
  const i = move.times.findIndex((t) => t > now) - 1;
  const [a, b] = [move.points[i]!, move.points[i + 1]!];
  if (i >= 0 && move.sea?.[i]) return a[0] === b[0] && a[1] === b[1] ? "ferryBoarding" : "ferry";
  if (i < 0 || !move.rail[i]) return "march";
  if (a[0] !== b[0] || a[1] !== b[1]) return "rail";
  // Sosta: si sale se dopo si viaggia in treno, altrimenti si scende.
  return move.rail[i + 1] ? "boarding" : "unloading";
}

function upkeep(army: Army): string {
  const total = Object.fromEntries(RESOURCE_IDS.map((r) => [r, 0])) as Record<(typeof RESOURCE_IDS)[number], number>;
  for (const u of army.units) for (const [r, n] of Object.entries(UNIT_TYPES[u.type].upkeepPerDay)) total[r as keyof typeof total] += n;
  return RESOURCE_IDS.filter((r) => total[r] > 0)
    .map((r) => `${RESOURCE_NAMES[r]} ${formatAmount(total[r])}`)
    .join(" · ");
}

const round1 = (n: number) => Math.round(n * 10) / 10;
