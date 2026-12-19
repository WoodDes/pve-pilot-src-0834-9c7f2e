import { eligibleOcrExtracts } from "../lib/exfilFilter";
import { ChevronLeft } from "lucide-react";
import { useEffect, useMemo, useState, useSyncExternalStore, type ComponentProps } from "react";
import type { PlayerTrack } from "../lib/liveSession";
import { clearMapHints, EMPTY_MAP_HINTS, loadMapHints } from "../lib/questHints";
import { buildOptimalRaidRoute } from "../lib/raidPlanner";
import type { MapQuestHints } from "../types/models";
import { MapCanvas } from "./MapCanvas";
import { MapQuestSidebar } from "./MapQuestSidebar";

type CanvasProps = Omit<ComponentProps<typeof MapCanvas>,
  "playerPos" | "playerTrail" | "activeFloor" | "onChangeFloor" | "onClearTrail" | "raidRoute" | "hints">;

type SidebarProps = Omit<ComponentProps<typeof MapQuestSidebar>,
  "mapData" | "tasks" | "statuses" | "progress" | "pinOverrides" | "showAllMapQuests" | "userMarkers" |
  "onToggleObjective" | "pickingPinFor" | "showRoute" | "raidRoute" | "sidebarTab" | "setSidebarTab">;

interface Props extends CanvasProps {
  track: PlayerTrack;
  sidebar: SidebarProps | null;
  activeCount: number;
  onExpand: () => void;
}

export function MapWorkspace({ track, sidebar, activeCount, onExpand, ...canvas }: Props) {
  const { trail, floor } = useSyncExternalStore(track.subscribe, track.read);
  const player = trail.at(-1) ?? null;
  const [tab, setTab] = useState<"quests" | "raid">("quests");
  const { mapData, tasks, statuses, progress, pinOverrides, layers, activeExfils } = canvas;
  const [hintState, setHintState] = useState<{ mapKey: string; hints: MapQuestHints } | null>(null);

  // Map is the initial tab. Mounting it alone must not fetch the hints JSON.
  // React delegates these handlers; no native listener, polling or startup timer.
  const [hintsRequested, setHintsRequested] = useState(false);
  const requestHints = hintsRequested ? undefined : () => setHintsRequested(true);
  useEffect(() => {
    if (!hintsRequested) return;
    let alive = true;
    const mapKey = mapData.normalizedName;
    void loadMapHints(mapKey, tasks).then((slice) => {
      if (alive) setHintState({ mapKey, hints: slice });
    });
    return () => {
      alive = false;
      clearMapHints();
    };
  }, [hintsRequested, mapData.normalizedName, tasks]);
  const hints = hintState?.mapKey === mapData.normalizedName ? hintState.hints : EMPTY_MAP_HINTS;

  const showPlan = !!sidebar && tab === "raid";
  const needRoute = layers.showRoute || showPlan;
  const side = canvas.autoFilterExtractsBySide ? canvas.raidSide : "all";
  const eligible = useMemo(() => eligibleOcrExtracts(activeExfils, mapData.normalizedName), [activeExfils, mapData.normalizedName]);
  const route = useMemo(() => needRoute
    ? buildOptimalRaidRoute(mapData, tasks, statuses, progress, pinOverrides, player, floor, eligible, side)
    : null, [needRoute, mapData, tasks, statuses, progress, pinOverrides, player, floor, eligible, side]);

  return (
    <main className="workspace" onPointerDownCapture={requestHints} onKeyDownCapture={requestHints}
      onPointerMoveCapture={hintsRequested ? undefined : e => { if (e.movementX || e.movementY) requestHints?.(); }}>
      <MapCanvas {...canvas} playerPos={player} playerTrail={trail} activeFloor={floor}
        onChangeFloor={track.selectFloor} onClearTrail={track.clear} raidRoute={route} hints={hints} />
      {sidebar ? (
        <MapQuestSidebar {...sidebar} mapData={mapData} tasks={tasks} statuses={statuses}
          progress={progress} pinOverrides={pinOverrides} showAllMapQuests={canvas.showAllMapQuests}
          userMarkers={canvas.userMarkers}
          onToggleObjective={canvas.onToggleObjective} pickingPinFor={canvas.pickingPinFor}
          showRoute={layers.showRoute} raidRoute={showPlan ? route : null}
          sidebarTab={tab} setSidebarTab={setTab} />
      ) : !canvas.mapMode && (
        <button type="button" className="btn btn-primary sidebar-expand-fab" onClick={onExpand}>
          <ChevronLeft size={14} />
          Квесты ({activeCount})
        </button>
      )}
    </main>
  );
}
