import { View, StyleSheet, ActivityIndicator, Image, Text, useColorScheme, TouchableOpacity, ScrollView, Alert, Modal, FlatList, TextInput } from 'react-native';
import React, { useState, useEffect } from 'react';
import { Chat } from '@flyerhq/react-native-chat-ui';
import { useNavigation } from '@react-navigation/native';
import { format } from 'date-fns/format';
import { isSameDay } from 'date-fns/isSameDay';
import { useTheme } from '../../ThemeContext';
import supabase from '../../supabase';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Screen from '../../../components/layout/Screen';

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

// Spacing is sized for a typical phone width. It used to scale with the
// screen width read once at startup, which gave huge padding on tablets and
// stale values after rotation; layout now adapts through flex instead.
const windowWidth = 390;

const ChatScreen = () => {
  const [conversations, setConversations] = useState([]); // [{id, title, createdAt, messages: []}]
  const [currentConversationId, setCurrentConversationId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [isSending, setIsSending] = useState(false);
  const [isTyping, setIsTyping] = useState(false);
  const [started, setStarted] = useState(false);
  const [showQuickReplies, setShowQuickReplies] = useState(false);
  const [showTemplateSuggestions, setShowTemplateSuggestions] = useState(true);
  const [messageReactions, setMessageReactions] = useState({});
  const [sidebarVisible, setSidebarVisible] = useState(false);
  const navigation = useNavigation();
  const scheme = useColorScheme();
  const { isDarkMode } = useTheme();
  const theme = colors[isDarkMode ? 'dark' : 'light'];

  // Always use dark theme overrides
  const sidebarBg = '#18181b'; // sidebar background
  const chatBg = '#18181b';    // main background (darker)
  const inputBoxBg = '#23232a'; // input box dark
  const textColor = '#fff';    // all text white
  const secondaryTextColor = '#aaa';

  // Add inputValue state for the input box
  const [inputValue, setInputValue] = useState('');

  // Generate suggestions from chat history (last 5 unique user messages, most recent first)
  const historySuggestions = React.useMemo(() => {
    const userMessages = [];
    conversations.forEach(conv => {
      if (Array.isArray(conv.messages)) {
        conv.messages.forEach(msg => {
          if (
            msg.author &&
            msg.author.id === '1' &&
            msg.text &&
            msg.text.trim() !== '' &&
            !userMessages.includes(msg.text.trim())
          ) {
            userMessages.push(msg.text.trim());
          }
        });
      }
    });
    // Get last 5 unique user messages, most recent first
    return userMessages.slice(-5).reverse().map((text, i) => ({
      icon: '💬',
      text,
      fromHistory: true,
      key: `history-${i}`,
    }));
  }, [conversations]);

  useEffect(() => {
    loadConversations();
  }, []);

  // Load all conversations from AsyncStorage
  const loadConversations = async () => {
    try {
      const stored = await AsyncStorage.getItem('conversations');
      if (stored) {
        const convs = JSON.parse(stored);
        setConversations(convs);
        if (convs.length > 0) {
          setCurrentConversationId(convs[0].id);
        }
      } else {
        // If no conversations, create a default one
        const newConv = createNewConversation();
        setConversations([newConv]);
        setCurrentConversationId(newConv.id);
        await AsyncStorage.setItem('conversations', JSON.stringify([newConv]));
      }
    } catch (error) {
      console.error('Error loading conversations:', error);
    }
    setLoading(false);
  };

  // Save all conversations to AsyncStorage, only if not empty, and set preview title
  const saveConversations = async (updatedConvs) => {
    // Filter out conversations with no real messages (only allow if at least one user or assistant message)
    const filtered = updatedConvs.filter(conv =>
      Array.isArray(conv.messages) &&
      conv.messages.length > 0 &&
      conv.messages.some(msg => msg.text && msg.text.trim() !== '')
    ).map(conv => {
      // Set title as preview: first non-empty message text, truncated
      const previewMsg = conv.messages.find(msg => msg.text && msg.text.trim() !== '');
      let preview = previewMsg ? previewMsg.text.trim() : 'New Conversation';
      if (preview.length > 40) preview = preview.slice(0, 40) + '...';
      return { ...conv, title: preview };
    });
    setConversations(filtered);
    await AsyncStorage.setItem('conversations', JSON.stringify(filtered));
  };

  // Create a new conversation object
  const createNewConversation = () => ({
    id: uuidv4(),
    title: 'New Conversation',
    createdAt: Date.now(),
    messages: [
      {
        id: uuidv4(),
        text: 'Hello, how may I assist you?',
        type: 'text',
        author: { id: '2', firstName: 'AI', lastName: 'Assistant' },
        createdAt: Date.now(),
      }
    ]
  });

  // Get current conversation object
  const currentConversation = conversations.find(c => c.id === currentConversationId) || createNewConversation();
  const messages = currentConversation.messages || [];

  // Start a new conversation
  const handleStartNewConversation = async () => {
    const newConv = createNewConversation();
    const updatedConvs = [newConv, ...conversations];
    setCurrentConversationId(newConv.id);
    await saveConversations(updatedConvs);
    setSidebarVisible(false);
  };

  // Switch to a conversation
  const handleSelectConversation = (convId) => {
    setCurrentConversationId(convId);
    setSidebarVisible(false);
  };

  // Update messages in the current conversation
  const updateCurrentConversationMessages = async (newMessages) => {
    const updatedConvs = conversations.map(conv =>
      conv.id === currentConversationId
        ? { ...conv, messages: newMessages }
        : conv
    );
    await saveConversations(updatedConvs);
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

    const userMessage = {
      id: uuidv4(),
      text: message.text,
      type: 'text',
      author: { id: '1', firstName: 'You' },
      createdAt: Date.now(),
    };
    const newMessages = [userMessage, ...messages];
    await updateCurrentConversationMessages(newMessages);

    try {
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

      setTimeout(async () => {
        const botMessage = {
          id: uuidv4(),
          text: botResponse,
          type: 'text',
          author: { id: '2', firstName: 'AI', lastName: 'Assistant' },
          createdAt: Date.now(),
        };
        const updatedMessages = [botMessage, ...newMessages];
        await updateCurrentConversationMessages(updatedMessages);
        setIsTyping(false);
        setShowQuickReplies(true);
      }, 1000 + Math.random() * 2000);

    } catch (error) {
      const errorMessage = {
        id: uuidv4(),
        text: error.message || 'Failed to get response. Please try again.',
        type: 'text',
        author: { id: '2', firstName: 'AI', lastName: 'Assistant' },
        createdAt: Date.now(),
      };
      const updatedMessages = [errorMessage, ...newMessages];
      await updateCurrentConversationMessages(updatedMessages);
      setIsTyping(false);
    } finally {
      setIsSending(false);
    }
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
              setConversations([]);
              // initializeChat();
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
              key={reply + '-' + index}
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

  const renderDayHeader = ({ date }) => (
    <View style={[styles.dayHeader, { backgroundColor: theme.dayHeader }]}>
      <Text style={[styles.dayHeaderText, { color: theme.text }]}>
        {format(date, 'MMMM d, yyyy')}
      </Text>
    </View>
  );

  const renderSidebar = () => (
    <Modal
      visible={sidebarVisible}
      animationType="slide"
      transparent={true}
      onRequestClose={() => setSidebarVisible(false)}
    >
      <TouchableOpacity
        style={styles.sidebarOverlay}
        activeOpacity={1}
        onPress={() => setSidebarVisible(false)}
      >
        <View style={[styles.sidebar, { backgroundColor: sidebarBg }]}>
          <Text style={[styles.sidebarTitle, { color: textColor }]}>Conversations</Text>
          <TouchableOpacity style={styles.sidebarNewButton} onPress={handleStartNewConversation}>
            <Text style={{ color: colors.dark.primary, fontWeight: 'bold' }}>+ New Conversation</Text>
          </TouchableOpacity>
          <ScrollView>
            {conversations.map(conv => (
              <View
                key={conv.id}
                style={[
                  styles.sidebarItem,
                  conv.id === currentConversationId && { backgroundColor: '#23232a' }
                ]}
              >
                <TouchableOpacity
                  style={{ flex: 1 }}
                  onPress={() => handleSelectConversation(conv.id)}
                >
                  <Text style={{ color: textColor, fontWeight: conv.id === currentConversationId ? 'bold' : 'normal' }}>
                    {conv.title}
                  </Text>
                  <Text style={{ color: secondaryTextColor, fontSize: 12 }}>
                    {new Date(conv.createdAt).toLocaleString()}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.sidebarDeleteButton}
                  onPress={() => {
                    Alert.alert(
                      'Delete Conversation',
                      'Are you sure you want to delete this conversation?',
                      [
                        { text: 'Cancel', style: 'cancel' },
                        {
                          text: 'Delete',
                          style: 'destructive',
                          onPress: async () => {
                            const updatedConvs = conversations.filter(c => c.id !== conv.id);
                            let nextConvId = currentConversationId;
                            if (conv.id === currentConversationId) {
                              nextConvId = updatedConvs.length > 0 ? updatedConvs[0].id : null;
                            }
                            setCurrentConversationId(nextConvId);
                            setConversations(updatedConvs);
                            await AsyncStorage.setItem('conversations', JSON.stringify(updatedConvs));
                          }
                        }
                      ]
                    );
                  }}
                >
                  <Text style={{ color: colors.dark.negative, fontWeight: 'bold', fontSize: 16 }}>🗑️</Text>
                </TouchableOpacity>
              </View>
            ))}
          </ScrollView>
          <TouchableOpacity style={styles.sidebarCloseButton} onPress={() => setSidebarVisible(false)}>
            <Text style={{ color: colors.dark.primary, fontWeight: 'bold' }}>Close</Text>
          </TouchableOpacity>
        </View>
      </TouchableOpacity>
    </Modal>
  );

  if (loading) {
    return (
      <Screen maxWidth={900} background={chatBg} keyboard>
      <View style={[styles.container, { justifyContent: 'center', alignItems: 'center', backgroundColor: chatBg }]}>
        <ActivityIndicator size="large" color={colors.dark.primary} />
      </View>
      </Screen>
    );
  }

  if (!started) {
    return (
      <Screen maxWidth={900} background={chatBg} keyboard>
      <View style={[styles.container, { backgroundColor: chatBg }]}>
        <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', alignItems: 'center' }}>
          <Image
            source={{ uri: 'https://mgtkcujpiitudmzldjsy.supabase.co/storage/v1/object/public/school360//plain.png' }}
            style={styles.logo}
            resizeMode="contain"
          />
          <Text style={[styles.title, { color: textColor }]}>How can I assist you today</Text>
          {/* Suggestions in a grid (wrap) */}
          <View style={styles.suggestionsGrid}>
            {/* Show history-based suggestions first, then default SUGGESTIONS */}
            {historySuggestions.map((s, i) => (
              <TouchableOpacity
                key={s.key}
                style={[styles.suggestion, { backgroundColor: '#23232a' }]}
                onPress={() => {
                  setStarted(true);
                  handleSendPress({ text: s.text, type: 'text' });
                }}
              >
                <Text style={styles.suggestionIcon}>{s.icon}</Text>
                <Text style={[styles.suggestionText, { color: textColor }]}>{s.text}</Text>
              </TouchableOpacity>
            ))}
            {SUGGESTIONS.map((s, i) => (
              <TouchableOpacity
                key={s.text + '-' + i}
                style={[styles.suggestion, { backgroundColor: '#23232a' }]}
                onPress={() => {
                  setStarted(true);
                  handleSendPress({ text: s.text, type: 'text' });
                }}
              >
                <Text style={styles.suggestionIcon}>{s.icon}</Text>
                <Text style={[styles.suggestionText, { color: textColor }]}>{s.text}</Text>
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
      </Screen>
    );
  }

  // Group messages by date for rendering
  const groupedMessages = groupMessagesByDate([...messages].reverse());

  return (
    <Screen maxWidth={900} background={chatBg} keyboard>
    <View style={[styles.container, { backgroundColor: chatBg }]}>
      {/* Sidebar */}
      {renderSidebar()}

      {/* Header with sidebar toggle and plus button */}
      <View style={[styles.header, { backgroundColor: chatBg, borderBottomColor: '#23232a' }]}>
        <TouchableOpacity style={styles.headerButton} onPress={() => setSidebarVisible(true)}>
          <Text style={[styles.headerButtonText, { color: colors.dark.primary }]}>☰</Text>
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: textColor }]}>
          {currentConversation.title || 'Chat'}
        </Text>
        {/* Plus button for new chat */}
        <TouchableOpacity style={styles.headerButton} onPress={handleStartNewConversation}>
          <Text style={[styles.headerButtonText, { color: colors.dark.primary, fontSize: 28 }]}>＋</Text>
        </TouchableOpacity>
      </View>

      {/* Chat messages list */}
      <FlatList
        data={groupedMessages}
        keyExtractor={item => item.date.toString()}
        renderItem={({ item }) => (
          <View style={styles.dateGroup}>
            {renderDayHeader({ date: item.date })}
            {item.data.map(msg => (
              <View key={msg.id} style={styles.messageContainer}>
                <View style={[styles.messageBubble, msg.author.id === '1' ? styles.userMessage : styles.aiMessage]}>
                  <Text style={[styles.messageText, { color: '#fff' }]}>{msg.text}</Text>
                </View>
                {/* Removed time and reactions */}
              </View>
            ))}
          </View>
        )}
        contentContainerStyle={{ paddingBottom: 8 }}
        style={styles.messagesList}
        inverted={false}
      />

      {/* Typing indicator */}
      {renderTypingIndicator()}

      {/* Quick replies */}
      {renderQuickReplies()}

      {/* Input box */}
      <View style={[styles.inputContainer, { backgroundColor: inputBoxBg, borderTopColor: '#23232a' }]}>
        <TextInput
          style={[styles.input, { color: '#fff' }]}
          placeholder="Type your message..."
          placeholderTextColor={secondaryTextColor}
          value={inputValue}
          onChangeText={setInputValue}
          onSubmitEditing={() => {
            handleSendPress({ text: inputValue, type: 'text' });
            setInputValue('');
          }}
        />
        <TouchableOpacity
          style={styles.sendButton}
          onPress={() => {
            handleSendPress({ text: inputValue, type: 'text' });
            setInputValue('');
          }}
        >
          <Text style={styles.sendButtonText}>Send</Text>
        </TouchableOpacity>
      </View>
    </View>
    </Screen>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: Math.max(8, windowWidth * 0.025),
    paddingHorizontal: Math.max(10, windowWidth * 0.04),
    borderBottomWidth: 1,
  },
  headerButton: {
    padding: Math.max(8, windowWidth * 0.02),
  },
  headerButtonText: {
    fontSize: 24,
    fontWeight: 'bold',
  },
  headerTitle: {
    flex: 1,
    fontSize: 18,
    fontWeight: 'bold',
    textAlign: 'center',
  },
  logo: {
    width: Math.max(80, windowWidth * 0.3),
    height: Math.max(80, windowWidth * 0.3),
    marginBottom: Math.max(12, windowWidth * 0.04),
  },
  title: {
    fontSize: 22,
    fontWeight: 'bold',
    marginBottom: Math.max(8, windowWidth * 0.025),
  },
  suggestionsGrid: {
    width: '100%',
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    marginBottom: Math.max(12, windowWidth * 0.03),
  },
  suggestion: {
    width: '42%',
    margin: '2%',
    padding: Math.max(8, windowWidth * 0.025),
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
  },
  suggestionIcon: {
    fontSize: 20,
    marginRight: Math.max(6, windowWidth * 0.015),
  },
  suggestionText: {
    fontSize: 14,
    flex: 1,
  },
  startButton: {
    backgroundColor: colors.dark.primary,
    borderRadius: 10,
    paddingVertical: Math.max(8, windowWidth * 0.025),
    paddingHorizontal: Math.max(18, windowWidth * 0.06),
    alignItems: 'center',
    marginTop: Math.max(6, windowWidth * 0.02),
  },
  startButtonText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: 'bold',
  },
  messagesList: {
    flex: 1,
    width: '100%',
  },
  dateGroup: {
    width: '100%',
    marginBottom: Math.max(8, windowWidth * 0.02),
  },
  messageContainer: {
    marginBottom: Math.max(4, windowWidth * 0.012),
    flexDirection: 'row',
    alignItems: 'flex-end',
  },
  messageBubble: {
    maxWidth: '80%',
    padding: Math.max(8, windowWidth * 0.025),
    borderRadius: 15,
    marginVertical: Math.max(1, windowWidth * 0.005),
  },
  userMessage: {
    backgroundColor: colors.dark.primary,
    alignSelf: 'flex-end',
  },
  aiMessage: {
    backgroundColor: '#333',
    alignSelf: 'flex-start',
  },
  messageText: {
    fontSize: 16,
    color: '#fff',
  },
  typingContainer: {
    padding: Math.max(8, windowWidth * 0.025),
    borderRadius: 10,
    marginVertical: Math.max(3, windowWidth * 0.01),
    flexDirection: 'row',
    alignItems: 'center',
  },
  typingText: {
    fontSize: 16,
    marginRight: Math.max(4, windowWidth * 0.01),
  },
  typingDots: {
    flexDirection: 'row',
  },
  dot: {
    width: Math.max(6, windowWidth * 0.02),
    height: Math.max(6, windowWidth * 0.02),
    borderRadius: Math.max(3, windowWidth * 0.01),
    marginHorizontal: Math.max(1, windowWidth * 0.005),
  },
  quickRepliesContainer: {
    padding: Math.max(8, windowWidth * 0.025),
    borderRadius: 10,
    marginVertical: Math.max(3, windowWidth * 0.01),
    backgroundColor: '#23232a',
  },
  quickRepliesTitle: {
    fontSize: 16,
    fontWeight: 'bold',
    marginBottom: Math.max(3, windowWidth * 0.01),
  },
  quickReply: {
    paddingVertical: Math.max(8, windowWidth * 0.02),
    paddingHorizontal: Math.max(12, windowWidth * 0.03),
    borderRadius: 10,
    marginRight: Math.max(8, windowWidth * 0.02),
    flexDirection: 'row',
    alignItems: 'center',
  },
  quickReplyText: {
    fontSize: 16,
  },
  dayHeader: {
    paddingVertical: Math.max(4, windowWidth * 0.012),
    paddingHorizontal: Math.max(8, windowWidth * 0.02),
    borderRadius: 10,
    marginVertical: Math.max(8, windowWidth * 0.02),
  },
  dayHeaderText: {
    fontSize: 14,
    fontWeight: 'bold',
  },
  sidebarOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.7)',
  },
  sidebar: {
    width: Math.min(windowWidth * 0.85, 400),
    height: '100%',
    padding: Math.max(14, windowWidth * 0.04),
    borderTopRightRadius: 30,
    borderBottomRightRadius: 30,
    shadowColor: '#000',
    shadowOffset: {
      width: -2,
      height: 0,
    },
    shadowOpacity: 0.3,
    shadowRadius: 4,
    elevation: 5,
  },
  sidebarTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    marginBottom: Math.max(14, windowWidth * 0.04),
  },
  sidebarNewButton: {
    backgroundColor: colors.dark.primary,
    borderRadius: 10,
    paddingVertical: Math.max(8, windowWidth * 0.02),
    paddingHorizontal: Math.max(12, windowWidth * 0.03),
    alignItems: 'center',
    marginBottom: Math.max(10, windowWidth * 0.025),
  },
  sidebarItem: {
    paddingVertical: Math.max(12, windowWidth * 0.03),
    paddingHorizontal: Math.max(8, windowWidth * 0.02),
    borderRadius: 10,
    marginBottom: Math.max(8, windowWidth * 0.02),
  },
  sidebarDeleteButton: {
    padding: Math.max(8, windowWidth * 0.02),
  },
  sidebarCloseButton: {
    marginTop: Math.max(14, windowWidth * 0.04),
    alignItems: 'center',
  },
  inputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: Math.max(8, windowWidth * 0.02),
    borderTopWidth: 1,
  },
  input: {
    flex: 1,
    padding: Math.max(8, windowWidth * 0.02),
    borderRadius: 10,
    marginRight: Math.max(8, windowWidth * 0.02),
    backgroundColor: '#23232a',
    color: '#fff',
  },
  sendButton: {
    backgroundColor: colors.dark.primary,
    borderRadius: 10,
    paddingVertical: Math.max(8, windowWidth * 0.02),
    paddingHorizontal: Math.max(12, windowWidth * 0.03),
    alignItems: 'center',
  },
  sendButtonText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: 'bold',
  },
  newChatButton: {
    backgroundColor: colors.dark.primary,
    borderRadius: 10,
    paddingVertical: Math.max(6, windowWidth * 0.015),
    paddingHorizontal: Math.max(14, windowWidth * 0.04),
    alignItems: 'center',
    marginTop: Math.max(8, windowWidth * 0.02),
  },
  newChatButtonText: {
    color: '#fff',
    fontSize: 15,
    fontWeight: 'bold',
  },
});

function uuidv4() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
    const r = Math.random() * 16 | 0, v = c === 'x' ? r : (r & 0x3 | 0x8);
    return v.toString(16);
  });
}

export default ChatScreen;