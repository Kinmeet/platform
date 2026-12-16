<template>
  <div class="site site--public">
    <SkipLink />
    <SiteHeader />
    <main id="main" class="site__main" tabindex="-1">
      <slot />
    </main>
    <CookieNote />
    <SiteFooter />
  </div>
</template>
