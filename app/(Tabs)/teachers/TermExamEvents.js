import React, { useState, useEffect } from 'react';
import { View, Text, FlatList, StyleSheet, RefreshControl, Alert, TouchableOpacity } from 'react-native';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import supabase from '../../supabase';

export default function TermExamEvents({ isDarkMode, selectedTerm }) {
  const [examEvents, setExamEvents] = useState([]);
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
      examCard: {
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
        borderLeftColor: '#f59e0b',
      },
      examHeader: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'flex-start',
        marginBottom: 8,
      },
      examTitle: {
        fontSize: 16,
        fontWeight: 'bold',
        color: isDarkMode ? '#ffffff' : '#333333',
        flex: 1,
        marginRight: 8,
      },
      examType: {
        backgroundColor: isDarkMode ? '#374151' : '#f3f4f6',
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderRadius: 6,
      },
      examTypeText: {
        fontSize: 12,
        fontWeight: '500',
        color: isDarkMode ? '#d1d5db' : '#6b7280',
        textTransform: 'uppercase',
      },
      examDetails: {
        marginTop: 8,
      },
      examDetailRow: {
        flexDirection: 'row',
        alignItems: 'center',
        marginBottom: 4,
      },
      examDetailIcon: {
        marginRight: 8,
        width: 16,
      },
      examDetailText: {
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
      fetchExamEvents();
    }
  }, [selectedTerm]);

  const fetchExamEvents = async () => {
    try {
      setLoading(true);
      
      const { data, error } = await supabase
        .from('term_exams')
        .select('*')
        .eq('school_calendar_id', selectedTerm.id)
        .order('exam_start_date', { ascending: true });

      if (error) {
        console.error('Error fetching exam events:', error);
        Alert.alert('Error', 'Failed to load exam events');
        return;
      }

      setExamEvents(data || []);
    } catch (error) {
      console.error('Error in fetchExamEvents:', error);
      Alert.alert('Error', 'Failed to load exam events');
    } finally {
      setLoading(false);
    }
  };

  const onRefresh = async () => {
    setRefreshing(true);
    await fetchExamEvents();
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

  const formatDateRange = (startDate, endDate) => {
    if (!startDate) return 'Date not set';
    
    const start = formatDate(startDate);
    if (!endDate || startDate === endDate) {
      return start;
    }
    
    const end = formatDate(endDate);
    return `${start} - ${end}`;
  };

  const getExamTypeColor = (type) => {
    switch (type?.toLowerCase()) {
      case 'cats':
        return '#10b981';
      case 'mid-term':
        return '#f59e0b';
      case 'end-of-term':
        return '#ef4444';
      case 'other':
        return '#6366f1';
      default:
        return '#8b5cf6';
    }
  };

  const renderExamEvent = ({ item }) => (
    <View style={[styles.examCard, { borderLeftColor: getExamTypeColor(item.exam_type) }]}>
      <View style={styles.examHeader}>
        <Text style={styles.examTitle}>{item.exam_type || 'Unnamed Exam'}</Text>
        <View style={styles.examType}>
          <Text style={styles.examTypeText}>{item.exam_type || 'Exam'}</Text>
        </View>
      </View>

      <View style={styles.examDetails}>
        <View style={styles.examDetailRow}>
          <Icon
            name="calendar"
            size={16}
            color={isDarkMode ? '#d1d5db' : '#6b7280'}
            style={styles.examDetailIcon}
          />
          <Text style={styles.examDetailText}>
            {formatDateRange(item.exam_start_date, item.exam_end_date)}
          </Text>
        </View>

        {item.exam_description && (
          <View style={styles.examDetailRow}>
            <Icon
              name="file-document-outline"
              size={16}
              color={isDarkMode ? '#d1d5db' : '#6b7280'}
              style={styles.examDetailIcon}
            />
            <Text style={styles.examDetailText}>{item.exam_description}</Text>
          </View>
        )}
      </View>

      {item.description && (
        <Text style={styles.description}>{item.description}</Text>
      )}
    </View>
  );

  if (loading) {
    return (
      <View style={styles.loadingContainer}>
        <Icon
          name="loading"
          size={32}
          color={isDarkMode ? '#0984e3' : '#037f8c'}
        />
        <Text style={styles.loadingText}>Loading exam events...</Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <Text style={styles.sectionTitle}>Exam Events</Text>
      
      <FlatList
        data={examEvents}
        renderItem={renderExamEvent}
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
              No exam events scheduled at the moment.
            </Text>
          </View>
        }
        showsVerticalScrollIndicator={false}
        contentContainerStyle={examEvents.length === 0 ? { flex: 1 } : undefined}
      />
    </View>
  );
}
