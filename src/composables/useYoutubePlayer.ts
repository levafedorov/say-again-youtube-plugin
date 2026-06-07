export function useYoutubePlayer() {
  function getVideo(): HTMLVideoElement | null {
    return document.querySelector('video')
  }

  function getCurrentTime(): number {
    return getVideo()?.currentTime ?? 0
  }

  function seekTo(timestamp: number): void {
    const video = getVideo()
    if (!video) return
    video.currentTime = timestamp
    video.play()
  }

  function getCurrentVideoInfo() {
    const url = new URL(window.location.href)
    const videoId = url.searchParams.get('v') ?? ''
    const titleEl = document.querySelector('h1.ytd-video-primary-info-renderer yt-formatted-string')
    const videoTitle = titleEl?.textContent?.trim()
      ?? document.title.replace(' - YouTube', '').trim()
    return {
      videoId,
      videoTitle,
      videoUrl: `https://www.youtube.com/watch?v=${videoId}`,
    }
  }

  function navigateTo(videoUrl: string, timestamp: number): void {
    const targetUrl = new URL(videoUrl)
    const currentUrl = new URL(window.location.href)

    if (targetUrl.searchParams.get('v') === currentUrl.searchParams.get('v')) {
      seekTo(timestamp)
    } else {
      targetUrl.searchParams.set('t', String(Math.floor(timestamp)))
      window.location.href = targetUrl.toString()
    }
  }

  function hasSubtitles(): boolean {
    return !!document.querySelector('.ytp-caption-window-container')
  }

  return { getCurrentTime, seekTo, getCurrentVideoInfo, navigateTo, hasSubtitles }
}
