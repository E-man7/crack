import React, { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, Text, TextInput, TouchableOpacity, View } from 'react-native';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import tw from 'twrnc';
import supabase from '../../app/supabase';

// ── Types ─────────────────────────────────────────────────────────────────────

export type TripType = 'morning' | 'afternoon' | 'special';
export type TripStatus = 'scheduled' | 'boarding' | 'active' | 'at_stop' | 'completed' | 'cancelled';
export type RouteDirection = 'pickup' | 'dropoff';

export interface RouteOption {
  id: string;
  name: string;
  direction: RouteDirection;
  duration_s: number | null;
  /** Bus assigned to the route in the Buses tab; preselected when scheduling. */
  bus_id: string | null;
}
export interface BusOption {
  id: string;
  plate_number: string;
  capacity: number;
  status: string;
  /** Driver who normally drives this bus (Buses tab); preselected when scheduling. */
  driver_id: string | null;
}
export interface DriverOption { id: string; full_name: string; phone: string | null; status: string; }

// ── Config ────────────────────────────────────────────────────────────────────

export const TRIP_TYPE_CONFIG: Record<TripType, { label: string; icon: string; color: string; time: string }> = {
  morning:   { label: 'Morning Pickup',    icon: 'weather-sunrise', color: '#f59e0b', time: '06:30' },
  afternoon: { label: 'Afternoon Dropoff', icon: 'weather-sunset',  color: '#7c3aed', time: '15:30' },
  special:   { label: 'Special Trip',      icon: 'star-circle',     color: '#2563eb', time: '08:00' },
};

/** Trip types allowed on a route (morning ⇔ pickup, afternoon ⇔ dropoff). */
export function tripTypesFor(direction: RouteDirection): TripType[] {
  return direction === 'pickup' ? ['morning', 'special'] : ['afternoon', 'special'];
}

export const TIME_SLOTS = [
  '05:00','05:30','06:00','06:30','07:00','07:30',
  '08:00','08:30','09:00','09:30','10:00','10:30',
  '11:00','11:30','12:00','12:30','13:00','13:30',
  '14:00','14:30','15:00','15:30','16:00','16:30',
  '17:00','17:30','18:00','18:30','19:00',
];

// ── Departure time ────────────────────────────────────────────────────────────

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** 'HH:MM' if valid, else null. Accepts '645', '6:45', '0645', '06:45'. */
export function parseTime(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 3 || digits.length > 4) return null;
  const hh = digits.slice(0, digits.length - 2).padStart(2, '0');
  const mm = digits.slice(-2);
  const t = `${hh}:${mm}`;
  return TIME_RE.test(t) ? t : null;
}

const addMinutes = (t: string, d: number) => {
  const [h, m] = t.split(':').map(Number);
  const total = (((h * 60 + m + d) % 1440) + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
};

/**
 * Free departure-time entry: type any time (e.g. 06:45), nudge by ±15 min, or
 * tap a preset. `validate` returns an error message (e.g. "time has passed").
 */
export function TimeField({ value, onChange, presets, validate }: {
  value: string | null;
  onChange: (t: string | null) => void;
  presets: string[];
  validate?: (t: string) => string | null;
}) {
  const [text, setText] = useState(value ?? '');
  useEffect(() => { setText(value ?? ''); }, [value]);

  const parsed = parseTime(text);
  const error = text && !parsed ? 'Enter a time like 06:45 (24-hour clock)'
    : parsed && validate ? validate(parsed)
    : null;

  const commit = (t: string) => {
    setText(t);
    onChange(validate?.(t) ? null : t);
  };

  const onType = (raw: string) => {
    // Insert the colon automatically: "064" → "06:4", "0645" → "06:45".
    const d = raw.replace(/\D/g, '').slice(0, 4);
    const formatted = d.length > 2 ? `${d.slice(0, 2)}:${d.slice(2)}` : d;
    setText(formatted);
    const t = parseTime(formatted);
    onChange(t && !validate?.(t) ? t : null);
  };

  const base = parsed ?? value ?? presets[0] ?? '07:00';

  return (
    <View style={tw`mb-5`}>
      <View style={tw`flex-row items-center`}>
        <TouchableOpacity style={tw`w-11 h-11 rounded-xl bg-gray-100 items-center justify-center`} onPress={() => commit(addMinutes(base, -15))}>
          <Text style={tw`text-xs font-bold text-gray-700`}>−15</Text>
        </TouchableOpacity>
        <View style={tw`flex-1 mx-2 flex-row items-center border ${error ? 'border-red-400' : 'border-gray-300'} rounded-xl px-3`}>
          <MaterialIcons name="access-time" size={20} color="#6b7280" />
          <TextInput
            style={tw`flex-1 py-2.5 ml-2 text-xl font-bold text-gray-900`}
            value={text}
            onChangeText={onType}
            placeholder="HH:MM"
            placeholderTextColor="#9ca3af"
            keyboardType="number-pad"
            maxLength={5}
          />
        </View>
        <TouchableOpacity style={tw`w-11 h-11 rounded-xl bg-gray-100 items-center justify-center`} onPress={() => commit(addMinutes(base, 15))}>
          <Text style={tw`text-xs font-bold text-gray-700`}>+15</Text>
        </TouchableOpacity>
      </View>
      {error
        ? <Text style={tw`text-xs text-red-500 mt-1`}>{error}</Text>
        : <Text style={tw`text-xs text-gray-400 mt-1`}>24-hour time, any minute (e.g. 06:45).</Text>}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={tw`mt-2`}>
        {presets.map(p => {
          const sel = parsed === p;
          const off = !!validate?.(p);
          return (
            <TouchableOpacity
              key={p}
              style={tw`mr-2 px-3 py-1.5 rounded-lg ${sel ? 'bg-blue-600' : 'bg-gray-100'} ${off ? 'opacity-30' : ''}`}
              onPress={() => commit(p)}
              disabled={off}
            >
              <Text style={tw`text-xs font-semibold ${sel ? 'text-white' : 'text-gray-600'}`}>{p}</Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>
    </View>
  );
}

export const TIME_PRESETS: Record<TripType, string[]> = {
  morning:   ['05:30', '06:00', '06:15', '06:30', '06:45', '07:00'],
  afternoon: ['15:00', '15:30', '16:00', '16:30', '17:00'],
  special:   ['08:00', '09:00', '10:00', '12:00', '14:00'],
};

export const WEEKDAYS = [
  { n: 1, label: 'Mon' }, { n: 2, label: 'Tue' }, { n: 3, label: 'Wed' }, { n: 4, label: 'Thu' },
  { n: 5, label: 'Fri' }, { n: 6, label: 'Sat' }, { n: 7, label: 'Sun' },
];

export async function rpc<T = unknown>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

// ── Pickers ───────────────────────────────────────────────────────────────────

export function FieldLabel({ children }: { children: React.ReactNode }) {
  return <Text style={tw`text-sm font-semibold text-gray-700 mb-2`}>{children}</Text>;
}

export function ChipRow<T extends string | number>({ options, value, onChange, isDisabled, color = 'bg-blue-600' }: {
  options: { value: T; label: string }[];
  value: T | null;
  onChange: (v: T) => void;
  isDisabled?: (v: T) => boolean;
  color?: string;
}) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={tw`mb-5`}>
      {options.map(o => {
        const sel = o.value === value;
        const off = isDisabled?.(o.value) ?? false;
        return (
          <TouchableOpacity
            key={String(o.value)}
            style={tw`mr-2 px-4 py-2.5 rounded-xl ${sel ? color : 'bg-gray-100'} ${off ? 'opacity-30' : ''}`}
            onPress={() => onChange(o.value)}
            disabled={off}
          >
            <Text style={tw`text-xs font-semibold ${sel ? 'text-white' : 'text-gray-600'}`}>{o.label}</Text>
          </TouchableOpacity>
        );
      })}
    </ScrollView>
  );
}

export function SelectList<T extends { id: string }>({ items, value, onChange, icon, title, subtitle, isDisabled, empty }: {
  items: T[];
  value: string | null;
  onChange: (id: string) => void;
  icon: string;
  title: (item: T) => string;
  subtitle?: (item: T) => string | null;
  isDisabled?: (item: T) => boolean;
  empty: string;
}) {
  if (items.length === 0) {
    if (!empty) return null;
    return (
      <View style={tw`bg-amber-50 rounded-xl p-4 mb-5 border border-amber-200`}>
        <Text style={tw`text-amber-800 text-sm`}>{empty}</Text>
      </View>
    );
  }
  return (
    <View style={tw`mb-5`}>
      {items.map(item => {
        const sel = value === item.id;
        const off = isDisabled?.(item) ?? false;
        const sub = subtitle?.(item);
        return (
          <TouchableOpacity
            key={item.id}
            style={[
              tw`flex-row items-center px-4 py-3 rounded-xl mb-2 ${off ? 'opacity-40' : ''}`,
              { backgroundColor: sel ? '#dbeafe' : '#f9fafb' },
              sel && { borderWidth: 1.5, borderColor: '#2563eb' },
            ]}
            onPress={() => onChange(item.id)}
            disabled={off}
          >
            <MaterialCommunityIcons name={icon as any} size={20} color={sel ? '#2563eb' : '#9ca3af'} />
            <View style={tw`ml-3 flex-1`}>
              <Text style={[tw`font-semibold`, { color: sel ? '#1d4ed8' : '#374151' }]}>{title(item)}</Text>
              {!!sub && <Text style={tw`text-xs text-gray-400`}>{sub}</Text>}
            </View>
            {sel && <MaterialIcons name="check-circle" size={18} color="#2563eb" />}
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

export function ModalHeader({ title, onClose }: { title: string; onClose: () => void }) {
  return (
    <View style={tw`flex-row items-center px-5 pt-14 pb-4 border-b border-gray-100`}>
      <TouchableOpacity onPress={onClose} style={tw`mr-3`}>
        <MaterialIcons name="close" size={24} color="#374151" />
      </TouchableOpacity>
      <Text style={tw`text-xl font-bold text-gray-900`}>{title}</Text>
    </View>
  );
}

export function ModalFooter({ onCancel, onConfirm, confirmLabel, disabled, loading, danger }: {
  onCancel: () => void; onConfirm: () => void; confirmLabel: string;
  disabled?: boolean; loading?: boolean; danger?: boolean;
}) {
  const off = disabled || loading;
  return (
    <View style={tw`px-5 pb-10 pt-3 border-t border-gray-100 flex-row gap-3`}>
      <TouchableOpacity style={tw`flex-1 bg-gray-100 rounded-xl py-3.5`} onPress={onCancel} disabled={loading}>
        <Text style={tw`text-center font-semibold text-gray-700`}>Close</Text>
      </TouchableOpacity>
      <TouchableOpacity
        style={tw`flex-1 ${off ? 'bg-gray-300' : danger ? 'bg-red-600' : 'bg-blue-600'} rounded-xl py-3.5`}
        onPress={onConfirm}
        disabled={off}
      >
        {loading
          ? <ActivityIndicator color="#fff" />
          : <Text style={tw`text-white text-center font-bold`}>{confirmLabel}</Text>}
      </TouchableOpacity>
    </View>
  );
}
