import { Mic } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { reviewAsk, type AskCommand, type AskPreview } from '@/owner/ask';
import { useOwner } from '@/owner/workspace';
import { startVoiceInput, VOICE_UNAVAILABLE, voiceInputAvailable } from '@/owner/voiceInput';
import { ownerHit, type OwnerPalette } from '@/theme/ownerBright';
import { useOwnerPalette } from '@/theme/ownerTheme';
import { fontFamilies } from '@/theme';

import { Sheet } from './chrome';
import { PrimaryButton, QuietButton } from './moneyUi';

/**
 * Floating Ask bar for owners and location managers.
 * A mutating command only runs after Confirm. Cancel and Edit change nothing.
 */
export function AskBar() {
  const ownerBright = useOwnerPalette();
  const styles = useMemo(() => makeStyles(ownerBright), [ownerBright]);
  const owner = useOwner();
  const [draft, setDraft] = useState('');
  const [preview, setPreview] = useState<AskPreview | null>(null);

  const review = () => {
    setPreview(reviewAsk(draft, owner.state));
  };

  const close = () => setPreview(null);

  const confirm = () => {
    const command = preview?.command;
    if (!command || preview.kind !== 'confirm') return;
    setPreview(null);
    runCommand(owner, command);
  };

  const onMic = () => {
    if (!voiceInputAvailable()) {
      setPreview({
        kind: 'error',
        title: 'Voice input',
        quote: '',
        summary: VOICE_UNAVAILABLE,
        confirmLabel: null,
        command: null,
      });
      return;
    }
    startVoiceInput(
      (text) => setDraft(text),
      (message) => setPreview({
        kind: 'error',
        title: 'Voice input',
        quote: '',
        summary: message,
        confirmLabel: null,
        command: null,
      }),
    );
  };

  return (
    <View testID="ask-bar" accessibilityLabel={owner.hydration} style={styles.wrap}>
      <View style={styles.bar}>
        <Pressable
          testID="ask-mic"
          accessibilityRole="button"
          accessibilityLabel="Voice"
          onPress={onMic}
          style={styles.mic}
        >
          <Mic color={ownerBright.ink} size={18} strokeWidth={2.2} />
        </Pressable>
        <TextInput
          testID="ask-input"
          value={draft}
          onChangeText={setDraft}
          onSubmitEditing={review}
          placeholder="Ask or do anything…"
          placeholderTextColor={ownerBright.muted}
          style={styles.input}
          returnKeyType="send"
        />
        <Pressable
          testID="ask-go"
          accessibilityRole="button"
          accessibilityLabel="Review request"
          onPress={review}
          style={styles.go}
        >
          <Text style={styles.goText}>Go</Text>
        </Pressable>
      </View>
      <Sheet testID="ask-sheet" visible={preview != null} title={preview?.title ?? ''} onClose={close}>
        {preview?.quote ? <Text testID="ask-quote" style={styles.quote}>“{preview.quote}”</Text> : null}
        <Text testID={preview?.kind === 'error' ? 'ask-error' : 'ask-summary'} style={styles.summary}>
          {preview?.summary}
        </Text>
        {preview?.kind === 'confirm' ? (
          <>
            <View style={styles.actions}>
              <View style={styles.action}><QuietButton testID="ask-edit" label="Edit" onPress={close} /></View>
              <View style={styles.action}><QuietButton testID="ask-cancel" label="Cancel" onPress={close} /></View>
            </View>
            <PrimaryButton testID="ask-confirm" label={preview.confirmLabel ?? 'Confirm'} onPress={confirm} />
          </>
        ) : (
          <QuietButton testID="ask-dismiss" label="Close" onPress={close} />
        )}
      </Sheet>
    </View>
  );
}

function runCommand(owner: ReturnType<typeof useOwner>, command: AskCommand): void {
  switch (command.type) {
    case 'swap-coach':
      owner.assignCoach(command.sessionId, command.coachId);
      return;
    case 'book-member':
      owner.bookMember(command.sessionId, command.memberId);
      return;
    case 'retry-card':
      owner.retryFailedCharge(command.chargeId);
      return;
    case 'check-in':
      owner.checkIn(command.bookingId);
      return;
    case 'mark-no-show':
      owner.markNoShow(command.bookingId);
      return;
    case 'pause-member':
      owner.pauseMember(command.memberId);
      return;
    case 'cancel-session':
      owner.cancelSession(command.sessionId, command.refund);
      return;
    case 'cancel-spot':
      owner.cancelSpot(command.bookingId, command.refund);
      return;
    case 'promote':
      owner.promote(command.waitlistId);
      return;
    default: {
      const never: never = command;
      return never;
    }
  }
}

function makeStyles(ownerBright: OwnerPalette) {
  return StyleSheet.create({
  wrap: {
    width: '100%',
    maxWidth: 760,
    alignSelf: 'center',
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 4,
    backgroundColor: ownerBright.canvas,
  },
  bar: {
    minHeight: 56,
    borderRadius: 18,
    backgroundColor: ownerBright.card,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 6,
    paddingRight: 6,
    gap: 6,
    shadowColor: ownerBright.ink,
    shadowOpacity: 0.08,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 4 },
    elevation: 3,
  },
  mic: {
    width: ownerHit.min,
    height: ownerHit.min,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  input: {
    flex: 1,
    minHeight: ownerHit.min,
    fontFamily: fontFamilies.interMedium,
    fontSize: 15,
    color: ownerBright.ink,
  },
  go: {
    minWidth: 52,
    minHeight: ownerHit.min,
    paddingHorizontal: 12,
    borderRadius: 14,
    backgroundColor: ownerBright.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  goText: { fontFamily: fontFamilies.interBold, fontSize: 14, color: ownerBright.onInk },
  quote: {
    fontFamily: fontFamilies.interSemiBold,
    fontSize: 15,
    lineHeight: 22,
    color: ownerBright.ink,
    backgroundColor: ownerBright.champagne,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 10,
  },
  summary: {
    fontFamily: fontFamilies.interRegular,
    fontSize: 15,
    lineHeight: 22,
    color: ownerBright.secondary,
    marginBottom: 14,
  },
  actions: { flexDirection: 'row', gap: 8, marginBottom: 10 },
  action: { flex: 1 },
});
}
