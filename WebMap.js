import React from 'react';
import { MapContainer, TileLayer, Marker } from 'react-leaflet';

const WebMap = (props) => (
  <MapContainer center={[51.505, -0.09]} zoom={13} style={{ height: '100%', width: '100%' }}>
    <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
    <Marker position={[51.505, -0.09]} />
  </MapContainer>
);

export default WebMap;
);

export default WebMap;
