import React, { useState, useEffect } from 'react';
import { View, Text, FlatList, StyleSheet, RefreshControl, Alert, TouchableOpacity } from 'react-native';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import supabase from '../../supabase';

export default function TermEventsView({ isDarkMode, selectedTerm }) {
  const [termEvents, setTermEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const getStyles = () => {
    return StyleSheet.create({
      container: {
        flex: 1,
        backgroundColor: isDarkMode ? '#1e1e1e' : '#f5f5f5',
        padding: 16,
      },
      loadingContainer: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
      },
      loadingText: {
        marginTop: 10,
        fontSize: 16,
        color: isDarkMode ? '#cccccc' : '#666666',
      },
      emptyContainer: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
        paddingVertical: 50,
      },
      emptyText: {
        fontSize: 16,
        color: isDarkMode ? '#cccccc' : '#666666',
        textAlign: 'center',
        marginTop: 10,
      },
      eventCard: {
        backgroundColor: isDarkMode ? '#2d2d2d' : '#ffffff',
        borderRadius: 12,
        padding: 16,
        marginBottom: 12,
        elevation: 2,
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.1,
        shadowRadius: 4,
        borderLeftWidth: 4,
      },
      eventHeader: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'flex-start',
        marginBottom: 8,
      },
      eventTitle: {
        fontSize: 16,
        fontWeight: 'bold',
        color: isDarkMode ? '#ffffff' : '#333333',
        flex: 1,
        marginRight: 8,
      },
      eventType: {
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderRadius: 6,
      },
      eventTypeText: {
        fontSize: 12,
        fontWeight: '500',
        color: '#ffffff',
        textTransform: 'uppercase',
      },
      eventDetails: {
        marginTop: 8,
      },
      eventDetailRow: {
        flexDirection: 'row',
        alignItems: 'center',
        marginBottom: 4,
      },
      eventDetailIcon: {
        marginRight: 8,
        width: 16,
      },
      eventDetailText: {
        fontSize: 14,
        color: isDarkMode ? '#d1d5db' : '#6b7280',
        flex: 1,
      },
      description: {
        fontSize: 14,
        color: isDarkMode ? '#d1d5db' : '#6b7280',
        marginTop: 8,
        lineHeight: 20,
      },
      sectionTitle: {
        fontSize: 18,
        fontWeight: 'bold',
        color: isDarkMode ? '#ffffff' : '#333333',
        marginBottom: 16,
        paddingHorizontal: 4,
      },
    });
  };

  const styles = getStyles();

  useEffect(() => {
    if (selectedTerm) {
      fetchTermEvents();
    }
  }, [selectedTerm]);

  // Robust school_id fetch
  const getSchoolId = async () => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return null;
    let teacher;
    const tscNumber = user.user_metadata?.tsc_number;
    if (tscNumber) {
      const { data, error } = await supabase
        .from('teachers')
        .select('school_id')
        .eq('tsc_number', tscNumber)
        .maybeSingle();
      if (!error && data) {
        teacher = data;
      }
    }
    if (!teacher) {
      const { data, error } = await supabase
        .from('teachers')
        .select('school_id')
        .eq('uuid_id', user.id)
        .maybeSingle();
      if (!error && data) {
        teacher = data;
      }
    }
    return teacher?.school_id || user.user_metadata?.school_id || null;
  };

  const fetchTermEvents = async () => {
    try {
      setLoading(true);

      const school_id = await getSchoolId();
      if (
        !school_id ||
        !selectedTerm?.id ||
        typeof school_id !== 'string' ||
        typeof selectedTerm.id !== 'string' ||
        school_id.length !== 36 ||
        selectedTerm.id.length !== 36
      ) {
        console.error('Invalid school_id or selectedTerm.id for term events fetch');
        setTermEvents([]);
        setLoading(false);
        return;
      }

      // Use event_start_date for ordering and filter by school_id
      const { data, error } = await supabase
        .from('term_events')
        .select('*')
        .eq('school_calendar_id', selectedTerm.id)
        .eq('school_id', school_id)
        .order('event_start_date', { ascending: true });

      if (error) {
        console.error('Error fetching term events:', error);
        Alert.alert('Error', 'Failed to load term events');
        return;
      }

      setTermEvents(data || []);
    } catch (error) {
      console.error('Error in fetchTermEvents:', error);
      Alert.alert('Error', 'Failed to load term events');
    } finally {
      setLoading(false);
    }
  };

  const onRefresh = async () => {
    setRefreshing(true);
    await fetchTermEvents();
    setRefreshing(false);
  };

  const formatDate = (dateString) => {
    if (!dateString) return 'Date not set';
    try {
      const date = new Date(dateString);
      return date.toLocaleDateString('en-US', {
        weekday: 'short',
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      });
    } catch (error) {
      return 'Invalid date';
    }
  };

  const renderTermEvent = ({ item }) => {
    const eventColor = item.event_color || '#6b7280';

    return (
      <View style={[styles.eventCard, { borderLeftColor: eventColor }]}>
        <View style={styles.eventHeader}>
          <Text style={styles.eventTitle}>{item.event_name || 'Unnamed Event'}</Text>
        </View>

        <View style={styles.eventDetails}>
          <View style={styles.eventDetailRow}>
            <Icon
              name="calendar"
              size={16}
              color={isDarkMode ? '#d1d5db' : '#6b7280'}
              style={styles.eventDetailIcon}
            />
            <Text style={styles.eventDetailText}>
              {formatDate(item.event_start_date)}
              {item.event_end_date && item.event_end_date !== item.event_start_date
                ? ` - ${formatDate(item.event_end_date)}`
                : ''}
            </Text>
          </View>

          {item.location && (
            <View style={styles.eventDetailRow}>
              <Icon
                name="map-marker-outline"
                size={16}
                color={isDarkMode ? '#d1d5db' : '#6b7280'}
                style={styles.eventDetailIcon}
              />
              <Text style={styles.eventDetailText}>{item.location}</Text>
            </View>
          )}
        </View>

        {item.event_description && (
          <Text style={styles.description}>{item.event_description}</Text>
        )}
      </View>
    );
  };

  if (loading) {
    return (
      <View style={styles.loadingContainer}>
        <Icon
          name="loading"
          size={32}
          color={isDarkMode ? '#0984e3' : '#037f8c'}
        />
        <Text style={styles.loadingText}>Loading term events...</Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <Text style={styles.sectionTitle}>Term Events</Text>
      
      <FlatList
        data={termEvents}
        renderItem={renderTermEvent}
        keyExtractor={(item) => item.id?.toString() || Math.random().toString()}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            colors={[isDarkMode ? '#0984e3' : '#037f8c']}
            tintColor={isDarkMode ? '#0984e3' : '#037f8c'}
          />
        }
        ListEmptyComponent={
          <View style={styles.emptyContainer}>
            <Icon
              name="calendar-blank"
              size={48}
              color={isDarkMode ? '#666666' : '#cccccc'}
            />
            <Text style={styles.emptyText}>
              No term events scheduled at the moment.
            </Text>
          </View>
        }
        showsVerticalScrollIndicator={false}
        contentContainerStyle={termEvents.length === 0 ? { flex: 1 } : undefined}
      />
    </View>
  );
}
