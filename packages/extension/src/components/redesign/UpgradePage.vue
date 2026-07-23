<template>
  <!-- Redesign upgrade-to-Pro page — PRESENTATIONAL ONLY. A standalone full page
       (not an over-video overlay). Visual target:
       docs/mvp/dd/minimal-design-upgrade.html. Shares one visual style with the
       auth page. `userState` changes ONLY the CTA; the rest of the page is static.
       Two placeholders are props so they stay easy to change: `price` ($3 is a
       placeholder) and the cloud benefit copy (cloud is also free — may need
       rewording). Icons: @tabler/icons-vue (redesign standard). -->
  <div :class="$style.page">
    <div :class="$style.top">
      <button :class="$style.back" @click="emit('back')">
        <IconArrowLeft :size="18" />Back
      </button>
      <span :class="$style.spacer" />
      <span :class="$style.mark"><IconCards :size="15" />SayAgain</span>
    </div>

    <!-- ===== hero ===== -->
    <div :class="$style.hero">
      <div :class="$style.badge"><IconRocket :size="28" :class="$style.badgeIcon" /></div>
      <h1 :class="$style.h1">SayAgain Pro</h1>
      <p :class="$style.tag">
        Learn with no limits. Save as many phrases as you want — the 100-card limit is gone.
      </p>
      <div :class="$style.price">
        <span :class="$style.amt">{{ price }}</span><span :class="$style.per">{{ pricePer }}</span>
      </div>

      <div :class="$style.ctaBox">
        <template v-if="userState === 'guest'">
          <p :class="$style.needSignIn">
            <IconInfoCircle :size="14" />You need to sign in to get Pro
          </p>
          <button :class="$style.primary" @click="emit('signInAndUpgrade')">
            <IconRocket :size="17" />Sign in and get Pro
          </button>
        </template>

        <template v-else-if="userState === 'free'">
          <button :class="$style.primary" @click="emit('getPro')">
            <IconRocket :size="17" />Get Pro · opens Stripe
          </button>
        </template>

        <template v-else>
          <div :class="$style.activeBox">
            <IconCircleCheck :size="17" :class="$style.activeIcon" />
            <span :class="$style.activeTxt">Pro is active — no limit</span>
          </div>
          <button :class="$style.ghost" @click="emit('manageSubscription')">
            <IconExternalLink :size="16" />Manage subscription
          </button>
        </template>
      </div>

      <p :class="$style.fine">Cancel anytime · no hidden fees</p>
    </div>

    <!-- ===== plan comparison ===== -->
    <div :class="$style.section">
      <div :class="$style.plans">
        <div :class="[$style.plan, $style.planFree]">
          <p :class="$style.plLabelFree">Free</p>
          <p :class="$style.bigFree">100</p>
          <p :class="$style.capFree">cards</p>
        </div>
        <div :class="[$style.plan, $style.planPro]">
          <span :class="$style.proBadge">Pro</span>
          <p :class="$style.plLabelPro">With Pro</p>
          <p :class="$style.bigPro">∞</p>
          <p :class="$style.capPro">no limit</p>
        </div>
      </div>
    </div>

    <!-- ===== what you get ===== -->
    <div :class="$style.section">
      <h2 :class="$style.h2">What you get with Pro</h2>
      <div :class="$style.benefits">
        <div :class="$style.benefit">
          <IconInfinity :size="20" :class="$style.benefitIcon" />
          <div>
            <p :class="$style.benefitTitle">Unlimited cards</p>
            <p :class="$style.benefitDesc">No 100-card limit — keep saving phrases, however many you have.</p>
          </div>
        </div>
        <div :class="$style.benefit">
          <IconDevices :size="20" :class="$style.benefitIcon" />
          <div>
            <p :class="$style.benefitTitle">{{ cloudBenefitTitle }}</p>
            <p :class="$style.benefitDesc">{{ cloudBenefitDesc }}</p>
          </div>
        </div>
        <div :class="$style.benefit">
          <IconHeartHandshake :size="20" :class="$style.benefitIcon" />
          <div>
            <p :class="$style.benefitTitle">Support the project</p>
            <p :class="$style.benefitDesc">Your subscription helps us grow SayAgain and add new things.</p>
          </div>
        </div>
      </div>
    </div>

    <!-- ===== FAQ ===== -->
    <div :class="$style.section">
      <h2 :class="$style.h2">Common questions</h2>
      <div :class="$style.faq">
        <div>
          <p :class="$style.q">What happens to my cards if I cancel?</p>
          <p :class="$style.a">
            All your saved cards stay with you and you can still see them. New saves are
            limited again once you have more than 100.
          </p>
        </div>
        <div>
          <p :class="$style.q">How does payment work?</p>
          <p :class="$style.a">
            Through Stripe — safe and secure. Stripe handles your card, and we never see it.
          </p>
        </div>
        <div>
          <p :class="$style.q">Can I cancel anytime?</p>
          <p :class="$style.a">
            Yes, in your Stripe account, right from the plugin. After you cancel, your account
            goes back to the free plan.
          </p>
        </div>
      </div>
    </div>

    <!-- ===== Stripe trust line ===== -->
    <div :class="$style.trust">
      <IconLock :size="14" /> You pay with Stripe. We never see your card.
    </div>
  </div>
</template>

<script setup lang="ts">
import {
  IconArrowLeft,
  IconCards,
  IconRocket,
  IconInfinity,
  IconDevices,
  IconHeartHandshake,
  IconLock,
  IconInfoCircle,
  IconExternalLink,
  IconCircleCheck,
} from '@tabler/icons-vue'

export type UpgradeUserState = 'guest' | 'free' | 'pro'

withDefaults(
  defineProps<{
    userState: UpgradeUserState
    /** Placeholder price ($3 is not final) — kept as a prop so it's easy to change. */
    price?: string
    pricePer?: string
    /** Cloud benefit copy — flagged for rewording (cloud is also free), kept as props. */
    cloudBenefitTitle?: string
    cloudBenefitDesc?: string
  }>(),
  {
    price: '$3',
    pricePer: '/ month',
    cloudBenefitTitle: 'All your cards in the cloud',
    cloudBenefitDesc: 'Your cards live in your account and work on all your devices.',
  },
)

const emit = defineEmits<{
  back: []
  signInAndUpgrade: []
  getPro: []
  manageSubscription: []
}>()
</script>

<style module>
.page {
  --accent: #3ea6ff;
  --accent-soft: #8cc8ff;

  width: 100%;
  max-width: 680px;
  background: #0f0f0f;
  border-radius: 14px;
  overflow: hidden;
  border: 0.5px solid #262626;
  color: #fff;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
}

.top {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 14px 20px;
  border-bottom: 0.5px solid #1f1f1f;
}

.back {
  cursor: pointer;
  color: #888;
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  background: none;
  border: none;
}

.back:hover {
  color: #ccc;
}

.mark {
  display: flex;
  align-items: center;
  gap: 4px;
  color: #666;
  font-size: 12px;
}

.spacer {
  flex: 1;
}

/* hero */
.hero {
  padding: 44px 28px 40px;
  text-align: center;
  border-bottom: 0.5px solid #1f1f1f;
}

.badge {
  width: 56px;
  height: 56px;
  border-radius: 16px;
  background: rgba(62, 166, 255, 0.12);
  border: 1px solid #2f5a80;
  display: flex;
  align-items: center;
  justify-content: center;
  margin: 0 auto 16px;
}

.badgeIcon {
  color: var(--accent);
}

.h1 {
  margin: 0 0 8px;
  font-size: 28px;
  font-weight: 500;
  color: #fff;
}

.tag {
  margin: 0 auto 22px;
  font-size: 15px;
  color: #aaa;
  max-width: 380px;
  line-height: 1.5;
}

.price {
  display: flex;
  align-items: baseline;
  gap: 7px;
  justify-content: center;
  margin-bottom: 22px;
}

.amt {
  font-size: 40px;
  font-weight: 500;
  color: #fff;
}

.per {
  font-size: 15px;
  color: #888;
}

.ctaBox {
  max-width: 320px;
  margin: 0 auto;
}

.needSignIn {
  margin: 0 0 10px;
  font-size: 12px;
  color: #e0c48a;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
}

.primary {
  all: unset;
  box-sizing: border-box;
  cursor: pointer;
  width: 100%;
  text-align: center;
  background: var(--accent);
  color: #fff;
  font-size: 15px;
  font-weight: 500;
  padding: 14px;
  border-radius: 11px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
}

.primary:hover {
  background: #2f96f0;
}

.ghost {
  all: unset;
  box-sizing: border-box;
  cursor: pointer;
  width: 100%;
  text-align: center;
  background: transparent;
  color: #ddd;
  border: 0.5px solid #3a3a3a;
  font-size: 14px;
  padding: 13px;
  border-radius: 11px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
}

.ghost:hover {
  background: #191919;
}

.activeBox {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  background: rgba(62, 166, 255, 0.08);
  border: 0.5px solid #2f5a80;
  border-radius: 11px;
  padding: 13px;
  margin-bottom: 10px;
}

.activeIcon {
  color: var(--accent);
}

.activeTxt {
  font-size: 14px;
  color: #cfe4f7;
}

.fine {
  margin: 12px 0 0;
  font-size: 12px;
  color: #777;
}

/* sections */
.section {
  padding: 36px 28px;
  border-bottom: 0.5px solid #1f1f1f;
}

.h2 {
  margin: 0 0 20px;
  font-size: 17px;
  font-weight: 500;
  color: #fff;
  text-align: center;
}

/* plans */
.plans {
  display: flex;
  gap: 14px;
  max-width: 460px;
  margin: 0 auto;
}

.plan {
  flex: 1;
  border-radius: 12px;
  padding: 18px;
  text-align: center;
}

.planFree {
  background: #161616;
  border: 0.5px solid #2b2b2b;
}

.planPro {
  background: rgba(62, 166, 255, 0.08);
  border: 1.5px solid var(--accent);
  position: relative;
}

.plLabelFree {
  margin: 0 0 10px;
  font-size: 13px;
  color: #888;
}

.plLabelPro {
  margin: 0 0 10px;
  font-size: 13px;
  color: var(--accent-soft);
}

.bigFree {
  margin: 0;
  font-size: 30px;
  font-weight: 500;
  color: #cfcfcf;
}

.bigPro {
  margin: 0;
  font-size: 30px;
  font-weight: 500;
  color: #fff;
}

.capFree {
  margin: 4px 0 0;
  font-size: 12px;
  color: #777;
}

.capPro {
  margin: 4px 0 0;
  font-size: 12px;
  color: #9cc7ee;
}

.proBadge {
  position: absolute;
  top: -9px;
  left: 50%;
  transform: translateX(-50%);
  background: var(--accent);
  color: #fff;
  font-size: 10px;
  padding: 2px 9px;
  border-radius: 999px;
}

/* benefits */
.benefits {
  max-width: 440px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.benefit {
  display: flex;
  gap: 12px;
  align-items: flex-start;
}

.benefitIcon {
  color: var(--accent);
  margin-top: 1px;
  flex-shrink: 0;
}

.benefitTitle {
  margin: 0;
  font-size: 14px;
  color: #eee;
}

.benefitDesc {
  margin: 3px 0 0;
  font-size: 12px;
  color: #888;
  line-height: 1.5;
}

/* faq */
.faq {
  max-width: 460px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.q {
  margin: 0 0 4px;
  font-size: 13px;
  color: #ddd;
}

.a {
  margin: 0;
  font-size: 12px;
  color: #888;
  line-height: 1.5;
}

/* trust */
.trust {
  padding: 18px 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  color: #777;
  font-size: 12px;
}
</style>
