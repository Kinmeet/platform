import { describe, expect, it } from 'vitest'
import { visibleText } from '../../../../app/utils/visible-text'

// Respondents' text on the responses screen (Nadia, #182). Made-up text only.
describe('visibleText', () => {
  it('shows a right-to-left override as its code, so it cannot disguise the text', () => {
    expect(visibleText('Sample ‮gpj.exe')).toBe('Sample [U+202E]gpj.exe')
  })

  it('shows direction marks, isolates and zero-width characters', () => {
    expect(visibleText('a‎b‏c⁦d⁩e​f﻿g')).toBe(
      'a[U+200E]b[U+200F]c[U+2066]d[U+2069]e[U+200B]f[U+FEFF]g',
    )
  })

  it('shows other control characters, and keeps line breaks and tabs', () => {
    expect(visibleText('one\ntwo\tthree\u0007\u001B')).toBe('one\ntwo\tthree[U+0007][U+001B]')
  })

  it('leaves ordinary text, Welsh and right-to-left letters alone', () => {
    const text = 'Sample Fox · Fyddwch chi’n dod? · שלום · مرحبا'
    expect(visibleText(text)).toBe(text)
  })
})
