export interface VideoInfo {
  platform: string
  videoId: string
  videoTitle: string
  videoUrl: string
}

export interface VideoPlayerAdapter {
  getCurrentTime(): number
  seekTo(timestamp: number): void
  getCurrentVideoInfo(): VideoInfo
  navigateTo(url: string, timestamp: number): void
  getSubtitleContainer(): Element | null
}
