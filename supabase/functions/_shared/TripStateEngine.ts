import { TripStatus } from "./domain/trip/TripState.ts";
import { assertValidTransition } from "./domain/trip/TripRules.ts";
import { GPSPoint, TripEventType } from "./domain/trip/TripTypes.ts";

export class TripStateEngine {
  constructor(
    private tripRepo: any,
    private geoService: any,
    private eventBus: any
  ) {}

  /**
   * CORE STATE TRANSITION METHOD
   */
  async transition(
    tripId: string,
    nextStatus: TripStatus,
    meta?: any
  ) {
    const trip = await this.tripRepo.getById(tripId);

    if (!trip) throw new Error("Trip not found");

    // 🔒 enforce rules
    assertValidTransition(trip.status, nextStatus);

    const previousStatus = trip.status;

    trip.status = nextStatus;
    trip.updated_at = new Date().toISOString();

    if (nextStatus === TripStatus.BOARDING) {
      trip.started_at = trip.started_at ?? new Date().toISOString();
    }

    if (nextStatus === TripStatus.COMPLETED) {
      trip.ended_at = new Date().toISOString();
    }

    await this.tripRepo.update(tripId, trip);

    await this.eventBus.emit(TripEventType.TRIP_STARTED, {
      tripId,
      from: previousStatus,
      to: nextStatus,
      meta,
    });

    return trip;
  }

  /**
   * GPS ENTRY POINT (CALLED EVERY 3–5 SECONDS)
   */
  async ingestLocation(tripId: string, point: GPSPoint) {
    const trip = await this.tripRepo.getById(tripId);
    if (!trip) return;

    // store raw GPS
    await this.tripRepo.insertLocation(tripId, point);

    // 🚨 POSTGIS CHECK
    const nearestStop = await this.geoService.findNearestStop(
      trip.route_id,
      point
    );

    if (!nearestStop) return;

    const distance = nearestStop.distance;

    // geofence trigger
    if (distance <= nearestStop.geofence_radius) {
      await this.handleStopArrival(tripId, nearestStop.id);
      return;
    }

    // realtime update
    await this.eventBus.emit(
      TripEventType.TRIP_LOCATION_UPDATED,
      {
        tripId,
        point,
      }
    );
  }

  /**
   * STOP ARRIVAL LOGIC
   */
  async handleStopArrival(tripId: string, stopId: string) {
    const trip = await this.tripRepo.getById(tripId);

    if (trip.status === TripStatus.COMPLETED) return;

    await this.transition(tripId, TripStatus.AT_STOP, {
      stopId,
    });

    await this.eventBus.emit(TripEventType.TRIP_STOP_ARRIVED, {
      tripId,
      stopId,
    });

    // auto resume after delay (configurable)
    setTimeout(() => {
      this.resumeTrip(tripId);
    }, 8000);
  }

  /**
   * RESUME AFTER STOP
   */
  async resumeTrip(tripId: string) {
    const trip = await this.tripRepo.getById(tripId);

    if (trip.status !== TripStatus.AT_STOP) return;

    await this.transition(tripId, TripStatus.ACTIVE);
  }

  /**
   * COMPLETE TRIP
   */
  async completeTrip(tripId: string) {
    await this.transition(tripId, TripStatus.COMPLETED);
  }

  /**
   * CANCEL TRIP (emergency / breakdown)
   */
  async cancelTrip(tripId: string, reason?: string) {
    await this.transition(tripId, TripStatus.CANCELLED, {
      reason,
    });
  }
}