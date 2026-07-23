> **Historical — promoted into docs/mvp/dd.md (DD-03).** Kept because it is cited from frozen stage docs / story files.
Updated: 2026-06-07

# Shadow Root & Vue Teleport — Issue and Fix

## Context

The extension UI is mounted via WXT's `createShadowRootUi`, which creates a shadow root and mounts the Vue app inside it. This isolates extension styles from the page and vice versa.

## Problem

`PhraseCard.vue` originally used `<Teleport to="body">` to render the phrase card overlay at the top of the document body. This is standard Vue practice for modals/tooltips.

**Inside a shadow root, this breaks in two ways:**

1. `Teleport` searches for `body` via `document.querySelector('body')` — it finds the main document body and teleports there. But the component's `<style>` block is scoped to the shadow root, so styles don't apply to the teleported element. The card renders invisible (or unstyled).

2. Alternatively (browser-dependent), `Teleport` may fail silently because the shadow root creates a boundary that Vue's portal mechanism doesn't cross cleanly.

**Symptom:** phrase data was confirmed set in reactive state (visible in console logs as `Proxy(Object) {text: ..., timestamp: ...}`), but no card appeared on screen.

## Fix

Remove `<Teleport>` entirely. Render `PhraseCard` directly inside the shadow root container.

WXT's `createShadowRootUi` with `position: 'overlay'` creates a full-viewport fixed-position host element. Components inside it can use `position: fixed` with viewport coordinates and render correctly relative to the viewport.

```vue
<!-- Before -->
<template>
  <Teleport to="body">
    <div v-if="phrase" class="say-again-card" :style="...">
    ...
  </Teleport>
</template>

<!-- After -->
<template>
  <div v-if="phrase" class="say-again-card" :style="...">
  ...
</template>
```

## Rule for this project

Do not use `<Teleport>` in any component mounted inside a WXT shadow root UI. Use `position: fixed` with viewport coordinates directly — the shadow host covers the full viewport, so fixed positioning works as expected.
