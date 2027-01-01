import React, { useCallback, useState } from 'react';
import {
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context/ThemeContext';
import {
  getCaptainAlerts,
  getDispatchMessages,
  getDriver,
  saveCaptainAlerts,
  saveDispatchMessages,
  type CaptainAlert,
  type DispatchMessage,
} from '@/services/localStore';

const QUICK_REPLIES = [
  'En route to hospital',
  'Corridor blocked ahead',
  'Patient onboard · Priority',
  'Requesting Superadmin assist',
];

export default function DispatchScreen() {
  const router = useRouter();
  const { colors, isDark } = useTheme();
  const styles = React.useMemo(() => createStyles(colors), [colors]);
  const [tab, setTab] = useState<'chat' | 'alerts' | 'help'>('chat');
  const [messages, setMessages] = useState<DispatchMessage[]>([]);
  const [alerts, setAlerts] = useState<CaptainAlert[]>([]);
  const [captainName, setCaptainName] = useState('Captain');
  const [draft, setDraft] = useState('');

  const loadAll = useCallback(() => {
    getDispatchMessages().then(setMessages);
    getCaptainAlerts().then(setAlerts);
    getDriver().then((d) => {
      if (d?.fullName) setCaptainName(d.fullName);
    });
  }, []);

  useFocusEffect(loadAll);

  const sendMessage = async (textOverride?: string) => {
    const text = (textOverride ?? draft).trim();
    if (!text) return;
    const msg: DispatchMessage = {
      id: `msg-${Date.now()}`,
      sender: 'captain',
      senderName: captainName,
      text,
      createdAt: new Date().toISOString(),
    };
    const next = [...messages, msg];
    setMessages(next);
    await saveDispatchMessages(next);
    if (!textOverride) setDraft('');
  };

  const markAlertRead = async (id: string) => {
    const next = alerts.map((a) => (a.id === id ? { ...a, read: true } : a));
    setAlerts(next);
    await saveCaptainAlerts(next);
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.header}>
        <Text style={styles.title}>Dispatch &amp; Support</Text>
        <View style={styles.tabs}>
          {(['chat', 'alerts', 'help'] as const).map((t) => (
            <Pressable
              key={t}
              style={[styles.tab, tab === t && styles.tabActive]}
              onPress={() => setTab(t)}
            >
              <Text style={[styles.tabText, tab === t && styles.tabTextActive]}>
                {t === 'chat'
                  ? 'Captain Chat'
                  : t === 'alerts'
                    ? 'Alerts'
                    : 'Help Center'}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>

      {tab === 'chat' && (
        <KeyboardAvoidingView
          style={{ flex: 1 }}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <FlatList
            data={messages}
            keyExtractor={(m) => m.id}
            contentContainerStyle={styles.chatList}
            renderItem={({ item }) => {
              const isCaptain = item.sender === 'captain';
              return (
                <View
                  style={[
                    styles.bubble,
                    isCaptain ? styles.bubbleCaptain : styles.bubbleAdmin,
                  ]}
                >
                  <Text
                    style={[
                      styles.bubbleSender,
                      isCaptain && {
                        color: isDark ? 'rgba(10,11,13,0.72)' : 'rgba(255,255,255,0.75)',
                      },
                    ]}
                  >
                    {item.senderName}
                  </Text>
                  <Text
                    style={[
                      styles.bubbleText,
                      isCaptain && { color: colors.primaryFg },
                    ]}
                  >
                    {item.text}
                  </Text>
                  <Text
                    style={[
                      styles.bubbleTime,
                      isCaptain && {
                        color: isDark ? 'rgba(10,11,13,0.62)' : 'rgba(255,255,255,0.65)',
                      },
                    ]}
                  >
                    {new Date(item.createdAt).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </Text>
                </View>
              );
            }}
          />

          <View style={styles.quickRowWrap}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 6, paddingHorizontal: 14 }}
            >
              {QUICK_REPLIES.map((qr) => (
                <Pressable
                  key={qr}
                  style={styles.quickChip}
                  onPress={() => sendMessage(qr)}
                >
                  <Text style={styles.quickChipText}>{qr}</Text>
                </Pressable>
              ))}
            </ScrollView>
          </View>

          <View style={styles.composer}>
            <TextInput
              style={styles.chatInput}
              placeholder="Message Superadmin..."
              placeholderTextColor={colors.inkMuted}
              value={draft}
              onChangeText={setDraft}
            />
            <Pressable style={styles.sendBtn} onPress={() => sendMessage()}>
              <Ionicons name="send" size={16} color={colors.primaryFg} />
            </Pressable>
          </View>
        </KeyboardAvoidingView>
      )}

      {tab === 'alerts' && (
        <FlatList
          data={alerts}
          keyExtractor={(a) => a.id}
          contentContainerStyle={styles.list}
          renderItem={({ item }) => (
            <Pressable
              style={[styles.card, !item.read && styles.cardUnread]}
              onPress={() => markAlertRead(item.id)}
            >
              <View style={styles.alertRow}>
                <Ionicons
                  name={
                    item.level === 'danger'
                      ? 'alert-circle'
                      : item.level === 'warning'
                        ? 'warning'
                        : 'notifications'
                  }
                  size={18}
                  color={
                    item.level === 'danger'
                      ? colors.danger
                      : item.level === 'warning'
                        ? colors.warning
                        : colors.ink
                  }
                />
                <Text style={styles.cardTitle}>{item.title}</Text>
              </View>
              <Text style={styles.cardSub}>{item.detail}</Text>
            </Pressable>
          )}
        />
      )}

      {tab === 'help' && (
        <ScrollView contentContainerStyle={styles.list}>
          <View style={styles.card}>
            <View style={styles.alertRow}>
              <Ionicons name="navigate-circle" size={20} color={colors.ink} />
              <Text style={styles.cardTitle}>Emergency GPS &amp; Valhalla Routing</Text>
            </View>
            <Text style={styles.cardSub}>
              MediRoute Captain automatically requests live GPS on launch, keeps your screen awake, and computes obstacle-free hospital routes via MediRoute Server or Valhalla.
            </Text>
            <Pressable
              style={styles.helpBtn}
              onPress={() => router.push('/(tabs)')}
            >
              <Text style={styles.helpBtnText}>Open Map &amp; Nav</Text>
            </Pressable>
          </View>

          <View style={styles.card}>
            <View style={styles.alertRow}>
              <Ionicons name="construct" size={20} color={colors.ink} />
              <Text style={styles.cardTitle}>Fuel &amp; Service Logging</Text>
            </View>
            <Text style={styles.cardSub}>
              Log fuel refills (Liters, ₹ Cost, Odometer) and vehicle maintenance (Routine Service, Oil &amp; Filter, Tires &amp; Brakes, Oxygen &amp; Medical Gear) in Trips &amp; Logs.
            </Text>
            <Pressable
              style={styles.helpBtn}
              onPress={() => router.push('/(tabs)/logs')}
            >
              <Text style={styles.helpBtnText}>Open Trips &amp; Logs</Text>
            </Pressable>
          </View>

          <View style={styles.card}>
            <View style={styles.alertRow}>
              <Ionicons name="headset" size={20} color={colors.ink} />
              <Text style={styles.cardTitle}>Contact Superadmin</Text>
            </View>
            <Text style={styles.cardSub}>
              Need priority corridor clearance or fleet support? Message Superadmin directly in Captain Chat or sync your device in Profile.
            </Text>
            <Pressable
              style={styles.helpBtn}
              onPress={() => setTab('chat')}
            >
              <Text style={styles.helpBtnText}>Message Superadmin</Text>
            </Pressable>
          </View>
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const createStyles = (colors: ReturnType<typeof useTheme>['colors']) =>
  StyleSheet.create({
    safe: { flex: 1, backgroundColor: colors.bgApp },
    header: {
      padding: 16,
      backgroundColor: colors.surface,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
      gap: 10,
    },
    title: { fontSize: 22, fontWeight: '700', color: colors.ink },
    tabs: {
      flexDirection: 'row',
      backgroundColor: colors.bgApp,
      borderRadius: 12,
      padding: 4,
      borderWidth: 1,
      borderColor: colors.border,
    },
    tab: { flex: 1, paddingVertical: 8, alignItems: 'center', borderRadius: 9 },
    tabActive: { backgroundColor: colors.primary },
    tabText: { fontWeight: '600', color: colors.inkMuted, fontSize: 13 },
    tabTextActive: { color: colors.primaryFg },
    chatList: { padding: 14, gap: 10 },
    bubble: {
      maxWidth: '82%',
      borderRadius: 16,
      padding: 12,
      gap: 3,
    },
    bubbleCaptain: {
      alignSelf: 'flex-end',
      backgroundColor: colors.primary,
    },
    bubbleAdmin: {
      alignSelf: 'flex-start',
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
    },
    bubbleSender: { fontSize: 11, fontWeight: '700', color: colors.inkMuted },
    bubbleText: { fontSize: 14, color: colors.ink, lineHeight: 19 },
    bubbleTime: { fontSize: 10, color: colors.inkMuted, alignSelf: 'flex-end' },
    quickRowWrap: { paddingVertical: 6 },
    quickChip: {
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 999,
      paddingHorizontal: 12,
      paddingVertical: 6,
    },
    quickChipText: { fontSize: 12, fontWeight: '600', color: colors.ink },
    composer: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      padding: 12,
      backgroundColor: colors.surface,
      borderTopWidth: 1,
      borderTopColor: colors.border,
    },
    chatInput: {
      flex: 1,
      backgroundColor: colors.bgApp,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 999,
      paddingHorizontal: 14,
      paddingVertical: 9,
      fontSize: 14,
      color: colors.ink,
    },
    sendBtn: {
      width: 40,
      height: 40,
      borderRadius: 20,
      backgroundColor: colors.primary,
      alignItems: 'center',
      justifyContent: 'center',
    },
    list: { padding: 16, gap: 12 },
    card: {
      backgroundColor: colors.surface,
      borderRadius: 16,
      padding: 16,
      borderWidth: 1,
      borderColor: colors.border,
      gap: 8,
    },
    cardUnread: {
      borderColor: colors.ink,
    },
    alertRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    cardTitle: { fontSize: 15, fontWeight: '700', color: colors.ink },
    cardSub: { fontSize: 13, color: colors.inkMuted, lineHeight: 19 },
    helpBtn: {
      alignSelf: 'flex-start',
      backgroundColor: colors.primary,
      borderRadius: 999,
      paddingHorizontal: 14,
      paddingVertical: 8,
      marginTop: 2,
    },
    helpBtnText: { color: colors.primaryFg, fontWeight: '700', fontSize: 12 },
  });
