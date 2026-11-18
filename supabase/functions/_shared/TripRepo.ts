import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { TripState, TripStatus } from './domain/trip/TripState.ts'
import { GPSPoint } from './domain/trip/TripTypes.ts'

const TRIP_COLUMNS =
  'id, school_id, route_id, bus_id, driver_id, status, current_stop_id, next_stop_order, ' +
  'trip_date, scheduled_start, scheduled_end, actual_start, actual_end'

export class TripRepo {
  constructor(private supabase: ReturnType<typeof createClient>) {}

  async getById(tripId: string): Promise<TripState | null> {
    const { data, error } = await this.supabase
      .from('trips')
      .select(TRIP_COLUMNS)
      .eq('id', tripId)
      .maybeSingle()
    if (error) throw new Error(error.message)
    return data as TripState | null
  }

  /**
   * Compare-and-set update: only applies if the trip is still in
   * `expectedStatus`. Returns false if a concurrent ping already moved it.
   * Status-transition rules and actual_start/actual_end are enforced by the
   * trips_before_write trigger.
   */
  async updateIfStatus(
    tripId: string,
    expectedStatus: TripStatus,
    patch: Partial<Pick<TripState, 'status' | 'current_stop_id' | 'next_stop_order'>>,
  ): Promise<boolean> {
    const { data, error } = await this.supabase
      .from('trips')
      .update(patch)
      .eq('id', tripId)
      .eq('status', expectedStatus)
      .select('id')
    if (error) throw new Error(error.message)
    return (data?.length ?? 0) > 0
  }

  async insertLocation(tripId: string, point: GPSPoint) {
    const [history, current] = await Promise.all([
      this.supabase.from('gps_history').insert({
        trip_id: tripId,
        lat: point.lat,
        lng: point.lng,
        accuracy: point.accuracy ?? null,
        speed: point.speed ?? null,
        heading: point.heading ?? null,
        timestamp: point.timestamp,
      }),
      this.supabase.from('current_trip_locations').upsert({
        trip_id: tripId,
        location: `SRID=4326;POINT(${point.lng} ${point.lat})`,
        speed: point.speed ?? null,
        heading: point.heading ?? null,
        updated_at: point.timestamp,
      }),
    ])
    if (history.error) throw new Error(history.error.message)
    if (current.error) throw new Error(current.error.message)
  }
}
