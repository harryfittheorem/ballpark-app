import { Mic } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { askPortalAssistant, decideAssistantConfirmation, type AssistantAnswer } from '@/owner/askAssistant';
import { useOwner } from '@/owner/workspace';
import { startVoiceInput, VOICE_LISTENING, VOICE_UNAVAILABLE, voiceInputAvailable } from '@/owner/voiceInput';
import { ownerHit, type OwnerPalette } from '@/theme/ownerBright';
import { useOwnerPalette } from '@/theme/ownerTheme';
import { fontFamilies } from '@/theme';

import { Sheet } from './chrome';
import { PrimaryButton, QuietButton } from './moneyUi';

/**
 * Floating Ask bar for owners and location managers.
 * Questions go to the same portal assistant as the web Ask bar.
 * Most changes run right away. Payments, refunds and cancellations show one
 * card first, and only its button runs them.
 */
export function AskBar() {
  const ownerBright = useOwnerPalette();
  const styles = useMemo(() => makeStyles(ownerBright), [ownerBright]);
  const owner = useOwner();
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [answer, setAnswer] = useState<AssistantAnswer | null>(null);

  const review = () => {
    if (busy) return;
    setBusy(true);
    void askPortalAssistant({
      question: draft,
      preview: owner.preview,
      state: owner.state,
    }).then((result) => {
      setBusy(false);
      setAnswer(result);
    });
  };

  const close = () => setAnswer(null);
  const card = answer?.confirmations[0];

  const decide = (decision: 'confirm' | 'decline') => {
    if (!card || busy) return;
    setBusy(true);
    const waiting = answer?.confirmations.slice(1) ?? [];
    void decideAssistantConfirmation({ id: card.id, decision, preview: owner.preview }).then((result) => {
      setBusy(false);
      const confirmations = [...result.confirmations, ...waiting];
      setAnswer({ ...result, confirmations, needsConfirmation: confirmations.length > 0 });
    });
  };

  const onMic = () => {
    setListening(true);
    if (!voiceInputAvailable() && process.env.EXPO_PUBLIC_OWNER_V2_QA === '1') {
      setAnswer({
        ok: false,
        answer: VOICE_UNAVAILABLE,
        pendingActions: [],
        confirmations: [],
        needsConfirmation: false,
        error: VOICE_UNAVAILABLE,
      });
      return;
    }
    startVoiceInput(
      (text) => {
        setListening(false);
        setDraft(text);
      },
      (message) => {
        setListening(false);
        setAnswer({
          ok: false,
          answer: message,
          pendingActions: [],
          confirmations: [],
          needsConfirmation: false,
          error: message,
        });
      },
      () => setListening(true),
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
          onSubmitEditing={() => review()}
          placeholder="Ask or do anything…"
          placeholderTextColor={ownerBright.muted}
          style={styles.input}
          returnKeyType="send"
        />
        <Pressable
          testID="ask-go"
          accessibilityRole="button"
          accessibilityLabel="Ask"
          onPress={() => review()}
          style={styles.go}
        >
          <Text style={styles.goText}>{busy ? '…' : 'Go'}</Text>
        </Pressable>
      </View>
      {listening ? <Text testID="ask-voice-state" style={styles.listening}>{VOICE_LISTENING}</Text> : null}
      <Sheet testID="ask-sheet" visible={answer != null} title={card?.action ?? 'Ask'} onClose={close}>
        {draft ? <Text testID="ask-quote" style={styles.quote}>“{draft}”</Text> : null}
        <Text testID={answer?.error ? 'ask-error' : 'ask-summary'} style={styles.summary}>
          {answer?.error || answer?.answer}
        </Text>
        {card ? (
          <>
            {([['For', card.person], ['Location', card.location], ['Amount', card.amount]] as const).map(([label, value]) => (
              value ? <Text key={label} testID={`ask-card-${label.toLowerCase()}`} style={styles.detail}>{label}: {value}</Text> : null
            ))}
            <Text testID="ask-consequence" style={styles.summary}>{card.consequence}</Text>
            <View style={styles.actions}>
              <View style={styles.action}><QuietButton testID="ask-cancel" label="Don’t do it" onPress={() => decide('decline')} /></View>
            </View>
            <PrimaryButton testID="ask-confirm" label={busy ? 'Working…' : card.confirmLabel} onPress={() => decide('confirm')} />
          </>
        ) : (
          <QuietButton testID="ask-dismiss" label="Close" onPress={close} />
        )}
      </Sheet>
    </View>
  );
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
  listening: { marginTop: 6, marginLeft: 8, fontFamily: fontFamilies.interMedium, color: ownerBright.secondary, fontSize: 13 },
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
  detail: { fontFamily: fontFamilies.interSemiBold, fontSize: 14, lineHeight: 20, color: ownerBright.ink, marginBottom: 4 },
  actions: { flexDirection: 'row', gap: 8, marginBottom: 10 },
  action: { flex: 1 },
});
}
