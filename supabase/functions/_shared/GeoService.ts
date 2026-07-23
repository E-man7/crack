export class GeoService {
  constructor(private supabase: any) {}

  async findNearestStop(routeId: string, point: { lat: number; lng: number }) {
    const { data, error } = await this.supabase.rpc('find_nearest_stop', {
      p_route_id: routeId,
      p_lat: point.lat,
      p_lng: point.lng,
    })

    if (error) throw new Error(error.message)
    return data?.[0] ?? null
  }
}
