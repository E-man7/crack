/**
 * GPS coordinate structure
 */
export interface GPSPoint {
  lat: number;
  lng: number;
  accuracy?: number;
  speed?: number;
  heading?: number;
  timestamp: string;
}

/**
 * Trip event types. Rows in public.trip_events are written by the
 * trips_after_status_change DB trigger (one per status transition), so every
 * code path produces the same events.
 */
export enum TripEventType {
  TRIP_STARTED = "trip.started",        // scheduled → boarding
  TRIP_DEPARTED = "trip.departed",      // boarding  → active
  TRIP_STOP_ARRIVED = "trip.stop_arrived",
  TRIP_RESUMED = "trip.resumed",        // at_stop   → active
  TRIP_COMPLETED = "trip.completed",
  TRIP_CANCELLED = "trip.cancelled",
}

/**
 * Where a GPS point sits relative to the trip's stops
 * (result of the trip_stop_context SQL function).
 */
export interface StopContext {
  /** Still inside the geofence of trips.current_stop_id (with hysteresis). */
  insideCurrent: boolean;
  /** Lowest-order unreached stop whose geofence contains the point. */
  arrivalStopId: string | null;
  arrivalOrder: number | null;
  /** The arrival stop is the route's final stop. */
  arrivalIsLast: boolean;
}

/** Outcome of processing one GPS ping (returned to the caller for debugging). */
export type IngestResult =
  | "not_found"
  | "not_in_progress"
  | "low_accuracy"
  | "moving"
  | "dwelling"
  | "boarding"
  | "departed"
  | "resumed"
  | "arrived"
  | "completed"
  | "conflict";
