import React from 'react';
import {
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';

export default function AboutScreen() {
  const openPayPalLink = () => {
    Linking.openURL('https://paypal.me/superjeffc');
  };
  const openVenmoLink = () => {
    Linking.openURL('https://venmo.com/superjeffc');
  };

  const openPortfolio = () => {
    Linking.openURL('https://superjeffc.com');
  };

  return (
    <ScrollView contentContainerStyle={styles.container}>
      {/* Header Section */}
      <View style={styles.headerSection}>
        <Text style={styles.title}>Big Bowl</Text>
        <Text style={styles.version}>Version 1.2.0</Text>
      </View>

      {/* Developer Info */}
      <View style={styles.card}>
        <Text style={styles.label}>Created by</Text>
        <Text style={styles.developerName}>Jeff Chan</Text>
        <TouchableOpacity style={styles.profileButton} onPress={openPortfolio}>
          <Text style={styles.donateText}>Visit my Website</Text>
        </TouchableOpacity>
      </View>

      {/* Privacy Policy Info */}
      <View style={styles.card}>
        <Text style={styles.label}>Privacy Policy</Text>
        <Text style={styles.description}>
          No personal data is collected! Room words are anonymous and automatically deleted after 1
          hour.
        </Text>
      </View>

      {/* Donation Section */}
      {Platform.OS === 'web' && (
        <View style={styles.card}>
          <Text style={styles.label}>Support the App</Text>
          <Text style={styles.description}>
            Enjoying Big Bowl? Buy me a coffee to keep the updates coming!
          </Text>

          <View style={styles.donateRow}>
            <TouchableOpacity style={styles.donateButton} onPress={openPayPalLink}>
              <Text style={styles.donateText}>PayPal</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.donateButton} onPress={openVenmoLink}>
              <Text style={styles.donateText}>Venmo</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    backgroundColor: '#f3f4f6',
    padding: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerSection: {
    alignItems: 'center',
    marginBottom: 12,
  },
  title: {
    fontSize: 26,
    fontWeight: 'bold',
    color: '#333',
  },
  version: {
    fontSize: 13,
    color: '#888',
    marginTop: 2,
  },
  card: {
    backgroundColor: 'white',
    width: '100%',
    maxWidth: 520,
    padding: 12,
    borderRadius: 14,
    marginBottom: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 4,
    alignItems: 'center',
  },
  label: {
    fontSize: 12,
    fontWeight: 'bold',
    color: '#3b82f6',
    textTransform: 'uppercase',
    marginBottom: 6,
    letterSpacing: 1,
  },
  developerName: {
    fontSize: 20,
    fontWeight: 'bold',
    color: '#333',
    marginBottom: 8,
  },
  description: {
    fontSize: 14,
    color: '#555',
    textAlign: 'center',
    lineHeight: 19,
    marginBottom: 8,
  },
  donateRow: {
    flexDirection: 'row',
    width: '100%',
    gap: 10,
  },
  donateButton: {
    flex: 1,
    backgroundColor: '#ff5555',
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  profileButton: {
    backgroundColor: '#179ee7ff',
    paddingVertical: 10,
    paddingHorizontal: 22,
    borderRadius: 24,
    alignItems: 'center',
    width: '100%',
    justifyContent: 'center',
  },
  donateText: {
    color: 'white',
    fontSize: 15,
    fontWeight: 'bold',
  },
});
