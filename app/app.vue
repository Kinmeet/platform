<script setup lang="ts">
// Each page sets its own title; the site name goes after it (#11).
const head = useSiteHead()
// Nuxt UI's own words in the site's language (#213).
const uiLocale = useUiLocale()
</script>

<template>
  <Html :lang="head.htmlAttrs?.lang">
    <Body>
      <UApp :locale="uiLocale" :toaster="null">
        <NuxtLayout>
          <NuxtPage />
        </NuxtLayout>
        <!-- The passkey re-check (#377): here, so every admin page has it, whatever its layout. -->
        <AdminPasskeyCheck />
      </UApp>
    </Body>
  </Html>
</template>
