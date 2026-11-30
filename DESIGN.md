---
name: Sibyl
description: A private desktop writing studio for character roleplay and ensemble scenes.
colors:
  tavern-accent: "#e2b16f"
  tavern-glow: "#f8cf93"
  tavern-accent-2: "#e2aa9e"
  tavern-gem-light: "#c6f0ff"
  tavern-gem-blue: "#4ba1ed"
  tavern-gem-shadow: "#244c91"
  tavern-wine: "#412122"
  tavern-bg: "#16100d"
  tavern-sunken: "#1a120f"
  tavern-surface: "#251a15"
  tavern-surface-2: "#34241d"
  tavern-border: "#624432"
  tavern-faint: "#b79982"
  tavern-muted: "#c9af97"
  tavern-secondary: "#dec7b0"
  tavern-text: "#f9e8d1"
  tavern-on-accent: "#1f130c"
  tavern-contrast-border: "#b48e6e"
  classic-accent: "#9a76e6"
  classic-glow: "#c7b0f4"
  classic-accent-2: "#b28be6"
  classic-bg: "#07060b"
  classic-sunken: "#09070f"
  classic-surface: "#0e0c15"
  classic-surface-2: "#171321"
  classic-border: "#2b2437"
  classic-faint: "#82798f"
  classic-muted: "#a098ad"
  classic-secondary: "#c8c0d2"
  classic-text: "#f5f1fa"
  classic-on-accent: "#100b18"
  classic-contrast-border: "#7c849e"
  classic-contrast-text: "#d2d6e5"
  cyberpunk-accent: "#53e6ed"
  cyberpunk-glow: "#a4f8ff"
  cyberpunk-accent-2: "#f697ca"
  cyberpunk-bg: "#080e15"
  cyberpunk-sunken: "#0a121a"
  cyberpunk-surface: "#0f1923"
  cyberpunk-surface-2: "#182734"
  cyberpunk-border: "#304858"
  cyberpunk-control-edge: "#537586"
  cyberpunk-faint: "#93adbe"
  cyberpunk-muted: "#a9c1cf"
  cyberpunk-secondary: "#cadde7"
  cyberpunk-text: "#ebf7fb"
  cyberpunk-on-accent: "#061820"
  cyberpunk-contrast-border: "#75adbe"
typography:
  display:
    fontFamily: "'Alegreya Variable', Georgia, serif"
    fontSize: "2.65rem"
    fontWeight: 600
    lineHeight: 0.99
    letterSpacing: "-0.018em"
  title:
    fontFamily: "'Alegreya Variable', Georgia, serif"
    fontSize: "1.35rem"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "-0.025em"
  prose:
    fontFamily: "'Alegreya Variable', Georgia, serif"
    fontSize: "1.1875rem"
    fontWeight: 400
    lineHeight: 1.55
  body:
    fontFamily: "'Geist Variable', Inter, 'Segoe UI', system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: "20px"
  label:
    fontFamily: "'JetBrains Mono Variable', 'JetBrains Mono', 'Cascadia Code', Consolas, monospace"
    fontSize: "11px"
    letterSpacing: "0.12em"
  cyberpunk-display:
    fontFamily: "'Oxanium Variable', 'Geist Variable', system-ui, sans-serif"
    fontSize: "2.65rem"
    fontWeight: 600
    lineHeight: 0.99
    letterSpacing: "-0.018em"
  cyberpunk-title:
    fontFamily: "'Oxanium Variable', 'Geist Variable', system-ui, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "-0.025em"
  cyberpunk-prose:
    fontFamily: "'Geist Variable', Inter, 'Segoe UI', system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.78
rounded:
  cyberpunk-control: "4px"
  sm: "6px"
  md: "8px"
  lg: "12px"
  illustration: "14px"
  full: "9999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
  rail-width: "76px"
  conversation-list-width: "262px"
  transcript-width: "680px"
  composer-width: "48rem"
  picker-width: "58rem"
components:
  button-primary:
    backgroundColor: "{colors.tavern-accent}"
    textColor: "{colors.tavern-on-accent}"
    rounded: "{rounded.md}"
    padding: "8px 14px"
  button-primary-hover:
    backgroundColor: "{colors.tavern-glow}"
  button-primary-active:
    backgroundColor: "{colors.tavern-accent-2}"
  button-surface:
    backgroundColor: "{colors.tavern-surface}"
    textColor: "{colors.tavern-text}"
    rounded: "{rounded.md}"
    padding: "8px 14px"
  button-ghost:
    textColor: "{colors.tavern-muted}"
    rounded: "{rounded.md}"
    padding: "8px 14px"
  input:
    backgroundColor: "{colors.tavern-bg}"
    textColor: "{colors.tavern-text}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "8px 12px"
  nav-rail:
    backgroundColor: "{colors.tavern-sunken}"
    width: "{spacing.rail-width}"
  nav-item-current:
    backgroundColor: "{colors.tavern-wine}"
    textColor: "{colors.tavern-text}"
    rounded: "{rounded.md}"
    height: "56px"
    width: "66px"
  chip:
    backgroundColor: "rgb(52 36 29 / 0.7)"
    textColor: "{colors.tavern-muted}"
    rounded: "{rounded.sm}"
    padding: "2px 8px"
  card:
    backgroundColor: "{colors.tavern-surface}"
    rounded: "{rounded.lg}"
  persona-choice:
    backgroundColor: "{colors.tavern-surface}"
    rounded: "{rounded.md}"
    padding: "{spacing.lg}"
  attributed-prose:
    textColor: "{colors.tavern-text}"
    typography: "{typography.prose}"
  cyberpunk-button-primary:
    backgroundColor: "{colors.cyberpunk-accent}"
    textColor: "{colors.cyberpunk-on-accent}"
    rounded: "{rounded.cyberpunk-control}"
    padding: "8px 14px"
  cyberpunk-nav-item-current:
    backgroundColor: "{colors.cyberpunk-surface-2}"
    textColor: "{colors.cyberpunk-text}"
    rounded: "{rounded.md}"
    height: "56px"
    width: "66px"
  cyberpunk-attributed-prose:
    textColor: "{colors.cyberpunk-text}"
    typography: "{typography.cyberpunk-prose}"
---

# Design System: Sibyl

## Overview

**Creative North Star: "The Writing Studio"**

Tavern gives Sibyl a firelit writing room through warm walnut surfaces, parchment ink, and storybook type. The desktop workspace keeps conversation navigation, character choices, and writing controls close at hand.

Tavern is the fresh-install default. Classic preserves the original midnight palette and independent accent presets for existing profiles. Cyberpunk is an opt-in theme with cold steel surfaces, precise neon accents, and angular headlines. Writers can choose among the three themes in Appearance.

**Key Characteristics:**

- Walnut surfaces, brass actions, and oxblood current selections in Tavern.
- Local serif type for Tavern titles and dialogue, with compact sans-serif controls.
- Cold steel surfaces, cyan actions, and magenta writer attribution in Cyberpunk.
- Tavern’s hearth and dice and Cyberpunk’s original rainlit metro artwork appear in the new-conversation header and Appearance preview.
- Compact Cyberpunk casting puts its status on a separate line above the right-aligned actions.
- Persistent desktop navigation with a centered reading column.

## Colors

### Primary

Antique Brass drives Tavern’s primary actions, speaker marks, and focus. Firelight brightens brass buttons on hover. Signal Cyan drives those same roles in Cyberpunk and outlines current destinations and conversations. Bright Cyan lights hovered primary buttons and current rail icons. Use dark ink on filled brass and cyan buttons.

### Secondary

Rose Copper marks the writer’s voice and its left rule in Tavern, and colors links and pressed primary buttons. Oxblood marks Tavern’s current destination and conversation with an inset brass edge and a semantic current attribute. In Cyberpunk, Signal Magenta marks the writer’s label and left rule, director notes, links, pressed primary buttons, and the sigil’s inner diamond.

### Tertiary

The blue tones belong to the Tavern diamond. Pale facets and a small glint sit over a deep blue base with a soft, static glow.

### Neutral

Walnut tones distinguish the writing canvas, recessed navigation, panels, and hovered rows. Parchment carries primary text. Secondary ink, muted labels, and faint metadata use progressively quieter warm tones. Cyberpunk uses cold steel for the same surface roles, with pale ink for dialogue and quieter fog-blue labels and metadata. Classic uses midnight neutrals and a configurable accent trio. The Classic color tokens above use Arcane, its default preset. [Theme styles](src/renderer/src/themes.css) · [Accent presets](src/shared/themes.ts)

## Typography

Alegreya sets Tavern’s wordmark, display titles, and transcript prose. Oxanium sets Cyberpunk’s wordmark, display titles, and conversation header. Both illustrated picker headlines sit tight (2.65rem with 0.99 line height) and step down (2.1rem) at narrower content widths. In Cyberpunk, Geist gives the transcript a quiet reading rhythm (16px with 1.78 line height for character prose). The writer’s own lines stay italic.

Geist sets the interface and Classic’s primary type. JetBrains Mono identifies section labels, speakers, and technical metadata. All four families are bundled locally. [Font entry point](src/renderer/src/main.tsx) · [Font stacks](tailwind.config.js)

## Layout

The desktop shell has a short title bar (40px) that reserves room for native window controls. Studio keeps a fixed primary rail (76px) and conversation sidebar (262px) next to a flexible main pane. The transcript (680px maximum) and composer (48rem maximum) are centered independently. The minimum window is 940 × 640px.

The illustrated Tavern and Cyberpunk pickers are centered at wider widths (58rem maximum). At a picker container width of 40rem or less, choices scroll inside the pane and the action row docks beneath them. The introduction contracts, the artwork dims, and character names and roles wrap. Keep the primary action visible while the writer scrolls or increases text size.

## Elevation & Depth

Tonal surface changes and thin borders establish the main layers. The primary button has a soft accent shadow. Current Tavern and Cyberpunk navigation uses an inset edge in the theme’s primary color. Both composers sit flat on their panel surfaces.

**The Artwork Rule.** Keep the Tavern hearth and Cyberpunk metro artwork in their new-conversation headers and Appearance previews. Preserve the gradient under the header copy and reduce header image opacity in compact and high-contrast layouts.

## Shapes

Use small rounded corners (6px) for compact chips and conversation rows, medium corners (8px) for controls and character choices, and larger corners (12px) for cards and the Tavern composer. Tavern clips the illustrated header at 14px. Cyberpunk uses tighter corners on buttons, fields, and chips (4px), with a 6px radius on the composer and illustrated header. Reserve fully rounded shapes for avatars, tag pills, and compact indicators.

## Components

- **Buttons** use a filled theme accent for primary actions, a bordered panel for secondary actions, and a transparent resting state for quiet actions. Use the latter for Cancel alongside a primary action.
- **Fields** use the canvas color, a thin border, and an accent focus treatment. Cyberpunk fields and the composer use the Steel Control Edge at rest and the stronger High-Contrast Steel Edge in high-contrast mode. Focus uses cyan in either mode. Keep placeholders legible in all three palettes.
- **Navigation** pairs an icon with a short label. Tavern uses oxblood for the current rail item and conversation row. Cyberpunk uses raised steel with a cyan inset edge. Classic uses a raised surface with an accent bar.
- **Cards and chips** group information with borders and restrained surface changes. Character choices show a border, soft ring, and check mark in the active theme accent when selected. Character tags use compact monospaced pills.
- **Attributed transcript** places speaker labels above prose and uses an inset rule for the writer’s lines. Center director notes in a dashed panel. Reveal per-line actions on hover or keyboard focus.
- **Appearance choices** use three radio cards for Classic, Tavern, and Cyberpunk. The cards wrap to fit the available width, and each previews its own palette, sigil, and type. The checked card has an accent border and check mark. Show the Classic accent selector when Classic is selected.

## Do's and Don'ts

### Do

- **Do** style new controls with semantic theme colors so they follow the active palette.
- **Do** maintain visible keyboard focus, high-contrast borders, text scaling, and reduced-motion behavior.
- **Do** keep speaker attribution visible and dialogue selectable.

### Don't

- **Don't** extend the hearth artwork to transcripts, conversation lists, or settings forms.
- **Don't** apply Classic accent presets to Tavern.
