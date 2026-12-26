import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { RefreshCw, Trash } from 'lucide-react-native';
import type { StatusResponse } from '../../src/contract';
import { Button, Card, ErrorNotice, Notice, ScreenScroll, SectionTitle } from '../../src/components/ui';
import { isUnauthorizedError, userMessageForError } from '../../src/lib/api';
import { connectionInfo } from '../../src/lib/session';
import { useSession } from '../../src/session';
import { spacing, type ThemeColors } from '../../src/theme';
import { useTheme } from '../../src/theme-context';

export default function SettingsScreen() {
  const { api, session, requireReauth, clearLocalSession } = useSession();
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [status, setStatus] = useState<StatusResponse | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forgetting, setForgetting] = useState(false);
  const [forgetError, setForgetError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => () => { mountedRef.current = false; }, []);

  const checkConnection = useCallback(async () => {
    if (!api) return;
    setChecking(true);
    try {
      const response = await api.status();
      if (!mountedRef.current) return;
      setStatus(response);
      setError(null);
    } catch (caught) {
      if (!mountedRef.current) return;
      if (isUnauthorizedError(caught)) requireReauth();
      setError(userMessageForError(caught));
    } finally {
      if (mountedRef.current) setChecking(false);
    }
  }, [api, requireReauth]);

  useEffect(() => {
    void checkConnection();
  }, [checkConnection]);

  const forgetLocalOnly = useCallback(async () => {
    setForgetting(true);
    setForgetError(null);
    try {
      await clearLocalSession();
    } catch (caught) {
      if (mountedRef.current) setForgetError(userMessageForError(caught));
    } finally {
      if (mountedRef.current) setForgetting(false);
    }
  }, [clearLocalSession]);

  const revokeAndForget = useCallback(async () => {
    if (!api) {
      await forgetLocalOnly();
      return;
    }
    setForgetting(true);
    setForgetError(null);
    try {
      await api.deleteSession();
      await clearLocalSession();
    } catch (caught) {
      if (isUnauthorizedError(caught)) {
        // The token was already rejected as invalid; forgetting locally is enough.
        try {
          await clearLocalSession();
        } catch (clearError) {
          if (mountedRef.current) setForgetError(userMessageForError(clearError));
        }
      } else if (mountedRef.current) {
        setForgetError(userMessageForError(caught));
      }
    } finally {
      if (mountedRef.current) setForgetting(false);
    }
  }, [api, clearLocalSession, forgetLocalOnly]);

  const confirmForget = () => {
    Alert.alert(
      'Forget this device?',
      'Orc will revoke this phone\'s session when reachable, and remove the saved session from this phone.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Forget', style: 'destructive', onPress: () => { void revokeAndForget(); } },
      ],
    );
  };

  if (!session) return null;
  const info = connectionInfo(session);

  return (
    <ScreenScroll>
      <View style={styles.pageHeader}>
        <Text style={styles.pageTitle}>Settings</Text>
        <Text style={styles.pageSubtitle}>This phone's connection to Orc</Text>
      </View>

      <SectionTitle>Connection</SectionTitle>
      <Card style={styles.stack}>
        <InfoRow label="Desktop host" value={`${info.host}:${info.port}`} />
        <InfoRow label="Device label" value={info.label} />
        <InfoRow label="Server" value={status ? `Orc ${status.version}` : checking ? 'Checking…' : 'Unreachable'} />
        <InfoRow label="Companion mode" value={status ? (status.companionEnabled ? 'On' : 'Off') : '—'} />
        <View style={styles.actions}>
          <Button
            label="Check connection"
            onPress={() => { void checkConnection(); }}
            variant="secondary"
            small
            busy={checking}
            icon={<RefreshCw size={14} color={colors.onSecondary} />}
          />
        </View>
      </Card>

      {error ? <ErrorNotice message={error} onRetry={() => { void checkConnection(); }} /> : null}
      {status && !status.companionEnabled ? (
        <Notice tone="warning">Companion mode is currently off in Orc on your desktop. Turn it on to use this app.</Notice>
      ) : null}

      <SectionTitle>This device</SectionTitle>
      <Card style={styles.stack}>
        <Text style={styles.bodyText}>
          Forget this device to revoke this phone's session token on Orc and remove it from this phone's secure
          storage. If Orc on your desktop is unreachable, you can retry or forget it on this phone only.
        </Text>
        <View style={styles.actions}>
          <Button
            label="Forget this device"
            onPress={confirmForget}
            variant="danger"
            small
            disabled={forgetting}
            busy={forgetting && !forgetError}
            testID="forget-device-button"
            icon={<Trash size={14} color={colors.onDestructive} />}
          />
        </View>
      </Card>

      {forgetError ? (
        <View style={styles.forgetError}>
          <Notice tone="warning" title="Could not confirm revocation on Orc">
            {`${forgetError}\n\nThis phone's session token may still be valid until you revoke this device in Orc on your desktop (Automations → Companion). You can retry, or forget this phone's copy of the token only.`}
          </Notice>
          <View style={styles.actions}>
            <Button
              label="Retry revocation"
              onPress={() => { void revokeAndForget(); }}
              variant="secondary"
              small
              disabled={forgetting}
              busy={forgetting}
              icon={<RefreshCw size={14} color={colors.onSecondary} />}
            />
            <Button
              label="Forget on this phone only"
              onPress={() => { void forgetLocalOnly(); }}
              variant="danger"
              small
              disabled={forgetting}
              icon={<Trash size={14} color={colors.onDestructive} />}
            />
            <Button
              label="Keep this session for now"
              onPress={() => setForgetError(null)}
              variant="ghost"
              small
              disabled={forgetting}
            />
          </View>
        </View>
      ) : null}

      <SectionTitle>How this connection works</SectionTitle>
      <Notice>
        The desktop Orc app serves its companion API only on your local network while Companion mode is on.
        This connection uses plain HTTP, so use it only on Wi-Fi you trust. Turning Companion mode off does
        not revoke this device; revoke it from the desktop Automations pane or forget this device here.
      </Notice>
    </ScreenScroll>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  return (
    <View style={styles.infoRow}>
      <Text style={styles.infoLabel}>{label}</Text>
      <Text style={styles.infoValue} selectable>{value}</Text>
    </View>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    pageHeader: { marginBottom: spacing.xs },
    pageTitle: { color: colors.text, fontSize: 22, fontWeight: '600' },
    pageSubtitle: { color: colors.muted, fontSize: 13, marginTop: 2 },
    stack: { gap: spacing.sm },
    infoRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: spacing.md },
    infoLabel: { color: colors.muted, fontSize: 13 },
    infoValue: { color: colors.text, fontSize: 13, fontWeight: '500', flexShrink: 1, textAlign: 'right' },
    actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.xs },
    bodyText: { color: colors.muted, fontSize: 13, lineHeight: 19 },
    forgetError: { gap: spacing.sm },
  });
}
