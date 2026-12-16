/**
 * Web YouTube embed: a lazy, responsive 16:9 iframe on
 * youtube-nocookie.com. Used by the Drills tab and the training player.
 */

import { createElement } from 'react';
import { StyleSheet, View } from 'react-native';

import { youtubeNocookieEmbedUrl } from '@/data/officialMlbVideos';
import { colors } from '@/theme';

interface YoutubeEmbedProps {
  youtubeId: string;
  title: string;
}

export function YoutubeEmbed({ youtubeId, title }: YoutubeEmbedProps) {
  const src = youtubeNocookieEmbedUrl(youtubeId);
  return (
    <View style={styles.frame}>
      {createElement('iframe', {
        src,
        title,
        loading: 'lazy',
        allow:
          'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen',
        allowFullScreen: true,
        referrerPolicy: 'strict-origin-when-cross-origin',
        style: {
          position: 'absolute',
          top: 0,
          left: 0,
          width: '100%',
          height: '100%',
          border: 0,
        },
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    width: '100%',
    aspectRatio: 16 / 9,
    position: 'relative',
    backgroundColor: colors.darkest,
    overflow: 'hidden',
  },
});
