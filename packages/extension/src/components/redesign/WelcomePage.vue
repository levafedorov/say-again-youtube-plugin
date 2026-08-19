<template>
  <!-- EXP-02 — the page that opens once, in its own tab, the moment the extension is
       installed. PRESENTATIONAL ONLY: it is handed the language list and the current
       choice, and emits what the viewer did.

       It has exactly two jobs, in this order. First, get a language chosen — until one
       is set the extension cannot translate anything, and the only place that question
       is asked today is a modal that interrupts the viewer's FIRST capture, which is the
       worst possible moment. Second, say what the thing does, because a browser
       extension leaves no trace on screen after installing and the viewer has no other
       way to find out. -->
  <div :class="$style.page">
    <header :class="$style.hero">
      <div :class="$style.logo">
        <IconVocabulary :size="22" />
        <span>SayAgain</span>
      </div>
      <h1 :class="$style.h1">Learn the language you're already watching</h1>
      <p :class="$style.sub">
        SayAgain turns YouTube subtitles into something you can replay, translate, say out
        loud and keep. Two things to know before you start — it takes a minute.
      </p>
    </header>

    <!-- ===== step 1: the language ===== -->
    <section :class="$style.card">
      <div :class="$style.stepHead">
        <span :class="$style.stepNo">1</span>
        <div>
          <h2 :class="$style.h2">Which language should we translate into?</h2>
          <p :class="$style.note">
            Your own language — the one you want to see phrases explained in. You can change
            it later in the extension's settings.
          </p>
        </div>
      </div>

      <div :class="$style.langGrid">
        <button
          v-for="lang in languages"
          :key="lang.code"
          :class="[$style.lang, lang.code === selectedCode && $style.langOn]"
          :aria-pressed="lang.code === selectedCode"
          @click="emit('select', lang.code)"
        >
          <span :class="$style.langNative">{{ lang.native }}</span>
          <span :class="$style.langEnglish">{{ lang.label }}</span>
          <IconCheck v-if="lang.code === selectedCode" :size="15" :class="$style.langCheck" />
        </button>
      </div>

      <p v-if="selectedCode" :class="$style.saved">
        <IconCheck :size="14" />
        Saved — phrases will be translated into {{ selectedLabel }}.
      </p>
      <p v-else :class="$style.unsaved">Pick one to carry on.</p>
    </section>

    <!-- ===== step 2: how it works ===== -->
    <section :class="$style.card">
      <div :class="$style.stepHead">
        <span :class="$style.stepNo">2</span>
        <div>
          <h2 :class="$style.h2">How it works</h2>
          <p :class="$style.note">
            Everything happens on the video page itself — there is no separate app to open.
          </p>
        </div>
      </div>

      <ol :class="$style.steps">
        <li v-for="(step, i) in HOW_IT_WORKS" :key="i" :class="$style.step">
          <span :class="$style.stepIcon"><component :is="step.icon" :size="18" /></span>
          <div>
            <p :class="$style.stepTitle">{{ step.title }}</p>
            <p :class="$style.stepText">{{ step.text }}</p>
          </div>
        </li>
      </ol>

      <p :class="$style.fineprint">
        One thing that trips people up: the video needs subtitles, and they need to be
        turned on. If a video has none, SayAgain has nothing to work with and stays out of
        your way.
      </p>
    </section>

    <!-- ===== the headline feature ===== -->
    <!-- EXP-01 lives on its own card rather than as a fifth bullet in "How it works".
         The four steps above are the mechanics; this is the reason to bother, and it is
         the thing the store listing promises — a new user who reads nothing else should
         still leave this page knowing they can talk back to the video. -->
    <section :class="[$style.card, $style.spotlight]">
      <div :class="$style.spotHead">
        <span :class="$style.chip">New</span>
        <h2 :class="$style.h2">Say it back, and hear how close you were</h2>
      </div>
      <p :class="$style.spotLead">
        Understanding a sentence and being able to say it are different skills. Shadowing
        — repeating a line out loud right after you hear it — is how the second one is
        built, and SayAgain scores every attempt for you.
      </p>

      <ol :class="$style.steps">
        <li v-for="(step, i) in SHADOWING_STEPS" :key="i" :class="$style.step">
          <span :class="[$style.stepIcon, $style.stepIconAccent]">
            <component :is="step.icon" :size="18" />
          </span>
          <div>
            <p :class="$style.stepTitle">{{ step.title }}</p>
            <p :class="$style.stepText">{{ step.text }}</p>
          </div>
        </li>
      </ol>

      <p :class="$style.fineprint">
        Your browser will ask for the microphone the first time — it says
        <em>www.youtube.com</em>, because that is the page SayAgain is running on. Nothing
        is recorded or uploaded: the words are turned into text and compared right there,
        and the audio is gone the moment it is done.
      </p>
    </section>

    <footer :class="$style.footer">
      <button :class="$style.cta" @click="emit('openYouTube')">
        <IconBrandYoutube :size="18" />
        Try it on YouTube
      </button>
      <p :class="$style.footNote">
        You don't need an account to start. Signing in later keeps your saved phrases
        across devices.
      </p>
    </footer>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import {
  IconVocabulary,
  IconCheck,
  IconBrandYoutube,
  IconSubtask,
  IconRotate,
  IconCursorText,
  IconCards,
  IconMicrophoneFilled,
  IconChartBar,
} from '@tabler/icons-vue'

export interface WelcomeLanguage {
  code: string
  /** English name, e.g. "Spanish". */
  label: string
  /** The language's own name, e.g. "Español". */
  native: string
}

const props = defineProps<{
  languages: readonly WelcomeLanguage[]
  /** The language already chosen, if any. Null until the viewer picks one. */
  selectedCode: string | null
}>()

const emit = defineEmits<{
  select: [code: string]
  openYouTube: []
}>()

const selectedLabel = computed(
  () => props.languages.find((l) => l.code === props.selectedCode)?.label ?? '',
)

/** The headline feature, in the same shape as the steps above. */
const SHADOWING_STEPS = [
  {
    icon: IconRotate,
    title: 'Hear the line once more',
    text: 'Click it and the video replays exactly that line, then stops — so the sentence is fresh in your ear.',
  },
  {
    icon: IconMicrophoneFilled,
    title: 'Press the microphone and repeat it',
    text: 'Say the line out loud, the way you just heard it. No recording to manage, no take to approve.',
  },
  {
    icon: IconChartBar,
    title: 'See what landed',
    text: 'The line comes back word by word — green for what you said, red for what slipped — with a score for the whole sentence.',
  },
]

/** Written as what the viewer DOES and what they then SEE — not as a feature list. Each
 *  one is a thing they can go and try in the next minute. */
const HOW_IT_WORKS = [
  {
    icon: IconSubtask,
    title: 'Open a video with subtitles',
    text: 'A readable subtitle strip appears over the player in place of YouTube’s own caption line. Scroll it back to re-read anything that went past.',
  },
  {
    icon: IconRotate,
    title: 'Click a line to hear it again',
    text: 'The video jumps back and replays exactly that line, then stops. No dragging the timeline hunting for where it started.',
  },
  {
    icon: IconCursorText,
    title: 'Select a phrase to keep it',
    text: 'Drag over any words in the strip. A card opens with the translation into your language — press save and it is yours.',
  },
  {
    icon: IconCards,
    title: 'Review what you saved',
    text: 'Saved phrases become cards you go through later, and each one can replay the moment in the video it came from.',
  },
]
</script>

<style module>
.page {
  --accent: #3ea6ff;
  box-sizing: border-box;
  min-height: 100vh;
  margin: 0 auto;
  padding: 56px 24px 72px;
  max-width: 820px;
  background: #0f0f0f;
  color: #fff;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
}

.page *,
.page *::before,
.page *::after {
  box-sizing: border-box;
}

/* ===== hero ===== */
.hero {
  text-align: center;
  margin-bottom: 40px;
}

.logo {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: var(--accent);
  font-size: 15px;
  font-weight: 600;
  letter-spacing: 0.01em;
  margin-bottom: 18px;
}

.h1 {
  margin: 0 0 12px;
  font-size: 32px;
  line-height: 1.2;
  font-weight: 700;
}

.sub {
  margin: 0 auto;
  max-width: 560px;
  font-size: 15px;
  line-height: 1.6;
  color: #aaa;
}

/* ===== cards ===== */
.card {
  background: #171717;
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 14px;
  padding: 24px;
  margin-bottom: 20px;
}

.stepHead {
  display: flex;
  gap: 14px;
  align-items: flex-start;
  margin-bottom: 20px;
}

.stepNo {
  flex-shrink: 0;
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  border-radius: 50%;
  background: rgba(62, 166, 255, 0.14);
  color: var(--accent);
  font-size: 13px;
  font-weight: 700;
}

.h2 {
  margin: 0 0 4px;
  font-size: 18px;
  font-weight: 600;
}

.note {
  margin: 0;
  font-size: 13px;
  line-height: 1.55;
  color: #8b8b8b;
}

/* ===== language grid ===== */
.langGrid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(168px, 1fr));
  gap: 8px;
}

.lang {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 1px;
  padding: 10px 30px 10px 12px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 10px;
  background: #1f1f1f;
  color: #fff;
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  transition:
    border-color 120ms ease,
    background 120ms ease;
}

.lang:hover {
  background: #262626;
  border-color: rgba(255, 255, 255, 0.2);
}

.langOn {
  border-color: var(--accent);
  background: rgba(62, 166, 255, 0.12);
}

.langNative {
  font-size: 14px;
  font-weight: 600;
}

.langEnglish {
  font-size: 11px;
  color: #8b8b8b;
}

.langCheck {
  position: absolute;
  top: 50%;
  right: 10px;
  transform: translateY(-50%);
  color: var(--accent);
}

.saved {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 16px 0 0;
  font-size: 13px;
  color: #57d97f;
}

.unsaved {
  margin: 16px 0 0;
  font-size: 13px;
  color: #8b8b8b;
}

/* ===== how it works ===== */
.steps {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 16px;
}

.step {
  display: flex;
  gap: 14px;
  align-items: flex-start;
}

.stepIcon {
  flex-shrink: 0;
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  border-radius: 10px;
  background: rgba(62, 166, 255, 0.1);
  color: var(--accent);
}

.stepTitle {
  margin: 0 0 3px;
  font-size: 14px;
  font-weight: 600;
}

.stepText {
  margin: 0;
  font-size: 13px;
  line-height: 1.55;
  color: #9a9a9a;
}

.fineprint {
  margin: 22px 0 0;
  padding-top: 16px;
  border-top: 1px solid rgba(255, 255, 255, 0.07);
  font-size: 12.5px;
  line-height: 1.6;
  color: #7d7d7d;
}

/* ===== the headline feature ===== */
.spotlight {
  /* Lifted off the other cards with the accent, so it reads as the thing to try rather
     than as a fourth paragraph of instructions. */
  border-color: rgba(62, 166, 255, 0.35);
  background: linear-gradient(180deg, rgba(62, 166, 255, 0.09), rgba(62, 166, 255, 0.02));
}

.spotHead {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-bottom: 8px;
}

.chip {
  flex-shrink: 0;
  padding: 3px 9px;
  border-radius: 999px;
  background: var(--accent);
  color: #fff;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.03em;
  text-transform: uppercase;
}

.spotLead {
  margin: 0 0 20px;
  font-size: 13.5px;
  line-height: 1.6;
  color: #a6a6a6;
}

.stepIconAccent {
  background: rgba(62, 166, 255, 0.18);
}

/* ===== footer ===== */
.footer {
  text-align: center;
  margin-top: 32px;
}

.cta {
  display: inline-flex;
  align-items: center;
  gap: 9px;
  padding: 12px 24px;
  border: 0;
  border-radius: 999px;
  background: var(--accent);
  color: #fff;
  font-family: inherit;
  font-size: 15px;
  font-weight: 600;
  cursor: pointer;
}

.cta:hover {
  background: #2f96f0;
}

.footNote {
  margin: 14px auto 0;
  max-width: 420px;
  font-size: 12.5px;
  line-height: 1.55;
  color: #7d7d7d;
}
</style>
