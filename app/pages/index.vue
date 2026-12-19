<script setup lang="ts">
import { hasPage } from '#shared/site-nav'

// The pre-launch home page (W3, #12). Roles are listed as the admin sets them (ADR-0020).
// Buttons to pages that aren't built yet stay hidden until their route is
// listed, so the page never shows a dead link (W10).
const { t } = useI18n()

usePageHead({
  title: () => t('home.title'),
  // Its own words, short enough for a link preview (A24).
  description: () => t('home.description'),
})

// The art button points at an artist role, so it waits until one is open.
const { roles: listed } = await useListedRoles()
const artRole = computed(() => {
  const role = listed.value.find((r) => r.slug.startsWith('artist-') && r.status === 'open')
  return role && { ...role, path: `/roles/${role.slug}` }
})
const sayHello = hasPage('/say-hello')
const promise = hasPage('/all-ages-promise')
</script>

<template>
  <div class="home">
    <section class="home-hero" aria-labelledby="home-title">
      <div class="home-hero__text">
        <span class="sticker">{{ t('home.hero.sticker') }}</span>
        <h1 id="home-title" class="home-hero__title">{{ t('home.hero.title') }}</h1>
        <p class="lede">{{ t('home.hero.lede') }}</p>
        <div class="home-hero__actions">
          <a href="#roles" class="button button--primary">{{ t('home.hero.see_roles') }}</a>
          <NuxtLink v-if="sayHello" to="/say-hello" class="button button--secondary">
            {{ t('site.nav.say_hello') }}
          </NuxtLink>
        </div>
      </div>
      <div class="home-hero__art">
        <HeroIllustration />
        <NuxtLink
          v-if="artRole"
          :to="artRole.path"
          class="button button--primary button--small home-hero__art-button"
        >
          {{ t('home.hero.art_button') }}
        </NuxtLink>
      </div>
    </section>

    <section id="roles" class="home-roles" aria-labelledby="roles-title">
      <h2 id="roles-title">{{ t('home.roles.title') }}</h2>
      <p class="muted">{{ t('home.roles.lede') }}</p>
      <RoleList />
    </section>

    <section class="band home-parents" aria-labelledby="parents-title">
      <div class="home-parents__text">
        <h2 id="parents-title">{{ t('home.parents.title') }}</h2>
        <p>{{ t('home.parents.body') }}</p>
      </div>
      <NuxtLink v-if="promise" to="/all-ages-promise" class="button button--secondary">
        {{ t('home.parents.read_promise') }}
      </NuxtLink>
    </section>
  </div>
</template>
