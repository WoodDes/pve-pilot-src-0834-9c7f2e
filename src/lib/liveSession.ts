import type { LogEventMessage, PlayerPosition } from "../types/models";
import { getInteractiveMapConfig, resolveFloorForPoint } from "./mapProjection";

// One instance per PilotShell. Watcher events keep accumulating while a view is unmounted.
class Snapshot<T> {
  private readonly listeners = new Set<() => void>();

  constructor(private value: T) {}

  read = () => this.value;

  subscribe = (notify: () => void) => {
    this.listeners.add(notify);
    return () => { this.listeners.delete(notify); };
  };

  protected publish(value: T) {
    this.value = value;
    for (const notify of this.listeners) notify();
  }
}

export class EventLog extends Snapshot<LogEventMessage[]> {
  constructor() { super([]); }

  append(message: LogEventMessage) {
    this.publish([message, ...this.read().slice(0, 149)]);
  }
}

export class PlayerTrack extends Snapshot<{ trail: PlayerPosition[]; floor: string | null }> {
  constructor() { super({ trail: [], floor: null }); }

  move(pos: PlayerPosition, mapKey: string, autoFloor: boolean) {
    const { trail, floor } = this.read();
    this.publish({
      trail: [...trail.slice(-300), pos],
      floor: autoFloor ? resolveFloorForPoint(getInteractiveMapConfig(mapKey), pos.x, pos.y, pos.z) : floor,
    });
  }

  selectFloor = (floor: string | null) => {
    if (floor !== this.read().floor) this.publish({ ...this.read(), floor });
  };

  clear = () => { this.publish({ trail: [], floor: this.read().floor }); };

  reset() { this.publish({ trail: [], floor: null }); }
}
