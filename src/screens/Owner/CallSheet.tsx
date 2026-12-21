import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { loadCallRecap, type CallRecap } from '@/owner/callRecap';
import { CALL_SHEET_HELP } from '@/owner/callCopy';
import { liveStartCall } from '@/owner/live';
import { portalSend } from '@/owner/moneyLive';
import { errorMessage } from '@/utils/error';
import type { MessageThread } from '@/owner/types';
import { useOwner } from '@/owner/workspace';
import { type OwnerPalette } from '@/theme/ownerBright';
import { useOwnerPalette } from '@/theme/ownerTheme';
import { fontFamilies } from '@/theme';
import { Sheet } from './chrome';
import { PrimaryButton, QuietButton } from './moneyUi';

const CALL_TIMEOUT_MS = 10_000;

function callingHelp(message: string): string {
  const lower = message.toLowerCase();
  if (lower.includes('handset') || lower.includes('staff phone') || lower.includes('your phone')) {
    return `${message} Add the staff handset in front-desk calling settings, then try again.`;
  }
  if (lower.includes('twilio') || lower.includes('not connected') || lower.includes('calling')) {
    return `${message} Check Twilio and the location calling setup on the front desk.`;
  }
  return message;
}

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
      return;
    }
    if (!thread) {
      setStatus('Open this person’s conversation first so the call can be logged.');
      return;
    }
    if (!phone.trim()) {
      setStatus('No phone number is on file for this person. Add a number before calling.');
    }
  }, [visible, thread, phone]);

  const start = async () => {
    if (!thread) {
      setStatus('Open this person’s conversation first so the call can be logged.');
      return;
    }
    if (!phone.trim()) {
      setStatus('No phone number is on file for this person. Add a number before calling.');
      return;
    }
    if (owner.preview) {
      setCallId(`preview-${thread.id}`);
      setStatus('Preview call started. No customer was called.');
      return;
    }
    setBusy(true);
    setStatus('Starting the call…');
    try {
      const locationId = owner.today?.locationId ?? owner.state.locationId;
      await Promise.race([
        liveStartCall(locationId, thread.id, thread.revision),
        new Promise<never>((_, reject) => {
          setTimeout(() => reject(new Error('The call did not start in time. Check the staff handset and Twilio setup.')), CALL_TIMEOUT_MS);
        }),
      ]);
      const result = await portalSend(
        'GET',
        `/api/crm/calls?location_id=${encodeURIComponent(locationId)}&thread_id=${encodeURIComponent(thread.id)}`,
        undefined,
        CALL_TIMEOUT_MS,
      );
      if (!result.ok) {
        setStatus(callingHelp(result.message));
        return;
      }
      const calling = result.json?.calling as { calls?: Array<{ id?: string }> } | undefined;
      setCallId(calling?.calls?.[0]?.id ?? null);
      setStatus(CALL_SHEET_HELP);
    } catch (error) {
      setStatus(callingHelp(errorMessage(error)));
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
    try {
      const next = await Promise.race([
        loadCallRecap({
          preview: owner.preview,
          locationId: owner.state.locationId,
          threadId: thread.id,
          callId,
          personName: name,
        }),
        new Promise<CallRecap>((resolve) => {
          setTimeout(() => resolve({
            callId: callId ?? '',
            threadId: thread.id,
            personName: name,
            summary: 'The call recap took too long to load. Nothing was sent.',
            outcome: 'Call ended',
            followUp: 'Draft a follow-up in Messages if you want to reply.',
            atLabel: 'Just now',
          }), CALL_TIMEOUT_MS);
        }),
      ]);
      owner.rememberCallRecap(next);
      setRecap(next);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet testID="call-sheet" visible={visible} title={recap ? 'Call recap' : 'Call'} onClose={onClose}>
      <Text style={styles.name}>{name}</Text>
      <Text style={styles.meta}>{phone || 'No phone on file'}</Text>
      {!recap ? (
        <>
          <Text testID="call-status" style={styles.status}>{status}</Text>
          <Text testID="call-help" style={styles.help}>{CALL_SHEET_HELP} After the call ends, the recap and follow-up draft appear here. Nothing is sent automatically.</Text>
          <PrimaryButton testID="call-start" label={busy ? 'Starting…' : 'Start call'} disabled={busy} onPress={() => { void start(); }} />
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
    meta: { marginTop: 4, fontFamily: fontFamilies.interRegular, fontSize: 14, color: palette.secondary },
    status: { marginTop: 12, fontFamily: fontFamilies.interSemiBold, fontSize: 15, color: palette.ink },
    help: { marginTop: 8, marginBottom: 12, fontFamily: fontFamilies.interRegular, fontSize: 14, color: palette.muted, lineHeight: 20 },
    gap: { height: 8 },
  });
}
