export enum TripStatus {
  SCHEDULED = "scheduled",
  BOARDING = "boarding",
  ACTIVE = "active",
  AT_STOP = "at_stop",
  COMPLETED = "completed",
  CANCELLED = "cancelled",
}

/** Statuses in which the bus is on the road and GPS pings are processed. */
export const IN_PROGRESS_STATUSES: readonly TripStatus[] = [
  TripStatus.BOARDING,
  TripStatus.ACTIVE,
  TripStatus.AT_STOP,
];

/**
 * Trip snapshot as stored in public.trips (column names match the table).
 */
export interface TripState {
  id: string;
  school_id: string;
  route_id: string;
  bus_id: string | null;
  driver_id: string | null;

  status: TripStatus;

  /** Last stop whose geofence the bus entered. */
  current_stop_id: string | null;
  /** order_number of the next stop the bus has not reached yet. */
  next_stop_order: number;

  trip_date: string;
  scheduled_start: string | null;
  scheduled_end: string | null;
  actual_start: string | null;
  actual_end: string | null;
}
