import React, { useEffect, useState } from 'react';
import { Alert, Modal, ScrollView, Text, View } from 'react-native';
import tw from 'twrnc';
import { dateRange, formatDisplayDate, localTimeHM } from '../../utils/transportTime';
import {
  BusOption, ChipRow, DriverOption, FieldLabel, ModalFooter, ModalHeader, RouteOption,
  SelectList, TIME_SLOTS, TRIP_TYPE_CONFIG, TripType, rpc, tripTypesFor,
} from './tripShared';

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

  const dateOptions = dateRange(today, 14);
  const route = routes.find(r => r.id === routeId) ?? null;
  const students = routeId ? studentCounts[routeId] ?? 0 : 0;
  const nowHM = localTimeHM(tz);
  const isPastSlot = (slot: string) => date === today && slot <= nowHM;

  useEffect(() => {
    if (!visible) return;
    setRouteId(null); setType(null); setTime(null); setBusId(null); setDriverId(null);
    setDate(dateOptions.includes(props.initialDate) ? props.initialDate : today);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  // Picking a route fixes which trip types are valid; default to the regular one.
  const selectRoute = (id: string) => {
    const r = routes.find(x => x.id === id)!;
    setRouteId(id);
    const t = tripTypesFor(r.direction)[0];
    setType(t);
    setTime(TRIP_TYPE_CONFIG[t].time);
    // Default to the route's assigned bus if it is usable for this route.
    const students = studentCounts[id] ?? 0;
    const assigned = buses.find(b => b.id === r.bus_id && b.capacity >= students);
    setBusId(assigned?.id ?? null);
  };

  const selectType = (t: TripType) => {
    setType(t);
    setTime(TRIP_TYPE_CONFIG[t].time);
  };

  const effectiveTime = time && !isPastSlot(time) ? time : null;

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
      Alert.alert('Could not schedule trip', err.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={props.onClose}>
      <View style={tw`flex-1 bg-white`}>
        <ModalHeader title="Schedule Trip" onClose={props.onClose} />

        <ScrollView style={tw`flex-1`} contentContainerStyle={tw`px-5 pt-5 pb-10`}>
          <FieldLabel>Route *</FieldLabel>
          <SelectList
            items={routes}
            value={routeId}
            onChange={selectRoute}
            icon="routes"
            title={r => r.name}
            subtitle={r => `${r.direction === 'pickup' ? 'Pickup' : 'Dropoff'} · ${studentCounts[r.id] ?? 0} students`}
            empty="No active routes. Create a route and activate it in the Routes tab first."
          />

          {route && type && (
            <>
              <FieldLabel>Trip Type *</FieldLabel>
              <ChipRow
                options={tripTypesFor(route.direction).map(t => ({ value: t, label: TRIP_TYPE_CONFIG[t].label }))}
                value={type}
                onChange={selectType}
              />

              <FieldLabel>Date *</FieldLabel>
              <ChipRow
                options={dateOptions.map(d => ({ value: d, label: d === today ? 'Today' : formatDisplayDate(d) }))}
                value={date}
                onChange={setDate}
              />

              <FieldLabel>Departure Time *</FieldLabel>
              <ChipRow
                options={TIME_SLOTS.map(t => ({ value: t, label: t }))}
                value={effectiveTime}
                onChange={setTime}
                isDisabled={isPastSlot}
              />

              <FieldLabel>Bus *</FieldLabel>
              <SelectList
                items={buses}
                value={busId}
                onChange={setBusId}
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
                subtitle={d => d.phone}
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
    </Modal>
  );
}
