export enum TripStatus {
  SCHEDULED = "scheduled",
  BOARDING = "boarding",
  ACTIVE = "active",
  AT_STOP = "at_stop",
  COMPLETED = "completed",
  CANCELLED = "cancelled",
}

/**
 * Core Trip state snapshot
 * This is NOT DB schema — this is business state model
 */
export interface TripState {
  id: string;

  route_id: string;
  bus_id: string;
  driver_id?: string;

  status: TripStatus;

  current_stop_id?: string;

  trip_date: string;

  started_at?: string;
  ended_at?: string;

  created_at: string;
  updated_at: string;
}