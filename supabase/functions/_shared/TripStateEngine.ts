import { IN_PROGRESS_STATUSES, TripState, TripStatus } from "./domain/trip/TripState.ts";
import { assertValidTransition } from "./domain/trip/TripRules.ts";
import { GPSPoint, IngestResult } from "./domain/trip/TripTypes.ts";
import { TripRepo } from "./TripRepo.ts";
import { GeoService } from "./GeoService.ts";

/** Pings less accurate than this are stored but not used for geofencing. */
const MAX_ACCURACY_M = 75;

/**
 * Drives a trip from GPS pings.
 *
 *   BOARDING  — entering a stop records it as current; leaving the current
 *               stop (or the first ping away from any stop) → ACTIVE.
 *   ACTIVE    — entering the next unreached stop → AT_STOP,
 *               or → COMPLETED if it is the route's final stop.
 *   AT_STOP   — still inside the stop: nothing. Left it → ACTIVE (and, if the
 *               same ping is already inside a later stop, → AT_STOP again).
 *
 * Starting (scheduled → boarding) and manual complete/cancel are done by the
 * start_trip / complete_trip / cancel_trip SQL functions. The database trigger
 * validates every transition, stamps actual_start/actual_end and writes
 * trip_events, so this class never writes events itself.
 */
export class TripStateEngine {
  constructor(private tripRepo: TripRepo, private geoService: GeoService) {}

  /**
   * Compare-and-set transition. Returns the updated trip, or null if another
   * ping changed the trip first (the next ping will re-evaluate).
   */
  private async transition(
    trip: TripState,
    next: TripStatus,
    patch: Partial<Pick<TripState, "current_stop_id" | "next_stop_order">> = {},
  ): Promise<TripState | null> {
    assertValidTransition(trip.status, next);
    const ok = await this.tripRepo.updateIfStatus(trip.id, trip.status, { status: next, ...patch });
    return ok ? { ...trip, ...patch, status: next } : null;
  }

  async ingestLocation(tripId: string, point: GPSPoint): Promise<IngestResult> {
    let trip = await this.tripRepo.getById(tripId);
    if (!trip) return "not_found";
    if (!IN_PROGRESS_STATUSES.includes(trip.status)) return "not_in_progress";

    await this.tripRepo.insertLocation(trip.id, point);

    if (point.accuracy != null && point.accuracy > MAX_ACCURACY_M) return "low_accuracy";

    const ctx = await this.geoService.stopContext(trip.id, point);

    if (trip.status === TripStatus.BOARDING) {
      if (ctx.arrivalStopId && !ctx.arrivalIsLast) {
        const ok = await this.tripRepo.updateIfStatus(trip.id, TripStatus.BOARDING, {
          current_stop_id: ctx.arrivalStopId,
          next_stop_order: ctx.arrivalOrder! + 1,
        });
        return ok ? "boarding" : "conflict";
      }
      if (ctx.insideCurrent) return "boarding";
      return (await this.transition(trip, TripStatus.ACTIVE)) ? "departed" : "conflict";
    }

    let resumed = false;
    if (trip.status === TripStatus.AT_STOP) {
      if (ctx.insideCurrent) return "dwelling";
      const next = await this.transition(trip, TripStatus.ACTIVE);
      if (!next) return "conflict";
      trip = next;
      resumed = true;
    }

    // ACTIVE
    if (!ctx.arrivalStopId) return resumed ? "resumed" : "moving";

    const arrived = await this.transition(
      trip,
      ctx.arrivalIsLast ? TripStatus.COMPLETED : TripStatus.AT_STOP,
      { current_stop_id: ctx.arrivalStopId, next_stop_order: ctx.arrivalOrder! + 1 },
    );
    if (!arrived) return "conflict";
    return ctx.arrivalIsLast ? "completed" : "arrived";
  }
}
