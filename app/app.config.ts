/*
 * Nuxt UI's controls drawn in the site's own patch language (ADR-0013, #283), so a form built with
 * the forms engine looks like the pages around it: 3px bark outlines, 14px field corners, white
 * fields at the site's 52px control height, pill buttons with a hard offset shadow, Fredoka on
 * buttons, choices as full-width tiles. These overrides merge with Nuxt UI's own theme: a class
 * here replaces the default class it conflicts with, and a component's `ui` prop still wins.
 *
 * Colours and sizes come from tokens.css, never hard-coded, so the contrast test still covers
 * them. The focus ring is not set here: focus.css draws the one site ring, above every utility.
 */

/** Nuxt UI's own hover guard for cards: only when the choice is enabled, unfocused, unticked. */
const idleHover =
  'hover:not-has-disabled:not-has-aria-disabled:not-has-focus-visible:not-has-data-[state=checked]:'

/** A field's body text: 17px, as everywhere else on the site. */
const fieldText = 'text-(length:--text-body) leading-snug'

/** A text field: white, 52px tall, a 3px bark outline drawn inside it, 14px corners. */
const fieldSize = `min-h-(--control-height) px-4 py-2.5 ${fieldText} gap-2`
const fieldOutline =
  'text-(--colour-text) bg-(--colour-elevated) ring-3 ring-inset ring-(--colour-outline)'
/** Focus keeps the bark outline (Nuxt UI turns it green); focus.css adds the ring outside. */
const fieldFocus = 'focus-visible:ring-(--colour-outline)'
/** A field with an error: a thicker outline as well as the colour, so it never relies on colour. */
const fieldError = 'ring-4 ring-error focus-visible:ring-error'

const textField = {
  slots: { base: 'rounded-(--radius-field) disabled:opacity-100 disabled:bg-(--colour-disabled)' },
  variants: {
    size: { md: { base: fieldSize }, lg: { base: fieldSize } },
    variant: { outline: fieldOutline, subtle: fieldOutline },
  },
  compoundVariants: [
    { color: ['primary', 'neutral'], variant: ['outline', 'subtle'], class: fieldFocus },
    { color: 'error', highlight: true, class: fieldError },
    // Nuxt UI drops field text to 14px on wider screens; ours stays at body size, which also
    // stops iOS Safari zooming in on focus.
    { fixed: false, size: ['md', 'lg'], class: 'md:text-(length:--text-body)' },
  ],
}

/**
 * A date or a time typed in parts (day, month, year; hours, minutes). Nuxt UI draws its focus with
 * `has-focus-visible:`, since the parts take focus rather than the field.
 */
const dateField = {
  slots: {
    base: 'rounded-(--radius-field)',
    // An empty part ("dd", "mm", "yyyy") stays readable: muted, not Nuxt UI's dimmed grey.
    segment:
      'data-placeholder:text-(--colour-text-muted) data-[segment=literal]:text-(--colour-text-muted)',
  },
  variants: {
    size: { md: { base: fieldSize }, lg: { base: fieldSize } },
    variant: { outline: fieldOutline, subtle: fieldOutline },
  },
  compoundVariants: [
    {
      color: ['primary', 'neutral'],
      variant: ['outline', 'subtle'],
      class: 'has-focus-visible:ring-(--colour-outline)',
    },
    { color: 'error', highlight: true, class: 'ring-4 ring-error has-focus-visible:ring-error' },
    { fixed: false, size: ['md', 'lg'], class: 'md:text-(length:--text-body)' },
    {
      variant: ['outline', 'subtle'],
      class: { segment: 'focus:bg-(--colour-selected) focus:text-(--colour-text)' },
    },
  ],
}

/** A choice as a tile: the whole box is the label, at least 56px tall (the old `.choice`). */
const tile =
  'items-center gap-3 min-h-14 px-4 py-3 border-3 border-(--colour-outline) rounded-(--radius-field) bg-(--colour-elevated) font-semibold text-(--colour-text) cursor-pointer'
/** Ticked: the selected tint and a thicker outline, so it never relies on the tint. */
const tileChecked =
  'has-data-[state=checked]:bg-(--colour-selected) has-data-[state=checked]:border-(--colour-outline) has-data-[state=checked]:inset-ring-2 has-data-[state=checked]:inset-ring-(--colour-outline)'
/** The tile keeps its look on hover and focus; focus.css draws the ring round the whole tile. */
const tileStates = `${idleHover}bg-(--colour-elevated) ${idleHover}border-(--colour-outline) not-has-disabled:has-focus-visible:border-(--colour-outline)`
const tileError =
  'not-has-disabled:border-error not-has-disabled:has-data-[state=checked]:border-error'

/** The 24px radio dot or tick box inside a tile. */
const control = 'size-6 ring-2 ring-(--colour-outline) bg-(--colour-elevated)'

/** A question's legend: 18px bold, so it always outranks its options (old `legend`, #283). */
const legendSize = 'text-(length:--text-body-large)'
const legend = `mb-2 ${legendSize} font-bold leading-snug text-(--colour-text)`

export default defineAppConfig({
  ui: {
    button: {
      slots: {
        // A button that is a link drops the browser's link underline: its outline and shape say
        // it can be pressed, and the underline would run through a wrapped label.
        base: 'rounded-full no-underline font-(family-name:--font-display) font-semibold cursor-pointer transition-[color,background-color,transform,box-shadow] duration-(--press-duration)',
        // Nuxt UI cuts a long label off with "…". A button says what it does, so on a narrow
        // phone the words wrap onto a second line instead, and a word too long for the button
        // breaks rather than being cut off (WCAG 1.4.10 Reflow).
        label: 'text-clip whitespace-normal wrap-break-word text-center',
      },
      variants: {
        size: {
          xs: { base: 'px-2.5 py-1 text-sm gap-1' },
          sm: { base: 'px-3 py-1.5 text-sm gap-1.5' },
          md: { base: 'px-4 py-2 text-base gap-2' },
          // The site's main button (the old `.button`): 52px, 19px Fredoka.
          lg: {
            base: 'min-h-(--control-height) px-6 py-2 text-(length:--text-button) leading-tight gap-2',
          },
          xl: { base: 'min-h-(--control-height) px-7 py-2 text-xl leading-tight gap-2' },
        },
      },
      compoundVariants: [
        // Filled and outlined buttons are patches: a 3px bark outline and a hard shadow that the
        // button presses into (the old `.button`). Disabled, they take the site's disabled colours
        // at full opacity (`.button:disabled`); ghost and link buttons keep Nuxt UI's fade, so a
        // disabled icon button still looks unavailable (Robin, #315).
        {
          variant: ['solid', 'outline'],
          class:
            'disabled:opacity-100 aria-disabled:opacity-100 border-3 border-(--colour-outline) ring-0 shadow-(--shadow-button) not-disabled:not-aria-disabled:hover:translate-0.5 not-disabled:not-aria-disabled:hover:shadow-(--shadow-button-pressed) not-disabled:not-aria-disabled:active:translate-1 not-disabled:not-aria-disabled:active:shadow-none disabled:border-(--colour-stone) disabled:bg-(--colour-disabled) disabled:text-(--colour-disabled-text) disabled:shadow-none aria-disabled:border-(--colour-stone) aria-disabled:bg-(--colour-disabled) aria-disabled:text-(--colour-disabled-text) aria-disabled:shadow-none',
        },
        {
          variant: ['solid', 'outline'],
          size: ['xs', 'sm'],
          class: 'shadow-(--shadow-button-small)',
        },
        // The main action is sunwarm with bark words (`.button--primary`).
        {
          color: 'primary',
          variant: 'solid',
          class:
            'bg-(--colour-sunwarm) text-(--colour-bark) hover:bg-(--colour-sunwarm) active:bg-(--colour-sunwarm)',
        },
        // Other actions are white (`.button--secondary`).
        {
          color: ['primary', 'neutral'],
          variant: 'outline',
          class:
            'bg-(--colour-elevated) text-(--colour-bark) hover:bg-(--colour-elevated) active:bg-(--colour-elevated)',
        },
        // A labelled ghost button is a link that sits beside buttons (`.button--ghost`), such as
        // "Back". Icon-only ghost buttons keep Nuxt UI's quiet look.
        {
          color: ['primary', 'neutral'],
          variant: 'ghost',
          square: false,
          class:
            'px-2 text-(--colour-link) underline decoration-3 underline-offset-5 hover:bg-transparent active:bg-transparent hover:text-(--colour-link-hover) active:text-(--colour-link-hover)',
        },
      ],
    },

    // A small dialog (the passkey re-check, #377) is a patch on the page: a 3px bark outline,
    // rounded patch corners and the hero's hard shadow, because it sits above everything else.
    modal: {
      slots: {
        content:
          'max-w-md rounded-(--radius-patch) border-3 border-(--colour-outline) bg-(--colour-elevated) shadow-(--shadow-hero) ring-0 divide-y-0',
        header: 'pb-0',
        title: 'font-(family-name:--font-display) text-(length:--text-card) leading-tight',
        description: 'text-(length:--text-body) text-(--colour-text)',
        body: 'pt-4',
      },
    },

    // Notices (#368): drawn as the site's patches rather than Nuxt UI's faint tinted boxes. A
    // 3px outline in the notice's colour, a pale tint of it behind, 16px corners (the `.note`
    // radius), bark words with a bold title, and the icon in the notice's colour. The words stay
    // bark whatever the colour, so they always read at well over 4.5:1. Colour isn't enough to
    // tell a notice's kind (WCAG 1.4.1), so its title says what happened. Every variant,
    // Nuxt UI's default `solid` included, gets the same look. The outline is a real border, not
    // a ring, so it survives forced colours mode (forced-colours.css). contrast.test.ts reads
    // these classes, so keep each as `bg-`, `border-` and `text-(--colour-…)`.
    alert: {
      slots: {
        root: 'rounded-(--radius-note) border-3 p-4 gap-3 text-(--colour-text)',
        title: 'text-(length:--text-body) font-bold leading-snug',
        description: 'text-(length:--text-small) leading-snug opacity-100',
        icon: 'size-6',
      },
      compoundVariants: [
        {
          color: 'error',
          variant: ['solid', 'subtle', 'soft', 'outline'],
          class: {
            root: 'bg-(--colour-error-tint) border-(--colour-error-base) text-(--colour-text) ring-0',
            icon: 'text-(--colour-error-base)',
          },
        },
        {
          color: 'warning',
          variant: ['solid', 'subtle', 'soft', 'outline'],
          class: {
            root: 'bg-(--colour-warning-tint) border-(--colour-warning-base) text-(--colour-text) ring-0',
            icon: 'text-(--colour-warning-base)',
          },
        },
        {
          color: ['success', 'primary'],
          variant: ['solid', 'subtle', 'soft', 'outline'],
          class: {
            root: 'bg-(--colour-selected) border-(--colour-wilder-green) text-(--colour-text) ring-0',
            icon: 'text-(--colour-wilder-green)',
          },
        },
        {
          color: ['info', 'neutral', 'secondary'],
          variant: ['solid', 'subtle', 'soft', 'outline'],
          class: {
            root: 'bg-(--colour-sand) border-(--colour-outline) text-(--colour-text) ring-0',
            icon: 'text-(--colour-text)',
          },
        },
      ],
    },

    // The "or" between ways to do one thing, such as signing in (#364): a 2px rule in the site's
    // rule colour, with the word in small bold muted text.
    separator: {
      // Its line is already the rule colour: Nuxt UI's border-default is --ui-border.
      slots: {
        label: 'text-(length:--text-small) font-bold text-(--colour-text-muted)',
      },
      // Nuxt UI's `sm` separator is a 2px rule.
      defaultVariants: { size: 'sm' },
    },

    input: textField,
    textarea: {
      ...textField,
      slots: { base: `${textField.slots.base} min-h-32` },
    },
    inputNumber: {
      slots: textField.slots,
      variants: {
        size: { md: { base: fieldSize }, lg: { base: fieldSize } },
        variant: textField.variants.variant,
      },
      compoundVariants: textField.compoundVariants,
    },
    select: textField,
    selectMenu: textField,
    // Dates and times typed in parts (B27): drawn as the other text fields. Focus sits on one part
    // at a time, so the field keeps its outline (focus.css draws the ring round the whole field)
    // and the part being typed in takes the selected tint, with bark words on it.
    inputDate: dateField,
    inputTime: dateField,

    formField: {
      slots: {
        label: 'text-base font-semibold text-(--colour-text)',
        description: 'text-(length:--text-small) text-(--colour-text-muted)',
        hint: 'text-(length:--text-small) text-(--colour-text-muted)',
        help: 'text-(length:--text-small) text-(--colour-text-muted)',
        // The message is bold (the old `.error-message`); a hint shown with it stays regular.
        error: 'text-(length:--text-small) font-bold [&>*:not(:first-child)]:font-normal',
      },
      variants: {
        size: {
          md: { root: 'text-(length:--text-small)' },
          lg: { root: 'text-(length:--text-small)' },
        },
      },
    },

    radioGroup: {
      slots: {
        fieldset: 'gap-3',
        legend,
        base: control,
        indicator: 'after:size-2.5',
        label: 'font-semibold text-(--colour-text)',
        description: 'text-(length:--text-small) font-normal text-(--colour-text-muted)',
      },
      variants: {
        size: {
          md: {
            // Nuxt UI's sizes set a 4px row gap; stacked tiles keep the theme's 12px (#319).
            fieldset: 'gap-y-3',
            legend: legendSize,
            base: 'size-6',
            item: fieldText,
            container: 'h-6',
            indicator: 'after:size-2.5',
          },
          lg: {
            fieldset: 'gap-y-3',
            legend: legendSize,
            base: 'size-6',
            item: fieldText,
            container: 'h-6',
            indicator: 'after:size-2.5',
          },
        },
      },
      compoundVariants: [
        { variant: ['card', 'table'], class: { item: `${tile} ${tileChecked} ${tileStates}` } },
        { variant: ['card', 'table'], highlight: true, class: { item: tileError } },
      ],
      defaultVariants: { variant: 'card' },
    },

    checkbox: {
      slots: {
        base: `${control} rounded-[4px]`,
        icon: 'size-5',
        label: 'font-semibold text-(--colour-text)',
        description: 'text-(length:--text-small) font-normal text-(--colour-text-muted)',
      },
      variants: {
        size: {
          md: { base: 'size-6', icon: 'size-5', container: 'h-6', wrapper: fieldText },
          lg: { base: 'size-6', icon: 'size-5', container: 'h-6', wrapper: fieldText },
        },
      },
      compoundVariants: [
        // A tick box's statement can run to several lines, so the box sits by the first line.
        { variant: 'card', class: { root: `${tile} items-start ${tileChecked} ${tileStates}` } },
        { variant: 'card', highlight: true, class: { root: tileError } },
      ],
      defaultVariants: { variant: 'card' },
    },

    checkboxGroup: {
      slots: { fieldset: 'gap-3', legend },
      variants: {
        size: {
          md: { fieldset: 'gap-y-3', legend: legendSize },
          lg: { fieldset: 'gap-y-3', legend: legendSize },
        },
      },
      defaultVariants: { variant: 'card' },
    },
  },
})
