/**
 * Official MLB and team YouTube embeds for the Drills tab.
 *
 * One list so a video can be swapped by editing this file. Every
 * `youtubeId` was checked with YouTube oEmbed
 * (https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=ID&format=json):
 * HTTP 200, and `author_url` is an official MLB or club channel.
 * Playback uses privacy-enhanced youtube-nocookie.com embeds — nothing
 * here is downloaded or re-hosted.
 *
 * Drills with no fitting official video are listed in
 * `UNMATCHED_DRILL_TITLES` and are not given a placeholder id.
 */

export const DUMMY_MUX_PLAYBACK_ID = 'DS00Spx1CV902MCtPj5WknGlR102V5HFkDe';

export type OfficialVideoCategory = 'hitting' | 'mlb_player' | 'fielding' | 'situational';

export type OfficialVideoLevel = 'beginner' | 'intermediate' | 'advanced';

export interface OfficialMlbVideo {
  /** Stable catalog id. Not a YouTube id. */
  id: string;
  /** Title shown on the drill card. */
  title: string;
  /** Title returned by YouTube oEmbed. */
  youtubeTitle: string;
  youtubeId: string;
  /** oEmbed author_name. */
  channel: string;
  /** oEmbed author_url. */
  channelUrl: string;
  category: OfficialVideoCategory;
  level: OfficialVideoLevel;
  featured?: boolean;
  /** Seed drill title this embed replaces, when it stands in for the Mux test asset. */
  replaces?: string;
}

/**
 * Seed drills that stay out of the catalog. No official MLB or team
 * instructional video fit the topic, so they are not given a placeholder.
 */
export const UNMATCHED_DRILL_TITLES = [
  'Pre-pitch breathing',
  'Visualizing the at-bat',
  'Bounce-back routine',
  'Reading a runner from first',
  'Hitting behind the runner',
] as const;

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;

export function isDummyMuxPlaybackId(id: string | null | undefined): boolean {
  return id === DUMMY_MUX_PLAYBACK_ID;
}

/** Privacy-enhanced embed URL. Rejects anything that is not a YouTube id. */
export function youtubeNocookieEmbedUrl(youtubeId: string): string {
  if (!YOUTUBE_ID.test(youtubeId)) {
    throw new Error(`Refusing to embed an invalid YouTube id: ${youtubeId}`);
  }
  return `https://www.youtube-nocookie.com/embed/${youtubeId}?playsinline=1&rel=0&modestbranding=1`;
}

/** Public YouTube thumbnail image URL (hqdefault is always available). */
export function youtubeThumbnailUrl(
  youtubeId: string,
  quality: 'hqdefault' | 'mqdefault' | 'sddefault' = 'hqdefault',
): string {
  if (!YOUTUBE_ID.test(youtubeId)) {
    throw new Error(`Refusing to build thumbnail for invalid YouTube id: ${youtubeId}`);
  }
  return `https://i.ytimg.com/vi/${youtubeId}/${quality}.jpg`;
}

/** Standard YouTube watch URL for opening in the YouTube app or browser. */
export function youtubeWatchUrl(youtubeId: string): string {
  if (!YOUTUBE_ID.test(youtubeId)) {
    throw new Error(`Refusing to build watch URL for invalid YouTube id: ${youtubeId}`);
  }
  return `https://www.youtube.com/watch?v=${youtubeId}`;
}

export const OFFICIAL_MLB_VIDEOS: readonly OfficialMlbVideo[] = [
  {
    id: 'tee-work-fundamentals',
    title: 'Tee work fundamentals',
    youtubeTitle: 'Braves Training Series | Hitting: Tee Drills with Brian Jordan',
    youtubeId: '9w62ZwV8y6o',
    channel: 'Atlanta Braves',
    channelUrl: 'https://www.youtube.com/@braves',
    category: 'hitting',
    level: 'beginner',
    featured: true,
    replaces: 'Tee work fundamentals',
  },
  {
    id: 'soft-toss-back-side',
    title: 'Soft toss to the back side',
    youtubeTitle: 'Braves Training Series | Hitting: Soft Toss Drill with Brian Jordan',
    youtubeId: 'bEMUFALRD3E',
    channel: 'Atlanta Braves',
    channelUrl: 'https://www.youtube.com/@braves',
    category: 'hitting',
    level: 'intermediate',
    replaces: 'Soft toss to the back side',
  },
  {
    id: 'front-foot-timing',
    title: 'Front foot timing drill',
    youtubeTitle: 'Your front leg at the plate',
    youtubeId: 'g9MhTZYIPS4',
    channel: 'MLB Network',
    channelUrl: 'https://www.youtube.com/@MLBNetwork',
    category: 'hitting',
    level: 'intermediate',
    replaces: 'Front foot timing drill',
  },
  {
    id: 'two-strike-approach',
    title: 'Two-strike approach',
    youtubeTitle:
      'Breaking down how Trea Turner changes his approach based on the count | MLB Central',
    youtubeId: 'EU_nDmWODCY',
    channel: 'MLB Network',
    channelUrl: 'https://www.youtube.com/@MLBNetwork',
    category: 'hitting',
    level: 'advanced',
    replaces: 'Two-strike approach',
  },
  {
    id: 'infield-ready-position',
    title: 'Infield ready position',
    youtubeTitle: 'Ready position in the infield',
    youtubeId: 'flXFcZwecUs',
    channel: 'MLB Network',
    channelUrl: 'https://www.youtube.com/@MLBNetwork',
    category: 'fielding',
    level: 'beginner',
    replaces: 'Infield ready position',
  },
  {
    id: 'outfield-reads',
    title: 'Outfield reads off the bat',
    youtubeTitle: 'Braves Training Series | Fielding: Fly Balls with Brian Jordan',
    youtubeId: 'b56Elv2AsLw',
    channel: 'Atlanta Braves',
    channelUrl: 'https://www.youtube.com/@braves',
    category: 'fielding',
    level: 'intermediate',
    replaces: 'Outfield reads off the bat',
  },
  {
    id: 'bunting-for-a-hit',
    title: 'Bunting for a hit',
    youtubeTitle: 'Mastering The Bunt With Juan Pierre',
    youtubeId: 'iZ68D5EGucw',
    channel: 'MLB Network',
    channelUrl: 'https://www.youtube.com/@MLBNetwork',
    category: 'situational',
    level: 'advanced',
    replaces: 'Bunting for a hit',
  },
  {
    id: 'aaron-judge-class',
    title: 'Class is in session with Aaron Judge',
    youtubeTitle: 'Class is in session with Aaron Judge',
    youtubeId: 'EoGutO-1fBU',
    channel: 'MLB',
    channelUrl: 'https://www.youtube.com/@MLB',
    category: 'mlb_player',
    level: 'beginner',
    featured: true,
  },
  {
    id: 'mike-trout-swing-tips',
    title: 'Mike Trout swing tips',
    youtubeTitle: 'Mike Trout was giving this kid tips on his swing',
    youtubeId: 'eYbSjEcfo-0',
    channel: 'MLB',
    channelUrl: 'https://www.youtube.com/@MLB',
    category: 'mlb_player',
    level: 'beginner',
  },
  {
    id: 'shohei-ohtani-bp',
    title: 'Shohei Ohtani batting practice',
    youtubeTitle: 'Shohei Ohtani just hit one out of Dodger Stadium during batting practice',
    youtubeId: 'U-D4ASNlulc',
    channel: 'Los Angeles Dodgers',
    channelUrl: 'https://www.youtube.com/@Dodgers',
    category: 'mlb_player',
    level: 'advanced',
  },
  {
    id: 'albert-pujols-hitting-101',
    title: 'Hitting 101 with Albert Pujols',
    youtubeTitle: 'Hitting 101 with Albert Pujols',
    youtubeId: 'FzpNnVXr3ZI',
    channel: 'MLB Network',
    channelUrl: 'https://www.youtube.com/@MLBNetwork',
    category: 'mlb_player',
    level: 'beginner',
  },
  {
    id: 'nelson-cruz-hitting-demo',
    title: 'Nelson Cruz hitting demo',
    youtubeTitle: '30 Clubs in 30 Days: Nelson Cruz Hitting Demo',
    youtubeId: 'xt8GNkiPjhw',
    channel: 'MLB Network',
    channelUrl: 'https://www.youtube.com/@MLBNetwork',
    category: 'mlb_player',
    level: 'intermediate',
  },
  {
    id: 'ichiro-infield-drills',
    title: 'Ichiro infield drills',
    youtubeTitle: 'Ichiro taking part in some infield drills',
    youtubeId: 'uvX8n0dDsKM',
    channel: 'MLB',
    channelUrl: 'https://www.youtube.com/@MLB',
    category: 'mlb_player',
    level: 'intermediate',
  },
];

export function officialVideosFor(
  category: 'all' | OfficialVideoCategory,
): readonly OfficialMlbVideo[] {
  if (category === 'all') return OFFICIAL_MLB_VIDEOS;
  return OFFICIAL_MLB_VIDEOS.filter((video) => video.category === category);
}

export function officialVideoById(id: string): OfficialMlbVideo | null {
  return OFFICIAL_MLB_VIDEOS.find((video) => video.id === id) ?? null;
}

export function officialVideoByTitle(title: string): OfficialMlbVideo | null {
  const key = title.trim().toLowerCase();
  return (
    OFFICIAL_MLB_VIDEOS.find(
      (video) =>
        video.title.trim().toLowerCase() === key ||
        video.replaces?.trim().toLowerCase() === key,
    ) ?? null
  );
}
