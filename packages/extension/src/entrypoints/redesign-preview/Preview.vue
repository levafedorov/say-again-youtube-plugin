<template>
  <!-- Human review surface for the redesign over-video components. Not shipped in
       the UI; it renders each component with mock data + switchers to flip every
       visual state, mirroring the controls in the docs/mvp/dd/ mockups. Pick a
       surface with the tabs; everything below is presentational (props + emits). -->
  <div class="page">
    <h1 class="h1">Redesign — over-video surfaces</h1>
    <p class="sub">
      Real Vue components for the redesign. Choose a surface, then flip its states.
      Data is mocked; nothing is wired to a backend.
    </p>

    <div class="tabs">
      <button class="tab" :class="{ active: surface === 'cards' }" @click="surface = 'cards'">Cards panel</button>
      <button class="tab" :class="{ active: surface === 'slidein' }" @click="surface = 'slidein'">Cards slide-in</button>
      <button class="tab" :class="{ active: surface === 'banner' }" @click="surface = 'banner'">Player banner</button>
      <button class="tab" :class="{ active: surface === 'hint' }" @click="surface = 'hint'">First-capture hint</button>
      <button class="tab" :class="{ active: surface === 'pills' }" @click="surface = 'pills'">Pills / Capture</button>
      <button class="tab" :class="{ active: surface === 'firstrun' }" @click="surface = 'firstrun'">First-run language</button>
      <button class="tab" :class="{ active: surface === 'settings' }" @click="surface = 'settings'">Settings</button>
      <button class="tab" :class="{ active: surface === 'auth' }" @click="surface = 'auth'">Auth</button>
      <button class="tab" :class="{ active: surface === 'upgrade' }" @click="surface = 'upgrade'">Upgrade</button>
    </div>

    <!-- ============ Cards panel ============ -->
    <template v-if="surface === 'cards'">
      <div class="ctlwrap">
        <div class="rowctl">
          <span class="lbl">account:</span>
          <button class="btn" :class="{ active: account === 'loading' }" @click="account = 'loading'">loading</button>
          <button class="btn" :class="{ active: account === 'guest' }" @click="account = 'guest'">guest</button>
          <button class="btn" :class="{ active: account === 'signedIn' }" @click="account = 'signedIn'">signed in</button>
        </div>
        <div class="rowctl">
          <span class="lbl">cards:</span>
          <button class="btn" :class="{ active: cardMode === 'filled' }" @click="cardMode = 'filled'">filled</button>
          <button class="btn" :class="{ active: cardMode === 'loading' }" @click="cardMode = 'loading'">loading</button>
          <button class="btn" :class="{ active: cardMode === 'nolang' }" @click="cardMode = 'nolang'">no language</button>
          <button class="btn" :class="{ active: cardMode === 'long' }" @click="cardMode = 'long'">long</button>
          <button class="btn" :class="{ active: cardMode === 'empty' }" @click="cardMode = 'empty'">empty</button>
          <button class="btn" :class="{ active: cardMode === 'emptyv' }" @click="cardMode = 'emptyv'">empty in video</button>
        </div>
        <div class="rowctl">
          <span class="lbl">footer:</span>
          <button class="btn" :class="{ active: footer === 'auto' }" @click="footer = 'auto'">auto</button>
          <button class="btn" :class="{ active: footer === 'limit' }" @click="footer = 'limit'">limit</button>
          <button class="btn" :class="{ active: footer === 'subtitles' }" @click="footer = 'subtitles'">subtitles</button>
          <button class="btn" :class="{ active: footer === 'server-problem' }" @click="footer = 'server-problem'">server-problem</button>
          <button class="btn" :class="{ active: footer === 'offline' }" @click="footer = 'offline'">offline</button>
          <button class="btn" :class="{ active: footer === 'offline-anon' }" @click="footer = 'offline-anon'">offline-anon</button>
        </div>
        <div class="rowctl">
          <span class="lbl">plan:</span>
          <button class="btn" :class="{ active: pro }" @click="pro = !pro">
            Pro (unlimited): {{ pro ? 'on' : 'off' }}
          </button>
        </div>
        <div class="rowctl">
          <span class="lbl">filter:</span>
          <button class="btn" :class="{ active: filtered }" @click="filtered = !filtered">
            This video only: {{ filtered ? 'on' : 'off' }}
          </button>
          <button v-if="cardMode === 'loading' || cardMode === 'long'" class="btn" @click="serverReply">
            simulate server reply
          </button>
        </div>
      </div>

      <CardsPanel
        :account="account"
        :cards="cards"
        :filtered="effectiveFiltered"
        :footer-status="footer"
        :pro="pro"
        :empty-reason="cardMode === 'emptyv' ? 'inVideo' : 'onboarding'"
        @play="log('play', $event)"
        @delete="onDelete"
        @retry="log('retry', $event)"
        @toggle-filter="filtered = !filtered"
        @open-settings="log('openSettings')"
        @close="log('close')"
        @sign-in="log('signIn')"
        @go-pro="log('goPro')"
        @manage-subscription="log('manageSubscription')"
        @sign-out="log('signOut')"
      />
      <p class="note">{{ cardsDescription }}</p>
    </template>

    <!-- ============ Cards slide-in (viewport-right deck) ============ -->
    <template v-else-if="surface === 'slidein'">
      <div class="ctlwrap">
        <div class="rowctl">
          <span class="lbl">deck:</span>
          <button class="btn" :class="{ active: deckOpen }" @click="deckOpen = !deckOpen">
            {{ deckOpen ? 'slide out' : 'slide in' }}
          </button>
          <span class="chosen">Press the cards button in the control bar to watch it slide.</span>
        </div>
      </div>

      <div class="stage-wrap">
        <div class="stage">
          <div class="subline-wrap">
            <span class="subline">the entertainment industry can not idly stand by</span>
          </div>

          <!-- Mock control bar with the deck button (cards icon + count badge). -->
          <div class="ctrlbar">
            <div class="ctrlTrack"><i /></div>
            <div class="ctrlrow">
              <IconPlayerPause :size="18" class="ctrlIcon" />
              <IconVolume :size="18" class="ctrlIcon" />
              <span class="ctrlTime">10:48 / 20:27</span>
              <span class="ctrlSpacer" />
              <button class="deckbtn" aria-label="Cards" @click="deckOpen = !deckOpen">
                <IconCards :size="18" />
                <span class="deckBadge">{{ deckSlideCards.length }}</span>
              </button>
              <IconSettings :size="18" class="ctrlIcon" />
              <IconArrowsMaximize :size="18" class="ctrlIcon" />
            </div>
          </div>
        </div>
      </div>

      <!-- The FULL CardsPanel slides in from the RIGHT EDGE OF THE VIEWPORT
           (position: fixed; full viewport height), one behavior regardless of
           fullscreen vs windowed. Off-screen at translateX(100%) → translateX(0). -->
      <div :class="['slidePanel', { slidePanelOpen: deckOpen }]">
        <CardsPanel
          account="signedIn"
          :cards="deckSlideCards"
          :filtered="deckFiltered"
          footer-status="auto"
          @play="log('deck:play', $event)"
          @delete="onDelete"
          @retry="log('deck:retry', $event)"
          @toggle-filter="deckFiltered = !deckFiltered"
          @open-settings="log('deck:openSettings')"
          @close="deckOpen = false"
          @sign-in="log('deck:signIn')"
          @go-pro="log('deck:goPro')"
          @manage-subscription="log('deck:manageSubscription')"
          @sign-out="log('deck:signOut')"
        />
      </div>

      <p class="note">
        The full cards panel slides in from the viewport's right edge
        (<code>position: fixed</code>, full height) — from <code>translateX(100%)</code>
        to <code>translateX(0)</code> (~0.26s) — when the control-bar cards button is
        pressed; the panel's own close (X) slides it back out. Same behavior fullscreen
        or windowed.
      </p>
    </template>

    <!-- ============ Player banner ============ -->
    <template v-else-if="surface === 'banner'">
      <div class="ctlwrap">
        <div class="rowctl">
          <span class="lbl">banner:</span>
          <button class="btn" :class="{ active: banner === 'no-subtitles' }" @click="setBanner('no-subtitles')">subtitles</button>
          <button class="btn" :class="{ active: banner === 'limit' }" @click="setBanner('limit')">limit</button>
          <button class="btn" :class="{ active: banner === 'activating-pro' }" @click="setBanner('activating-pro')">activating</button>
          <button class="btn" :class="{ active: banner === 'offline' }" @click="setBanner('offline')">offline</button>
          <button class="btn" :class="{ active: banner === 'server-problem' }" @click="setBanner('server-problem')">server-problem</button>
          <button class="btn" :class="{ active: banner === 'session-lost' }" @click="setBanner('session-lost')">session-lost</button>
          <button class="btn" :class="{ active: banner === 'saved' }" @click="setBanner('saved')">saved</button>
          <button class="btn" :class="{ active: banner === null }" @click="setBanner(null)">hide</button>
        </div>
      </div>

      <div class="stage-wrap">
        <div class="stage">
          <PlayerBanner :status="banner" @dismiss="onBannerDismiss" @go-pro="log('goPro')" @sign-in="log('signIn')" />
          <div class="subline-wrap"><span class="subline">My 51st day and I'm taking a zero in Leadville</span></div>
          <div class="track"><i /></div>
        </div>
      </div>
      <p class="note">
        {{ bannerDescription }} The success banner auto-hides after ~2s (emits
        <code>dismiss</code>); the other states persist until changed.
      </p>
    </template>

    <!-- ============ First-capture hint ============ -->
    <template v-else-if="surface === 'hint'">
      <div class="ctlwrap">
        <div class="rowctl">
          <span class="lbl">hint:</span>
          <button class="btn" :class="{ active: hintVisible }" @click="hintVisible = true">visible</button>
          <button class="btn" :class="{ active: !hintVisible }" @click="hintVisible = false">dismissed</button>
        </div>
      </div>

      <div class="stage-wrap">
        <div class="stage">
          <FirstCaptureHint :visible="hintVisible" @dismiss="onHintDismiss" />
          <div class="subline-wrap"><span class="subline">You're listening to Flash FM, the sound of the eighties</span></div>
          <div class="track"><i /></div>
        </div>
      </div>
      <p class="note">
        A one-time nudge for the core gesture (select a phrase). Bobs gently and
        points at the subtitle; the X emits <code>dismiss</code> and the parent hides
        it for good.
      </p>
    </template>

    <!-- ============ Pills / Capture (over-video) ============ -->
    <template v-else-if="surface === 'pills'">
      <div class="ctlwrap">
        <div class="rowctl">
          <span class="lbl">capture:</span>
          <button class="btn" :class="{ active: captureVisible && captureMode === 'loading' }" @click="setCapture('loading')">loading</button>
          <button class="btn" :class="{ active: captureVisible && captureMode === 'translated' }" @click="setCapture('translated')">translated</button>
          <button class="btn" :class="{ active: captureVisible && captureMode === 'no-language' }" @click="setCapture('no-language')">no language</button>
          <button class="btn" :class="{ active: captureVisible && captureMode === 'long' }" @click="setCapture('long')">long text</button>
          <button class="btn" :class="{ active: !captureVisible }" @click="captureVisible = false">dismissed</button>
        </div>
        <div class="rowctl">
          <span class="lbl">limit:</span>
          <button class="btn" :class="{ active: captureLimit }" @click="captureLimit = !captureLimit">
            limit reached: {{ captureLimit ? 'on' : 'off' }}
          </button>
        </div>
        <div class="rowctl">
          <span class="lbl">back-to-now:</span>
          <button class="btn" :class="{ active: backToNowActive }" @click="backToNowActive = !backToNowActive">
            {{ backToNowActive ? 'active (blue)' : 'inactive' }}
          </button>
        </div>
      </div>

      <div class="stage-wrap">
        <div class="stage">
          <div class="subline-wrap">
            <span class="captureSubline">{{ captureSubline.pre
              }}<span class="hl">{{ captureSubline.hl }}</span>{{ captureSubline.post }}</span>
          </div>

          <!-- Capture popup over the subtitle (blue-tinted pill). -->
          <CapturePopup
            v-if="captureVisible"
            :phrase="capturePhrase"
            :translation-state="captureState"
            :translation="captureTranslation"
            :limit="captureLimit"
            @play-again="log('capture:playAgain')"
            @loop="log('capture:loop')"
            @save="log('capture:save')"
            @close="captureVisible = false"
            @choose-language="log('capture:chooseLanguage')"
            @go-pro="log('capture:goPro')"
          />

          <!-- Control bar with the shadowing pill (no microphone — T-52 deferred). -->
          <div class="ctrlbar">
            <div class="ctrlTrack"><i /></div>
            <div class="ctrlrow">
              <IconPlayerPause :size="18" class="ctrlIcon" />
              <IconVolume :size="18" class="ctrlIcon" />
              <span class="ctrlTime">10:48 / 20:27</span>
              <span class="ctrlSpacer" />
              <ControlBarPill
                :back-to-now-active="backToNowActive"
                @back-to-now="log('pill:backToNow')"
                @play-again="log('pill:playAgain')"
                @loop="log('pill:loop')"
              />
              <IconSettings :size="18" class="ctrlIcon" />
              <IconArrowsMaximize :size="18" class="ctrlIcon" />
            </div>
          </div>
        </div>
      </div>
      <p class="note">
        The blue-tinted <b>capture popup</b> sits over the selection (play again / loop /
        save + a translation that loads, or a "Choose language" chip when no language is
        set). The white <b>control-bar pill</b> shadows whole lines (back-to-now / play
        again / loop) with instant hover-labels; hover the pill buttons to see the tips.
      </p>
    </template>

    <!-- ============ First-run language window ============ -->
    <template v-else-if="surface === 'firstrun'">
      <div class="ctlwrap">
        <div class="rowctl">
          <span class="lbl">window:</span>
          <button class="btn" :class="{ active: firstRunOpen }" @click="firstRunOpen = true">open</button>
          <button class="btn" :class="{ active: !firstRunOpen }" @click="firstRunOpen = false">closed</button>
        </div>
        <div class="rowctl">
          <span class="lbl">chosen:</span>
          <span class="chosen">{{ chosenCode ? chosenCode : '— none yet —' }}</span>
        </div>
      </div>

      <div class="stage-wrap">
        <div class="stage">
          <div class="subline-wrap"><span class="subline">My 51st day and I'm taking a zero in Leadville</span></div>
          <div class="track"><i /></div>
          <FirstRunLanguageWindow
            :open="firstRunOpen"
            :languages="previewLanguages"
            :selected-code="chosenCode"
            @select="onLanguageSelect"
            @close="onFirstRunClose"
          />
        </div>
      </div>
      <p class="note">
        Until a language is set, the first selected phrase opens this window (AC-48).
        Search by native or English name; choosing a language emits
        <code>select</code>. Backdrop click / X emit <code>close</code>.
      </p>
    </template>

    <!-- ============ Settings window ============ -->
    <template v-else-if="surface === 'settings'">
      <div class="ctlwrap">
        <div class="rowctl">
          <span class="lbl">language:</span>
          <button class="btn" :class="{ active: settingsLangSet }" @click="settingsLangSet = true">set</button>
          <button class="btn" :class="{ active: !settingsLangSet }" @click="settingsLangSet = false">not set</button>
        </div>
        <div class="rowctl">
          <span class="lbl">network:</span>
          <button class="btn" :class="{ active: settingsOnline }" @click="settingsOnline = true">online</button>
          <button class="btn" :class="{ active: !settingsOnline }" @click="settingsOnline = false">offline</button>
        </div>
        <div class="rowctl">
          <span class="lbl">hover:</span>
          <span class="chosen">Pause on hover: {{ settingsHover ? 'on' : 'off' }}</span>
          <button v-if="!settingsOpen" class="btn" @click="settingsOpen = true">reopen window</button>
        </div>
      </div>

      <div class="stage-wrap">
        <div class="stage">
          <SettingsWindow
            :open="settingsOpen"
            :native-language-code="settingsLangSet ? settingsLangCode : null"
            :hover-to-pause="settingsHover"
            :online="settingsOnline"
            :languages="previewLanguages"
            @select-language="onSettingsSelectLanguage"
            @toggle-hover="onSettingsToggleHover"
            @close="onSettingsClose"
          />
        </div>
      </div>
      <p class="note">
        {{ settingsDescription }} Tapping "Your language" opens an in-window
        sub-screen with a back arrow. Offline dims the controls and shows the "Not
        synced" note.
      </p>
    </template>

    <!-- ============ Auth page (full page) ============ -->
    <template v-else-if="surface === 'auth'">
      <div class="ctlwrap">
        <div class="rowctl">
          <span class="lbl">state:</span>
          <button class="btn" :class="{ active: isAuth('signin') }" @click="setAuth('signin')">sign in</button>
          <button class="btn" :class="{ active: isAuth('signup') }" @click="setAuth('signup')">sign up</button>
          <button class="btn" :class="{ active: isAuth('email-code') }" @click="setAuth('email-code')">email code</button>
          <button class="btn" :class="{ active: isAuth('reset-email') }" @click="setAuth('reset-email')">reset · email</button>
          <button class="btn" :class="{ active: isAuth('reset-password') }" @click="setAuth('reset-password')">reset · password</button>
        </div>
        <div class="rowctl">
          <span class="lbl">success:</span>
          <button class="btn" :class="{ active: isSuccess('signup') }" @click="setSuccess('signup')">✓ sign up</button>
          <button class="btn" :class="{ active: isSuccess('signin') }" @click="setSuccess('signin')">✓ sign in</button>
          <button class="btn" :class="{ active: isSuccess('password') }" @click="setSuccess('password')">✓ password</button>
        </div>
      </div>

      <div class="fullpage">
        <AuthPage
          :state="authState"
          :success-variant="authSuccess"
          @google="log('auth:google')"
          @sign-in="log('auth:signIn')"
          @sign-up="log('auth:signUp')"
          @confirm-code="log('auth:confirmCode')"
          @resend-code="log('auth:resendCode')"
          @send-reset-code="log('auth:sendResetCode')"
          @save-password="log('auth:savePassword')"
          @back-to-video="log('auth:backToVideo')"
          @back="log('auth:back')"
          @navigate="onAuthNavigate"
        />
      </div>
      <p class="note">Standalone full page; shares its visual style with Upgrade. Links (Sign up / Sign in / Forgot password) emit <code>navigate</code>.</p>
    </template>

    <!-- ============ Upgrade page (full page) ============ -->
    <template v-else>
      <div class="ctlwrap">
        <div class="rowctl">
          <span class="lbl">user:</span>
          <button class="btn" :class="{ active: upgradeUser === 'guest' }" @click="upgradeUser = 'guest'">guest</button>
          <button class="btn" :class="{ active: upgradeUser === 'free' }" @click="upgradeUser = 'free'">signed in · free</button>
          <button class="btn" :class="{ active: upgradeUser === 'pro' }" @click="upgradeUser = 'pro'">Pro</button>
        </div>
      </div>

      <div class="fullpage">
        <UpgradePage
          :user-state="upgradeUser"
          @back="log('upgrade:back')"
          @sign-in-and-upgrade="log('upgrade:signInAndUpgrade')"
          @get-pro="log('upgrade:getPro')"
          @manage-subscription="log('upgrade:manageSubscription')"
        />
      </div>
      <p class="note">Only the CTA changes with <code>userState</code>. Placeholders kept as props: the $3 price and the "cloud" benefit copy.</p>
    </template>

    <p class="log">last event: {{ lastEvent }}</p>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import CardsPanel, {
  type CardsPanelCard,
  type FooterStatus,
  type AccountState,
} from '../../components/redesign/CardsPanel.vue'
import PlayerBanner, { type BannerStatus } from '../../components/redesign/PlayerBanner.vue'
import FirstCaptureHint from '../../components/redesign/FirstCaptureHint.vue'
import FirstRunLanguageWindow from '../../components/redesign/FirstRunLanguageWindow.vue'
import SettingsWindow from '../../components/redesign/SettingsWindow.vue'
import AuthPage, {
  type AuthState,
  type SuccessVariant,
} from '../../components/redesign/AuthPage.vue'
import UpgradePage, { type UpgradeUserState } from '../../components/redesign/UpgradePage.vue'
import CapturePopup, {
  type CaptureTranslationState,
} from '../../components/redesign/CapturePopup.vue'
import ControlBarPill from '../../components/redesign/ControlBarPill.vue'
import { SUPPORTED_LANGUAGES } from '@say-again/shared'
import {
  IconCards,
  IconPlayerPause,
  IconVolume,
  IconSettings,
  IconArrowsMaximize,
} from '@tabler/icons-vue'

type Surface =
  | 'cards'
  | 'slidein'
  | 'banner'
  | 'hint'
  | 'pills'
  | 'firstrun'
  | 'settings'
  | 'auth'
  | 'upgrade'
type CardMode = 'filled' | 'loading' | 'nolang' | 'long' | 'empty' | 'emptyv'

const surface = ref<Surface>('cards')
const lastEvent = ref('—')

function log(name: string, id?: string) {
  lastEvent.value = id ? `${name}(${id})` : name
}

// ---------------- Cards panel ----------------
const account = ref<AccountState>('signedIn')
const cardMode = ref<CardMode>('filled')
const footer = ref<FooterStatus>('auto')
const pro = ref(false)
const filtered = ref(false)

const effectiveFiltered = computed(() => filtered.value || cardMode.value === 'emptyv')

const done = (over: Partial<CardsPanelCard>): CardsPanelCard => ({
  id: '',
  phrase_text: '',
  translation: '',
  translation_lang: 'es',
  translation_status: 'done',
  video_title: '',
  ...over,
})

const filledCards = ref<CardsPanelCard[]>([
  done({ id: 'f1', phrase_text: 'taking a zero', translation: 'un día de descanso', video_title: 'CDT Day 51' }),
  done({ id: 'f2', phrase_text: 'the sound of the eighties', translation: 'el sonido de los ochenta', video_title: 'Flash FM' }),
  done({ id: 'f3', phrase_text: 'idly stand by', translation: 'quedarse sin hacer nada', video_title: 'Warn You' }),
])

const loadingCards = ref<CardsPanelCard[]>([
  { id: 'l1', phrase_text: 'My 51st day on the CDT', translation: null, translation_lang: 'es', translation_status: 'pending', video_title: 'CDT Day 51' },
  { id: 'l2', phrase_text: 'taking a zero', translation: null, translation_lang: 'es', translation_status: 'pending', video_title: 'CDT Day 51' },
  // Exhausted-retry: still `pending` but the automatic retries gave up → "Translation
  // failed" + Retry instead of a perpetual spinner.
  { id: 'l4', phrase_text: 'idly stand by', translation: null, translation_lang: 'es', translation_status: 'pending', video_title: 'Warn You', failed: true },
  done({ id: 'l3', phrase_text: 'the sound of the eighties', translation: 'el sonido de los ochenta', video_title: 'Flash FM' }),
])

const noLangCards = ref<CardsPanelCard[]>([
  { id: 'n1', phrase_text: 'taking a zero', translation: null, translation_lang: null, translation_status: 'pending', video_title: 'CDT Day 51' },
  { id: 'n2', phrase_text: 'the sound of the eighties', translation: null, translation_lang: null, translation_status: 'pending', video_title: 'Flash FM' },
  { id: 'n3', phrase_text: 'idly stand by', translation: null, translation_lang: null, translation_status: 'pending', video_title: 'Warn You' },
])

const longCards = ref<CardsPanelCard[]>([
  done({
    id: 'lg1',
    phrase_text: 'whether Jew or Gentile, need to demonstrate that they understand how much is at stake',
    translation: 'judío o gentil, deben demostrar que entienden lo que está en juego',
    video_title: 'Tried To Warn You — commentary breakdown',
  }),
  {
    id: 'lg2',
    phrase_text: "My 51st day on the CDT and I'm taking a zero in Leadville today",
    translation: null,
    translation_lang: 'es',
    translation_status: 'pending',
    video_title: 'CDT Day 51, Zero Day & Gear Talk',
  },
])

const cards = computed<CardsPanelCard[]>(() => {
  switch (cardMode.value) {
    case 'filled':
      return filledCards.value
    case 'loading':
      return loadingCards.value
    case 'nolang':
      return noLangCards.value
    case 'long':
      return longCards.value
    default:
      return []
  }
})

function serverReply() {
  const replies: Record<string, string> = {
    l1: 'mi día 51 en el CDT',
    l2: 'un día de descanso',
    lg2: 'mi día 51 en el CDT, hoy tomo un día de descanso en Leadville',
  }
  for (const list of [loadingCards, longCards]) {
    list.value = list.value.map((c) =>
      replies[c.id] ? { ...c, translation: replies[c.id], translation_status: 'done' } : c,
    )
  }
}

function onDelete(id: string) {
  log('delete', id)
  for (const list of [filledCards, loadingCards, noLangCards, longCards, deckSlideCards]) {
    list.value = list.value.filter((c) => c.id !== id)
  }
}

const cardsDescription = computed(() => {
  const who =
    account.value === 'loading'
      ? 'loading (spinner — session/profile resolving)'
      : account.value === 'signedIn'
        ? 'signed in (avatar → Go Pro / Sign out)'
        : 'guest ("Sign in")'
  const cardTxt: Record<CardMode, string> = {
    filled: 'normal cards',
    loading: 'translation loading (spinner → text)',
    nolang: 'no language set ("Set language to translate")',
    long: 'long text over 2 lines + video-title meta',
    empty: 'empty — onboarding hint',
    emptyv: 'empty in this video (filter on)',
  }
  const st: Record<FooterStatus, string> = {
    auto: 'count + Go Pro',
    limit: "you've saved 100 + Go Pro",
    subtitles: 'no subtitles here',
    'server-problem': 'server problem (signed-in, 503)',
    offline: 'not synced (signed-in)',
    'offline-anon': 'offline (anonymous)',
  }
  return `Account: ${who} · cards: ${cardTxt[cardMode.value]} · footer: ${st[footer.value]}.`
})

// ---------------- Cards slide-in (viewport-right deck) ----------------
// The slide demo uses the FULL CardsPanel, so its data is CardsPanelCard[].
const deckOpen = ref(false)
const deckFiltered = ref(false)
const deckSlideCards = ref<CardsPanelCard[]>([
  done({ id: 's1', phrase_text: 'idly stand by', translation: 'quedarse sin hacer nada', video_title: 'Tried To Warn You' }),
  done({ id: 's2', phrase_text: 'say things', translation: 'decir cosas', video_title: 'Flash FM' }),
  done({ id: 's3', phrase_text: 'looks the other way', translation: 'mirar hacia otro lado', video_title: 'Tried To Warn You' }),
  done({ id: 's4', phrase_text: 'escalating tensions', translation: 'tensiones crecientes', video_title: 'World News' }),
])

// ---------------- Player banner ----------------
const banner = ref<BannerStatus | null>('no-subtitles')

function setBanner(status: BannerStatus | null) {
  banner.value = status
}
function onBannerDismiss() {
  log('banner:dismiss')
  banner.value = null
}

const bannerDescription = computed(() => {
  const map: Record<BannerStatus, string> = {
    'no-subtitles': 'No subtitles (amber = attention) — the main blocker; without CC you can\'t capture.',
    limit: 'Limit (amber + a blue Go Pro action) — same wording as the panel footer.',
    'activating-pro': 'Activating (blue spinner) — a Go Pro checkout is being confirmed; the poll waits for the webhook to flip the account to Pro.',
    offline: 'Offline (gray = passive info) — no connectivity (a translate network error). Plain "Offline" for both audiences; cards save locally and sync when back online.',
    'server-problem': 'Server problem (amber) — the backend was reached but answered 503 (e.g. the translation vendor is down). You\'re online — distinct from Offline. Signed-in only.',
    'session-lost': 'Session lost (amber + a blue Sign in action + dismiss) — an involuntary sign-out (dead refresh token); the one case the app can\'t recover from on its own.',
    saved: 'Saved (green = success) — a short confirmation.',
  }
  return banner.value ? map[banner.value] : 'Banner hidden — nothing at rest.'
})

// ---------------- First-capture hint ----------------
const hintVisible = ref(true)
function onHintDismiss() {
  log('hint:dismiss')
  hintVisible.value = false
}

// ---------------- Pills / Capture ----------------
type CaptureMode = 'loading' | 'translated' | 'no-language' | 'long'
const captureVisible = ref(true)
const captureMode = ref<CaptureMode>('loading')
const captureLimit = ref(false)
const backToNowActive = ref(false)

function setCapture(mode: CaptureMode) {
  captureMode.value = mode
  captureVisible.value = true
}

const capturePhrase = computed(() =>
  captureMode.value === 'long'
    ? 'whether Jew or Gentile, need to demonstrate that they understand how much is at stake'
    : captureMode.value === 'no-language'
      ? 'the sound'
      : 'taking a zero',
)

const captureState = computed<CaptureTranslationState>(() => {
  if (captureMode.value === 'loading') return 'loading'
  if (captureMode.value === 'no-language') return 'no-language'
  return 'translated' // translated + long
})

const captureTranslation = computed(() =>
  captureMode.value === 'long'
    ? 'gente del mundo del espectáculo, judíos o gentiles, deben demostrar que entienden lo que está en juego'
    : 'un día de descanso',
)

// Subtitle line with the highlighted selection (context behind the popup).
const captureSubline = computed(() => {
  if (captureMode.value === 'no-language') {
    return { pre: "You're listening to Flash FM, ", hl: 'the sound', post: ' of the eighties' }
  }
  return { pre: "My 51st day and I'm ", hl: 'taking a zero', post: ' in Leadville' }
})

// ---------------- First-run language ----------------
const firstRunOpen = ref(true)
const chosenCode = ref<string | null>('es')
// The real translatable list (single source) for the language-window preview.
const previewLanguages = SUPPORTED_LANGUAGES.map((l) => ({
  code: l.code,
  native: l.native,
  english: l.label,
}))

function onLanguageSelect(code: string) {
  log('language:select', code)
  chosenCode.value = code
  firstRunOpen.value = false
}
function onFirstRunClose() {
  log('firstrun:close')
  firstRunOpen.value = false
}

// ---------------- Settings window ----------------
const settingsOpen = ref(true)
const settingsLangSet = ref(true)
const settingsLangCode = ref('en')
const settingsOnline = ref(true)
const settingsHover = ref(true)

function onSettingsSelectLanguage(code: string) {
  log('settings:selectLanguage', code)
  settingsLangCode.value = code
  settingsLangSet.value = true
}
function onSettingsToggleHover(value: boolean) {
  log('settings:toggleHover', String(value))
  settingsHover.value = value
}
function onSettingsClose() {
  log('settings:close')
  settingsOpen.value = false
}

const settingsDescription = computed(() => {
  const net = settingsOnline.value
    ? 'Online: controls work, no footer.'
    : 'Offline: controls dimmed + "Not synced" note.'
  const lang = settingsLangSet.value
    ? `Language set (${settingsLangCode.value}, with a check).`
    : 'Language not set ("Not set", no check) — the first-run entry point.'
  return `${net} ${lang}`
})

// ---------------- Auth page ----------------
const authState = ref<AuthState>('signin')
const authSuccess = ref<SuccessVariant>('signin')

function isAuth(state: AuthState) {
  return authState.value === state
}
function isSuccess(variant: SuccessVariant) {
  return authState.value === 'success' && authSuccess.value === variant
}
function setAuth(state: AuthState) {
  authState.value = state
}
function setSuccess(variant: SuccessVariant) {
  authSuccess.value = variant
  authState.value = 'success'
}
function onAuthNavigate(state: AuthState) {
  log('auth:navigate', state)
  authState.value = state
}

// ---------------- Upgrade page ----------------
const upgradeUser = ref<UpgradeUserState>('guest')
</script>

<style scoped>
.page {
  min-height: 100vh;
  background: #0f0f0f;
  color: #fff;
  padding: 26px 16px;
  display: flex;
  flex-direction: column;
  align-items: center;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
}

.h1 {
  font-size: 20px;
  font-weight: 500;
  margin: 0 0 4px;
}

.sub {
  font-size: 13px;
  color: #aaa;
  margin: 0 0 18px;
  max-width: 380px;
  text-align: center;
}

.tabs {
  display: flex;
  gap: 6px;
  margin-bottom: 18px;
  flex-wrap: wrap;
  justify-content: center;
}

.tab {
  font: inherit;
  font-size: 13px;
  background: #1a1a1a;
  color: #ccc;
  border: 0.5px solid #333;
  border-radius: 8px;
  padding: 7px 12px;
  cursor: pointer;
}

.tab:hover {
  background: #232323;
}

.tab.active {
  background: #12395c;
  border-color: #3ea6ff;
  color: #fff;
}

.ctlwrap {
  margin-bottom: 16px;
}

.rowctl {
  display: flex;
  gap: 6px;
  align-items: center;
  margin-bottom: 8px;
  flex-wrap: wrap;
  justify-content: center;
}

.lbl {
  font-size: 12px;
  color: #888;
  margin-right: 2px;
}

.btn {
  font: inherit;
  font-size: 12px;
  background: #1f1f1f;
  color: #fff;
  border: 0.5px solid #333;
  border-radius: 8px;
  padding: 6px 10px;
  cursor: pointer;
}

.btn:hover {
  background: #272727;
}

.btn.active {
  background: #12395c;
  border-color: #3ea6ff;
}

.chosen {
  font-size: 12px;
  color: #8cc8ff;
}

/* Standalone full pages (Auth / Upgrade) render directly, not inside the fake
   player box — they bring their own card chrome. */
.fullpage {
  width: 100%;
  display: flex;
  justify-content: center;
}

/* Mock player stage — context for the over-video overlays (not a shipped
   component). Provides the position: relative container the overlays anchor to. */
.stage-wrap {
  width: 100%;
  max-width: 640px;
}

.stage {
  position: relative;
  background: #2b2f38;
  border-radius: 12px;
  overflow: hidden;
  aspect-ratio: 16 / 9;
}

.subline-wrap {
  position: absolute;
  left: 16px;
  right: 16px;
  bottom: 56px;
  display: flex;
  justify-content: center;
}

.subline {
  background: rgba(8, 8, 8, 0.82);
  color: #fff;
  font-size: 15px;
  padding: 6px 10px;
  border-radius: 6px;
}

/* Capture-tab subtitle: kept to one line so a long selection can't grow up into
   the popup; the highlighted span marks the picked phrase. */
.captureSubline {
  background: rgba(8, 8, 8, 0.82);
  color: #fff;
  font-size: 15px;
  padding: 6px 10px;
  border-radius: 6px;
  max-width: 88%;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.hl {
  background: #3ea6ff;
  border-radius: 3px;
  padding: 0 2px;
}

.track {
  position: absolute;
  left: 12px;
  right: 12px;
  bottom: 12px;
  height: 3px;
  background: rgba(255, 255, 255, 0.28);
  border-radius: 2px;
}

.track > i {
  display: block;
  width: 20%;
  height: 100%;
  background: #f00;
  border-radius: 2px;
}

/* Mock control bar for the slide-in tab (its own track so it doesn't collide with
   the shared absolute .track used by other tabs). */
.ctrlbar {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  padding: 0 12px 8px;
  z-index: 5;
}

.ctrlTrack {
  height: 3px;
  background: rgba(255, 255, 255, 0.28);
  border-radius: 2px;
  margin-bottom: 7px;
}

.ctrlTrack > i {
  display: block;
  width: 53%;
  height: 100%;
  background: #f00;
  border-radius: 2px;
}

.ctrlrow {
  display: flex;
  align-items: center;
  gap: 12px;
  color: #fff;
}

.ctrlIcon {
  color: #fff;
  flex-shrink: 0;
}

.ctrlTime {
  font-size: 11px;
  color: #ddd;
  white-space: nowrap;
}

.ctrlSpacer {
  flex: 1;
}

.deckbtn {
  background: none;
  border: none;
  cursor: pointer;
  color: #fff;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 0;
}

.deckBadge {
  font-size: 12px;
}

/* The sliding cards panel: fixed to the viewport's right edge, full viewport
   height, off-screen at translateX(100%) and sliding to translateX(0). One
   behavior everywhere (no over-video vs full-page variants). */
.slidePanel {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  z-index: 50;
  transform: translateX(100%);
  transition: transform 0.26s ease;
  display: flex;
}

.slidePanelOpen {
  transform: translateX(0);
}

/* Stretch the CardsPanel (the wrapper's only child) to the full viewport height so
   it reads as a docked side panel. :deep reaches the child component's root. */
.slidePanel > :deep(*) {
  height: 100%;
  border-radius: 0;
}

.note {
  font-size: 12px;
  color: #888;
  margin: 14px 0 0;
  max-width: 480px;
  text-align: center;
}

.note code {
  color: #8cc8ff;
  font-size: 11px;
}

.log {
  font-size: 12px;
  color: #5a9bd8;
  margin: 6px 0 0;
}
</style>
