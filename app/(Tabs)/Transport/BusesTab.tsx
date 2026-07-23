/**
 * BusesTab.tsx
 * Admin screen — manage the bus fleet.
 *
 * Schema (buses table):
 *   id, plate_number, capacity, status, created_at
 *
 * What changed from old code:
 *  - Table is `buses` not `busses`
 *  - No driver_name / driver_phone — drivers are a separate entity
 *  - Edit bus inline (plate, capacity, status)
 *  - Delete with confirmation
 *  - Status badge: active | inactive | maintenance
 *  - No map on this screen — buses are not tied to locations
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  Modal,
  TextInput,
  Alert,
  ActivityIndicator,
  StyleSheet,
  RefreshControl,
} from 'react-native';
import { MaterialIcons, MaterialCommunityIcons } from '@expo/vector-icons';
import supabase from '../../supabase';
import tw from 'twrnc';

// ── Types ─────────────────────────────────────────────────────────────────────

type BusStatus = 'active' | 'inactive' | 'maintenance';

interface Bus {
  id: string;
  plate_number: string;
  capacity: number;
  status: BusStatus;
  created_at: string;
}

interface BusForm {
  plate_number: string;
  capacity: string;
  status: BusStatus;
}

const EMPTY_FORM: BusForm = {
  plate_number: '',
  capacity: '40',
  status: 'active',
};

// ── Status helpers ─────────────────────────────────────────────────────────────

const STATUS_CONFIG: Record<BusStatus, { label: string; bg: string; text: string; icon: string }> = {
  active:      { label: 'Active',      bg: '#dcfce7', text: '#166534', icon: 'check-circle' },
  inactive:    { label: 'Inactive',    bg: '#f3f4f6', text: '#4b5563', icon: 'minus-circle' },
  maintenance: { label: 'Maintenance', bg: '#fef3c7', text: '#92400e', icon: 'wrench' },
};

// ── Component ─────────────────────────────────────────────────────────────────

export default function BusesTab() {
  const [buses, setBuses] = useState<Bus[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Modal state
  const [modalVisible, setModalVisible] = useState(false);
  const [editingBus, setEditingBus] = useState<Bus | null>(null); // null = create mode
  const [form, setForm] = useState<BusForm>(EMPTY_FORM);

  // ── Data ────────────────────────────────────────────────────────────────────

  const fetchBuses = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const { data, error } = await supabase
        .from('buses')
        .select('*')
        .order('created_at', { ascending: false });
      if (error) throw error;
      setBuses(data ?? []);
    } catch (err: any) {
      Alert.alert('Error', err.message ?? 'Could not load buses.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => { fetchBuses(); }, [fetchBuses]);

  const onRefresh = () => {
    setRefreshing(true);
    fetchBuses(true);
  };

  // ── Modal helpers ────────────────────────────────────────────────────────────

  const openCreate = () => {
    setEditingBus(null);
    setForm(EMPTY_FORM);
    setModalVisible(true);
  };

  const openEdit = (bus: Bus) => {
    setEditingBus(bus);
    setForm({
      plate_number: bus.plate_number,
      capacity: String(bus.capacity),
      status: bus.status,
    });
    setModalVisible(true);
  };

  const closeModal = () => {
    setModalVisible(false);
    setEditingBus(null);
    setForm(EMPTY_FORM);
  };

  // ── CRUD ─────────────────────────────────────────────────────────────────────

  const handleSave = async () => {
    const plate = form.plate_number.trim().toUpperCase();
    if (!plate) {
      Alert.alert('Error', 'Plate number is required.');
      return;
    }
    const cap = parseInt(form.capacity, 10);
    if (isNaN(cap) || cap < 1 || cap > 200) {
      Alert.alert('Error', 'Capacity must be between 1 and 200.');
      return;
    }

    setSaving(true);
    try {
      if (editingBus) {
        // Update
        const { error } = await supabase
          .from('buses')
          .update({ plate_number: plate, capacity: cap, status: form.status })
          .eq('id', editingBus.id);
        if (error) throw error;
      } else {
        // Check duplicate plate
        const { data: existing } = await supabase
          .from('buses')
          .select('id')
          .eq('plate_number', plate)
          .limit(1);
        if (existing?.length) {
          Alert.alert('Error', 'A bus with this plate number already exists.');
          return;
        }
        const { error } = await supabase
          .from('buses')
          .insert({ plate_number: plate, capacity: cap, status: form.status });
        if (error) throw error;
      }

      closeModal();
      fetchBuses(true);
    } catch (err: any) {
      Alert.alert('Error', err.message ?? 'Could not save bus.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = (bus: Bus) => {
    Alert.alert(
      'Delete Bus?',
      `Remove ${bus.plate_number} from the fleet? This cannot be undone.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            setDeletingId(bus.id);
            try {
              const { error } = await supabase.from('buses').delete().eq('id', bus.id);
              if (error) throw error;
              fetchBuses(true);
            } catch (err: any) {
              Alert.alert('Error', err.message ?? 'Could not delete bus.');
            } finally {
              setDeletingId(null);
            }
          },
        },
      ],
    );
  };

  const handleStatusChange = async (bus: Bus, status: BusStatus) => {
    try {
      const { error } = await supabase
        .from('buses')
        .update({ status })
        .eq('id', bus.id);
      if (error) throw error;
      fetchBuses(true);
    } catch (err: any) {
      Alert.alert('Error', err.message ?? 'Could not update status.');
    }
  };

  // ── Stats ────────────────────────────────────────────────────────────────────

  const total       = buses.length;
  const active      = buses.filter(b => b.status === 'active').length;
  const maintenance = buses.filter(b => b.status === 'maintenance').length;

  // ── Render ────────────────────────────────────────────────────────────────────

  return (
    <View style={tw`flex-1 bg-gray-50`}>
      <ScrollView
        style={tw`flex-1`}
        contentContainerStyle={tw`pb-10`}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      >
        {/* Header */}
        <View style={tw`px-5 pt-12 pb-2`}>
          <Text style={tw`text-3xl font-bold text-gray-900`}>Fleet</Text>
          <Text style={tw`text-gray-500 text-base mt-1`}>Manage buses — drivers assigned per trip</Text>
        </View>

        {/* Stats row */}
        <View style={tw`flex-row px-5 mb-5 gap-3`}>
          <StatPill label="Total" value={total} color="#2563eb" />
          <StatPill label="Active" value={active} color="#059669" />
          <StatPill label="In Maintenance" value={maintenance} color="#d97706" />
        </View>

        {/* Add button */}
        <View style={tw`px-5 mb-4`}>
          <TouchableOpacity
            style={tw`bg-blue-600 rounded-xl py-3 flex-row items-center justify-center`}
            onPress={openCreate}
          >
            <MaterialCommunityIcons name="plus" size={20} color="#fff" />
            <Text style={tw`text-white font-semibold ml-2 text-base`}>Add Bus</Text>
          </TouchableOpacity>
        </View>

        {/* Bus list */}
        <View style={tw`px-5`}>
          {loading ? (
            <ActivityIndicator size="large" color="#2563eb" style={tw`mt-12`} />
          ) : buses.length === 0 ? (
            <EmptyState onAdd={openCreate} />
          ) : (
            buses.map(bus => (
              <BusCard
                key={bus.id}
                bus={bus}
                deleting={deletingId === bus.id}
                onEdit={() => openEdit(bus)}
                onDelete={() => handleDelete(bus)}
                onStatusChange={(s) => handleStatusChange(bus, s)}
              />
            ))
          )}
        </View>
      </ScrollView>

      {/* Add / Edit Modal */}
      <Modal
        visible={modalVisible}
        transparent
        animationType="slide"
        onRequestClose={closeModal}
      >
        <View style={tw`flex-1 bg-black/50 justify-end`}>
          <View style={tw`bg-white rounded-t-2xl px-6 pt-5 pb-10`}>
            {/* Handle */}
            <View style={tw`self-center w-10 h-1.5 bg-gray-300 rounded-full mb-5`} />

            <View style={tw`flex-row items-center justify-between mb-5`}>
              <Text style={tw`text-xl font-bold text-gray-900`}>
                {editingBus ? 'Edit Bus' : 'Add Bus'}
              </Text>
              <TouchableOpacity onPress={closeModal}>
                <MaterialIcons name="close" size={24} color="#6b7280" />
              </TouchableOpacity>
            </View>

            {/* Plate number */}
            <Text style={tw`text-sm font-semibold text-gray-700 mb-1`}>Plate Number *</Text>
            <TextInput
              style={tw`border border-gray-300 rounded-xl px-4 py-3 mb-4 text-gray-900 bg-white`}
              placeholder="e.g. KCA 001A"
              placeholderTextColor="#9ca3af"
              value={form.plate_number}
              onChangeText={v => setForm(f => ({ ...f, plate_number: v }))}
              autoCapitalize="characters"
            />

            {/* Capacity */}
            <Text style={tw`text-sm font-semibold text-gray-700 mb-1`}>Capacity (seats) *</Text>
            <TextInput
              style={tw`border border-gray-300 rounded-xl px-4 py-3 mb-4 text-gray-900 bg-white`}
              placeholder="e.g. 40"
              placeholderTextColor="#9ca3af"
              value={form.capacity}
              onChangeText={v => setForm(f => ({ ...f, capacity: v.replace(/[^0-9]/g, '') }))}
              keyboardType="numeric"
            />

            {/* Status */}
            <Text style={tw`text-sm font-semibold text-gray-700 mb-2`}>Status</Text>
            <View style={tw`flex-row gap-2 mb-6`}>
              {(['active', 'inactive', 'maintenance'] as BusStatus[]).map(s => {
                const cfg = STATUS_CONFIG[s];
                const selected = form.status === s;
                return (
                  <TouchableOpacity
                    key={s}
                    style={[
                      tw`flex-1 py-2.5 rounded-xl items-center`,
                      { backgroundColor: selected ? cfg.bg : '#f3f4f6' },
                    ]}
                    onPress={() => setForm(f => ({ ...f, status: s }))}
                  >
                    <Text style={[tw`text-xs font-semibold`, { color: selected ? cfg.text : '#6b7280' }]}>
                      {cfg.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {/* Actions */}
            <View style={tw`flex-row gap-3`}>
              <TouchableOpacity
                style={tw`flex-1 bg-gray-100 rounded-xl py-3`}
                onPress={closeModal}
                disabled={saving}
              >
                <Text style={tw`text-center font-semibold text-gray-700`}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={tw`flex-1 bg-blue-600 rounded-xl py-3`}
                onPress={handleSave}
                disabled={saving}
              >
                {saving
                  ? <ActivityIndicator color="#fff" />
                  : <Text style={tw`text-center font-semibold text-white`}>
                      {editingBus ? 'Save Changes' : 'Add Bus'}
                    </Text>
                }
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

// ── Sub-components ────────────────────────────────────────────────────────────

function StatPill({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <View style={[tw`flex-1 bg-white rounded-xl px-3 py-3 items-center`, styles.shadow]}>
      <Text style={[tw`text-2xl font-bold`, { color }]}>{value}</Text>
      <Text style={tw`text-xs text-gray-500 mt-0.5 text-center`}>{label}</Text>
    </View>
  );
}

function BusCard({
  bus,
  deleting,
  onEdit,
  onDelete,
  onStatusChange,
}: {
  bus: Bus;
  deleting: boolean;
  onEdit: () => void;
  onDelete: () => void;
  onStatusChange: (s: BusStatus) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const cfg = STATUS_CONFIG[bus.status];

  return (
    <View style={[tw`bg-white rounded-xl mb-3 overflow-hidden`, styles.shadow]}>
      {/* Main row */}
      <TouchableOpacity
        style={tw`flex-row items-center px-4 py-3`}
        onPress={() => setExpanded(e => !e)}
        activeOpacity={0.7}
      >
        {/* Bus icon */}
        <View style={tw`w-10 h-10 bg-blue-50 rounded-lg items-center justify-center mr-3`}>
          <MaterialCommunityIcons name="bus" size={22} color="#2563eb" />
        </View>

        {/* Info */}
        <View style={tw`flex-1`}>
          <Text style={tw`font-bold text-gray-900 text-base`}>{bus.plate_number}</Text>
          <Text style={tw`text-xs text-gray-500 mt-0.5`}>{bus.capacity} seats</Text>
        </View>

        {/* Status badge */}
        <View style={[tw`px-2.5 py-1 rounded-full mr-2`, { backgroundColor: cfg.bg }]}>
          <Text style={[tw`text-xs font-semibold`, { color: cfg.text }]}>{cfg.label}</Text>
        </View>

        <MaterialIcons
          name={expanded ? 'expand-less' : 'expand-more'}
          size={20}
          color="#9ca3af"
        />
      </TouchableOpacity>

      {/* Expanded panel */}
      {expanded && (
        <View style={tw`border-t border-gray-100 px-4 py-3`}>
          {/* Quick status change */}
          <Text style={tw`text-xs font-semibold text-gray-500 mb-2`}>CHANGE STATUS</Text>
          <View style={tw`flex-row gap-2 mb-3`}>
            {(['active', 'inactive', 'maintenance'] as BusStatus[]).map(s => {
              const c = STATUS_CONFIG[s];
              const selected = bus.status === s;
              return (
                <TouchableOpacity
                  key={s}
                  style={[
                    tw`flex-1 py-2 rounded-lg items-center`,
                    { backgroundColor: selected ? c.bg : '#f9fafb' },
                  ]}
                  onPress={() => !selected && onStatusChange(s)}
                >
                  <Text style={[tw`text-xs font-semibold`, { color: selected ? c.text : '#9ca3af' }]}>
                    {c.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {/* Edit / Delete */}
          <View style={tw`flex-row gap-2`}>
            <TouchableOpacity
              style={tw`flex-1 flex-row items-center justify-center bg-gray-100 rounded-lg py-2.5`}
              onPress={onEdit}
            >
              <MaterialIcons name="edit" size={16} color="#374151" />
              <Text style={tw`ml-1.5 text-sm font-semibold text-gray-700`}>Edit</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={tw`flex-1 flex-row items-center justify-center bg-red-50 rounded-lg py-2.5`}
              onPress={onDelete}
              disabled={deleting}
            >
              {deleting
                ? <ActivityIndicator size="small" color="#ef4444" />
                : <>
                    <MaterialIcons name="delete-outline" size={16} color="#ef4444" />
                    <Text style={tw`ml-1.5 text-sm font-semibold text-red-500`}>Delete</Text>
                  </>
              }
            </TouchableOpacity>
          </View>
        </View>
      )}
    </View>
  );
}

function EmptyState({ onAdd }: { onAdd: () => void }) {
  return (
    <View style={tw`items-center pt-16 pb-8`}>
      <MaterialCommunityIcons name="bus-clock" size={56} color="#d1d5db" />
      <Text style={tw`text-gray-400 font-semibold text-lg mt-4`}>No buses yet</Text>
      <Text style={tw`text-gray-400 text-sm text-center mt-1 px-8`}>
        Add your first bus to start scheduling trips
      </Text>
      <TouchableOpacity
        style={tw`mt-6 bg-blue-600 px-6 py-3 rounded-xl`}
        onPress={onAdd}
      >
        <Text style={tw`text-white font-semibold`}>Add First Bus</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  shadow: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.06,
    shadowRadius: 3,
    elevation: 2,
  },
});
