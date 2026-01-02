import { ScrollView, StyleSheet, Text, View } from 'react-native';

const palette = {
  paper: '#F5F1E9',
  ink: '#1D2B2E',
  teal: '#1F6F78',
  brass: '#C7923E',
  stone: '#E2D8C7',
};

export default function GuideScreen() {
  return (
    <View style={styles.container}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title}>How it works</Text>
        <Text style={styles.body}>
          Clave samples accelerometer, gyroscope, and magnetometer data in a fixed window. Each pose
          is filtered, averaged, and quantized into a stable feature row. A sequence of poses forms
          the matrix used to derive deterministic passwords and an app-scoped passkey.
        </Text>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Capture tips</Text>
          <Text style={styles.body}>- Hold the device steady for each capture.</Text>
          <Text style={styles.body}>- Use a repeatable pose sequence for consistent output.</Text>
          <Text style={styles.body}>- Avoid magnetic interference near metal surfaces.</Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Privacy</Text>
          <Text style={styles.body}>
            Raw sensor data stays on-device. Only quantized pose features are used for derivation,
            and private key material is never stored.
          </Text>
        </View>

        <Text style={styles.caption}>
          Determinism depends on steady input and consistent device orientation. Use a real device
          for reliable results.
        </Text>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: palette.paper,
  },
  content: {
    padding: 20,
    paddingBottom: 60,
  },
  title: {
    fontSize: 28,
    fontFamily: 'SpaceMono',
    color: palette.ink,
    marginBottom: 12,
  },
  body: {
    fontSize: 14,
    color: '#4D5C5F',
    marginBottom: 10,
  },
  card: {
    padding: 16,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.9)',
    borderWidth: 1,
    borderColor: palette.stone,
    marginTop: 12,
  },
  cardTitle: {
    fontSize: 14,
    fontFamily: 'SpaceMono',
    color: palette.teal,
    marginBottom: 8,
  },
  caption: {
    marginTop: 20,
    fontSize: 12,
    color: '#6A787B',
  },
});
