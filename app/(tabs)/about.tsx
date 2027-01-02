import React, { useEffect, useState } from 'react';
import {
  Image,
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';

const APP_ICON = require('@/assets/images/bigbowl.png');

function isInstalledOrTwaWeb(): boolean {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return true;
  try {
    const referrer = typeof document !== 'undefined' ? document.referrer : '';
    if (referrer.startsWith('android-app://')) return true;
    if (window.matchMedia?.('(display-mode: standalone)').matches) return true;
    if (window.matchMedia?.('(display-mode: fullscreen)').matches) return true;
    if ((window.navigator as { standalone?: boolean }).standalone === true) return true;
  } catch {
    // Ignore browser API issues
  }
  return false;
}

export default function AboutScreen() {
  const [showWebTipLinks, setShowWebTipLinks] = useState(false);

  useEffect(() => {
    setShowWebTipLinks(Platform.OS === 'web' && !isInstalledOrTwaWeb());
  }, []);

  const openPayPalLink = () => {
    void Linking.openURL('https://paypal.me/superjeffc');
  };
  const openVenmoLink = () => {
    void Linking.openURL('https://venmo.com/superjeffc');
  };

  const openPortfolio = () => {
    void Linking.openURL('https://superjeffc.com');
  };

  const openPrivacyPolicy = () => {
    void Linking.openURL('https://superjeffc.com/privacy');
  };

  const openTerms = () => {
    void Linking.openURL('https://superjeffc.com/terms');
  };

  return (
    <ScrollView contentContainerStyle={styles.container}>
      {/* Header Section */}
      <View style={styles.headerSection}>
        <Image source={APP_ICON} style={styles.appIcon} accessibilityLabel="Big Bowl app icon" />
        <Text style={styles.title}>Big Bowl</Text>
        <Text style={styles.version}>Version 1.2.0</Text>
      </View>

      {/* Developer Info */}
      <View style={styles.card}>
        <Text style={styles.label}>Created by</Text>
        <Text style={styles.developerName}>Jeff Chan</Text>
        <TouchableOpacity style={styles.profileButton} onPress={openPortfolio}>
          <Text style={styles.donateText}>Visit superjeffc.com</Text>
        </TouchableOpacity>
      </View>

      {/* Privacy Policy Info */}
      <View style={styles.card}>
        <Text style={styles.label}>Privacy &amp; Terms</Text>
        <Text style={styles.description}>
          No accounts, no ads, and no personal data collected. Room words are anonymous and
          automatically deleted when gameplay starts or after 1 hour.
        </Text>
        <View style={styles.legalRow}>
          <TouchableOpacity style={styles.legalButton} onPress={openPrivacyPolicy}>
            <Text style={styles.legalButtonText}>Privacy Policy</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.legalButton} onPress={openTerms}>
            <Text style={styles.legalButtonText}>Terms of Service</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Donation Section (desktop/mobile browser only, hidden in Play Store TWA / installed app) */}
      {showWebTipLinks && (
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
  appIcon: {
    width: 68,
    height: 68,
    borderRadius: 16,
    marginBottom: 8,
    shadowColor: '#0f172a',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.18,
    shadowRadius: 6,
  },
  title: {
    fontSize: 26,
    fontWeight: 'bold',
    color: '#111827',
  },
  version: {
    fontSize: 13,
    color: '#6b7280',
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
    color: '#2563eb',
    textTransform: 'uppercase',
    marginBottom: 6,
    letterSpacing: 1,
  },
  developerName: {
    fontSize: 20,
    fontWeight: 'bold',
    color: '#111827',
    marginBottom: 8,
  },
  description: {
    fontSize: 14,
    color: '#4b5563',
    textAlign: 'center',
    lineHeight: 19,
    marginBottom: 10,
  },
  legalRow: {
    flexDirection: 'row',
    width: '100%',
    gap: 10,
  },
  legalButton: {
    flex: 1,
    backgroundColor: '#eff6ff',
    borderWidth: 1,
    borderColor: '#bfdbfe',
    paddingVertical: 9,
    paddingHorizontal: 12,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  legalButtonText: {
    color: '#1d4ed8',
    fontSize: 14,
    fontWeight: '700',
  },
  donateRow: {
    flexDirection: 'row',
    width: '100%',
    gap: 10,
  },
  donateButton: {
    flex: 1,
    backgroundColor: '#ef4444',
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  profileButton: {
    backgroundColor: '#2563eb',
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
