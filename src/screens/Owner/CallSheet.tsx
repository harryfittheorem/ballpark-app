import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { liveCallStatus, liveStartCall } from '@/owner/live';
import type { MessageThread } from '@/owner/types';
import { useOwner } from '@/owner/workspace';
import { type OwnerPalette } from '@/theme/ownerBright';
import { useOwnerPalette } from '@/theme/ownerTheme';
import { fontFamilies } from '@/theme';
import { errorMessage } from '@/utils/error';

import { Pill, Sheet } from './chrome';

export function CallSheet({
  visible,
  thread,
  name,
  phone,
  onClose,
}: {
  visible: boolean;
  thread: MessageThread | null;
  name: string;
  phone: string;
  onClose: () => void;
}) {
  const owner = useOwner();
  const palette = useOwnerPalette();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const [status, setStatus] = useState('Ready to call through the front desk.');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!visible) {
      setStatus('Ready to call through the front desk.');
      setBusy(false);
    }
  }, [visible]);

  const start = async () => {
    if (!thread) {
      setStatus('Open or start this person’s Messages thread first. Calls stay in the app.');
      return;
    }
    const locationId = owner.today?.locationId ?? owner.state.locationId;
    if (owner.preview) {
      setStatus('Preview call started. The device dialer is not used.');
      return;
    }
    setBusy(true);
    try {
      const message = await liveStartCall(locationId, thread.id, thread.revision);
      setStatus(message);
      const next = await liveCallStatus(locationId, thread.id);
      setStatus(next);
    } catch (error) {
      setStatus(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet testID="call-sheet" visible={visible} title="Call" onClose={onClose}>
      <Text style={styles.name}>{name}</Text>
      <Text style={styles.meta}>{phone || 'No phone on file'}</Text>
      <Text testID="call-status" style={styles.status}>{status}</Text>
      <Text style={styles.help}>
        The call is started by the front desk Twilio bridge. Expo Go cannot host the browser Voice SDK, so this phone asks the backend to place the call and logs the outcome here.
      </Text>
      <View style={styles.actions}>
        <Pill testID="call-start" label={busy ? 'Starting…' : 'Start call'} tone="ink" disabled={busy} onPress={() => { void start(); }} />
        <Pill testID="call-close" label="Done" tone="quiet" onPress={onClose} />
      </View>
    </Sheet>
  );
}

function makeStyles(palette: OwnerPalette) {
  return StyleSheet.create({
    name: { fontFamily: fontFamilies.interBold, fontSize: 20, color: palette.ink },
    meta: { marginTop: 4, fontFamily: fontFamilies.interRegular, color: palette.secondary },
    status: { marginTop: 12, fontFamily: fontFamilies.interSemiBold, color: palette.ink },
    help: { marginTop: 8, fontFamily: fontFamilies.interRegular, color: palette.muted, lineHeight: 20 },
    actions: { marginTop: 16, gap: 8 },
  });
}
