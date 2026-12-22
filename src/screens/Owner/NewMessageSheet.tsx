import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { findThreadForMember } from '@/owner/comms';
import { memberMatches } from '@/owner/logic';
import { peopleDirectory } from '@/owner/people';
import type { MemberProfile } from '@/owner/types';
import { useOwner } from '@/owner/workspace';
import { fontFamilies } from '@/theme';
import { ownerHit, type OwnerPalette } from '@/theme/ownerBright';
import { useOwnerPalette } from '@/theme/ownerTheme';

import { Avatar, Sheet } from './chrome';

export function NewMessageSheet({
  visible,
  onClose,
  onOpened,
}: {
  visible: boolean;
  onClose: () => void;
  onOpened: (threadId: string) => void;
}) {
  const owner = useOwner();
  const palette = useOwnerPalette();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const [query, setQuery] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) {
      setQuery('');
      setBusyId(null);
      setError(null);
    }
  }, [visible]);

  const people = useMemo(() => peopleDirectory(owner.state), [owner.state]);
  const filtered = useMemo(
    () => people.filter((person) => memberMatches(person, query, null)).slice(0, 60),
    [people, query],
  );

  const handlePick = async (person: MemberProfile) => {
    if (busyId) return;
    setBusyId(person.id);
    setError(null);
    const result = await owner.startConversation(person);
    setBusyId(null);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    onClose();
    onOpened(result.threadId);
  };

  return (
    <Sheet
      visible={visible}
      title="New Message"
      testID="new-message-sheet"
      onClose={onClose}
      header={
        <View style={styles.headerWrap}>
          <TextInput
            testID="new-message-search"
            value={query}
            onChangeText={setQuery}
            placeholder="Search members, parents, or leads..."
            placeholderTextColor={palette.muted}
            style={styles.search}
            autoCorrect={false}
          />
          {error ? <Text testID="new-message-error" style={styles.error}>{error}</Text> : null}
        </View>
      }
    >
      {filtered.length === 0 ? (
        <Text style={styles.empty}>
          {people.length === 0
            ? 'No members or leads are loaded for this location yet.'
            : 'No matching members or leads.'}
        </Text>
      ) : (
        filtered.map((person) => {
          const existing = findThreadForMember(owner.state.threads, person);
          const isLead = person.contactKind === 'lead';
          // An "@" search matched on email (or a name), so show the email.
          const emailHit = query.includes('@') ? person.email : null;
          const subtitle = [
            !isLead && person.parentName && person.parentName !== person.name ? `Parent: ${person.parentName}` : null,
            emailHit || person.phone || (!isLead ? 'In-app chat' : 'No phone'),
          ].filter(Boolean).join(' · ');
          const channelLabel = existing?.channel || (person.phone ? 'SMS' : 'App');
          const busy = busyId === person.id;
          return (
            <Pressable
              key={person.id}
              testID={`pick-contact-${person.id}`}
              accessibilityRole="button"
              disabled={!!busyId}
              onPress={() => void handlePick(person)}
              style={styles.row}
            >
              <Avatar initials={person.initials} gold={isLead} />
              <View style={styles.copy}>
                <View style={styles.nameRow}>
                  <Text style={styles.name} numberOfLines={1}>{person.name}</Text>
                  <Text style={[styles.badge, isLead ? styles.leadBadge : styles.memberBadge]}>
                    {isLead ? 'Lead' : 'Member'}
                  </Text>
                </View>
                <Text style={styles.meta} numberOfLines={emailHit ? 2 : 1}>{subtitle}</Text>
              </View>
              <Text style={[styles.channelBadge, channelLabel === 'App' ? styles.channelApp : styles.channelSms]}>
                {busy ? 'Opening…' : channelLabel}
              </Text>
            </Pressable>
          );
        })
      )}
    </Sheet>
  );
}

function makeStyles(palette: OwnerPalette) {
  return StyleSheet.create({
    headerWrap: { gap: 8 },
    search: {
      minHeight: ownerHit.row,
      borderRadius: 16,
      backgroundColor: palette.search,
      paddingHorizontal: 14,
      fontFamily: fontFamilies.interRegular,
      fontSize: 16,
      color: palette.ink,
    },
    error: {
      fontFamily: fontFamilies.interMedium,
      fontSize: 13,
      color: palette.danger,
    },
    empty: {
      paddingVertical: 20,
      textAlign: 'center',
      fontFamily: fontFamilies.interRegular,
      color: palette.muted,
    },
    row: {
      minHeight: 64,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingVertical: 8,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: palette.hairline,
    },
    copy: { flex: 1, minWidth: 0 },
    nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    name: { flexShrink: 1, fontFamily: fontFamilies.interBold, fontSize: 15, color: palette.ink },
    meta: { marginTop: 2, fontFamily: fontFamilies.interRegular, fontSize: 13, color: palette.muted },
    badge: {
      overflow: 'hidden',
      borderRadius: 999,
      paddingHorizontal: 7,
      paddingVertical: 2,
      fontFamily: fontFamilies.interSemiBold,
      fontSize: 11,
    },
    leadBadge: { backgroundColor: palette.champagne, color: palette.warning },
    memberBadge: { backgroundColor: palette.quiet, color: palette.secondary },
    channelBadge: {
      overflow: 'hidden',
      borderRadius: 999,
      paddingHorizontal: 9,
      paddingVertical: 4,
      fontFamily: fontFamilies.interSemiBold,
      fontSize: 11,
    },
    channelSms: { backgroundColor: palette.champagne, color: palette.ink },
    channelApp: { backgroundColor: palette.successBg, color: palette.success },
  });
}
