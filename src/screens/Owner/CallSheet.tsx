import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { loadCallRecap, type CallRecap } from '@/owner/callRecap';
import { CALL_SHEET_HELP } from '@/owner/callCopy';
import { portalSend } from '@/owner/moneyLive';
import type { MessageThread } from '@/owner/types';
import { useOwner } from '@/owner/workspace';
import { type OwnerPalette } from '@/theme/ownerBright';
import { useOwnerPalette } from '@/theme/ownerTheme';
import { fontFamilies } from '@/theme';
import { uuidv4 } from '@/utils/uuid';

import { Sheet } from './chrome';
import { PrimaryButton, QuietButton } from './moneyUi';

export function CallSheet({
  visible,
  thread,
  name,
  phone,
  onClose,
  onFollowUp,
}: {
  visible: boolean;
  thread: MessageThread | null;
  name: string;
  phone: string;
  onClose: () => void;
  onFollowUp?: (draft: string) => void;
}) {
  const owner = useOwner();
  const palette = useOwnerPalette();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const [status, setStatus] = useState('Ready to call through the front desk.');
  const [busy, setBusy] = useState(false);
  const [callId, setCallId] = useState<string | null>(null);
  const [recap, setRecap] = useState<CallRecap | null>(null);

  useEffect(() => {
    if (!visible) {
      setStatus('Ready to call through the front desk.');
      setBusy(false);
      setCallId(null);
      setRecap(null);
    }
  }, [visible]);

  const start = async () => {
    if (!thread) {
      setStatus('Open this person’s conversation first so the call can be logged.');
      return;
    }
    if (owner.preview) {
      setCallId(`preview-${thread.id}`);
      setStatus('Preview call started. No customer was called.');
      return;
    }
    setBusy(true);
    try {
      const result = await portalSend('POST', `/api/crm/calls?location_id=${encodeURIComponent(owner.state.locationId)}`, {
        action: 'start',
        thread_id: thread.id,
        key: `gm-call-${uuidv4()}`,
        revision: thread.revision,
        method: 'phone',
        mode: 'off',
      });
      if (!result.ok) {
        setStatus(result.message);
        return;
      }
      const calling = result.json?.calling as { calls?: Array<{ id?: string }> } | undefined;
      const started = calling?.calls?.[0]?.id ?? null;
      setCallId(started);
      setStatus('We’ll call your phone first, then connect you to the contact.');
    } finally {
      setBusy(false);
    }
  };

  const finish = async () => {
    if (!thread) {
      onClose();
      return;
    }
    setBusy(true);
    const next = await loadCallRecap({
      preview: owner.preview,
      locationId: owner.state.locationId,
      threadId: thread.id,
      callId,
      personName: name,
    });
    owner.rememberCallRecap(next);
    setRecap(next);
    setBusy(false);
  };

  return (
    <Sheet testID="call-sheet" visible={visible} title={recap ? 'Call recap' : 'Call'} onClose={onClose}>
      <Text style={styles.name}>{name}</Text>
      <Text style={styles.meta}>{phone || 'No phone on file'}</Text>
      {!recap ? (
        <>
          <Text testID="call-status" style={styles.status}>{status}</Text>
          <Text testID="call-help" style={styles.help}>{CALL_SHEET_HELP} After the call ends, the recap and follow-up draft appear here. Nothing is sent automatically.</Text>
          <PrimaryButton testID="call-start" label={busy ? 'Starting…' : 'Start call'} onPress={() => { void start(); }} />
          <View style={styles.gap} />
          <QuietButton testID="call-done" label="Call ended" onPress={() => { void finish(); }} />
        </>
      ) : (
        <View testID="call-recap">
          <Text testID="call-recap-summary" style={styles.status}>{recap.summary}</Text>
          <Text testID="call-recap-outcome" style={styles.meta}>Outcome: {recap.outcome}</Text>
          <Text testID="call-recap-followup" style={styles.help}>{recap.followUp}</Text>
          <Text style={styles.help}>The follow-up is a draft only. It is not sent until you press Send in Messages.</Text>
          <PrimaryButton
            testID="call-followup-draft"
            label="Use follow-up as draft"
            onPress={() => {
              onFollowUp?.(recap.followUp);
              onClose();
            }}
          />
          <View style={styles.gap} />
          <QuietButton testID="call-close" label="Close" onPress={onClose} />
        </View>
      )}
    </Sheet>
  );
}

function makeStyles(palette: OwnerPalette) {
  return StyleSheet.create({
    name: { fontFamily: fontFamilies.interBold, fontSize: 20, color: palette.ink },
    meta: { marginTop: 4, fontFamily: fontFamilies.interRegular, color: palette.secondary },
    status: { marginTop: 12, fontFamily: fontFamilies.interSemiBold, color: palette.ink },
    help: { marginTop: 8, marginBottom: 12, fontFamily: fontFamilies.interRegular, color: palette.muted, lineHeight: 20 },
    gap: { height: 8 },
  });
}
