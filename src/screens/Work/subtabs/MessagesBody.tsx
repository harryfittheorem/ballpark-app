import { useNavigation } from '@react-navigation/native';
import * as ImagePicker from 'expo-image-picker';
import { Camera, MessageCircle, PlayCircle, Send } from 'lucide-react-native';
import { useCallback, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { SkeletonBubbles } from '@/components/ui/Skeleton';
import { createMuxUpload } from '@/api/mux';
import type { ThreadMessage } from '@/api/parentMessages';
import { useToast } from '@/components/ui';
import { useAuth } from '@/hooks/useAuth';
import { useSelectedKid } from '@/hooks/useSelectedKid';
import {
  useFacilityMessageThread,
  useLocationGmForParent,
  useSendParentMessage,
} from '@/hooks/useParentMessages';
import type { WorkStackScreenProps } from '@/navigation/types';
import { colors, fontFamilies, fontSizes, radius, spacing, tracking } from '@/theme';
import { errorMessage } from '@/utils/error';
import { uploadVideoToMux } from '@/utils/uploadVideo';

type Nav = WorkStackScreenProps<'WorkHome'>['navigation'];

const FACILITY_NAME = 'Infinite Hitting';
const POSTER_WIDTH = 480;
const muxPoster = (id: string) =>
  `https://image.mux.com/${id}/thumbnail.jpg?width=${POSTER_WIDTH}`;

export default function MessagesBody() {
  const navigation = useNavigation<Nav>();
  const { showToast } = useToast();
  const { user } = useAuth();
  const { family, kid } = useSelectedKid();

  const {
    data: locationGm,
    isPending: gmPending,
    isError: gmError,
    error: gmErrorObj,
    refetch: refetchGm,
  } = useLocationGmForParent(family?.primary_location_id);

  const gmUserId = locationGm?.userId ?? null;

  const {
    data: messages,
    isPending: threadPending,
    isError: threadError,
    error: threadErrorObj,
    refetch: refetchThread,
  } = useFacilityMessageThread(kid?.id);

  const sendMutation = useSendParentMessage(
    kid && gmUserId ? { kidId: kid.id, coachUserId: gmUserId } : null,
  );

  const [draft, setDraft] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadPct, setUploadPct] = useState(0);
  const idemKeyRef = useRef<string | null>(null);

  const onPickAndSendVideo = useCallback(async () => {
    if (uploading) return;
    if (!kid || !family || !gmUserId) {
      showToast('Messaging is not available until a General Manager is assigned to your location.');
      return;
    }
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      showToast('Photo library permission is required to send a video.');
      return;
    }
    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['videos'],
      allowsEditing: false,
      quality: 1,
    });
    if (picked.canceled || !picked.assets?.[0]) return;
    const asset = picked.assets[0];
    setUploading(true);
    setUploadPct(0);
    try {
      if (!idemKeyRef.current) {
        idemKeyRef.current = `pmsg-${kid.id}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      }
      const { upload_url, video_id } = await createMuxUpload(
        idemKeyRef.current,
        'parent_to_coach',
      );
      const { promise } = uploadVideoToMux({
        uploadUrl: upload_url,
        fileUri: asset.uri,
        contentType: asset.mimeType ?? 'video/mp4',
        onProgress: (f) => setUploadPct(Math.round(f * 100)),
      });
      await promise;
      await new Promise<void>((resolve, reject) => {
        sendMutation.mutate(
          {
            videoId: video_id,
            recipientFamilyId: family.id,
            recipientKidId: kid.id,
            recipientCoachUserId: gmUserId,
            label: null,
            senderDisplay: null,
            messageText: null,
          },
          { onSuccess: () => resolve(), onError: (e) => reject(e) },
        );
      });
      idemKeyRef.current = null;
      showToast(`Video sent — ${FACILITY_NAME} will see it once it finishes processing.`);
    } catch (err) {
      idemKeyRef.current = null;
      showToast(errorMessage(err));
    } finally {
      setUploading(false);
      setUploadPct(0);
    }
  }, [uploading, kid, family, gmUserId, sendMutation, showToast]);

  // Navigate within the Work stack so pressing X returns here, not Home.
  const onPlayCoachVideo = useCallback(
    (messageId: string) => navigation.navigate('VideoPlayback', { messageId }),
    [navigation],
  );

  const onSend = () => {
    const text = draft.trim();
    if (!text) return;
    if (!kid || !family || !gmUserId) {
      showToast('Messaging is not available until a General Manager is assigned to your location.');
      return;
    }
    sendMutation.mutate(
      {
        videoId: null,
        recipientFamilyId: family.id,
        recipientKidId: kid.id,
        recipientCoachUserId: gmUserId,
        label: null,
        senderDisplay: null,
        messageText: text,
      },
      {
        onSuccess: () => {
          setDraft('');
        },
        onError: (err) => {
          showToast(errorMessage(err));
        },
      },
    );
  };

  if (!kid) {
    return (
      <View style={styles.centered}>
        <Text style={styles.muted}>Add a kid to start messaging {FACILITY_NAME}.</Text>
      </View>
    );
  }

  // Keyboard avoidance is handled by the parent WorkScreen's
  // KeyboardAvoidingView, so this component is a plain View.
  return (
    <View style={styles.flex}>
      <View style={styles.headerRow}>
        <Text style={styles.headerName}>{FACILITY_NAME.toUpperCase()}</Text>
        {locationGm?.locationName ? (
          <Text style={styles.headerSub}>{locationGm.locationName}</Text>
        ) : null}
      </View>

      <View style={styles.flex}>
        {gmPending || (threadPending && !!gmUserId) ? (
          <View style={{ padding: spacing['2xl'] }}><SkeletonBubbles /></View>
        ) : gmError ? (
          <View style={styles.centered}>
            <Text style={styles.errorText}>{errorMessage(gmErrorObj)}</Text>
            <Pressable onPress={() => refetchGm()}>
              <Text style={styles.retry}>RETRY</Text>
            </Pressable>
          </View>
        ) : !gmUserId ? (
          <View style={styles.centered}>
            <MessageCircle size={36} color={colors.goldDeep} />
            <Text style={styles.emptyTitle}>NO GENERAL MANAGER ASSIGNED</Text>
            <Text style={styles.muted}>
              Messaging isn&rsquo;t set up for your location yet. Ask {FACILITY_NAME} staff to assign a General Manager to your location.
            </Text>
          </View>
        ) : threadError ? (
          <View style={styles.centered}>
            <Text style={styles.errorText}>{errorMessage(threadErrorObj)}</Text>
            <Pressable onPress={() => refetchThread()}>
              <Text style={styles.retry}>RETRY</Text>
            </Pressable>
          </View>
        ) : (messages ?? []).length === 0 ? (
          <View style={styles.centered}>
            <MessageCircle size={36} color={colors.goldDeep} />
            <Text style={styles.emptyTitle}>Say hi to Infinite Hitting.</Text>
            <Text style={styles.muted}>
              Send a quick text or a video — game footage, a swing check, or a question.
            </Text>
          </View>
        ) : (
          // inverted FlatList: index 0 renders at the bottom.
          // Data must be newest-first so the latest message sits at the bottom.
          <FlatList
            data={[...(messages ?? [])].reverse()}
            inverted
            keyExtractor={(m) => m.id}
            contentContainerStyle={styles.threadContent}
            renderItem={({ item }) => (
              <Bubble
                message={item}
                isSelf={!!user && item.senderUserId === user.id}
                onPlayCoachVideo={onPlayCoachVideo}
              />
            )}
          />
        )}
      </View>

      {uploading ? (
        <View style={styles.uploadBar}>
          <ActivityIndicator color={colors.gold} />
          <Text style={styles.uploadText}>Uploading video… {uploadPct}%</Text>
        </View>
      ) : null}
      <View style={styles.composer}>
        <Pressable
          onPress={onPickAndSendVideo}
          disabled={uploading || !gmUserId}
          style={({ pressed }) => [
            styles.iconBtn,
            (uploading || !gmUserId) && { opacity: 0.4 },
            pressed && { opacity: 0.85 },
          ]}
          accessibilityRole="button"
          accessibilityLabel="Send a video"
        >
          <Camera size={20} color={colors.gold} />
        </Pressable>
        <TextInput
          value={draft}
          onChangeText={setDraft}
          placeholder={`Message ${FACILITY_NAME}…`}
          placeholderTextColor={colors.textMuted}
          multiline
          style={styles.input}
          editable={!sendMutation.isPending && !!gmUserId}
        />
        <Pressable
          onPress={onSend}
          disabled={!draft.trim() || sendMutation.isPending || !gmUserId}
          style={({ pressed }) => [
            styles.sendBtn,
            (!draft.trim() || sendMutation.isPending || !gmUserId) && { opacity: 0.4 },
            pressed && { opacity: 0.85 },
          ]}
          accessibilityRole="button"
          accessibilityLabel="Send message"
        >
          <Send size={18} color={colors.dark} />
        </Pressable>
      </View>
    </View>
  );
}

function Bubble({
  message,
  isSelf,
  onPlayCoachVideo,
}: {
  message: ThreadMessage;
  isSelf: boolean;
  onPlayCoachVideo: (messageId: string) => void;
}) {
  const align = isSelf ? 'flex-end' : 'flex-start';
  const bg = isSelf ? colors.gold : colors.dark;
  const fg = isSelf ? colors.dark : colors.textOnDark;
  const borderColor = isSelf ? colors.gold : colors.borderGold;
  const ready = message.video?.status === 'ready' && !!message.video.muxPlaybackId;

  return (
    <View style={{ alignItems: align, maxWidth: '88%', alignSelf: align }}>
      <View
        style={{
          backgroundColor: bg,
          borderRadius: radius['2xl'],
          borderTopRightRadius: isSelf ? 4 : radius['2xl'],
          borderTopLeftRadius: !isSelf ? 4 : radius['2xl'],
          padding: spacing['2xl'],
          borderWidth: 1,
          borderColor,
          gap: spacing.base,
        }}
      >
        {message.video ? (
          <Pressable
            onPress={ready ? () => onPlayCoachVideo(message.id) : undefined}
            disabled={!ready}
            style={styles.videoBubble}
          >
            {ready ? (
              <>
                <Image
                  source={{ uri: muxPoster(message.video.muxPlaybackId as string) }}
                  style={styles.videoImg}
                  resizeMode="cover"
                />
                <View style={styles.playOverlay}>
                  <PlayCircle size={36} color={colors.white} />
                </View>
              </>
            ) : (
              <Text style={[styles.muted, { color: colors.textLight }]}>
                {message.video.status === 'errored' ? 'Upload failed' : 'Processing video…'}
              </Text>
            )}
          </Pressable>
        ) : null}
        {message.label ? (
          <Text
            style={{
              fontFamily: fontFamilies.oswaldBold,
              fontSize: fontSizes.sm,
              letterSpacing: tracking.wider,
              color: isSelf ? colors.dark : colors.gold,
            }}
          >
            {message.label.replace(/_/g, ' ').toUpperCase()}
          </Text>
        ) : null}
        {message.messageText ? (
          <Text
            style={{ color: fg, fontFamily: fontFamilies.interRegular, fontSize: fontSizes.lg }}
          >
            {message.messageText}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing['4xl'],
    gap: spacing.lg,
  },
  muted: {
    color: colors.textLight,
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.md,
    textAlign: 'center',
  },
  errorText: {
    color: colors.danger,
    fontFamily: fontFamilies.interMedium,
    textAlign: 'center',
  },
  retry: {
    color: colors.gold,
    fontFamily: fontFamilies.oswaldBold,
    marginTop: spacing.lg,
  },
  emptyTitle: {
    color: colors.textOnDark,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.xl,
    letterSpacing: tracking.wide,
    textAlign: 'center',
  },
  headerRow: {
    paddingHorizontal: spacing['3xl'],
    paddingVertical: spacing.lg,
    borderBottomWidth: 1,
    borderColor: colors.border,
  },
  headerName: {
    color: colors.textOnDark,
    fontFamily: fontFamilies.oswaldBold,
    fontSize: fontSizes.lg,
    letterSpacing: tracking.wide,
  },
  headerSub: {
    color: colors.textLight,
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.sm,
    marginTop: 2,
  },
  threadContent: {
    padding: spacing['3xl'],
    gap: spacing['2xl'],
  },
  videoBubble: {
    width: 240,
    aspectRatio: 16 / 9,
    borderRadius: radius.lg,
    overflow: 'hidden',
    backgroundColor: colors.darker,
    alignItems: 'center',
    justifyContent: 'center',
  },
  videoImg: { width: '100%', height: '100%' },
  playOverlay: {
    position: 'absolute',
    inset: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: spacing.base,
    padding: spacing['2xl'],
    borderTopWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.darker,
  },
  iconBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.dark,
    borderWidth: 1,
    borderColor: colors.border,
  },
  input: {
    flex: 1,
    maxHeight: 110,
    paddingHorizontal: spacing['2xl'],
    paddingVertical: spacing.lg,
    borderRadius: radius['2xl'],
    backgroundColor: colors.dark,
    borderWidth: 1,
    borderColor: colors.border,
    color: colors.textOnDark,
    fontFamily: fontFamilies.interRegular,
    fontSize: fontSizes.lg,
  },
  sendBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.gold,
    alignItems: 'center',
    justifyContent: 'center',
  },
  uploadBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    paddingHorizontal: spacing['3xl'],
    paddingVertical: spacing.base,
    backgroundColor: colors.dark,
    borderTopWidth: 1,
    borderColor: colors.border,
  },
  uploadText: {
    color: colors.gold,
    fontFamily: fontFamilies.interMedium,
    fontSize: fontSizes.sm,
  },
});
