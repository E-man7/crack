import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Text, TextInput, TouchableOpacity, View } from 'react-native';
import tw from 'twrnc';
import { rpc } from './tripShared';

const QUICK_REASONS = ['Bus breakdown', 'Driver unavailable', 'School closed', 'Bad weather / road conditions'];

export default function CancelTripModal({ tripId, description, onClose, onCancelled }: {
  tripId: string | null;
  description: string;
  onClose: () => void;
  onCancelled: () => void;
}) {
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => { if (tripId) setReason(''); }, [tripId]);

  const submit = async () => {
    if (!tripId || !reason.trim()) return;
    setSubmitting(true);
    try {
      await rpc('cancel_trip', { p_trip_id: tripId, p_reason: reason.trim() });
      onCancelled();
    } catch (err: any) {
      Alert.alert('Could not cancel trip', err.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal visible={!!tripId} transparent animationType="slide" onRequestClose={onClose}>
      <View style={tw`flex-1 bg-black/50 justify-end`}>
        <View style={tw`bg-white rounded-t-2xl px-5 pt-5 pb-10`}>
          <Text style={tw`text-lg font-bold text-gray-900`}>Cancel trip?</Text>
          <Text style={tw`text-sm text-gray-500 mt-1 mb-4`}>
            {description}. Parents of students on this route will be notified.
          </Text>

          <View style={tw`flex-row flex-wrap gap-2 mb-3`}>
            {QUICK_REASONS.map(r => (
              <TouchableOpacity
                key={r}
                style={tw`px-3 py-1.5 rounded-lg ${reason === r ? 'bg-red-600' : 'bg-gray-100'}`}
                onPress={() => setReason(r)}
              >
                <Text style={tw`text-xs font-semibold ${reason === r ? 'text-white' : 'text-gray-600'}`}>{r}</Text>
              </TouchableOpacity>
            ))}
          </View>
          <TextInput
            style={tw`border border-gray-200 rounded-xl px-4 py-3 mb-4 text-gray-900 bg-gray-50`}
            placeholder="Reason (required)"
            placeholderTextColor="#9ca3af"
            value={reason}
            onChangeText={setReason}
            multiline
          />

          <View style={tw`flex-row gap-3`}>
            <TouchableOpacity style={tw`flex-1 bg-gray-100 rounded-xl py-3.5`} onPress={onClose} disabled={submitting}>
              <Text style={tw`text-center font-semibold text-gray-700`}>Keep Trip</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={tw`flex-1 ${!reason.trim() || submitting ? 'bg-gray-300' : 'bg-red-600'} rounded-xl py-3.5`}
              onPress={submit}
              disabled={!reason.trim() || submitting}
            >
              {submitting
                ? <ActivityIndicator color="#fff" />
                : <Text style={tw`text-white text-center font-bold`}>Cancel Trip</Text>}
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}
