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
      const newPath = targetUrl.pathname + targetUrl.search
      const prevTitle = document.title
      const prevVideoSrc = getVideo()?.src ?? ''

      // Attempt SPA navigation via pushState + popstate.
      // YouTube's router may intercept popstate and load the new video without a full reload.
      history.pushState(null, '', newPath)
      window.dispatchEvent(new PopStateEvent('popstate', { state: null }))
      console.log('[SA] dispatched pushState + popstate, watching for video change...')

      // After 1.5s check if the player actually changed (title or video src).
      // If not, YouTube ignored our events — fall back to full reload.
      setTimeout(() => {
        const titleChanged = document.title !== prevTitle
        const srcChanged = (getVideo()?.src ?? '') !== prevVideoSrc
        console.log('[SA] titleChanged:', titleChanged, '| srcChanged:', srcChanged)
        if (!titleChanged && !srcChanged) {
          console.log('[SA] SPA navigation failed, falling back to reload')
          window.location.href = targetUrl.toString()
        } else {
          console.log('[SA] SPA navigation succeeded')
        }
      }, 1500)
    }
  }

  function hasSubtitles(): boolean {
    return !!document.querySelector('.ytp-caption-window-container')
  }

  return { getCurrentTime, seekTo, getCurrentVideoInfo, navigateTo, hasSubtitles }
}
