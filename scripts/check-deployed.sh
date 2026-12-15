#!/usr/bin/env bash
# Checks a deployed environment answers, sends the security headers we rely on,
# serves only our own scripts, and tells search engines what D-14 says.
# Runs on a GitHub runner after every live deploy (ADR-0001). It needs no
# credentials. The end-to-end tests run on a local Worker, so they can't see
# what the Cloudflare zone adds to a page (Rocket Loader, email obfuscation,
# Web Analytics, Zaraz): this is where that is caught (INF-08, #61, #139).
# Usage: scripts/check-deployed.sh <base-url> [indexed|noindex]
#   indexed: live, whose public pages may be indexed (D-14).
#   noindex: anywhere else; every page says noindex. The default.
set -euo pipefail

base="${1:?usage: scripts/check-deployed.sh <base-url> [indexed|noindex]}"
base="${base%/}"
robots="${2:-noindex}"
case "$robots" in
  indexed | noindex) ;;
  *) echo "Unknown robots setting: $robots" >&2; exit 2 ;;
esac

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
failed=0

# The home page, a form page and a role page. The form page is the only one
# where Cloudflare Turnstile's script may load (S5).
# /roles/trustee: the only published role page today (shared/forms/roles/trustee.ts).
pages=(/ /say-hello /roles/trustee)
form_pages=" /say-hello "
turnstile_origin="https://challenges.cloudflare.com"

# Fetches $base$1 into $work, retrying while a new version reaches every location.
fetch() {
  local path="$1" name="$2" status attempt
  for attempt in 1 2 3 4 5; do
    status="$(curl --silent --show-error --output "$work/$name.html" \
      --dump-header "$work/$name.headers" --write-out '%{http_code}' "$base$path")" || status=000
    [ "$status" = 200 ] && return 0
    echo "Attempt $attempt: $base$path returned $status, retrying."
    sleep 5
  done
  echo "::error::$base$path returned $status."
  return 1
}

header() {
  grep -iE "^$2:" "$work/$1.headers" | head -n 1 | cut -d: -f2- | tr -d '\r' | sed -E 's/^ +//'
}

# Header values from P5 (security design), "Hardening the site".
check() {
  local name="$1" pattern="$2"
  if ! grep -iE "^$name:" "$work/home.headers" | grep -qiE "$pattern"; then
    echo "::error::Header $name is missing or does not match: $pattern"
    failed=1
  fi
}

# Every <script> must carry this response's nonce. A src must be on our own
# origin (or Turnstile's, on a form page) and never under /cdn-cgi/, where the
# zone's own scripts live (email-decode.min.js, rocket-loader, beacon.min.js).
check_scripts() {
  local path="$1" name="$2" nonce tag src
  nonce="$(header "$name" content-security-policy | grep -oE "'nonce-[^']+'" | head -n 1 \
    | sed -E "s/^'nonce-//; s/'$//")" || true
  if [ -z "$nonce" ]; then
    echo "::error::$path: the Content-Security-Policy has no nonce."
    failed=1
  fi
  while IFS= read -r tag; do
    [ -z "$tag" ] && continue
    if [ -z "$nonce" ] || ! grep -qF "nonce=\"$nonce\"" <<<"$tag"; then
      echo "::error::$path: a script without this response's nonce: $tag"
      failed=1
    fi
    src="$(grep -oiE "\bsrc=(\"[^\"]*\"|'[^']*'|[^ >]+)" <<<"$tag" | head -n 1 \
      | sed -E "s/^src=//I; s/^[\"']//; s/[\"']$//")" || true
    [ -z "$src" ] && continue
    if grep -qiE '/cdn-cgi/' <<<"$src"; then
      echo "::error::$path: a Cloudflare zone script: $src"
      failed=1
    elif grep -qiE '^(https?:)?//' <<<"$src"; then
      case "$src" in
        "$base"/*) ;;
        "$turnstile_origin"/*)
          if [[ "$form_pages" != *" $path "* ]]; then
            echo "::error::$path: Turnstile loads on a page without a form: $src"
            failed=1
          fi
          ;;
        *)
          echo "::error::$path: a script from another origin: $src"
          failed=1
          ;;
      esac
    fi
  done < <(tr '\n' ' ' < "$work/$name.html" | grep -oiE '<script\b[^>]*>' || true)
}

# D-14: on live, public pages may be indexed and the never-indexed paths say
# noindex; everywhere else every page says noindex.
check_robots() {
  local path="$1" name="$2" want="$3" value
  value="$(header "$name" x-robots-tag || true)"
  if [ "$want" = index ] && ! grep -qE '^index\b' <<<"$value"; then
    echo "::error::$path: X-Robots-Tag is '$value', expected it to allow indexing."
    failed=1
  elif [ "$want" = noindex ] && ! grep -qE '^noindex\b' <<<"$value"; then
    echo "::error::$path: X-Robots-Tag is '$value', expected noindex."
    failed=1
  fi
}

fetch / home
check content-security-policy "default-src 'self'"
check content-security-policy "frame-ancestors 'none'"
check strict-transport-security "max-age=[0-9]+.*preload"
check referrer-policy "no-referrer"
check permissions-policy "camera=\(\).*microphone=\(\)|microphone=\(\).*camera=\(\)"
check permissions-policy "geolocation=\(\)"
check x-content-type-options "nosniff"

index=1
for path in "${pages[@]}"; do
  name="home"
  if [ "$path" != / ]; then
    name="page$index"
    index=$((index + 1))
    fetch "$path" "$name" || { failed=1; continue; }
  fi
  check_scripts "$path" "$name"
  if [ "$robots" = indexed ]; then
    check_robots "$path" "$name" index
  else
    check_robots "$path" "$name" noindex
  fi
done

fetch /sign-in sign-in || failed=1
[ -f "$work/sign-in.headers" ] && check_robots /sign-in sign-in noindex

fetch /robots.txt robots || failed=1
if [ -f "$work/robots.html" ]; then
  if [ "$robots" = indexed ]; then
    for path in /f/ /admin /helper /api /sign-in; do
      if ! grep -qxF "Disallow: $path" <(tr -d '\r' < "$work/robots.html"); then
        echo "::error::robots.txt does not disallow $path."
        failed=1
      fi
    done
    if grep -qxF "Disallow: /" <(tr -d '\r' < "$work/robots.html"); then
      echo "::error::robots.txt disallows the whole site on live."
      failed=1
    fi
  elif ! grep -qxF "Disallow: /" <(tr -d '\r' < "$work/robots.html"); then
    echo "::error::robots.txt does not disallow the whole site."
    failed=1
  fi
fi

echo "Response headers from $base/:"
cat "$work/home.headers"
exit "$failed"
