import React, { useEffect, useRef, forwardRef, useImperativeHandle } from 'react';

const MAPBOX_TOKEN = process.env.EXPO_PUBLIC_MAPBOX_ACCESS_TOKEN;

let _loaded = false;
let _callbacks = [];

function ensureMapboxLoaded(cb) {
  if (_loaded) {
    cb();
    return;
  }

  _callbacks.push(cb);
  if (document.getElementById('__mapbox_script__')) return;

  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = 'https://api.mapbox.com/mapbox-gl-js/v2.15.0/mapbox-gl.css';
  document.head.appendChild(link);

  const script = document.createElement('script');
  script.id = '__mapbox_script__';
  script.src = 'https://api.mapbox.com/mapbox-gl-js/v2.15.0/mapbox-gl.js';
  script.onload = () => {
    _loaded = true;
    _callbacks.forEach((fn) => fn());
    _callbacks = [];
  };
  document.head.appendChild(script);
}

const OSM_STYLE = {
  version: 8,
  sources: {
    osm: {
      type: 'raster',
      tiles: [
        'https://a.tile.openstreetmap.org/{z}/{x}/{y}.png',
        'https://b.tile.openstreetmap.org/{z}/{x}/{y}.png',
        'https://c.tile.openstreetmap.org/{z}/{x}/{y}.png',
      ],
      tileSize: 256,
      attribution: '© OpenStreetMap contributors',
    },
  },
  layers: [{ id: 'osm', type: 'raster', source: 'osm' }],
};

const MapboxWrapper = forwardRef(function MapboxWrapper(
  { center, onSelect, schoolName = 'School' },
  ref
) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const markerRef = useRef(null);
  const schoolMarkerRef = useRef(null);

  useImperativeHandle(ref, () => ({
    flyTo(lng, lat) {
      if (!mapRef.current) return;
      mapRef.current.flyTo({ center: [lng, lat], zoom: 15 });
      placeMarker(lng, lat);
    },
    resize() {
      mapRef.current?.resize();
    },
  }));

  useEffect(() => {
    let cancelled = false;

    ensureMapboxLoaded(() => {
      if (cancelled) return;
      const container = containerRef.current;
      if (!container || mapRef.current) return;

      const mapboxgl = window.mapboxgl;
      mapboxgl.accessToken = MAPBOX_TOKEN;

      const map = new mapboxgl.Map({
        container,
        style: OSM_STYLE,
        center,
        zoom: 13,
      });

      map.addControl(new mapboxgl.NavigationControl(), 'top-right');
      map.addControl(
        new mapboxgl.GeolocateControl({ positionOptions: { enableHighAccuracy: true } }),
        'top-right'
      );

      schoolMarkerRef.current = new mapboxgl.Marker({ color: '#2563eb' })
        .setLngLat(center)
        .setPopup(new mapboxgl.Popup({ offset: 25 }).setText(`🏫 ${schoolName}`))
        .addTo(map);

      map.on('click', (e) => {
        placeMarker(e.lngLat.lng, e.lngLat.lat, map);
      });

      map.once('load', () => {
        map.resize();
        setTimeout(() => map.resize(), 100);
      });

      mapRef.current = map;
    });

    return () => {
      cancelled = true;
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
      markerRef.current = null;
      schoolMarkerRef.current = null;
    };
  }, []);

  function placeMarker(lng, lat, mapInstance) {
    const map = mapInstance || mapRef.current;
    if (!map) return;

    const mapboxgl = window.mapboxgl;
    if (markerRef.current) markerRef.current.remove();

    markerRef.current = new mapboxgl.Marker({ color: '#dc2626', draggable: true })
      .setLngLat([lng, lat])
      .addTo(map);

    markerRef.current.on('dragend', () => {
      const pos = markerRef.current.getLngLat();
      emit(pos.lng, pos.lat);
    });

    emit(lng, lat);
  }

  async function emit(lng, lat) {
    try {
      const res = await fetch(
        `https://api.mapbox.com/geocoding/v5/mapbox.places/${lng},${lat}.json?access_token=${MAPBOX_TOKEN}`
      );
      const data = await res.json();
      const address = data?.features?.[0]?.place_name ?? `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
      onSelect?.({ lat, lng, address });
    } catch {
      onSelect?.({ lat, lng, address: `${lat.toFixed(5)}, ${lng.toFixed(5)}` });
    }
  }

  return (
    <div
      ref={containerRef}
      style={{
        width: '100%',
        height: '100%',
        minHeight: 380,
        borderRadius: 8,
        overflow: 'hidden',
      }}
    />
  );
});

export default MapboxWrapper;
