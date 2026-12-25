import { useCallback, useRef, useState } from 'react';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { Linking, Platform, StyleSheet, Text, TextInput, View } from 'react-native';
import { createCompanionApi, userMessageForError } from '../src/lib/api';
import { pairingBaseUrl, parsePairingQr } from '../src/lib/qr';
import { createStoredSession } from '../src/lib/session';
import { useSession } from '../src/session';
import { Button, Notice, Screen } from '../src/components/ui';
import { colors, radius, spacing } from '../src/theme';

export default function PairScreen() {
  const { saveSession, reauthMessage, clearReauthMessage } = useSession();
  const [permission, requestPermission] = useCameraPermissions();
  const [deviceLabel, setDeviceLabel] = useState('');
  const [scanError, setScanError] = useState<string | null>(null);
  const [pairing, setPairing] = useState(false);
  const processingRef = useRef(false);

  const handleScanned = useCallback(async (data: string) => {
    if (processingRef.current) return;
    processingRef.current = true;
    setPairing(true);
    setScanError(null);

    const parsed = parsePairingQr(data);
    if (!parsed.ok) {
      processingRef.current = false;
      setPairing(false);
      setScanError(parsed.error);
      return;
    }
    try {
      const baseUrl = pairingBaseUrl(parsed.payload);
      const api = createCompanionApi({ baseUrl });
      const pair = await api.pair(parsed.payload.code, deviceLabel.trim() || undefined);
      const session = createStoredSession(pair, parsed.payload, deviceLabel);
      await saveSession(session);
      clearReauthMessage();
    } catch (error) {
      processingRef.current = false;
      setPairing(false);
      const message = userMessageForError(error);
      setScanError(
        /expired|invalid|code/i.test(message)
          ? `${message} Regenerate the QR code in Orc on your desktop and scan it again.`
          : message,
      );
    }
  }, [clearReauthMessage, deviceLabel, saveSession]);

  const resetScan = () => {
    processingRef.current = false;
    setScanError(null);
  };

  const permissionGranted = permission?.granted === true;
  const canAskAgain = permission?.canAskAgain !== false;

  return (
    <Screen>
      <View style={styles.container}>
        <View style={styles.header}>
          <Text style={styles.title}>Pair with Orc</Text>
          <Text style={styles.subtitle}>
            Scan the pairing QR code from Orc on your desktop (Automations → Companion).
          </Text>
        </View>

        {reauthMessage ? <Notice tone="warning">{reauthMessage}</Notice> : null}
        {scanError ? <Notice tone="danger">{scanError}</Notice> : null}

        {permission?.granted === false ? (
          <View style={styles.permissionBox}>
            <Text style={styles.permissionTitle}>Camera access is needed to scan the pairing code</Text>
            <Text style={styles.permissionText}>
              There is no manual code entry. Allow camera access in Settings, then scan the QR code.
              If the desktop code expired, click Regenerate in Orc before scanning.
            </Text>
            <View style={styles.permissionActions}>
              {canAskAgain ? (
                <Button label="Allow camera" onPress={() => { void requestPermission(); }} />
              ) : null}
              <Button
                label={Platform.OS === 'ios' ? 'Open Settings' : 'Open app settings'}
                onPress={() => { void Linking.openSettings(); }}
                variant="secondary"
              />
            </View>
          </View>
        ) : permissionGranted ? (
          <>
            <View style={styles.cameraFrame}>
              <CameraView
                style={StyleSheet.absoluteFill}
                facing="back"
                barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                onBarcodeScanned={pairing ? undefined : (result) => { void handleScanned(result.data); }}
              />
              <View pointerEvents="none" style={styles.scanTarget} />
            </View>
            {pairing ? (
              <Text style={styles.hint}>Pairing…</Text>
            ) : scanError ? (
              <Button label="Scan again" onPress={resetScan} variant="secondary" />
            ) : (
              <Text style={styles.hint}>Point the camera at the desktop QR code.</Text>
            )}
            <View style={styles.labelField}>
              <Text style={styles.labelCaption}>Device name (optional)</Text>
              <TextInput
                value={deviceLabel}
                onChangeText={setDeviceLabel}
                placeholder="e.g. Pixel 9"
                placeholderTextColor={colors.faint}
                style={styles.input}
                maxLength={60}
                autoCapitalize="words"
                editable={!pairing}
              />
            </View>
            <Text style={styles.footnote}>
              Pairing codes are single-use and expire after 10 minutes. If scanning fails, regenerate the
              code in Orc and try again.
            </Text>
          </>
        ) : (
          <View style={styles.permissionBox}>
            <Text style={styles.permissionText}>Checking camera permission…</Text>
            <Button label="Allow camera" onPress={() => { void requestPermission(); }} />
          </View>
        )}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: spacing.lg, gap: spacing.md },
  header: { gap: spacing.xs },
  title: { color: colors.text, fontSize: 24, fontWeight: '700' },
  subtitle: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  cameraFrame: {
    flex: 1,
    minHeight: 240,
    borderRadius: radius.lg,
    overflow: 'hidden',
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  scanTarget: {
    position: 'absolute',
    width: 200,
    height: 200,
    borderRadius: radius.md,
    borderWidth: 2,
    borderColor: colors.accent,
    alignSelf: 'center',
    top: '50%',
    marginTop: -100,
  },
  hint: { color: colors.muted, fontSize: 13, textAlign: 'center' },
  permissionBox: {
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  permissionTitle: { color: colors.text, fontSize: 16, fontWeight: '600' },
  permissionText: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  permissionActions: { gap: spacing.sm },
  labelField: { gap: spacing.xs },
  labelCaption: { color: colors.muted, fontSize: 12, fontWeight: '600' },
  input: {
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    borderRadius: radius.sm,
    color: colors.text,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    fontSize: 15,
  },
  footnote: { color: colors.faint, fontSize: 12, lineHeight: 17 },
});
