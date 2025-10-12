// Web version
import React from 'react';
import { Marker } from '@react-google-maps/api';

// Convert React Native Maps props to Google Maps format
export default function MapMarker({ coordinate, children, ...props }) {
  return (
    <Marker
      position={{
        lat: coordinate.latitude,
        lng: coordinate.longitude,
      }}
      {...props}
    >
      {children}
    </Marker>
  );
}