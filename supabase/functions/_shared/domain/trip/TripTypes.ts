import { TripStatus } from "./TripState.ts";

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
 * Trip event types (for audit + realtime)
 */
export enum TripEventType {
  TRIP_STARTED = "trip.started",
  TRIP_STOP_ARRIVED = "trip.stop_arrived",
  TRIP_RESUMED = "trip.resumed",
  TRIP_COMPLETED = "trip.completed",
  TRIP_CANCELLED = "trip.cancelled",
  TRIP_LOCATION_UPDATED = "trip.location_updated",
}

/**
 * Generic event structure
 */
export interface TripEvent {
  id?: string;

  trip_id: string;

  type: TripEventType;

  payload: Record<string, any>;

  created_at: string;
}

/**
 * Stop structure used in engine calculations
 */
export interface StopContext {
  id: string;
  route_id: string;

  name: string;

  order_number: number;

  geofence_radius: number;

  lat: number;
  lng: number;
}

/**
 * Engine result type (useful for debugging + logs)
 */
export interface EngineResult<T = any> {
  success: boolean;
  data?: T;
  error?: string;
}