// This file will be used on WEB
import React, { useState, useCallback } from 'react';
import {
  View,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
} from 'react-native';

const MapPicker = ({
  onLocationResolved,
  schoolLocation,
  initialCoordinate,
  mode = 'pickup',
  style,
}) => {
  const [manualLat, setManualLat] = useState('');
  const [manualLng, setManualLng] = useState('');
  const [isLatValid, setIsLatValid] = useState(true);
  const [isLngValid, setIsLngValid] = useState(true);
  const [address, setAddress] = useState('');
  const [error, setError] = useState(null);

  const validateLat = (val) => {
    const num = parseFloat(val);
    return !isNaN(num) && num >= -90 && num <= 90;
  };

  const validateLng = (val) => {
    const num = parseFloat(val);
    return !isNaN(num) && num >= -180 && num <= 180;
  };

  const isValidCoordinate = (lat, lng) => {
    const latNum = typeof lat === 'string' ? parseFloat(lat) : lat;
    const lngNum = typeof lng === 'string' ? parseFloat(lng) : lng;
    return (
      !isNaN(latNum) &&
      !isNaN(lngNum) &&
      latNum >= -90 &&
      latNum <= 90 &&
      lngNum >= -180 &&
      lngNum <= 180
    );
  };

  const handleManualCoordinates = useCallback(() => {
    const lat = parseFloat(manualLat);
    const lng = parseFloat(manualLng);

    if (!isValidCoordinate(lat, lng)) {
      setError('Invalid coordinates. Latitude: -90 to 90, Longitude: -180 to 180');
      return;
    }

    const addr = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
    setAddress(addr);
    setError(null);
    onLocationResolved?.({ lat, lng, address: addr });
  }, [manualLat, manualLng, onLocationResolved]);

  return (
    <View style={[styles.container, style]}>
      <View style={styles.webFallback}>
        <Text style={styles.webTitle}>📍 Select Location</Text>
        <Text style={styles.webSubtitle}>Enter coordinates or use a map service</Text>

        <View style={styles.webForm}>
          <View style={styles.webInputGroup}>
            <Text style={styles.webLabel}>Latitude</Text>
            <TextInput
              style={[styles.webInput, !isLatValid && styles.webInputError]}
              placeholder="-1.286389"
              value={manualLat}
              onChangeText={(text) => {
                setManualLat(text);
                setIsLatValid(validateLat(text));
              }}
              keyboardType="decimal-pad"
              placeholderTextColor="#9ca3af"
            />
            {!isLatValid && manualLat && (
              <Text style={styles.webValidationError}>Invalid latitude</Text>
            )}
          </View>

          <View style={styles.webInputGroup}>
            <Text style={styles.webLabel}>Longitude</Text>
            <TextInput
              style={[styles.webInput, !isLngValid && styles.webInputError]}
              placeholder="36.817223"
              value={manualLng}
              onChangeText={(text) => {
                setManualLng(text);
                setIsLngValid(validateLng(text));
              }}
              keyboardType="decimal-pad"
              placeholderTextColor="#9ca3af"
            />
            {!isLngValid && manualLng && (
              <Text style={styles.webValidationError}>Invalid longitude</Text>
            )}
          </View>
        </View>

        <TouchableOpacity
          style={[
            styles.webButton,
            (!isLatValid || !isLngValid) && styles.webButtonDisabled
          ]}
          onPress={handleManualCoordinates}
          disabled={!isLatValid || !isLngValid}
        >
          <Text style={styles.webButtonText}>Set Location</Text>
        </TouchableOpacity>

        {address && (
          <View style={styles.webAddressBox}>
            <Text style={styles.webAddressLabel}>Selected:</Text>
            <Text style={styles.webAddressText}>{address}</Text>
          </View>
        )}

        {error && (
          <View style={styles.webErrorBox}>
            <Text style={styles.webErrorText}>{error}</Text>
          </View>
        )}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f8fafc',
    minHeight: 200,
  },
  webFallback: {
    flex: 1,
    padding: 24,
    justifyContent: 'center',
    backgroundColor: '#f8fafc',
  },
  webTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: '#1e293b',
    marginBottom: 4,
    textAlign: 'center',
  },
  webSubtitle: {
    fontSize: 14,
    color: '#64748b',
    marginBottom: 24,
    textAlign: 'center',
  },
  webForm: {
    marginBottom: 16,
  },
  webInputGroup: {
    marginBottom: 12,
  },
  webLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#475569',
    marginBottom: 4,
  },
  webInput: {
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: '#1e293b',
    backgroundColor: 'white',
  },
  webInputError: {
    borderColor: '#ef4444',
    backgroundColor: '#fef2f2',
  },
  webValidationError: {
    fontSize: 12,
    color: '#dc2626',
    marginTop: 4,
  },
  webButton: {
    backgroundColor: '#1e40af',
    borderRadius: 8,
    paddingVertical: 12,
    marginBottom: 16,
  },
  webButtonDisabled: {
    backgroundColor: '#9ca3af',
  },
  webButtonText: {
    color: 'white',
    fontSize: 14,
    fontWeight: '600',
    textAlign: 'center',
  },
  webAddressBox: {
    backgroundColor: '#dbeafe',
    borderRadius: 8,
    padding: 12,
    marginBottom: 12,
  },
  webAddressLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#0369a1',
    marginBottom: 4,
  },
  webAddressText: {
    fontSize: 14,
    color: '#0c4a6e',
  },
  webErrorBox: {
    backgroundColor: '#fee2e2',
    borderRadius: 8,
    padding: 12,
  },
  webErrorText: {
    fontSize: 14,
    color: '#991b1b',
  },
});

export default MapPicker;