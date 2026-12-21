import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { loadCallRecap, type CallRecap } from '@/owner/callRecap';
import { CALL_SHEET_HELP, formatCallingHelp } from '@/owner/callCopy';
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
  const [checking, setChecking] = useState(false);
  const [phoneReady, setPhoneReady] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [callStarted, setCallStarted] = useState(false);
  const [callId, setCallId] = useState<string | null>(null);
  const [recap, setRecap] = useState<CallRecap | null>(null);

  useEffect(() => {
    if (!visible) {
      setStatus('Ready to call through the front desk.');
      setChecking(false);
      setPhoneReady(null);
      setBusy(false);
      setCallStarted(false);
      setCallId(null);
      setRecap(null);
      return;
    }
    if (!thread) {
      setPhoneReady(false);
      setStatus('Open this person’s conversation first so the call can be logged.');
      return;
    }
    if (!phone.trim()) {
      setPhoneReady(false);
      setStatus('No phone number is on file for this person. Add a number before calling.');
      return;
    }
    if (owner.preview) {
      setPhoneReady(true);
      setStatus('Ready to call through the front desk.');
      return;
    }

    let cancelled = false;
    const locationId = owner.today?.locationId ?? owner.state.locationId;
    setChecking(true);
    setPhoneReady(null);
    setStatus('Checking calling readiness…');

    void portalSend(
      'GET',
      `/api/crm/calls?location_id=${encodeURIComponent(locationId)}&thread_id=${encodeURIComponent(thread.id)}`,
      undefined,
      CALL_TIMEOUT_MS,
    ).then((result) => {
      if (cancelled) return;
      if (!result.ok) {
        setPhoneReady(false);
        setStatus(formatCallingHelp(result.message));
        return;
      }
      const calling = result.json?.calling as {
        methods?: { phone?: { ready?: boolean; reason?: string | null } };
      } | undefined;
      const phoneMethod = calling?.methods?.phone;
      if (phoneMethod && phoneMethod.ready === false) {
        setPhoneReady(false);
        setStatus(formatCallingHelp(phoneMethod.reason || 'Calling is not ready for this contact.'));
        return;
      }
      setPhoneReady(true);
      setStatus('Ready to call through the front desk.');
    }).catch((error) => {
      if (cancelled) return;
      setPhoneReady(false);
      setStatus(formatCallingHelp(errorMessage(error)));
    }).finally(() => {
      if (!cancelled) setChecking(false);
    });

    return () => {
      cancelled = true;
    };
  }, [visible, thread, phone, owner.preview, owner.today?.locationId, owner.state.locationId]);

  const start = async () => {
    if (!thread) {
      setStatus('Open this person’s conversation first so the call can be logged.');
      return;
    }
    if (!phone.trim()) {
      setStatus('No phone number is on file for this person. Add a number before calling.');
      return;
    }
    if (phoneReady === false) return;
    if (owner.preview) {
      setCallId(`preview-${thread.id}`);
      setCallStarted(true);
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
        setStatus(formatCallingHelp(result.message));
        return;
      }
      const calling = result.json?.calling as { calls?: Array<{ id?: string }> } | undefined;
      setCallId(calling?.calls?.[0]?.id ?? null);
      setCallStarted(true);
      setStatus(CALL_SHEET_HELP);
    } catch (error) {
      setStatus(formatCallingHelp(errorMessage(error)));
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
          <PrimaryButton
            testID="call-start"
            label={busy ? 'Starting…' : checking ? 'Checking…' : 'Start call'}
            disabled={busy || checking || !thread || !phone.trim() || phoneReady === false}
            onPress={() => { void start(); }}
          />
          <View style={styles.gap} />
          {callStarted ? (
            <QuietButton testID="call-done" label="Call ended" onPress={() => { void finish(); }} />
          ) : (
            <QuietButton testID="call-close" label="Close" onPress={onClose} />
          )}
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
