import { useEffect, useState } from "react";
import type { AppSettings, GameModeSignals } from "../types/models";
import { getGameModeSignals, listenGameModeChanges } from "./tauriBridge";

export function gameModeActive(settings: AppSettings, signals: GameModeSignals) {
  return settings.gameModeEnabled || (settings.autoGameModeOnMinimize && signals.minimized)
    || (settings.autoGameModeOnRaid && signals.raidActive);
}

export function useGameMode(settings: AppSettings, initialRaid: boolean, report: (text: string, error: boolean) => void) {
  const automatic = settings.autoGameModeOnMinimize || settings.autoGameModeOnRaid;
  const [signals, setSignals] = useState<GameModeSignals | null>(null);
  useEffect(() => {
    if (!automatic) {
      setSignals(null);
      return;
    }
    let closed = false;
    let revision = 0;
    let unsubscribe: (() => void) | undefined;
    const failed = (error: unknown) => {
      if (closed) return;
      setSignals({ minimized: false, raidActive: false });
      report(`Ошибка автоматического игрового режима. ${String(error)}`, true);
    };
    const refresh = () => {
      if (closed) return;
      const id = ++revision;
      void getGameModeSignals().then(next => {
        if (!closed && revision === id) setSignals(next);
      }, error => { if (revision === id) failed(error); });
    };
    // Register first so that a raid transition during startup cannot be missed.
    void listenGameModeChanges(refresh).then(stop => {
      if (closed) { stop(); return; }
      unsubscribe = stop;
      refresh();
    }, failed);
    return () => { closed = true; unsubscribe?.(); };
  }, [automatic, report]);

  const active = gameModeActive(settings, signals ?? { minimized: false, raidActive: initialRaid });
  return { active, deferSync: active || (automatic && !signals), minimized: automatic && signals?.minimized };
}
