<template>
  <!-- DW-71 — the placeholder that stands where the subtitles will be.
       PRESENTATIONAL ONLY: whether it may show at all is decided by
       lib/player-ui/strip-visibility.ts and passed down by RollingSubtitles.

       WHY A SHIMMER AND NOT A SENTENCE: while we were waiting for a transcript the
       extension said "No subtitles here — turn on subtitles to save phrases". On a
       video carrying dozens of caption tracks that sentence is false AND it blames the
       reader for our failure (DW-70: YouTube answering /api/timedtext with 200 OK and
       zero bytes). A shimmer in the subtitles' own place says "still coming" and claims
       nothing about the video.

       SHAPE: three bars mirroring the reel — a wide, brighter CENTRE line where the
       live caption sits, with a shorter and dimmer line above and below where its
       neighbours sit. The widths are deliberately uneven (they are meant to read as
       sentences of different lengths, not as a table) and the metrics all derive from
       --sa-strip-font / --sa-strip-inset, the SAME custom properties the real reel
       reads off the strip host — so the placeholder grows, narrows and insets with the
       player exactly like the thing it stands in for.

       aria-hidden ON PURPOSE: a shimmer carries nothing for a screen reader, and a live
       region firing on every load would be noise. The states that DO have something to
       say still say it — the plain notice returns the moment we stop trying, and the
       real strip announces itself by simply being text. -->
  <!-- data-sayagain-skeleton is a TEST HOOK, and it is an attribute rather than a class
       on purpose: the CSS-module class names are content-hashed, so `_zone_1mm99_3`
       changes whenever the stylesheet does and any spec matching on it rots silently.
       Same convention as the hosts' data-sayagain-* markers. -->
  <div :class="$style.zone" data-sayagain-skeleton aria-hidden="true">
    <div :class="[$style.bar, $style.above]" />
    <div :class="[$style.bar, $style.centre]" />
    <div :class="[$style.bar, $style.below]" />
  </div>
</template>

<script setup lang="ts">
// No props, no state: this component is a picture. Everything conditional about it
// lives in RollingSubtitles / strip-visibility, which is what keeps the skeleton's
// suppression rules from drifting away from the real strip's.
</script>

<style module>
.zone {
  /* The reel's band, term for term (SubtitleReel .subzone): the same fullscreen side
     inset, the same clearance above YouTube's control bar, the same height — so the
     placeholder occupies the exact area the subtitles will, and nothing jumps when the
     real strip replaces it. Click-through throughout: there is nothing here to press,
     and the video's own click-to-pause / dblclick-fullscreen must keep working over
     the caption area. */
  position: absolute;
  left: var(--sa-strip-inset, 0);
  right: var(--sa-strip-inset, 0);
  bottom: 90px;
  height: 124px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}

.bar {
  /* Opaque black plate under the sweep, like the real lines (AC-75 / UX-DR-14): bright
     video must never bleed through, and the highlight below is a translucent white
     gradient composited ON the plate, so the bar as a whole stays opaque. */
  background-color: #000;
  background-image: linear-gradient(
    100deg,
    rgba(255, 255, 255, 0.05) 34%,
    rgba(255, 255, 255, 0.14) 50%,
    rgba(255, 255, 255, 0.05) 66%
  );
  /* Wider than the bar so the highlight can travel across it and off the far edge. */
  background-size: 280% 100%;
  background-repeat: no-repeat;
  border-radius: 6px;
  /* The classic placeholder sweep, ~2s per cycle. `linear` because a sweep that eases
     looks like it is stalling. */
  animation: sayagain-strip-shimmer 2s linear infinite;
}

/* The live line: wider and brighter, matching the real current line's size
   (font × 1.3 line-height + 0.3em padding top and bottom ≈ 1.9em) and its 6px radius. */
.centre {
  width: 62%;
  max-width: 84%;
  height: calc(var(--sa-strip-font, 17px) * 1.9);
  background-image: linear-gradient(
    100deg,
    rgba(255, 255, 255, 0.08) 34%,
    rgba(255, 255, 255, 0.2) 50%,
    rgba(255, 255, 255, 0.08) 66%
  );
  background-size: 280% 100%;
  /* The transparent-border gap the real reel puts between lines (0.205em per side). */
  margin: calc(var(--sa-strip-font, 17px) * 0.41) 0;
}

/* Neighbours: the reel draws them at 0.72× the current-line font, so their bars are
   shorter — and each is a different width, because two identical bars read as a table
   rather than as two sentences. */
.above {
  width: 41%;
  height: calc(var(--sa-strip-font, 17px) * 0.72 * 1.6);
}

.below {
  width: 34%;
  height: calc(var(--sa-strip-font, 17px) * 0.72 * 1.6);
}

@keyframes sayagain-strip-shimmer {
  from {
    background-position: 160% 0;
  }
  to {
    background-position: -60% 0;
  }
}

/* Reduced motion: hold the skeleton still rather than removing it. The placeholder is
   the information ("something belongs here and it is on its way"); the sweep is only
   how it draws attention, and that is precisely the part this preference asks us to
   drop. A dimmer flat fill replaces the moving highlight so it still reads as pending
   rather than as an empty black bar. */
@media (prefers-reduced-motion: reduce) {
  .bar,
  .centre {
    animation: none;
    background-image: none;
    background-color: #191919;
  }

  .centre {
    background-color: #232323;
  }
}
</style>
