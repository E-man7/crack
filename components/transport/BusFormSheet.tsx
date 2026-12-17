/**
 * Add / edit a bus in one sheet:
 *   - plate number auto-formatted (KCA123A → "KCA 123A") with inline checks
 *   - seat count via presets or a − / + stepper
 *   - status as described cards (and locked while the bus is on a trip)
 *   - driver: pick an existing driver or add a new one (name + phone)
 *   - optional: tick the routes this bus runs (uses assign_route_bus)
 * Errors are shown inline next to the field instead of pop-up alerts.
 */
import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator, KeyboardAvoidingView, Modal, Platform, ScrollView, Text, TextInput,
  TouchableOpacity, View,
} from 'react-native';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import tw from 'twrnc';
import supabase from '../../app/supabase';

export type BusStatus = 'active' | 'inactive' | 'maintenance';

export interface FormBus {
  id: string;
  plate_number: string;
  capacity: number;
  status: BusStatus;
  driver_id: string | null;
}
export interface FormDriver {
  id: string;
  full_name: string;
  phone: string | null;
  status: 'active' | 'inactive' | 'suspended';
}
export interface FormRoute {
  id: string;
  name: string;
  direction: 'pickup' | 'dropoff';
  status: string;
  bus_id: string | null;
}

interface Props {
  visible: boolean;
  /** null = add a new bus */
  bus: FormBus | null;
  schoolId: string;
  allBuses: FormBus[];
  routes: FormRoute[];
  drivers: FormDriver[];
  studentCounts: Record<string, number>;
  /** bus is on a running trip: status must stay active */
  onRoad: boolean;
  /** Ask the user to confirm side effects of a status/seat change; false = abort. */
  confirmChange: (bus: FormBus, next: { status: BusStatus; capacity: number }) => Promise<boolean>;
  onClose: () => void;
  onSaved: (message: string) => void;
}

const SEAT_PRESETS = [14, 26, 33, 40, 51, 62];
const MIN_SEATS = 1;
const MAX_SEATS = 200;

const STATUS_OPTIONS: { value: BusStatus; label: string; hint: string; icon: string; color: string; bg: string }[] = [
  { value: 'active',      label: 'Active',      hint: 'Ready for trips',   icon: 'check-circle', color: '#166534', bg: '#dcfce7' },
  { value: 'maintenance', label: 'Maintenance', hint: 'Being repaired',    icon: 'wrench',       color: '#92400e', bg: '#fef3c7' },
  { value: 'inactive',    label: 'Inactive',    hint: 'Out of service',    icon: 'minus-circle', color: '#4b5563', bg: '#f3f4f6' },
];

/** "kca123a" / "KCA  123 A" → "KCA 123A" (Kenyan civilian format); other formats are just upper-cased. */
export function normalizePlate(raw: string): string {
  const compact = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const ke = compact.match(/^([A-Z]{3})(\d{3}[A-Z]?)$/);
  return ke ? `${ke[1]} ${ke[2]}` : raw.toUpperCase().replace(/\s+/g, ' ').trim();
}

const KENYAN_PLATE = /^K[A-Z]{2} \d{3}[A-Z]$/;
// 07xx / 01xx mobile numbers, with or without +254 / 254.
const KENYAN_MOBILE = /^(\+?254|0)?[17]\d{8}$/;

/** '' = no driver, 'new' = create one from the inline fields, otherwise a driver id. */
type DriverChoice = string;

export default function BusFormSheet(props: Props) {
  const { visible, bus, routes, studentCounts, onRoad } = props;

  const [plate, setPlate] = useState('');
  const [seats, setSeats] = useState('40');
  const [status, setStatus] = useState<BusStatus>('active');
  const [routeIds, setRouteIds] = useState<string[]>([]);
  const [driverChoice, setDriverChoice] = useState<DriverChoice>('');
  const [newDriverName, setNewDriverName] = useState('');
  const [newDriverPhone, setNewDriverPhone] = useState('');
  const [saving, setSaving] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    if (!visible) return;
    setPlate(bus?.plate_number ?? '');
    setSeats(String(bus?.capacity ?? 40));
    setStatus(bus?.status ?? 'active');
    setRouteIds(bus ? routes.filter(r => r.bus_id === bus.id).map(r => r.id) : []);
    setDriverChoice(bus?.driver_id ?? '');
    setNewDriverName('');
    setNewDriverPhone('');
    setSubmitError(null);
    setTouched(false);
  }, [visible, bus, routes]);

  // ── Validation (inline) ────────────────────────────────────────────────
  const normalized = normalizePlate(plate);
  const capacity = parseInt(seats, 10);
  const duplicate = useMemo(
    () => props.allBuses.some(b => b.id !== bus?.id && b.plate_number.toUpperCase() === normalized),
    [props.allBuses, bus, normalized],
  );
  const plateError = !normalized ? 'Enter the plate number'
    : duplicate ? 'Another bus already has this plate'
    : null;
  const plateHint = normalized && !plateError && !KENYAN_PLATE.test(normalized)
    ? 'Not in the usual KXX 123X format — check it is correct.'
    : null;
  const seatsError = isNaN(capacity) || capacity < MIN_SEATS || capacity > MAX_SEATS
    ? `Seats must be between ${MIN_SEATS} and ${MAX_SEATS}`
    : null;
  const driverNameError = driverChoice === 'new' && !newDriverName.trim() ? "Enter the driver's name" : null;
  const phoneDigits = newDriverPhone.replace(/[\s-]/g, '');
  const driverPhoneHint = driverChoice === 'new' && phoneDigits && !KENYAN_MOBILE.test(phoneDigits)
    ? 'Not a usual Kenyan mobile number (e.g. 0712 345678) — check it.'
    : null;
  const valid = !plateError && !seatsError && !driverNameError;
  const activeDrivers = props.drivers.filter(d => d.status === 'active');
  const busOfDriver = (driverId: string) =>
    props.allBuses.find(b => b.driver_id === driverId && b.id !== bus?.id)?.plate_number ?? null;

  const bumpSeats = (d: number) => {
    const n = isNaN(capacity) ? 40 : capacity;
    setSeats(String(Math.min(MAX_SEATS, Math.max(MIN_SEATS, n + d))));
  };

  const toggleRoute = (id: string) =>
    setRouteIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));

  // Routes this bus can be ticked for (status active + enough seats).
  const routeBlockedReason = (r: FormRoute): string | null => {
    const students = studentCounts[r.id] ?? 0;
    if (!isNaN(capacity) && students > capacity) return `${students} students — needs more seats`;
    return null;
  };

  // ── Save ───────────────────────────────────────────────────────────────
  const save = async () => {
    setTouched(true);
    if (!valid) return;
    setSubmitError(null);

    if (bus && !(await props.confirmChange(bus, { status, capacity }))) return;

    setSaving(true);
    try {
      let busId = bus?.id ?? null;
      const fields = { plate_number: normalized, capacity, status };

      if (bus) {
        const { error } = await supabase.from('buses').update(fields).eq('id', bus.id);
        if (error) throw error;
      } else {
        const { data, error } = await supabase
          .from('buses').insert({ ...fields, school_id: props.schoolId }).select('id').single();
        if (error) throw error;
        busId = data.id;
      }

      // Driver: create if new, then (re)assign when it changed.
      let driverTarget: string | null = driverChoice === '' ? null : driverChoice;
      if (driverChoice === 'new') {
        const { data, error } = await supabase.rpc('create_driver', {
          p_full_name: newDriverName.trim(),
          p_phone: phoneDigits || null,
        });
        if (error) throw error;
        driverTarget = data as string;
      }
      if (driverTarget !== (bus?.driver_id ?? null)) {
        const { error } = await supabase.rpc('assign_bus_driver', { p_bus_id: busId, p_driver_id: driverTarget });
        if (error) throw new Error(`Bus saved, but the driver could not be set: ${error.message}`);
      }

      // Route assignments: only an active bus can run routes.
      const before = bus ? routes.filter(r => r.bus_id === bus.id).map(r => r.id) : [];
      const wanted = status === 'active' ? routeIds : [];
      const toAdd = wanted.filter(id => !before.includes(id));
      const toRemove = before.filter(id => !wanted.includes(id));
      const failures: string[] = [];
      for (const [routeId, target] of [
        ...toRemove.map(id => [id, null] as const),
        ...toAdd.map(id => [id, busId] as const),
      ]) {
        const { error } = await supabase.rpc('assign_route_bus', { p_route_id: routeId, p_bus_id: target });
        if (error) failures.push(`${routes.find(r => r.id === routeId)?.name ?? 'Route'}: ${error.message}`);
      }

      props.onSaved(
        (bus ? `${normalized} updated.` : `${normalized} added.`) +
        (failures.length ? `\n\nSome routes were not changed:\n${failures.join('\n')}` : ''),
      );
    } catch (err: any) {
      if (err?.code === '23505') setSubmitError('A bus with this plate number already exists (possibly at another school).');
      else setSubmitError(err?.message ?? 'Could not save the bus.');
    } finally {
      setSaving(false);
    }
  };

  const selectableRoutes = routes.filter(r => r.status !== 'archived');

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={props.onClose}>
      <KeyboardAvoidingView
        style={tw`flex-1 bg-black/50 justify-end`}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={[tw`bg-white rounded-t-2xl`, { maxHeight: '92%' }]}>
          {/* Header */}
          <View style={tw`px-6 pt-4 pb-3 border-b border-gray-100`}>
            <View style={tw`self-center w-10 h-1.5 bg-gray-300 rounded-full mb-3`} />
            <View style={tw`flex-row items-center justify-between`}>
              <View>
                <Text style={tw`text-xl font-bold text-gray-900`}>{bus ? 'Edit Bus' : 'Add a Bus'}</Text>
                <Text style={tw`text-xs text-gray-500 mt-0.5`}>
                  {bus ? 'Update details or the routes it runs' : 'Fill in the details — you can assign routes now or later'}
                </Text>
              </View>
              <TouchableOpacity onPress={props.onClose} style={tw`p-1`}>
                <MaterialIcons name="close" size={24} color="#6b7280" />
              </TouchableOpacity>
            </View>
          </View>

          <ScrollView contentContainerStyle={tw`px-6 pt-4 pb-4`} keyboardShouldPersistTaps="handled">
            {/* Plate */}
            <Text style={tw`text-sm font-semibold text-gray-700 mb-1.5`}>Number plate</Text>
            <View style={tw`flex-row items-center border ${touched && plateError ? 'border-red-400' : 'border-gray-300'} rounded-xl px-4 bg-white`}>
              <MaterialCommunityIcons name="card-text-outline" size={20} color="#9ca3af" />
              <TextInput
                style={tw`flex-1 py-3 ml-2 text-gray-900 text-base font-semibold tracking-wider`}
                placeholder="KCA 123A"
                placeholderTextColor="#9ca3af"
                value={plate}
                onChangeText={setPlate}
                onBlur={() => { setPlate(normalized); setTouched(true); }}
                autoCapitalize="characters"
                autoCorrect={false}
                maxLength={12}
              />
            </View>
            {touched && plateError
              ? <Text style={tw`text-xs text-red-500 mt-1`}>{plateError}</Text>
              : plateHint
                ? <Text style={tw`text-xs text-amber-600 mt-1`}>{plateHint}</Text>
                : <Text style={tw`text-xs text-gray-400 mt-1`}>Spaces are added automatically.</Text>}

            {/* Seats */}
            <Text style={tw`text-sm font-semibold text-gray-700 mt-5 mb-1.5`}>Seats</Text>
            <View style={tw`flex-row items-center`}>
              <TouchableOpacity style={tw`w-11 h-11 rounded-xl bg-gray-100 items-center justify-center`} onPress={() => bumpSeats(-1)}>
                <MaterialIcons name="remove" size={22} color="#374151" />
              </TouchableOpacity>
              <TextInput
                style={tw`mx-3 w-20 py-2.5 text-center text-xl font-bold text-gray-900 border ${touched && seatsError ? 'border-red-400' : 'border-gray-300'} rounded-xl`}
                value={seats}
                onChangeText={v => setSeats(v.replace(/[^0-9]/g, ''))}
                keyboardType="number-pad"
                maxLength={3}
              />
              <TouchableOpacity style={tw`w-11 h-11 rounded-xl bg-gray-100 items-center justify-center`} onPress={() => bumpSeats(1)}>
                <MaterialIcons name="add" size={22} color="#374151" />
              </TouchableOpacity>
              <Text style={tw`ml-3 text-sm text-gray-500`}>seats</Text>
            </View>
            <View style={tw`flex-row flex-wrap gap-2 mt-2`}>
              {SEAT_PRESETS.map(n => (
                <TouchableOpacity
                  key={n}
                  style={tw`px-3 py-1.5 rounded-lg ${capacity === n ? 'bg-blue-600' : 'bg-gray-100'}`}
                  onPress={() => setSeats(String(n))}
                >
                  <Text style={tw`text-xs font-semibold ${capacity === n ? 'text-white' : 'text-gray-600'}`}>{n}</Text>
                </TouchableOpacity>
              ))}
            </View>
            {touched && seatsError && <Text style={tw`text-xs text-red-500 mt-1`}>{seatsError}</Text>}

            {/* Status */}
            <Text style={tw`text-sm font-semibold text-gray-700 mt-5 mb-1.5`}>Status</Text>
            {onRoad && (
              <Text style={tw`text-xs text-purple-700 mb-2`}>
                This bus is on a trip right now, so it stays Active until the trip ends.
              </Text>
            )}
            <View style={tw`flex-row gap-2`}>
              {STATUS_OPTIONS.map(o => {
                const sel = status === o.value;
                const locked = onRoad && o.value !== 'active';
                return (
                  <TouchableOpacity
                    key={o.value}
                    style={[
                      tw`flex-1 rounded-xl p-3 items-center border ${locked ? 'opacity-40' : ''}`,
                      { backgroundColor: sel ? o.bg : '#fff', borderColor: sel ? o.color : '#e5e7eb' },
                    ]}
                    onPress={() => setStatus(o.value)}
                    disabled={locked}
                  >
                    <MaterialCommunityIcons name={o.icon as any} size={20} color={sel ? o.color : '#9ca3af'} />
                    <Text style={[tw`text-xs font-bold mt-1`, { color: sel ? o.color : '#374151' }]}>{o.label}</Text>
                    <Text style={tw`text-[10px] text-gray-400 text-center`}>{o.hint}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {/* Driver */}
            <Text style={tw`text-sm font-semibold text-gray-700 mt-5 mb-1`}>Driver</Text>
            <Text style={tw`text-xs text-gray-400 mb-2`}>
              The person who normally drives this bus. New trips on it will use this driver.
            </Text>
            {[{ id: '', full_name: 'No driver', phone: null } as const, ...activeDrivers].map(d => {
              const sel = driverChoice === d.id;
              const elsewhere = d.id ? busOfDriver(d.id) : null;
              return (
                <TouchableOpacity
                  key={d.id || 'none'}
                  style={tw`flex-row items-center py-2.5 px-3 rounded-xl mb-1.5 ${sel ? 'bg-purple-50' : 'bg-gray-50'}`}
                  onPress={() => setDriverChoice(d.id)}
                >
                  <MaterialIcons name={sel ? 'radio-button-checked' : 'radio-button-unchecked'} size={20} color={sel ? '#7c3aed' : '#9ca3af'} />
                  <View style={tw`ml-2 flex-1`}>
                    <Text style={tw`text-sm font-semibold ${d.id ? 'text-gray-900' : 'text-gray-500'}`}>{d.full_name}</Text>
                    {!!d.id && (
                      <Text style={tw`text-xs text-gray-500`}>
                        {d.phone ?? 'No phone'}
                        {elsewhere ? (sel ? ` · will move from ${elsewhere}` : ` · drives ${elsewhere}`) : ''}
                      </Text>
                    )}
                  </View>
                </TouchableOpacity>
              );
            })}
            <TouchableOpacity
              style={tw`flex-row items-center py-2.5 px-3 rounded-xl mb-1.5 ${driverChoice === 'new' ? 'bg-purple-50' : 'bg-gray-50'}`}
              onPress={() => setDriverChoice('new')}
            >
              <MaterialIcons name={driverChoice === 'new' ? 'radio-button-checked' : 'person-add-alt'} size={20} color={driverChoice === 'new' ? '#7c3aed' : '#2563eb'} />
              <Text style={tw`ml-2 text-sm font-semibold text-blue-700`}>Add a new driver</Text>
            </TouchableOpacity>
            {driverChoice === 'new' && (
              <View style={tw`bg-purple-50 rounded-xl p-3 mb-1.5`}>
                <TextInput
                  style={tw`border ${touched && driverNameError ? 'border-red-400' : 'border-gray-300'} rounded-lg px-3 py-2.5 bg-white text-gray-900 mb-1`}
                  placeholder="Full name, e.g. John Kamau"
                  placeholderTextColor="#9ca3af"
                  value={newDriverName}
                  onChangeText={setNewDriverName}
                  autoCapitalize="words"
                />
                {touched && driverNameError && <Text style={tw`text-xs text-red-500 mb-1`}>{driverNameError}</Text>}
                <TextInput
                  style={tw`border border-gray-300 rounded-lg px-3 py-2.5 bg-white text-gray-900 mt-1`}
                  placeholder="Phone, e.g. 0712 345678"
                  placeholderTextColor="#9ca3af"
                  value={newDriverPhone}
                  onChangeText={setNewDriverPhone}
                  keyboardType="phone-pad"
                />
                {driverPhoneHint && <Text style={tw`text-xs text-amber-600 mt-1`}>{driverPhoneHint}</Text>}
                <Text style={tw`text-xs text-gray-500 mt-1`}>
                  The driver signs up in the app as "Driver" with this number, and their phone then shares the bus location during trips.
                </Text>
              </View>
            )}

            {/* Routes */}
            <Text style={tw`text-sm font-semibold text-gray-700 mt-5 mb-1`}>Routes this bus runs</Text>
            <Text style={tw`text-xs text-gray-400 mb-2`}>
              Optional. New trips on ticked routes will use this bus by default.
            </Text>
            {status !== 'active' ? (
              <Text style={tw`text-xs text-amber-700 bg-amber-50 rounded-lg p-3`}>
                Only active buses can run routes. Saving as {status} removes its route assignments.
              </Text>
            ) : selectableRoutes.length === 0 ? (
              <Text style={tw`text-xs text-gray-400 bg-gray-50 rounded-lg p-3`}>
                No routes yet — create one in Route Management.
              </Text>
            ) : selectableRoutes.map(r => {
              const ticked = routeIds.includes(r.id);
              const blocked = routeBlockedReason(r);
              const owner = r.bus_id && r.bus_id !== bus?.id
                ? props.allBuses.find(b => b.id === r.bus_id)?.plate_number
                : null;
              return (
                <TouchableOpacity
                  key={r.id}
                  style={tw`flex-row items-center py-2.5 px-3 rounded-xl mb-1.5 ${ticked ? 'bg-blue-50' : 'bg-gray-50'} ${blocked && !ticked ? 'opacity-50' : ''}`}
                  onPress={() => toggleRoute(r.id)}
                  disabled={!!blocked && !ticked}
                >
                  <MaterialIcons name={ticked ? 'check-box' : 'check-box-outline-blank'} size={22} color={ticked ? '#2563eb' : '#9ca3af'} />
                  <View style={tw`ml-2 flex-1`}>
                    <Text style={tw`text-sm font-semibold text-gray-900`}>{r.name}</Text>
                    <Text style={tw`text-xs ${blocked ? 'text-red-500' : 'text-gray-500'}`}>
                      {r.direction === 'pickup' ? 'Morning pickup' : 'Afternoon dropoff'}
                      {blocked ? ` · ${blocked}`
                        : ticked && owner ? ` · will move from ${owner}`
                        : owner ? ` · currently ${owner}`
                        : ''}
                    </Text>
                  </View>
                </TouchableOpacity>
              );
            })}

            {submitError && (
              <View style={tw`mt-4 bg-red-50 border border-red-200 rounded-xl p-3 flex-row`}>
                <MaterialIcons name="error-outline" size={18} color="#dc2626" />
                <Text style={tw`ml-2 text-red-700 text-xs flex-1`}>{submitError}</Text>
              </View>
            )}
          </ScrollView>

          {/* Footer */}
          <View style={tw`flex-row gap-3 px-6 pt-3 pb-8 border-t border-gray-100`}>
            <TouchableOpacity style={tw`flex-1 bg-gray-100 rounded-xl py-3.5`} onPress={props.onClose} disabled={saving}>
              <Text style={tw`text-center font-semibold text-gray-700`}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={tw`flex-1 ${valid && !saving ? 'bg-blue-600' : 'bg-gray-300'} rounded-xl py-3.5`}
              onPress={save}
              disabled={saving}
            >
              {saving
                ? <ActivityIndicator color="#fff" />
                : <Text style={tw`text-center font-bold text-white`}>{bus ? 'Save Changes' : 'Add Bus'}</Text>}
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
