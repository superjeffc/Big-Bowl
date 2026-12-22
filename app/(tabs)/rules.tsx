import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

export default function RulesTab() {
  return (
    <ScrollView contentContainerStyle={styles.scrollContainer}>
      <Text style={styles.header}>How to Play</Text>
      <View style={styles.card}>
        <Text style={styles.rulesText}>
          1. One host taps <Text style={styles.bold}>New Game</Text> to open a 4-digit Room Lobby
          with a QR code.{'\n\n'}
          2. Everyone scans the QR code (or enters the 4-digit room code at{' '}
          <Text style={styles.bold}>bigbowl.superjeffc.com</Text>) to toss at least{' '}
          <Text style={styles.bold}>5 words or phrases</Text> into the bowl—or join in{' '}
          <Text style={styles.bold}>Spectator Mode</Text> to watch the live timer, scores, and
          remaining word count without seeing any words.{'\n\n'}
          3. Once everyone&apos;s words are in, the host taps{' '}
          <Text style={styles.bold}>Start Game</Text>. Players can keep Spectator Mode open as a
          live scoreboard while gameplay runs on the host&apos;s phone.{'\n\n'}
          4. Divide into two teams and play 3 rounds using the same bowl of words on the host&apos;s
          phone:{'\n\n'}
          {'   '}• <Text style={styles.bold}>Round 1 (Taboo):</Text> Describe the word using
          phrases or sentences—no saying any part of the word itself!{'\n\n'}
          {'   '}• <Text style={styles.bold}>Round 2 (Charades):</Text> Act it out with gestures
          only. No talking or sound effects!{'\n\n'}
          {'   '}• <Text style={styles.bold}>Round 3 (Password):</Text> Say{' '}
          <Text style={styles.bold}>one single word</Text> as your clue!{'\n\n'}
          5. Each turn lasts 60 seconds. Pass the host&apos;s phone to the other team when time runs
          out.{'\n\n'}
          6. After all 3 rounds finish, the team with the most total points wins!
        </Text>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scrollContainer: {
    flexGrow: 1,
    padding: 24,
    alignItems: 'center',
    backgroundColor: '#f3f4f6',
  },
  header: {
    fontSize: 32,
    fontWeight: 'bold',
    marginBottom: 20,
    textAlign: 'center',
    color: '#111827',
  },
  card: {
    backgroundColor: '#ffffff',
    borderRadius: 16,
    padding: 22,
    width: '100%',
    maxWidth: 520,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 4,
  },
  rulesText: {
    fontSize: 16,
    textAlign: 'left',
    lineHeight: 24,
    color: '#374151',
  },
  bold: {
    fontWeight: 'bold',
    color: '#111827',
  },
});
