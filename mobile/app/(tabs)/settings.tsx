import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { StatusResponse } from '../../src/contract';
import { Button, Card, ErrorNotice, Notice, ScreenScroll, SectionTitle } from '../../src/components/ui';
import { isUnauthorizedError, userMessageForError } from '../../src/lib/api';
import { connectionInfo } from '../../src/lib/session';
import { useSession } from '../../src/session';
import { colors, spacing } from '../../src/theme';

export default function SettingsScreen() {
  const { api, session, requireReauth } = useSession();
  const [status, setStatus] = useState<StatusResponse | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const checkConnection = useCallback(async () => {
    if (!api) return;
    setChecking(true);
    try {
      const response = await api.status();
      setStatus(response);
      setError(null);
    } catch (caught) {
      if (isUnauthorizedError(caught)) requireReauth();
      setError(userMessageForError(caught));
    } finally {
      setChecking(false);
    }
  }, [api, requireReauth]);

  useEffect(() => {
    void checkConnection();
  }, [checkConnection]);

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
          <Button label="Check connection" onPress={() => { void checkConnection(); }} variant="secondary" small busy={checking} />
        </View>
      </Card>

      {error ? <ErrorNotice message={error} onRetry={() => { void checkConnection(); }} /> : null}
      {status && !status.companionEnabled ? (
        <Notice tone="warning">Companion mode is currently off in Orc on your desktop. Turn it on to use this app.</Notice>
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
  return (
    <View style={styles.infoRow}>
      <Text style={styles.infoLabel}>{label}</Text>
      <Text style={styles.infoValue} selectable>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pageHeader: { marginBottom: spacing.xs },
  pageTitle: { color: colors.text, fontSize: 26, fontWeight: '700' },
  pageSubtitle: { color: colors.muted, fontSize: 13, marginTop: 2 },
  stack: { gap: spacing.sm },
  infoRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: spacing.md },
  infoLabel: { color: colors.muted, fontSize: 13 },
  infoValue: { color: colors.text, fontSize: 13, fontWeight: '500', flexShrink: 1, textAlign: 'right' },
  actions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xs },
});
