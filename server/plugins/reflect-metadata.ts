// `@simplewebauthn/server` reads attestation certificates with `@peculiar/x509`, which loads
// `tsyringe`, which refuses to load unless the `Reflect` metadata API exists. The library imports
// `reflect-metadata` itself, but Nitro dropped that import as free of side effects, so every
// passkey route answered 500 in the built Worker (`moduleSideEffects` in nuxt.config.ts now keeps
// it). Plugins run before any route chunk, so importing it here also makes sure it is in place
// before `tsyringe` loads. Apache-2.0, already in the lockfile through the
// passkey library; pinned here as a direct dependency.
import 'reflect-metadata'

export default defineNitroPlugin(() => {})
