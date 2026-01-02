import { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { Accelerometer, Gyroscope, Magnetometer } from 'expo-sensors';
import { createPasskey, createPassword, hashMatrixHex } from '@siguiente/deterministic';

import {
  computePoseSnapshot,
  FILTER_ALPHA,
  lowPass,
  poseToMatrixRow,
  quantizePose,
  SAMPLE_INTERVAL_MS,
  SAMPLES_PER_POSE,
  summarizeSamples,
  type PoseFeatures,
  type SensorSnapshot,
} from '@/lib/posePipeline';

const MOTION_THRESHOLD = 0.45;
const HAPTIC_STEP = 0.06;

const EMPTY_SNAPSHOT: SensorSnapshot = {
  ax: 0,
  ay: 0,
  az: 0,
  gx: 0,
  gy: 0,
  gz: 0,
  mx: 0,
  my: 0,
  mz: 0,
};

const EMPTY_POSE = computePoseSnapshot(EMPTY_SNAPSHOT);

type Credentials = {
  password: string;
  publicKeyHex: string;
  fingerprint: string;
};

export default function PoseChainScreen() {
  const [availability, setAvailability] = useState({
    accelerometer: false,
    gyroscope: false,
    magnetometer: false,
  });
  const [livePose, setLivePose] = useState<PoseFeatures>(EMPTY_POSE);
  const [poseChain, setPoseChain] = useState<PoseFeatures[]>([]);
  const [credentials, setCredentials] = useState<Credentials | null>(null);
  const [status, setStatus] = useState('Hold steady and capture each pose.');
  const [capturing, setCapturing] = useState(false);
  const [captureProgress, setCaptureProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [revealPassword, setRevealPassword] = useState(false);

  const latestRef = useRef<SensorSnapshot>(EMPTY_SNAPSHOT);
  const filteredRef = useRef<SensorSnapshot | null>(null);
  const captureSamplesRef = useRef<SensorSnapshot[]>([]);
  const capturingRef = useRef(false);

  useEffect(() => {
    let mounted = true;

    Promise.all([
      Accelerometer.isAvailableAsync(),
      Gyroscope.isAvailableAsync(),
      Magnetometer.isAvailableAsync(),
    ]).then(([accelerometer, gyroscope, magnetometer]) => {
      if (!mounted) return;
      setAvailability({ accelerometer, gyroscope, magnetometer });
    });

    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    Accelerometer.setUpdateInterval(SAMPLE_INTERVAL_MS);
    Gyroscope.setUpdateInterval(SAMPLE_INTERVAL_MS);
    Magnetometer.setUpdateInterval(SAMPLE_INTERVAL_MS);

    const accelSub = Accelerometer.addListener(({ x, y, z }) => {
      latestRef.current = { ...latestRef.current, ax: x, ay: y, az: z };
    });
    const gyroSub = Gyroscope.addListener(({ x, y, z }) => {
      latestRef.current = { ...latestRef.current, gx: x, gy: y, gz: z };
    });
    const magSub = Magnetometer.addListener(({ x, y, z }) => {
      latestRef.current = { ...latestRef.current, mx: x, my: y, mz: z };
    });

    const interval = setInterval(() => {
      const latest = latestRef.current;
      const prev = filteredRef.current;
      const filtered: SensorSnapshot = {
        ax: lowPass(latest.ax, prev?.ax ?? null, FILTER_ALPHA),
        ay: lowPass(latest.ay, prev?.ay ?? null, FILTER_ALPHA),
        az: lowPass(latest.az, prev?.az ?? null, FILTER_ALPHA),
        gx: lowPass(latest.gx, prev?.gx ?? null, FILTER_ALPHA),
        gy: lowPass(latest.gy, prev?.gy ?? null, FILTER_ALPHA),
        gz: lowPass(latest.gz, prev?.gz ?? null, FILTER_ALPHA),
        mx: lowPass(latest.mx, prev?.mx ?? null, FILTER_ALPHA),
        my: lowPass(latest.my, prev?.my ?? null, FILTER_ALPHA),
        mz: lowPass(latest.mz, prev?.mz ?? null, FILTER_ALPHA),
      };
      filteredRef.current = filtered;

      const pose = computePoseSnapshot(filtered);
      setLivePose(pose);
      maybeTriggerHaptic(filtered);

      if (capturingRef.current) {
        captureSamplesRef.current.push(filtered);
        setCaptureProgress(captureSamplesRef.current.length / SAMPLES_PER_POSE);

        if (captureSamplesRef.current.length >= SAMPLES_PER_POSE) {
          finalizeCapture();
        }
      }
    }, SAMPLE_INTERVAL_MS);

    return () => {
      accelSub.remove();
      gyroSub.remove();
      magSub.remove();
      clearInterval(interval);
    };
  }, []);

  const matrix = useMemo(() => poseChain.map((pose) => poseToMatrixRow(pose)), [poseChain]);
  const sensorsReady =
    availability.accelerometer && availability.gyroscope && availability.magnetometer;

  const capturePose = () => {
    if (capturingRef.current || !sensorsReady) return;
    setError(null);
    setStatus('Sampling pose... keep the device steady.');
    setCaptureProgress(0);
    captureSamplesRef.current = [];
    capturingRef.current = true;
    setCapturing(true);
  };

  const finalizeCapture = () => {
    capturingRef.current = false;
    setCapturing(false);

    const samples = captureSamplesRef.current;
    captureSamplesRef.current = [];
    setCaptureProgress(0);

    if (!samples.length) {
      setStatus('No samples captured. Try again.');
      return;
    }

    const summarized = summarizeSamples(samples);
    const quantized = quantizePose(summarized);
    setCredentials(null);

    if (quantized.motion > MOTION_THRESHOLD) {
      setStatus('Too much motion. Hold steady and capture again.');
      triggerNotification(Haptics.NotificationFeedbackType.Warning);
      return;
    }

    setPoseChain((prev) => [...prev, quantized]);
    setStatus(`Pose ${poseChain.length + 1} added to chain.`);
    triggerNotification(Haptics.NotificationFeedbackType.Success);
  };

  const clearChain = () => {
    setPoseChain([]);
    setCredentials(null);
    setStatus('Pose chain cleared.');
    setError(null);
  };

  const deriveCredentials = () => {
    setError(null);
    if (!matrix.length) {
      setError('Capture at least one pose to derive credentials.');
      return;
    }

    try {
      const passwordOptions = { length: 20, info: 'clave-password' };
      const passkeyOptions = { info: 'clave-passkey' };
      const fingerprintOptions = { info: 'clave-fingerprint' };

      const password = createPassword(matrix, passwordOptions);
      const { publicKeyHex } = createPasskey(matrix, passkeyOptions);
      const fingerprint = hashMatrixHex(matrix, fingerprintOptions);

      setCredentials({ password, publicKeyHex, fingerprint });
      triggerNotification(Haptics.NotificationFeedbackType.Success);
    } catch {
      setError('Unable to derive credentials. Try capturing again.');
      triggerNotification(Haptics.NotificationFeedbackType.Error);
    }
  };

  const availabilityLabel = useMemo(() => {
    const missing = Object.entries(availability)
      .filter(([, value]) => !value)
      .map(([key]) => key);
    if (!missing.length) return 'Sensors online.';
    return `Missing: ${missing.join(', ')}.`;
  }, [availability]);

  return (
    <View style={styles.container}>
      <View style={styles.backgroundGlow} pointerEvents="none">
        <View style={[styles.orb, styles.orbA]} />
        <View style={[styles.orb, styles.orbB]} />
        <View style={[styles.orb, styles.orbC]} />
      </View>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.header}>
          <Text style={styles.overline}>Pose Chain</Text>
          <Text style={styles.title}>Clave</Text>
          <Text style={styles.subtitle}>{availabilityLabel}</Text>
        </View>

        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Text style={styles.cardTitle}>Compass</Text>
            <Text style={styles.cardMeta}>{status}</Text>
          </View>
          <CompassFace heading={livePose.heading} />
          <View style={styles.axisRow}>
            <AxisDial label="X" value={livePose.ax} color={palette.teal} />
            <AxisDial label="Y" value={livePose.ay} color={palette.rust} />
            <AxisDial label="Z" value={livePose.az} color={palette.brass} />
          </View>
          <View style={styles.poseMetaRow}>
            <Text style={styles.poseMeta}>Pitch {livePose.pitch.toFixed(1)}deg</Text>
            <Text style={styles.poseMeta}>Roll {livePose.roll.toFixed(1)}deg</Text>
            <Text style={styles.poseMeta}>Heading {Math.round(livePose.heading)}deg</Text>
          </View>
          {capturing ? (
            <View style={styles.progressTrack}>
              <View style={[styles.progressFill, { width: `${Math.min(captureProgress, 1) * 100}%` }]} />
            </View>
          ) : null}
          <View style={styles.buttonRow}>
            <Pressable
              style={({ pressed }) => [
                styles.buttonPrimary,
                pressed && styles.buttonPressed,
                (capturing || !sensorsReady) && styles.buttonDisabled,
              ]}
              onPress={capturePose}
              disabled={capturing || !sensorsReady}>
              <Text style={styles.buttonPrimaryText}>
                {capturing ? 'Capturing...' : 'Capture Pose'}
              </Text>
            </Pressable>
            <Pressable
              style={({ pressed }) => [
                styles.buttonGhost,
                pressed && styles.buttonPressed,
                !poseChain.length && styles.buttonDisabled,
              ]}
              onPress={clearChain}
              disabled={!poseChain.length}>
              <Text style={styles.buttonGhostText}>Clear</Text>
            </Pressable>
          </View>
        </View>

        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Text style={styles.cardTitle}>Pose Chain</Text>
            <Text style={styles.cardMeta}>{poseChain.length} steps</Text>
          </View>
          <View style={styles.chainRow}>
            {poseChain.length ? (
              poseChain.map((pose, index) => (
                <View key={`${pose.heading}-${index}`} style={styles.chainChip}>
                  <Text style={styles.chainIndex}>#{index + 1}</Text>
                  <Text style={styles.chainDetail}>{Math.round(pose.heading)}deg</Text>
                </View>
              ))
            ) : (
              <Text style={styles.emptyText}>Capture poses to build a chain.</Text>
            )}
          </View>
          <Pressable
            style={({ pressed }) => [
              styles.buttonPrimary,
              pressed && styles.buttonPressed,
              !poseChain.length && styles.buttonDisabled,
            ]}
            onPress={deriveCredentials}
            disabled={!poseChain.length}>
            <Text style={styles.buttonPrimaryText}>Derive Password + Passkey</Text>
          </Pressable>
          <Text style={styles.caption}>
            Private key material is never stored and is only recoverable by reproducing the pose chain.
          </Text>
        </View>

        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Text style={styles.cardTitle}>Derived Output</Text>
            <Text style={styles.cardMeta}>App-scoped</Text>
          </View>
          {credentials ? (
            <>
              <View style={styles.outputRow}>
                <Text style={styles.outputLabel}>Password</Text>
                <Pressable onPress={() => setRevealPassword((prev) => !prev)}>
                  <Text style={styles.outputAction}>{revealPassword ? 'Hide' : 'Reveal'}</Text>
                </Pressable>
              </View>
              <Text style={styles.outputValue} selectable>
                {revealPassword
                  ? credentials.password
                  : credentials.password.replace(/./g, '*')}
              </Text>
              <Text style={styles.outputLabel}>Passkey public key</Text>
              <Text style={styles.outputValue} selectable>
                {credentials.publicKeyHex}
              </Text>
              <Text style={styles.outputLabel}>Pose fingerprint</Text>
              <Text style={styles.outputValue} selectable>
                {credentials.fingerprint}
              </Text>
            </>
          ) : (
            <Text style={styles.emptyText}>No derived output yet.</Text>
          )}
          {error ? <Text style={styles.errorText}>{error}</Text> : null}
        </View>

        <Text style={styles.disclaimer}>
          This demo uses live sensors and requires a physical device. Web simulators do not provide
          reliable sensor data.
        </Text>
      </ScrollView>
    </View>
  );
}

const hapticState = { lastAt: 0, bucketX: 0, bucketY: 0, bucketZ: 0 };

function maybeTriggerHaptic(snapshot: SensorSnapshot) {
  if (Platform.OS === 'web') return;
  const now = Date.now();
  const nextBucketX = Math.round(snapshot.ax / HAPTIC_STEP);
  const nextBucketY = Math.round(snapshot.ay / HAPTIC_STEP);
  const nextBucketZ = Math.round(snapshot.az / HAPTIC_STEP);

  if (
    nextBucketX === hapticState.bucketX &&
    nextBucketY === hapticState.bucketY &&
    nextBucketZ === hapticState.bucketZ
  ) {
    return;
  }

  hapticState.bucketX = nextBucketX;
  hapticState.bucketY = nextBucketY;
  hapticState.bucketZ = nextBucketZ;

  if (now - hapticState.lastAt < 80) return;
  hapticState.lastAt = now;
  Haptics.selectionAsync().catch(() => null);
}

function triggerNotification(type: Haptics.NotificationFeedbackType) {
  if (Platform.OS === 'web') return;
  Haptics.notificationAsync(type).catch(() => null);
}

function CompassFace({ heading }: { heading: number }) {
  const safeHeading = Number.isFinite(heading) ? heading : 0;
  return (
    <View style={styles.compassWrap}>
      <View style={styles.compassFace}>
        <View style={styles.compassRing} />
        <Text style={[styles.compassLabel, styles.compassNorth]}>N</Text>
        <Text style={[styles.compassLabel, styles.compassEast]}>E</Text>
        <Text style={[styles.compassLabel, styles.compassSouth]}>S</Text>
        <Text style={[styles.compassLabel, styles.compassWest]}>W</Text>
        <View style={[styles.needleWrap, { transform: [{ rotate: `${safeHeading}deg` }] }]}>
          <View style={styles.needle} />
          <View style={styles.needleTail} />
        </View>
        <View style={styles.centerDot} />
      </View>
      <Text style={styles.headingValue}>{Math.round(safeHeading)}deg</Text>
    </View>
  );
}

function AxisDial({ label, value, color }: { label: string; value: number; color: string }) {
  const clamped = clamp(value, -1.4, 1.4);
  const angle = ((clamped + 1.4) / 2.8) * 360;
  return (
    <View style={styles.axisDial}>
      <View style={styles.axisRing} />
      <View style={[styles.axisNeedleWrap, { transform: [{ rotate: `${angle}deg` }] }]}>
        <View style={[styles.axisNeedle, { backgroundColor: color }]} />
      </View>
      <View style={styles.axisCenter} />
      <Text style={styles.axisLabel}>{label}</Text>
      <Text style={styles.axisValue}>{value.toFixed(2)}</Text>
    </View>
  );
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

const palette = {
  paper: '#F5F1E9',
  ink: '#1D2B2E',
  teal: '#1F6F78',
  brass: '#C7923E',
  rust: '#C15B39',
  stone: '#E2D8C7',
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: palette.paper,
  },
  backgroundGlow: {
    ...StyleSheet.absoluteFillObject,
  },
  orb: {
    position: 'absolute',
    borderRadius: 999,
    opacity: 0.18,
  },
  orbA: {
    width: 240,
    height: 240,
    backgroundColor: palette.teal,
    top: -60,
    right: -80,
  },
  orbB: {
    width: 200,
    height: 200,
    backgroundColor: palette.brass,
    bottom: 120,
    left: -60,
  },
  orbC: {
    width: 180,
    height: 180,
    backgroundColor: palette.rust,
    bottom: -40,
    right: -50,
  },
  content: {
    padding: 20,
    paddingBottom: 60,
  },
  header: {
    marginTop: 12,
    marginBottom: 20,
  },
  overline: {
    fontSize: 12,
    textTransform: 'uppercase',
    letterSpacing: 2,
    color: palette.teal,
    fontFamily: 'SpaceMono',
  },
  title: {
    fontSize: 36,
    color: palette.ink,
    fontFamily: 'SpaceMono',
  },
  subtitle: {
    marginTop: 6,
    fontSize: 14,
    color: '#4D5C5F',
  },
  card: {
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.9)',
    padding: 18,
    marginBottom: 18,
    borderWidth: 1,
    borderColor: palette.stone,
  },
  cardHeader: {
    marginBottom: 10,
  },
  cardTitle: {
    fontSize: 16,
    fontFamily: 'SpaceMono',
    color: palette.ink,
  },
  cardMeta: {
    marginTop: 4,
    fontSize: 12,
    color: '#536266',
  },
  compassWrap: {
    alignItems: 'center',
    marginVertical: 12,
  },
  compassFace: {
    width: 210,
    height: 210,
    borderRadius: 105,
    alignItems: 'center',
    justifyContent: 'center',
  },
  compassRing: {
    position: 'absolute',
    width: 210,
    height: 210,
    borderRadius: 105,
    borderWidth: 2,
    borderColor: palette.teal,
    backgroundColor: 'rgba(245,241,233,0.7)',
  },
  compassLabel: {
    position: 'absolute',
    fontSize: 12,
    color: palette.ink,
    fontFamily: 'SpaceMono',
  },
  compassNorth: { top: 8 },
  compassSouth: { bottom: 8 },
  compassEast: { right: 12 },
  compassWest: { left: 12 },
  needleWrap: {
    position: 'absolute',
    width: 210,
    height: 210,
    alignItems: 'center',
    justifyContent: 'center',
  },
  needle: {
    width: 3,
    height: 70,
    backgroundColor: palette.rust,
    borderRadius: 3,
    transform: [{ translateY: -35 }],
  },
  needleTail: {
    width: 3,
    height: 34,
    backgroundColor: palette.brass,
    borderRadius: 3,
    transform: [{ translateY: 30 }],
  },
  centerDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: palette.ink,
  },
  headingValue: {
    marginTop: 6,
    fontSize: 14,
    color: palette.ink,
    fontFamily: 'SpaceMono',
  },
  axisRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 8,
  },
  axisDial: {
    alignItems: 'center',
    width: 90,
    height: 120,
  },
  axisRing: {
    width: 72,
    height: 72,
    borderRadius: 36,
    borderWidth: 2,
    borderColor: palette.stone,
    backgroundColor: 'rgba(255,255,255,0.7)',
  },
  axisNeedleWrap: {
    position: 'absolute',
    width: 72,
    height: 72,
    alignItems: 'center',
    justifyContent: 'center',
  },
  axisNeedle: {
    width: 2,
    height: 24,
    borderRadius: 2,
    transform: [{ translateY: -12 }],
  },
  axisCenter: {
    position: 'absolute',
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: palette.ink,
    top: 33,
  },
  axisLabel: {
    marginTop: 78,
    fontSize: 12,
    color: palette.ink,
    fontFamily: 'SpaceMono',
  },
  axisValue: {
    marginTop: 2,
    fontSize: 12,
    color: '#56656A',
  },
  poseMetaRow: {
    marginTop: 10,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  poseMeta: {
    fontSize: 12,
    color: '#56656A',
  },
  progressTrack: {
    marginTop: 10,
    height: 6,
    borderRadius: 3,
    backgroundColor: palette.stone,
    overflow: 'hidden',
  },
  progressFill: {
    height: 6,
    borderRadius: 3,
    backgroundColor: palette.teal,
  },
  buttonRow: {
    marginTop: 16,
    flexDirection: 'row',
    gap: 12,
  },
  buttonPrimary: {
    flex: 1,
    backgroundColor: palette.teal,
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  buttonPrimaryText: {
    color: '#fff',
    fontFamily: 'SpaceMono',
  },
  buttonGhost: {
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: palette.teal,
  },
  buttonGhostText: {
    color: palette.teal,
    fontFamily: 'SpaceMono',
  },
  buttonPressed: {
    opacity: 0.7,
  },
  buttonDisabled: {
    opacity: 0.4,
  },
  chainRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginBottom: 14,
  },
  chainChip: {
    backgroundColor: palette.stone,
    borderRadius: 12,
    paddingVertical: 6,
    paddingHorizontal: 10,
  },
  chainIndex: {
    fontSize: 10,
    color: palette.ink,
    fontFamily: 'SpaceMono',
  },
  chainDetail: {
    fontSize: 12,
    color: palette.ink,
  },
  caption: {
    marginTop: 10,
    fontSize: 12,
    color: '#5D6B6F',
  },
  outputRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  outputLabel: {
    marginTop: 12,
    fontSize: 12,
    color: '#5D6B6F',
  },
  outputAction: {
    fontSize: 12,
    color: palette.teal,
    fontFamily: 'SpaceMono',
  },
  outputValue: {
    marginTop: 6,
    fontSize: 13,
    color: palette.ink,
    fontFamily: 'SpaceMono',
  },
  emptyText: {
    fontSize: 13,
    color: '#6A787B',
  },
  errorText: {
    marginTop: 8,
    color: palette.rust,
    fontSize: 12,
  },
  disclaimer: {
    fontSize: 12,
    color: '#6A787B',
    marginTop: 4,
  },
});
