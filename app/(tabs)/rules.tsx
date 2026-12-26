import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

export default function RulesTab() {
  return (
    <ScrollView contentContainerStyle={styles.scrollContainer}>
      <Text style={styles.header}>How to Play</Text>
      <View style={styles.card}>
        <Text style={styles.ruleItem}>
          1. Tap <Text style={styles.bold}>New Game</Text> on the host&apos;s phone—or tap{' '}
          <Text style={styles.bold}>Open Room on TV</Text> on a big screen so the first player who
          scans the QR code automatically joins as Host.
        </Text>
        <Text style={styles.ruleItem}>
          2. Everyone else scans the QR code (shown on both the Host Lobby and TV Spectator screen)
          or enters the 4-digit room code at{' '}
          <Text style={styles.bold}>bigbowl.superjeffc.com</Text> to toss{' '}
          <Text style={styles.bold}>5+ words or phrases</Text> into the bowl—or join{' '}
          <Text style={styles.bold}>Spectator Mode</Text> to watch the live timer &amp; scoreboard.
        </Text>
        <Text style={styles.ruleItem}>
          3. Once words are in, the host taps <Text style={styles.bold}>Start Game</Text>. Players
          can keep Spectator Mode open while gameplay runs on the host&apos;s phone.
        </Text>
        <Text style={styles.ruleItem}>
          4. Split into two teams and play 3 rounds with the same bowl of words:
        </Text>
        <View style={styles.roundsList}>
          <Text style={styles.roundItem}>
            • <Text style={styles.bold}>Round 1 (Taboo):</Text> Describe using phrases—no saying any
            part of the word!
          </Text>
          <Text style={styles.roundItem}>
            • <Text style={styles.bold}>Round 2 (Charades):</Text> Gestures only. No talking or
            sound effects!
          </Text>
          <Text style={styles.roundItem}>
            • <Text style={styles.bold}>Round 3 (Password):</Text> Say{' '}
            <Text style={styles.bold}>one single word</Text> as your clue!
          </Text>
        </View>
        <Text style={styles.ruleItem}>
          5. Each turn is 60 seconds. Pass the host phone to the other team when time runs out.
        </Text>
        <Text style={[styles.ruleItem, { marginBottom: 0 }]}>
          6. After all 3 rounds finish, the team with the most total points wins!
        </Text>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scrollContainer: {
    flexGrow: 1,
    padding: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#f3f4f6',
  },
  header: {
    fontSize: 24,
    fontWeight: 'bold',
    marginBottom: 10,
    textAlign: 'center',
    color: '#111827',
  },
  card: {
    backgroundColor: '#ffffff',
    borderRadius: 14,
    padding: 14,
    width: '100%',
    maxWidth: 520,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 4,
  },
  ruleItem: {
    fontSize: 13.5,
    textAlign: 'left',
    lineHeight: 19,
    color: '#374151',
    marginBottom: 8,
  },
  roundsList: {
    paddingLeft: 10,
    marginBottom: 8,
    gap: 4,
  },
  roundItem: {
    fontSize: 13,
    lineHeight: 18,
    color: '#374151',
  },
  bold: {
    fontWeight: 'bold',
    color: '#111827',
  },
});
