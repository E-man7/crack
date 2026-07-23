import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { TripState } from './domain/trip/TripState.ts'
import { GPSPoint } from './domain/trip/TripTypes.ts'

export class TripRepo {
  constructor(private supabase: ReturnType<typeof createClient>) {}

  async getById(tripId: string): Promise<TripState | null> {
    const { data } = await this.supabase
      .from('trips')
      .select('*')
      .eq('id', tripId)
      .single()
    return data
  }

  async update(tripId: string, trip: Partial<TripState>) {
    await this.supabase
      .from('trips')
      .update(trip)
      .eq('id', tripId)
  }

  async insertLocation(tripId: string, point: GPSPoint) {
    await this.supabase
      .from('gps_history')
      .insert({ trip_id: tripId, ...point })
  }
}
