import React, { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import tw from 'twrnc';
import { dateRange, formatDisplayDate, localTimeHM } from '../../utils/transportTime';
import {
  BusOption, ChipRow, DriverOption, FieldLabel, ModalFooter, ModalHeader, RouteOption,
  SelectList, TIME_PRESETS, TRIP_TYPE_CONFIG, TimeField, TripType, rpc, tripTypesFor,
} from './tripShared';
import ModalScreen from '../layout/ModalScreen';
import { notify } from '../../utils/classroom';

const TRIP_TYPES: TripType[] = ['morning', 'afternoon', 'special'];

interface Props {
  visible: boolean;
  onClose: () => void;
  onScheduled: (summary: string) => void;
  routes: RouteOption[];          // active routes only
  buses: BusOption[];             // active buses of the school
  drivers: DriverOption[];        // active drivers of the school
  studentCounts: Record<string, number>;
  tz: string;
  today: string;
  initialDate: string;
  /** Reloads the routes list after a drop-off route is created here. */
  onRoutesChanged: () => Promise<void>;
}

export default function ScheduleTripModal(props: Props) {
  const { visible, routes, buses, drivers, studentCounts, tz, today } = props;

  const [routeId, setRouteId] = useState<string | null>(null);
  const [type, setType] = useState<TripType | null>(null);
  const [date, setDate] = useState(props.initialDate);
  const [time, setTime] = useState<string | null>(null);
  const [busId, setBusId] = useState<string | null>(null);
  const [driverId, setDriverId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [creatingFrom, setCreatingFrom] = useState<string | null>(null);

  const dateOptions = dateRange(today, 14);
  const route = routes.find(r => r.id === routeId) ?? null;
  // Trip type decides the route direction (morning ⇔ pickup, afternoon ⇔ dropoff).
  const typeRoutes = type ? routes.filter(r => tripTypesFor(r.direction).includes(type)) : [];
  const pickupRoutes = routes.filter(r => r.direction === 'pickup');
  const students = routeId ? studentCounts[routeId] ?? 0 : 0;
  const nowHM = localTimeHM(tz);
  const timeProblem = (t: string) => (date === today && t <= nowHM ? 'That time has already passed today' : null);

  useEffect(() => {
    if (!visible) return;
    setRouteId(null); setType(null); setTime(null); setBusId(null); setDriverId(null);
    setDate(dateOptions.includes(props.initialDate) ? props.initialDate : today);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const selectRoute = (id: string) => {
    const r = routes.find(x => x.id === id);
    if (!r) return;
    setRouteId(id);
    // Default to the route's assigned bus if it is usable for this route.
    const students = studentCounts[id] ?? 0;
    const assigned = buses.find(b => b.id === r.bus_id && b.capacity >= students);
    selectBus(assigned?.id ?? null);
  };

  // Picking a bus preselects the driver assigned to it in the Buses tab.
  const selectBus = (id: string | null) => {
    setBusId(id);
    const bus = buses.find(b => b.id === id);
    setDriverId(bus?.driver_id && drivers.some(d => d.id === bus.driver_id) ? bus.driver_id : null);
  };

  const selectType = (t: TripType) => {
    setType(t);
    setTime(TRIP_TYPE_CONFIG[t].time);
    if (route && !tripTypesFor(route.direction).includes(t)) { setRouteId(null); selectBus(null); }
  };

  // Same stops in reverse; students of the pickup route get it as their drop-off leg.
  const createDropoffRoute = async (pickupRouteId: string) => {
    setCreatingFrom(pickupRouteId);
    try {
      const newId = await rpc<string>('create_return_route', { p_route_id: pickupRouteId });
      await props.onRoutesChanged();
      setRouteId(newId);
      notify('Drop-off route created',
        'It has the same stops in reverse order. Check it in the Routes tab; if it is still a draft, activate it there before scheduling.');
    } catch (err: any) {
      notify('Could not create drop-off route', err.message);
    } finally {
      setCreatingFrom(null);
    }
  };

  const effectiveTime = time && !timeProblem(time) ? time : null;

  const submit = async () => {
    if (!routeId || !type || !busId || !effectiveTime) return;
    setSubmitting(true);
    try {
      await rpc('schedule_trip', {
        p_route_id: routeId,
        p_bus_id: busId,
        p_driver_id: driverId,
        p_trip_type: type,
        p_trip_date: date,
        p_departure: effectiveTime,
      });
      props.onScheduled(`${TRIP_TYPE_CONFIG[type].label} scheduled for ${formatDisplayDate(date)} at ${effectiveTime}.`);
    } catch (err: any) {
      notify('Could not schedule trip', err.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalScreen visible={visible} animationType="slide" onRequestClose={props.onClose} background="#FFFFFF">
      <View style={tw`flex-1 bg-white`}>
        <ModalHeader title="Schedule Trip" onClose={props.onClose} />

        <ScrollView style={tw`flex-1`} contentContainerStyle={tw`px-5 pt-5 pb-10`}>
          <FieldLabel>Trip Type *</FieldLabel>
          <ChipRow
            options={TRIP_TYPES.map(t => ({ value: t, label: TRIP_TYPE_CONFIG[t].label }))}
            value={type}
            onChange={selectType}
          />

          {type && (
            <>
              <FieldLabel>Route *</FieldLabel>
              <SelectList
                items={typeRoutes}
                value={routeId}
                onChange={selectRoute}
                icon="routes"
                title={r => r.name}
                subtitle={r => `${r.direction === 'pickup' ? 'Pickup' : 'Dropoff'} · ${studentCounts[r.id] ?? 0} students`}
                empty={type === 'afternoon'
                  ? (pickupRoutes.length ? '' : 'No active routes. Create a route and activate it in the Routes tab first.')
                  : `No active ${type === 'morning' ? 'pickup ' : ''}routes. Create one and activate it in the Routes tab first.`}
              />

              {type === 'afternoon' && typeRoutes.length === 0 && pickupRoutes.length > 0 && (
                <View style={tw`bg-purple-50 rounded-xl p-3 mb-2`}>
                  <Text style={tw`text-purple-900 text-sm font-semibold mb-1`}>No drop-off routes yet</Text>
                  <Text style={tw`text-purple-800 text-xs mb-2`}>
                    Afternoon trips run on drop-off routes. Create one from a pickup route: same stops, reverse order.
                  </Text>
                  {pickupRoutes.map(r => (
                    <TouchableOpacity
                      key={r.id}
                      disabled={!!creatingFrom}
                      onPress={() => createDropoffRoute(r.id)}
                      style={tw`flex-row items-center bg-white rounded-lg px-3 py-2.5 mt-1.5 border border-purple-200`}
                    >
                      {creatingFrom === r.id
                        ? <ActivityIndicator size="small" color="#7c3aed" />
                        : <MaterialCommunityIcons name="swap-horizontal" size={18} color="#7c3aed" />}
                      <Text style={tw`ml-2 text-purple-800 text-sm font-semibold flex-1`}>
                        Create drop-off route from "{r.name}"
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              )}
            </>
          )}

          {route && type && (
            <>

              <FieldLabel>Date *</FieldLabel>
              <ChipRow
                options={dateOptions.map(d => ({ value: d, label: d === today ? 'Today' : formatDisplayDate(d) }))}
                value={date}
                onChange={setDate}
              />

              <FieldLabel>Departure Time *</FieldLabel>
              <TimeField
                key={`${type}-${date}`}
                value={time}
                onChange={setTime}
                presets={TIME_PRESETS[type]}
                validate={timeProblem}
              />

              <FieldLabel>Bus *</FieldLabel>
              <SelectList
                items={buses}
                value={busId}
                onChange={selectBus}
                icon="bus"
                title={b => b.plate_number}
                subtitle={b => b.capacity < students
                  ? `${b.capacity} seats — too small for ${students} students`
                  : `${b.capacity} seats${b.id === route.bus_id ? ' · assigned to this route' : ''}`}
                isDisabled={b => b.capacity < students}
                empty="No active buses. Add a bus in the Fleet tab first."
              />

              <FieldLabel>Driver</FieldLabel>
              <SelectList
                items={[{ id: '', full_name: 'No driver yet', phone: null, status: 'active' }, ...drivers]}
                value={driverId ?? ''}
                onChange={id => setDriverId(id || null)}
                icon="account-tie"
                title={d => d.full_name}
                subtitle={d => [
                  d.phone,
                  d.id && buses.find(b => b.id === busId)?.driver_id === d.id ? 'drives this bus' : null,
                ].filter(Boolean).join(' · ') || null}
                empty=""
              />
            </>
          )}
        </ScrollView>

        <ModalFooter
          onCancel={props.onClose}
          onConfirm={submit}
          confirmLabel="Schedule Trip"
          disabled={!routeId || !type || !busId || !effectiveTime}
          loading={submitting}
        />
      </View>
    </ModalScreen>
  );
}
