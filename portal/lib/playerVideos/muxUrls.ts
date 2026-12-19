export function muxHlsUrl(playbackId: string): string {
  return `https://stream.mux.com/${playbackId}.m3u8`;
}

export function muxMp4Candidates(playbackId: string): string[] {
  return [
    `https://stream.mux.com/${playbackId}/highest.mp4`,
    `https://stream.mux.com/${playbackId}/capped-1080p.mp4`,
    `https://stream.mux.com/${playbackId}/high.mp4`,
  ];
}

export function muxThumbnailUrl(playbackId: string): string {
  return `https://image.mux.com/${playbackId}/thumbnail.jpg?time=1`;
}
