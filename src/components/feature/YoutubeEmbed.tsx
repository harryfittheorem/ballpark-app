/**
 * Native YouTube embed. Wraps the official youtube-nocookie.com iframe
 * inside a WebView with a valid HTTPS baseUrl and Referrer-Policy so
 * YouTube receives the required HTTP Referer header (avoiding Error 153
 * on iOS WKWebView and Android WebView). Video bytes stay on YouTube.
 */

import { useState } from 'react';
import { ActivityIndicator, Image, StyleSheet, View } from 'react-native';
import { WebView } from 'react-native-webview';

import { youtubeNocookieEmbedUrl, youtubeThumbnailUrl } from '@/data/officialMlbVideos';
import { colors } from '@/theme';

const EMBED_ORIGIN = 'https://ih.fittcoaching.ai';

interface YoutubeEmbedProps {
  youtubeId: string;
  title: string;
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function YoutubeEmbed({ youtubeId, title }: YoutubeEmbedProps) {
  const [loaded, setLoaded] = useState(false);
  const src = `${youtubeNocookieEmbedUrl(youtubeId)}&origin=${encodeURIComponent(EMBED_ORIGIN)}`;
  const safeTitle = escapeHtmlAttr(title);
  const thumbUri = youtubeThumbnailUrl(youtubeId, 'hqdefault');

  const html = `<!DOCTYPE html>
<html>
  <head>
    <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
    <style>
      html, body {
        margin: 0;
        padding: 0;
        width: 100%;
        height: 100%;
        background: #0D0D0D;
        overflow: hidden;
      }
      iframe {
        position: absolute;
        top: 0;
        left: 0;
        width: 100%;
        height: 100%;
        border: 0;
      }
    </style>
  </head>
  <body>
    <iframe
      src="${src}"
      title="${safeTitle}"
      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
      allowfullscreen
      referrerpolicy="strict-origin-when-cross-origin"
    ></iframe>
  </body>
</html>`;

  return (
    <View style={styles.frame} accessibilityLabel={title}>
      <WebView
        source={{ html, baseUrl: EMBED_ORIGIN }}
        style={styles.web}
        allowsFullscreenVideo
        allowsInlineMediaPlayback
        mediaPlaybackRequiresUserAction={false}
        javaScriptEnabled
        domStorageEnabled
        scrollEnabled={false}
        bounces={false}
        originWhitelist={['https://*', 'about:*']}
        setSupportMultipleWindows={false}
        onLoadEnd={() => setLoaded(true)}
      />
      {!loaded ? (
        <View style={styles.loadingOverlay} pointerEvents="none">
          <Image source={{ uri: thumbUri }} style={StyleSheet.absoluteFill} resizeMode="cover" />
          <View style={styles.loadingScrim}>
            <ActivityIndicator color={colors.gold} />
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    width: '100%',
    aspectRatio: 16 / 9,
    backgroundColor: colors.darkest,
    overflow: 'hidden',
    position: 'relative',
  },
  web: {
    flex: 1,
    backgroundColor: colors.darkest,
  },
  loadingOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: colors.darkest,
  },
  loadingScrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0, 0, 0, 0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
