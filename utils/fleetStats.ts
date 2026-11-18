// One definition of the fleet numbers, shared by the Transport dashboard and
// the Buses tab so both screens always show the same figures.
//
//   fleet       — every bus of the school
//   onRoad      — buses on a trip that is boarding / active / at a stop
//   available   — status 'active' and not on the road (can take a trip now)
//   maintenance — status 'maintenance'
//   inactive    — status 'inactive'

export const IN_PROGRESS_TRIP_STATUSES = ['boarding', 'active', 'at_stop'] as const;

export interface FleetBus { id: string; status: string; }
export interface FleetTrip { bus_id: string | null; status: string; }

export interface FleetSummary {
  fleet: number;
  onRoad: number;
  available: number;
  maintenance: number;
  inactive: number;
  /** ids of buses currently on a running trip */
  onRoadIds: Set<string>;
}

export function summarizeFleet(buses: FleetBus[], trips: FleetTrip[]): FleetSummary {
  const onRoadIds = new Set(
    trips
      .filter(t => t.bus_id && (IN_PROGRESS_TRIP_STATUSES as readonly string[]).includes(t.status))
      .map(t => t.bus_id as string),
  );
  return {
    fleet: buses.length,
    onRoad: buses.filter(b => onRoadIds.has(b.id)).length,
    available: buses.filter(b => b.status === 'active' && !onRoadIds.has(b.id)).length,
    maintenance: buses.filter(b => b.status === 'maintenance').length,
    inactive: buses.filter(b => b.status === 'inactive').length,
    onRoadIds,
  };
}
