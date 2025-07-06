import { View, StyleSheet, ActivityIndicator, Image, Text, useColorScheme, TouchableOpacity, ScrollView } from 'react-native';
import React, { useState, useEffect } from 'react';
import { Chat } from '@flyerhq/react-native-chat-ui';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { format, isSameDay } from 'date-fns';
import { useTheme } from '../../ThemeContext'; // <-- Import useTheme

const colors = {
  light: {
    primary: '#3b82f6',
    card: '#fff',
    background: '#f9f9f9',
    text: '#222',
    dayHeader: '#e5e7eb',
    suggestion: '#f3f4f6',
  },
  dark: {
    primary: '#2563eb',
    card: '#222',
    background: '#18181b',
    text: '#fff',
    dayHeader: '#27272a',
    suggestion: '#27272a',
  },
};

const SUGGESTIONS = [
  { icon: '📚', text: 'Creative ways to teach math' },
  { icon: '🧑‍🏫', text: 'Classroom management tips' },
  { icon: '💡', text: 'Engaging science experiments' },
  { icon: '📝', text: 'Effective feedback for students' },
  { icon: '🌍', text: 'Ideas for teaching geography' },
  { icon: '🎨', text: 'Fun art projects for kids' },
  { icon: '🕒', text: 'Time-saving grading hacks' },
  { icon: '🤝', text: 'Building rapport with students' },
  { icon: '📖', text: 'Recommended books for teachers' },
];

function groupMessagesByDate(messages) {
  const groups = [];
  messages.forEach(msg => {
    const msgDate = new Date(msg.createdAt);
    const lastGroup = groups[groups.length - 1];
    if (!lastGroup || !isSameDay(lastGroup.date, msgDate)) {
      groups.push({ date: msgDate, data: [msg] });
    } else {
      lastGroup.data.push(msg);
    }
  });
  return groups;
}

const ChatScreen = () => {
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [isSending, setIsSending] = useState(false);
  const [started, setStarted] = useState(false);
  const insets = useSafeAreaInsets();
  const scheme = useColorScheme();
  const { isDarkMode } = useTheme(); // <-- Use theme context
  const theme = colors[isDarkMode ? 'dark' : 'light']; // <-- Use context theme

  useEffect(() => {
    setMessages([
      {
        id: '1',
        text: 'Hello! How can I help you?',
        type: 'text',
        author: { id: '2', firstName: 'DeepSeek', lastName: 'Bot' },
        createdAt: Date.now(),
      },
    ]);
    setLoading(false);
  }, []);

  const uploadFile = async (uri) => {
    // Implement your file upload logic here
    // Example: await fetch('your-backend/upload', ...)
    return true;
  };

  const handleSendPress = async (message) => {
    if (isSending) return;
    setIsSending(true);

    if (message.type === 'file') {
      await uploadFile(message.uri);
      setIsSending(false);
      return;
    }

    // Add user message
    const userMessage = {
      id: Math.random().toString(),
      text: message.text,
      type: 'text',
      author: { id: '1', firstName: 'User' },
      createdAt: Date.now(),
    };
    setMessages(prev => [userMessage, ...prev]);

    try {
      const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Authorization': 'Bearer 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',
          'HTTP-Referer': 'exp://192.168.148.7:8082',
          'X-Title': 'L-Track',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'mistralai/mistral-7b-instruct',
          messages: [
            { role: 'system', content: 'You are a helpful assistant.' },
            { role: 'user', content: message.text }
          ],
          max_tokens: 1000,
        }),
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`API Error: ${response.status} - ${errorText}`);
      }

      const data = await response.json();
      const botResponse = data?.choices?.[0]?.message?.content || "Sorry, I couldn't process your request.";

      // Add bot response
      const botMessage = {
        id: Math.random().toString(),
        text: botResponse,
        type: 'text',
        author: { id: '2', firstName: 'DeepSeek', lastName: 'Bot' },
        createdAt: Date.now(),
      };
      setMessages(prev => [botMessage, ...prev]);
    } catch (error) {
      const errorMessage = {
        id: Math.random().toString(),
        text: error.message || 'Failed to get response',
        type: 'text',
        author: { id: '2', firstName: 'DeepSeek', lastName: 'Bot' },
        createdAt: Date.now(),
      };
      setMessages(prev => [errorMessage, ...prev]);
    } finally {
      setIsSending(false);
    }
  };

  const renderDayHeader = ({ date }) => (
    <View style={[styles.dayHeader, { backgroundColor: theme.dayHeader }]}>
      <Text style={[styles.dayHeaderText, { color: theme.text }]}>
        {format(date, 'MMMM d, yyyy')}
      </Text>
    </View>
  );

  if (loading) {
    return (
      <View style={[styles.container, { justifyContent: 'center', alignItems: 'center', backgroundColor: theme.background }]}>
        <ActivityIndicator size="large" color={theme.primary} />
      </View>
    );
  }

  if (!started) {
    return (
      <View style={[styles.container, { backgroundColor: theme.background, paddingBottom: insets.bottom }]}>
        <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', alignItems: 'center' }}>
          <Image
            source={{ uri: 'https://mgtkcujpiitudmzldjsy.supabase.co/storage/v1/object/public/school360//plain.png' }}
            style={styles.logo}
            resizeMode="contain"
          />
          <Text style={[styles.title, { color: theme.text }]}>How can I assist you today</Text>
          <View style={styles.suggestionsContainer}>
            {SUGGESTIONS.map((s, i) => (
              <TouchableOpacity
                key={i}
                style={[styles.suggestion, { backgroundColor: theme.suggestion }]}
                onPress={() => {
                  setStarted(true);
                  handleSendPress({ text: s.text, type: 'text' });
                }}
              >
                <Text style={styles.suggestionIcon}>{s.icon}</Text>
                <Text style={[styles.suggestionText, { color: theme.text }]}>{s.text}</Text>
              </TouchableOpacity>
            ))}
          </View>
          <TouchableOpacity
            style={styles.startButton}
            onPress={() => setStarted(true)}
          >
            <Text style={styles.startButtonText}>Start Chat</Text>
          </TouchableOpacity>
        </ScrollView>
      </View>
    );
  }

  // Group messages by date for rendering
  const groupedMessages = groupMessagesByDate(messages);

  return (
    <View style={[styles.container, { backgroundColor: theme.background, paddingBottom: insets.bottom }]}>
      <Chat
        messages={messages}
        onSendPress={handleSendPress}
        user={{ id: '1', firstName: 'User' }}
        bubbleStyle={{
          user: {
            backgroundColor: theme.primary,
            margin: 8,
            padding: 12,
            borderRadius: 16,
            borderBottomRightRadius: 4,
          },
          other: {
            backgroundColor: theme.card,
            margin: 8,
            padding: 12,
            borderRadius: 16,
            borderBottomLeftRadius: 4,
          },
        }}
        renderDayHeader={renderDayHeader}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  logo: {
    width: 100,
    height: 100,
    marginBottom: 24,
    marginTop: 40,
  },
  title: {
    fontSize: 22,
    fontWeight: '600',
    marginBottom: 20,
    textAlign: 'center',
  },
  suggestionsContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    marginBottom: 24,
    gap: 8,
  },
  suggestion: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 18,
    paddingVertical: 8,
    paddingHorizontal: 14,
    margin: 4,
    elevation: 1,
  },
  suggestionIcon: {
    fontSize: 18,
    marginRight: 6,
  },
  suggestionText: {
    fontSize: 15,
  },
  startButton: {
    backgroundColor: '#3b82f6',
    borderRadius: 20,
    paddingVertical: 10,
    paddingHorizontal: 32,
    marginTop: 10,
    alignSelf: 'center',
  },
  startButtonText: {
    color: '#fff',
    fontWeight: 'bold',
    fontSize: 16,
  },
  dayHeader: {
    alignSelf: 'center',
    paddingVertical: 4,
    paddingHorizontal: 12,
    borderRadius: 12,
    marginVertical: 8,
  },
  dayHeaderText: {
    fontSize: 13,
    fontWeight: '500',
  },
});

export default ChatScreen;