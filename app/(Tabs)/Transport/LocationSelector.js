// LocationSelector.js (updated)
import React, { useState } from 'react';
import { View, Text, TouchableOpacity, TextInput } from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import MapPicker from '../../MapPicker';
import tw from 'twrnc';

const FALLBACK_SCHOOL = {
  latitude: '-1.286389',
  longitude: '36.817223',
  school_name: 'My School',
};

const LocationSelector = ({
  onCoordinateSelected,
  label = "Select Destination",
  placeholder = "Enter address or landmark",
  schoolLocation = null,
  style = null,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [mode, setMode] = useState('map');
  const [selectedCoord, setSelectedCoord] = useState(null);
  const [confirmedCoord, setConfirmedCoord] = useState(null);

  // Ensure schoolLocation is never null/invalid
  const safeSchoolLocation = schoolLocation?.latitude && schoolLocation?.longitude
    ? schoolLocation
    : FALLBACK_SCHOOL;

  const handleGoogleSearch = () => {
    if (!searchQuery.trim()) return;
    onCoordinateSelected({
      lat: 0,
      lng: 0,
      search: searchQuery,
    });
  };

  const handleConfirmLocation = () => {
    if (selectedCoord) {
      setConfirmedCoord(selectedCoord);
      onCoordinateSelected(selectedCoord);
    }
  };

  const handleReset = () => {
    setSelectedCoord(null);
    setConfirmedCoord(null);
  };

  return (
    <View style={[tw`mb-4`, style]}>
      {label && <Text style={tw`text-gray-700 mb-2 font-medium`}>{label}</Text>}

      <View style={tw`flex-row mb-2`}>
        <TouchableOpacity
          style={tw`flex-1 py-2 rounded-lg mr-1 ${mode === 'map' ? 'bg-blue-600' : 'bg-gray-200'}`}
          onPress={() => setMode('map')}
        >
          <Text style={tw`${mode === 'map' ? 'text-white' : 'text-gray-900'} text-center text-sm font-medium`}>
            Pick on Map
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={tw`flex-1 py-2 rounded-lg ml-1 ${mode === 'google' ? 'bg-blue-600' : 'bg-gray-200'}`}
          onPress={() => setMode('google')}
        >
          <Text style={tw`${mode === 'google' ? 'text-white' : 'text-gray-900'} text-center text-sm font-medium`}>
            Search Address
          </Text>
        </TouchableOpacity>
      </View>

      {mode === 'map' ? (
        // ✅ Map mode with proper sizing for fullscreen support
        <View style={tw`flex-1 min-h-64`}>
          <View style={tw`flex-1 rounded-lg overflow-hidden border border-gray-300`}>
            <MapPicker
              onLocationResolved={(data) => {
                const coords = { lat: data.lat, lng: data.lng };
                setSelectedCoord(coords);
                onCoordinateSelected(data);
              }}
              schoolLocation={safeSchoolLocation}
              initialCoordinate={
                confirmedCoord
                  ? [confirmedCoord.lng, confirmedCoord.lat]
                  : undefined
              }
            />
          </View>

          <View style={tw`flex-row mt-3 gap-2`}>
            {selectedCoord && !confirmedCoord && (
              <>
                <TouchableOpacity
                  style={tw`flex-1 bg-green-600 rounded-lg py-2`}
                  onPress={handleConfirmLocation}
                >
                  <Text style={tw`text-white text-center font-medium`}>
                    ✓ Pick This Location
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={tw`flex-1 bg-gray-500 rounded-lg py-2`}
                  onPress={handleReset}
                >
                  <Text style={tw`text-white text-center font-medium`}>
                    ↻ Reset
                  </Text>
                </TouchableOpacity>
              </>
            )}
            {confirmedCoord && (
              <TouchableOpacity
                style={tw`w-full bg-blue-600 rounded-lg py-2`}
                onPress={handleReset}
              >
                <Text style={tw`text-white text-center font-medium`}>
                  Change Location
                </Text>
              </TouchableOpacity>
            )}
          </View>

          {(selectedCoord || confirmedCoord) && (
            <View style={tw`mt-3 p-3 rounded-lg ${confirmedCoord ? 'bg-green-50 border border-green-200' : 'bg-blue-50 border border-blue-200'}`}>
              <View style={tw`flex-row items-center`}>
                <MaterialIcons 
                  name={confirmedCoord ? "check-circle" : "info"} 
                  size={16} 
                  color={confirmedCoord ? "#16a34a" : "#2563eb"} 
                />
                <Text style={tw`${confirmedCoord ? 'text-green-800' : 'text-blue-800'} ml-2 text-sm font-medium`}>
                  {confirmedCoord
                    ? `✓ Saved: ${confirmedCoord.lat.toFixed(5)}, ${confirmedCoord.lng.toFixed(5)}`
                    : `Preview: ${selectedCoord.lat.toFixed(5)}, ${selectedCoord.lng.toFixed(5)}`}
                </Text>
              </View>
            </View>
          )}
        </View>
      ) : (
        // ✅ Search mode
        <View>
          <TextInput
            style={tw`border border-gray-300 rounded-lg px-4 py-3 mb-2`}
            placeholder={placeholder}
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholderTextColor="#999"
          />
          <TouchableOpacity
            style={tw`bg-green-600 rounded-lg py-2 flex-row items-center justify-center`}
            onPress={handleGoogleSearch}
          >
            <MaterialIcons name="search" size={18} color="white" />
            <Text style={tw`text-white text-center font-medium ml-2`}>Search on Google Maps</Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
};

export default LocationSelector;