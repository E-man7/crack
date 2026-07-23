import { TripEventType } from './domain/trip/TripTypes.ts'

export class EventBus {
  constructor(private supabase: any) {}

  async emit(type: TripEventType, payload: Record<string, any>) {
    await this.supabase.from('trip_events').insert({
      trip_id: payload.tripId,
      type,
      payload,
      created_at: new Date().toISOString(),
    })
  }
}
