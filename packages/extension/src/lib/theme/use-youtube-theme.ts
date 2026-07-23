import { computed, onScopeDispose, ref, type ComputedRef, type Ref } from 'vue'

// Theme follows YouTube (DD-18, SRS §4.15): YouTube marks dark mode with the
// `dark` attribute on <html>. We read it synchronously at setup (no wrong-theme
// first paint) and watch it with a MutationObserver so flipping the theme in
// YouTube's own menu re-colors open surfaces live — no remount, no reload, no
// stored preference. The observer is torn down with the owning scope; the
// content app fully remounts per wxt:locationchange, so each mount gets a
// fresh observer.
export function useYouTubeTheme(): {
  isDark: Ref<boolean>
  /** Bind as :data-sa-theme — always an explicit 'dark' | 'light', never absent. */
  theme: ComputedRef<'dark' | 'light'>
} {
  const isDark = ref(document.documentElement.hasAttribute('dark'))

  const observer = new MutationObserver(() => {
    isDark.value = document.documentElement.hasAttribute('dark')
  })
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['dark'],
  })
  onScopeDispose(() => observer.disconnect())

  const theme = computed<'dark' | 'light'>(() => (isDark.value ? 'dark' : 'light'))
  return { isDark, theme }
}
