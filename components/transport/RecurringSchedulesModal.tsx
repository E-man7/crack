import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, ScrollView, Switch, Text, TextInput, TouchableOpacity, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import tw from 'twrnc';
import supabase from '../../app/supabase';
import { dateRange, formatDisplayDate } from '../../utils/transportTime';
import {
  BusOption, ChipRow, DriverOption, FieldLabel, ModalHeader, RouteOption, SelectList,
  TIME_PRESETS, TRIP_TYPE_CONFIG, TimeField, TripType, WEEKDAYS, rpc, tripTypesFor,
} from './tripShared';
import ModalScreen from '../layout/ModalScreen';

interface Schedule {
  id: string;
  route_id: string;
  bus_id: string;
  driver_id: string | null;
  trip_type: TripType;
  departure_time: string;
  weekdays: number[];
  start_date: string;
  end_date: string | null;
  is_active: boolean;
}

interface Props {
  visible: boolean;
  onClose: () => void;
  onTripsGenerated: () => void;
  schoolId: string;
  routes: RouteOption[];                       // active routes (for new schedules)
  routeNames: Record<string, string>;          // all routes (for display)
  buses: BusOption[];
  busPlates: Record<string, string>;
  drivers: DriverOption[];
  driverNames: Record<string, string>;
  today: string;
}

const GENERATE_DAYS = 14;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export default function RecurringSchedulesModal(props: Props) {
  const { visible, schoolId, routes, buses, drivers, today } = props;

  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);

  const [routeId, setRouteId] = useState<string | null>(null);
  const [type, setType] = useState<TripType | null>(null);
  const [time, setTime] = useState<string | null>(null);
  const [weekdays, setWeekdays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [busId, setBusId] = useState<string | null>(null);
  const [driverId, setDriverId] = useState<string | null>(null);
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from('route_schedules')
      .select('id, route_id, bus_id, driver_id, trip_type, departure_time, weekdays, start_date, end_date, is_active')
      .eq('school_id', schoolId)
      .order('departure_time');
    setLoading(false);
    if (error) Alert.alert('Error', error.message);
    else setSchedules(data ?? []);
  }, [schoolId]);

  useEffect(() => { if (visible) load(); }, [visible, load]);

  const resetForm = () => {
    setRouteId(null); setType(null); setTime(null); setWeekdays([1, 2, 3, 4, 5]);
    setBusId(null); setDriverId(null); setStartDate(today); setEndDate('');
  };

  const run = async (key: string, fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(key);
    try { await fn(); } catch (err: any) { Alert.alert('Error', err.message); } finally { setBusy(null); }
  };

  const selectRoute = (id: string) => {
    const r = routes.find(x => x.id === id)!;
    const t = tripTypesFor(r.direction)[0];
    setRouteId(id); setType(t); setTime(TRIP_TYPE_CONFIG[t].time);
    // Default to the route's assigned bus (if it is in the active list).
    selectBus(buses.some(b => b.id === r.bus_id) ? r.bus_id : null);
  };

  // Picking a bus preselects the driver assigned to it in the Buses tab.
  const selectBus = (id: string | null) => {
    setBusId(id);
    const bus = buses.find(b => b.id === id);
    setDriverId(bus?.driver_id && drivers.some(d => d.id === bus.driver_id) ? bus.driver_id : null);
  };

  const toggleWeekday = (n: number) =>
    setWeekdays(prev => (prev.includes(n) ? prev.filter(d => d !== n) : [...prev, n].sort()));

  const endDateValid = endDate === '' || (ISO_DATE.test(endDate) && endDate >= startDate);
  const canSave = !!routeId && !!type && !!time && !!busId && weekdays.length > 0 && endDateValid;

  const save = () => run('save', async () => {
    await rpc('create_route_schedule', {
      p_route_id: routeId, p_bus_id: busId, p_driver_id: driverId, p_trip_type: type,
      p_departure: time, p_weekdays: weekdays, p_start_date: startDate,
      p_end_date: endDate || null,
    });
    resetForm();
    setShowForm(false);
    await load();
  });

  const toggleActive = (s: Schedule) => run(s.id, async () => {
    await rpc('set_route_schedule_active', { p_schedule_id: s.id, p_active: !s.is_active });
    await load();
  });

  const remove = (s: Schedule) => Alert.alert(
    'Delete schedule?',
    'Trips already generated from it are kept.',
    [
      { text: 'Keep', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => run(s.id, async () => {
        await rpc('delete_route_schedule', { p_schedule_id: s.id });
        await load();
      }) },
    ],
  );

  const generate = () => run('generate', async () => {
    const res = await rpc<{ created: number; skipped: number; errors: string[] }>(
      'generate_trips', { p_days: GENERATE_DAYS });
    props.onTripsGenerated();
    Alert.alert(
      'Trips generated',
      `${res.created} trip(s) created over the next ${GENERATE_DAYS} days.` +
      (res.skipped ? `\n${res.skipped} skipped:\n${res.errors.join('\n')}` : ''),
    );
  });

  return (
    <ModalScreen visible={visible} animationType="slide" onRequestClose={props.onClose} background="#FFFFFF">
      <View style={tw`flex-1 bg-white`}>
        <ModalHeader title="Recurring Schedules" onClose={props.onClose} />

        <ScrollView style={tw`flex-1`} contentContainerStyle={tw`px-5 pt-4 pb-10`}>
          <Text style={tw`text-xs text-gray-500 mb-4`}>
            Trips are created automatically each night for the next {GENERATE_DAYS} days, on the selected
            weekdays, only within term dates (mid-term breaks skipped). Cancelled trips are not recreated.
          </Text>

          <TouchableOpacity
            style={tw`flex-row items-center justify-center bg-blue-50 rounded-xl py-3 mb-5`}
            onPress={generate}
            disabled={!!busy}
          >
            {busy === 'generate'
              ? <ActivityIndicator color="#2563eb" />
              : <>
                  <MaterialIcons name="autorenew" size={18} color="#2563eb" />
                  <Text style={tw`text-blue-700 font-semibold ml-2`}>Generate trips now</Text>
                </>}
          </TouchableOpacity>

          {loading ? <ActivityIndicator color="#2563eb" style={tw`my-4`} /> : schedules.length === 0 ? (
            <Text style={tw`text-gray-400 text-center my-4`}>No recurring schedules yet</Text>
          ) : schedules.map(s => (
            <View key={s.id} style={tw`bg-gray-50 rounded-xl p-3 mb-2 flex-row items-center`}>
              <View style={tw`flex-1`}>
                <Text style={tw`font-semibold text-gray-900`}>
                  {props.routeNames[s.route_id] ?? 'Unknown route'} · {s.departure_time.slice(0, 5)}
                </Text>
                <Text style={tw`text-xs text-gray-500`}>
                  {TRIP_TYPE_CONFIG[s.trip_type].label} · {WEEKDAYS.filter(w => s.weekdays.includes(w.n)).map(w => w.label).join(' ')}
                </Text>
                <Text style={tw`text-xs text-gray-400`}>
                  {props.busPlates[s.bus_id] ?? '—'} · {s.driver_id ? props.driverNames[s.driver_id] ?? 'Driver' : 'No driver'}
                  {' · '}from {formatDisplayDate(s.start_date)}{s.end_date ? ` to ${formatDisplayDate(s.end_date)}` : ''}
                </Text>
              </View>
              {busy === s.id ? <ActivityIndicator size="small" /> : (
                <>
                  <Switch value={s.is_active} onValueChange={() => toggleActive(s)} />
                  <TouchableOpacity onPress={() => remove(s)} style={tw`p-1.5 ml-1`}>
                    <MaterialIcons name="delete-outline" size={20} color="#ef4444" />
                  </TouchableOpacity>
                </>
              )}
            </View>
          ))}

          {!showForm ? (
            <TouchableOpacity
              style={tw`mt-4 flex-row items-center justify-center border border-dashed border-gray-300 rounded-xl py-3`}
              onPress={() => { resetForm(); setShowForm(true); }}
            >
              <MaterialIcons name="add" size={18} color="#374151" />
              <Text style={tw`text-gray-700 font-semibold ml-1`}>New schedule</Text>
            </TouchableOpacity>
          ) : (
            <View style={tw`mt-5 border-t border-gray-100 pt-4`}>
              <FieldLabel>Route *</FieldLabel>
              <SelectList
                items={routes} value={routeId} onChange={selectRoute} icon="routes"
                title={r => r.name} subtitle={r => (r.direction === 'pickup' ? 'Pickup' : 'Dropoff')}
                empty="No active routes."
              />
              {routeId && type && (
                <>
                  <FieldLabel>Trip Type *</FieldLabel>
                  <ChipRow
                    options={tripTypesFor(routes.find(r => r.id === routeId)!.direction)
                      .map(t => ({ value: t, label: TRIP_TYPE_CONFIG[t].label }))}
                    value={type}
                    onChange={t => { setType(t); setTime(TRIP_TYPE_CONFIG[t].time); }}
                  />
                  <FieldLabel>Departure Time *</FieldLabel>
                  <TimeField key={type} value={time} onChange={setTime} presets={TIME_PRESETS[type]} />

                  <FieldLabel>Weekdays *</FieldLabel>
                  <View style={tw`flex-row flex-wrap gap-2 mb-5`}>
                    {WEEKDAYS.map(w => {
                      const on = weekdays.includes(w.n);
                      return (
                        <TouchableOpacity
                          key={w.n}
                          style={tw`px-3 py-2 rounded-lg ${on ? 'bg-blue-600' : 'bg-gray-100'}`}
                          onPress={() => toggleWeekday(w.n)}
                        >
                          <Text style={tw`text-xs font-semibold ${on ? 'text-white' : 'text-gray-600'}`}>{w.label}</Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>

                  <FieldLabel>Bus *</FieldLabel>
                  <SelectList
                    items={buses} value={busId} onChange={selectBus} icon="bus"
                    title={b => b.plate_number} subtitle={b => `${b.capacity} seats`}
                    empty="No active buses."
                  />
                  <FieldLabel>Driver</FieldLabel>
                  <SelectList
                    items={[{ id: '', full_name: 'No driver yet', phone: null, status: 'active' }, ...drivers]}
                    value={driverId ?? ''} onChange={id => setDriverId(id || null)} icon="account-tie"
                    title={d => d.full_name} subtitle={d => d.phone} empty=""
                  />

                  <FieldLabel>Starts *</FieldLabel>
                  <ChipRow
                    options={dateRange(today, 14).map(d => ({ value: d, label: d === today ? 'Today' : formatDisplayDate(d) }))}
                    value={startDate}
                    onChange={setStartDate}
                  />
                  <FieldLabel>Ends (optional, YYYY-MM-DD)</FieldLabel>
                  <TextInput
                    style={tw`border ${endDateValid ? 'border-gray-200' : 'border-red-400'} rounded-xl px-4 py-3 mb-1 text-gray-900 bg-gray-50`}
                    placeholder="Leave empty to repeat until disabled"
                    placeholderTextColor="#9ca3af"
                    value={endDate}
                    onChangeText={setEndDate}
                    autoCapitalize="none"
                  />
                  {!endDateValid && (
                    <Text style={tw`text-xs text-red-500 mb-3`}>Use YYYY-MM-DD, on or after the start date.</Text>
                  )}
                </>
              )}

              <View style={tw`flex-row gap-3 mt-4`}>
                <TouchableOpacity style={tw`flex-1 bg-gray-100 rounded-xl py-3`} onPress={() => setShowForm(false)}>
                  <Text style={tw`text-center font-semibold text-gray-700`}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={tw`flex-1 ${canSave && !busy ? 'bg-blue-600' : 'bg-gray-300'} rounded-xl py-3`}
                  onPress={save}
                  disabled={!canSave || !!busy}
                >
                  {busy === 'save'
                    ? <ActivityIndicator color="#fff" />
                    : <Text style={tw`text-white text-center font-bold`}>Save Schedule</Text>}
                </TouchableOpacity>
              </View>
            </View>
          )}
        </ScrollView>
      </View>
    </ModalScreen>
  );
}
