import { StopContext } from './domain/trip/TripTypes.ts'

export class GeoService {
  constructor(private supabase: any) {}

  /** Position of a GPS point relative to the trip's current and upcoming stops. */
  async stopContext(tripId: string, point: { lat: number; lng: number }): Promise<StopContext> {
    const { data, error } = await this.supabase.rpc('trip_stop_context', {
      p_trip_id: tripId,
      p_lat: point.lat,
      p_lng: point.lng,
    })
    if (error) throw new Error(error.message)

    const row = data?.[0]
    return {
      insideCurrent: row?.inside_current ?? false,
      arrivalStopId: row?.arrival_stop_id ?? null,
      arrivalOrder: row?.arrival_order ?? null,
      arrivalIsLast: row?.arrival_is_last ?? false,
    }
  }
}
