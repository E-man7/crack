import { View, StyleSheet, ActivityIndicator, Image, Text, useColorScheme, TouchableOpacity, ScrollView, Alert } from 'react-native';
import React, { useState, useEffect } from 'react';
import { Chat } from '@flyerhq/react-native-chat-ui';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { format, isSameDay } from 'date-fns';
import { useTheme } from '../../ThemeContext';
import supabase from '../../supabase';
import AsyncStorage from '@react-native-async-storage/async-storage';

const colors = {
  light: {
    primary: '#3b82f6',
    card: '#fff',
    background: '#f9f9f9',
    text: '#222',
    textSecondary: '#6b7280',
    dayHeader: '#e5e7eb',
    suggestion: '#f3f4f6',
    positive: '#10b981',
    negative: '#ef4444',
    neutral: '#6b7280',
  },
  dark: {
    primary: '#2563eb',
    card: '#222',
    background: '#18181b',
    text: '#fff',
    textSecondary: '#9ca3af',
    dayHeader: '#27272a',
    suggestion: '#27272a',
    positive: '#10b981',
    negative: '#ef4444',
    neutral: '#9ca3af',
  },
};

// Educational templates for common teaching scenarios
const EDUCATIONAL_TEMPLATES = [
  {
    title: "Lesson Planning",
    description: "Create structured lesson plans",
    prompt: "As a teacher, I need help creating a lesson plan for [subject] on [topic] for [grade level] students. Please include learning objectives, activities, and assessment methods.",
    variables: ['subject', 'topic', 'grade level']
  },
  {
    title: "Classroom Management", 
    description: "Behavior strategies and tips",
    prompt: "I'm having trouble with [specific behavior issue] in my [grade level] classroom. Can you suggest some evidence-based strategies to address this?",
    variables: ['specific behavior issue', 'grade level']
  },
  {
    title: "Parent Communication",
    description: "Professional communication advice", 
    prompt: "I need to communicate with parents about [student issue/achievement]. How should I approach this conversation professionally and constructively?",
    variables: ['student issue/achievement']
  },
  {
    title: "Assessment Design",
    description: "Create effective assessments",
    prompt: "Help me design an assessment for [subject] covering [topic] that's appropriate for [grade level] students and aligns with [learning objectives].",
    variables: ['subject', 'topic', 'grade level', 'learning objectives']
  },
  {
    title: "Differentiation",
    description: "Support diverse learners",
    prompt: "I have students with diverse learning needs in my [subject] class. How can I differentiate instruction for [specific learning differences]?",
    variables: ['subject', 'specific learning differences']
  }
];

const SUGGESTIONS = [
  { icon: '📚', text: 'Create a lesson plan for my subject', template: 'lessonPlanning' },
  { icon: '🧑‍🏫', text: 'Classroom management strategies', template: 'classroomManagement' },
  { icon: '💡', text: 'Engaging activities for students', category: 'activities' },
  { icon: '📝', text: 'Assessment design help', template: 'assessment' },
  { icon: '🤝', text: 'Parent communication advice', template: 'parentCommunication' },
  { icon: '�', text: 'Differentiation strategies', template: 'differentiation' },
  { icon: '🕒', text: 'Time management for teachers', category: 'productivity' },
  { icon: '📊', text: 'Student progress tracking', category: 'assessment' },
  { icon: '🌟', text: 'Student motivation techniques', category: 'motivation' },
];

// Quick reply options based on context
const QUICK_REPLIES = [
  "Can you give me more examples?",
  "How can I adapt this for younger students?",
  "What about students with special needs?",
  "Any resources you'd recommend?",
  "How do I implement this step by step?",
  "What if this doesn't work?"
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
  const [conversationHistory, setConversationHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [isSending, setIsSending] = useState(false);
  const [isTyping, setIsTyping] = useState(false);
  const [started, setStarted] = useState(false);
  const [showQuickReplies, setShowQuickReplies] = useState(false);
  const [showTemplateSuggestions, setShowTemplateSuggestions] = useState(true);
  const [messageReactions, setMessageReactions] = useState({});
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const scheme = useColorScheme();
  const { isDarkMode } = useTheme();
  const theme = colors[isDarkMode ? 'dark' : 'light'];

  useEffect(() => {
    loadConversationHistory();
    initializeChat();
  }, []);

  const loadConversationHistory = async () => {
    try {
      const stored = await AsyncStorage.getItem('chatHistory');
      if (stored) {
        const history = JSON.parse(stored);
        setConversationHistory(history);
        if (history.length > 0) {
          setMessages(history.slice(0, 10)); // Load last 10 messages
        }
      }
    } catch (error) {
      console.error('Error loading conversation history:', error);
    }
  };

  const saveConversationHistory = async (newMessages) => {
    try {
      const updatedHistory = [...newMessages, ...conversationHistory].slice(0, 100); // Keep last 100 messages
      setConversationHistory(updatedHistory);
      await AsyncStorage.setItem('chatHistory', JSON.stringify(updatedHistory));
    } catch (error) {
      console.error('Error saving conversation history:', error);
    }
  };

  const initializeChat = () => {
    const welcomeMessage = {
      id: '1',
      text: `Hello! I'm your AI teaching assistant. I'm here to help you with lesson planning, classroom management, student assessment, and any other educational challenges you might face. How can I assist you today?`,
      type: 'text',
      author: { id: '2', firstName: 'AI', lastName: 'Assistant' },
      createdAt: Date.now(),
    };
    setMessages([welcomeMessage]);
    setLoading(false);
  };

  const getContextualSystemPrompt = () => {
    return `You are an expert AI teaching assistant designed specifically to help educators. You provide practical, evidence-based advice for classroom situations. Always be encouraging, practical, and professional.`;
  };

  const uploadFile = async (uri) => {
    // Implement your file upload logic here
    // Example: await fetch('your-backend/upload', ...)
    return true;
  };

  const handleSendPress = async (message) => {
    if (isSending) return;
    setIsSending(true);
    setIsTyping(true);
    setShowQuickReplies(false);

    if (message.type === 'file') {
      await uploadFile(message.uri);
      setIsSending(false);
      setIsTyping(false);
      return;
    }

    // Add user message
    const userMessage = {
      id: Math.random().toString(),
      text: message.text,
      type: 'text',
      author: { id: '1', firstName: 'You' },
      createdAt: Date.now(),
    };
    setMessages(prev => [userMessage, ...prev]);

    try {
      // Build conversation context from recent messages
      const recentMessages = [userMessage, ...messages.slice(0, 5)].reverse();
      const contextMessages = recentMessages.map(msg => ({
        role: msg.author.id === '1' ? 'user' : 'assistant',
        content: msg.text
      }));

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
            { role: 'system', content: getContextualSystemPrompt() },
            ...contextMessages
          ],
          max_tokens: 1000,
          temperature: 0.7,
        }),
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`API Error: ${response.status} - ${errorText}`);
      }

      const data = await response.json();
      const botResponse = data?.choices?.[0]?.message?.content || "Sorry, I couldn't process your request.";

      // Add bot response with typing delay for realism
      setTimeout(() => {
        const botMessage = {
          id: Math.random().toString(),
          text: botResponse,
          type: 'text',
          author: { id: '2', firstName: 'AI', lastName: 'Assistant' },
          createdAt: Date.now(),
        };
        setMessages(prev => {
          const newMessages = [botMessage, ...prev];
          saveConversationHistory(newMessages);
          return newMessages;
        });
        setIsTyping(false);
        setShowQuickReplies(true);
      }, 1000 + Math.random() * 2000); // Random typing time between 1-3 seconds

    } catch (error) {
      const errorMessage = {
        id: Math.random().toString(),
        text: error.message || 'Failed to get response. Please try again.',
        type: 'text',
        author: { id: '2', firstName: 'AI', lastName: 'Assistant' },
        createdAt: Date.now(),
      };
      setMessages(prev => [errorMessage, ...prev]);
      setIsTyping(false);
    } finally {
      setIsSending(false);
    }
  };

  const handleMessageReaction = (messageId, reaction) => {
    setMessageReactions(prev => ({
      ...prev,
      [messageId]: reaction
    }));
  };

  const exportConversation = async () => {
    try {
      const conversationText = messages
        .slice()
        .reverse()
        .map(msg => `${msg.author.firstName}: ${msg.text}`)
        .join('\n\n');
      
      const timestamp = new Date().toISOString().split('T')[0];
      const filename = `teaching_chat_${timestamp}.txt`;
      
      // For now, just show an alert - in a real app, you'd use a file export library
      Alert.alert(
        'Export Conversation',
        `Conversation exported as ${filename}`,
        [{ text: 'OK' }]
      );
    } catch (error) {
      console.error('Error exporting conversation:', error);
      Alert.alert('Error', 'Failed to export conversation');
    }
  };

  const clearConversationHistory = async () => {
    Alert.alert(
      'Clear History',
      'Are you sure you want to clear all conversation history?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear',
          style: 'destructive',
          onPress: async () => {
            try {
              await AsyncStorage.removeItem('chatHistory');
              setConversationHistory([]);
              initializeChat();
            } catch (error) {
              console.error('Error clearing history:', error);
            }
          }
        }
      ]
    );
  };

  const renderTypingIndicator = () => {
    if (!isTyping) return null;
    
    return (
      <View style={[styles.typingContainer, { backgroundColor: theme.card }]}>
        <Text style={[styles.typingText, { color: theme.text }]}>AI Assistant is typing...</Text>
        <View style={styles.typingDots}>
          <View style={[styles.dot, { backgroundColor: theme.primary }]} />
          <View style={[styles.dot, { backgroundColor: theme.primary }]} />
          <View style={[styles.dot, { backgroundColor: theme.primary }]} />
        </View>
      </View>
    );
  };

  const renderQuickReplies = () => {
    if (!showQuickReplies || messages.length < 2) return null;
    
    return (
      <View style={styles.quickRepliesContainer}>
        <Text style={[styles.quickRepliesTitle, { color: theme.text }]}>Quick replies:</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          {QUICK_REPLIES.map((reply, index) => (
            <TouchableOpacity
              key={index}
              style={[styles.quickReply, { backgroundColor: theme.suggestion }]}
              onPress={() => {
                handleSendPress({ text: reply, type: 'text' });
              }}
            >
              <Text style={[styles.quickReplyText, { color: theme.text }]}>{reply}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>
    );
  };

  const renderMessageReactions = (messageId) => {
    const reaction = messageReactions[messageId];
    
    return (
      <View style={styles.reactionContainer}>
        <TouchableOpacity
          style={[styles.reactionButton, reaction === 'helpful' && { backgroundColor: theme.positive }]}
          onPress={() => handleMessageReaction(messageId, reaction === 'helpful' ? null : 'helpful')}
        >
          <Text style={styles.reactionEmoji}>👍</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.reactionButton, reaction === 'not_helpful' && { backgroundColor: theme.negative }]}
          onPress={() => handleMessageReaction(messageId, reaction === 'not_helpful' ? null : 'not_helpful')}
        >
          <Text style={styles.reactionEmoji}>👎</Text>
        </TouchableOpacity>
      </View>
    );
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
      {/* Header */}
      <View style={[styles.header, { backgroundColor: theme.card }]}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backButton}>
          <Text style={[styles.backButtonText, { color: theme.primary }]}>←</Text>
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: theme.text }]}>Teaching Assistant</Text>
        <View style={styles.headerActions}>
          <TouchableOpacity onPress={exportConversation} style={styles.headerButton}>
            <Text style={[styles.headerButtonText, { color: theme.primary }]}>Export</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={clearConversationHistory} style={styles.headerButton}>
            <Text style={[styles.headerButtonText, { color: theme.primary }]}>Clear</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Template Suggestions */}
      {showTemplateSuggestions && (
        <View style={[styles.templateSuggestionsContainer, { backgroundColor: theme.card }]}>
          <Text style={[styles.suggestionsTitle, { color: theme.text }]}>Choose a topic:</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            {EDUCATIONAL_TEMPLATES.map((template, index) => (
              <TouchableOpacity
                key={index}
                style={[styles.suggestionButton, { backgroundColor: theme.suggestion }]}
                onPress={() => {
                  handleSendPress({ text: template.prompt, type: 'text' });
                  setShowTemplateSuggestions(false);
                }}
              >
                <Text style={[styles.suggestionTitle, { color: theme.text }]}>{template.title}</Text>
                <Text style={[styles.suggestionDescription, { color: theme.textSecondary }]}>
                  {template.description}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>
      )}

      {/* Chat */}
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
        customMessageBuilder={(message, messagePosition, messageFlow) => (
          <View>
            <Text style={[styles.messageText, { color: theme.text }]}>{message.text}</Text>
            {message.author.id !== '1' && renderMessageReactions(message.id)}
          </View>
        )}
      />

      {/* Typing Indicator */}
      {renderTypingIndicator()}

      {/* Quick Replies */}
      {renderQuickReplies()}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#e5e7eb',
  },
  backButton: {
    padding: 8,
  },
  backButtonText: {
    fontSize: 24,
    fontWeight: 'bold',
  },
  headerTitle: {
    flex: 1,
    fontSize: 18,
    fontWeight: '600',
    marginLeft: 8,
  },
  headerActions: {
    flexDirection: 'row',
  },
  headerButton: {
    padding: 8,
    marginLeft: 8,
  },
  headerButtonText: {
    fontSize: 14,
    fontWeight: '500',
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
    paddingHorizontal: 16,
    gap: 8,
  },
  templateSuggestionsContainer: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#e5e7eb',
  },
  suggestionsTitle: {
    fontSize: 16,
    fontWeight: '500',
    marginBottom: 8,
  },
  suggestionButton: {
    padding: 12,
    marginRight: 8,
    borderRadius: 8,
    minWidth: 120,
  },
  suggestionTitle: {
    fontSize: 14,
    fontWeight: '500',
    marginBottom: 4,
  },
  suggestionDescription: {
    fontSize: 12,
  },
  suggestion: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 18,
    paddingVertical: 8,
    paddingHorizontal: 14,
    margin: 4,
    elevation: 1,
    flex: 1,
    maxWidth: '45%',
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
  typingContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  typingText: {
    fontSize: 14,
    marginRight: 8,
  },
  typingDots: {
    flexDirection: 'row',
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginHorizontal: 2,
  },
  quickRepliesContainer: {
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  quickRepliesTitle: {
    fontSize: 14,
    fontWeight: '500',
    marginBottom: 8,
  },
  quickReply: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    marginRight: 8,
    borderRadius: 16,
  },
  quickReplyText: {
    fontSize: 12,
  },
  reactionContainer: {
    flexDirection: 'row',
    marginTop: 4,
  },
  reactionButton: {
    padding: 4,
    marginRight: 4,
    borderRadius: 12,
  },
  reactionEmoji: {
    fontSize: 16,
  },
  messageText: {
    fontSize: 16,
    lineHeight: 22,
  },
});

export default ChatScreen;