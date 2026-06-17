import type { VideoPlayerAdapter, VideoInfo } from './video-player-adapter'

export class YouTubePlayerAdapter implements VideoPlayerAdapter {
  getCurrentTime(): number {
    return (document.querySelector('video') as HTMLVideoElement)?.currentTime ?? 0
  }

  seekTo(timestamp: number): void {
    // Wired in Story 1.3
    const v = document.querySelector('video') as HTMLVideoElement | null
    if (v) {
      v.currentTime = timestamp
      v.play()
    }
  }

  getCurrentVideoInfo(): VideoInfo {
    const id = new URL(location.href).searchParams.get('v') ?? ''
    const titleEl = document.querySelector('h1.ytd-video-primary-info-renderer yt-formatted-string')
    const videoTitle =
      titleEl?.textContent?.trim() ?? document.title.replace(' - YouTube', '').trim()
    return {
      platform: 'youtube',
      videoId: id,
      videoTitle,
      videoUrl: `https://www.youtube.com/watch?v=${id}`,
    }
  }

  navigateTo(url: string, timestamp: number): void {
    // Wired in Story 1.3 / 1.5
    const currentId = new URL(location.href).searchParams.get('v') ?? ''
    const targetId = new URL(url).searchParams.get('v') ?? ''
    if (currentId && currentId === targetId) {
      this.seekTo(timestamp)
    } else {
      const dest = new URL(url)
      if (timestamp > 0) dest.searchParams.set('t', String(Math.floor(timestamp)))
      window.location.href = dest.toString()
    }
  }

  getSubtitleContainer(): Element | null {
    try {
      return document.querySelector('.ytp-caption-window-container')
    } catch {
      return null
    }
  }
}
