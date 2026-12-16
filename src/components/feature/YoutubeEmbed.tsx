/**
 * Native YouTube embed. The official player is loaded from
 * youtube-nocookie.com inside a WebView (the native equivalent of the
 * iframe used on web). Video bytes stay on YouTube.
 */

import { StyleSheet, View } from 'react-native';
import { WebView } from 'react-native-webview';

import { youtubeNocookieEmbedUrl } from '@/data/officialMlbVideos';
import { colors } from '@/theme';

interface YoutubeEmbedProps {
  youtubeId: string;
  title: string;
}

export function YoutubeEmbed({ youtubeId, title }: YoutubeEmbedProps) {
  const src = youtubeNocookieEmbedUrl(youtubeId);
  return (
    <View style={styles.frame} accessibilityLabel={title}>
      <WebView
        source={{ uri: src }}
        style={styles.web}
        allowsFullscreenVideo
        allowsInlineMediaPlayback
        mediaPlaybackRequiresUserAction
        javaScriptEnabled
        domStorageEnabled
        originWhitelist={['https://*']}
        setSupportMultipleWindows={false}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    width: '100%',
    aspectRatio: 16 / 9,
    backgroundColor: colors.darkest,
    overflow: 'hidden',
  },
  web: {
    flex: 1,
    backgroundColor: colors.darkest,
  },
});
