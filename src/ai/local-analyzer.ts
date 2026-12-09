// Deterministic, offline audit rules & scoring engine.
// This path never contacts an AI provider; it consolidates observed DOM, layout,
// responsive, accessibility, heuristic, and performance evidence into an
// impact-prioritized, transparent local report.

import type {
  AuditIssue,
  AuditResult,
  AuditScoreBreakdown,
  IssueCategory,
  IssueCertainty,
  IssueSeverity,
  LayoutSignal,
  PageEvidence,
  WebsiteAnalysis,
} from '../shared/types';
import { dedupeIssues } from './schemas';

interface Rule {
  category: IssueCategory;
  severity: IssueSeverity;
  certainty: Exclude<IssueCertainty, 'ai-inferred'>;
  confidence: number;
  impactWeight: number;
  groupByKind?: boolean;
  title: string;
  description: string;
  why: string;
  fix: string;
}

const RULES: Record<LayoutSignal['kind'], Rule> = {
  // ── Layout ───────────────────────────────────────────────────────────────
  'overflow-x': {
    category: 'responsive',
    severity: 'major',
    certainty: 'confirmed',
    confidence: 0.96,
    impactWeight: 26,
    title: 'Horizontal overflow at the measured viewport',
    description: 'The rendered layout exceeds the horizontal viewport width, causing sideways scrolling or edge clipping.',
    why: 'Users encounter sideways scrolling or clipped interface controls instead of a clean single-axis scroll.',
    fix: 'Inspect elements wider than their container, replace rigid pixel widths with max-width: 100% or fluid grid/flex rules, and ensure children wrap properly.',
  },
  'viewport-overflow': {
    category: 'responsive',
    severity: 'major',
    certainty: 'confirmed',
    confidence: 0.92,
    impactWeight: 24,
    groupByKind: true,
    title: 'Elements extend beyond viewport bounds',
    description: 'One or more non-scrollable elements protrude past the left or right viewport edge at the measured screen width.',
    why: 'Elements sticking past viewport bounds either introduce unwanted horizontal scroll or get cut off offscreen.',
    fix: 'Constrain overflowing elements with max-width: 100%, box-sizing: border-box, and responsive flex/grid wrapping.',
  },
  clipped: {
    category: 'layout',
    severity: 'major',
    certainty: 'confirmed',
    confidence: 0.88,
    impactWeight: 22,
    title: 'Horizontal content clipped by hidden overflow',
    description: 'Content inside a container with overflow-x: hidden or clip extends wider than its visible box.',
    why: 'Text, buttons, or controls can be silently cut off and unreachable.',
    fix: 'Allow content to wrap or expand naturally, or add an explicit horizontal scroll/toggle pattern instead of clipping.',
  },
  'overflow-y-clipped': {
    category: 'layout',
    severity: 'major',
    certainty: 'confirmed',
    confidence: 0.86,
    impactWeight: 22,
    title: 'Vertical content clipped inside fixed-height container',
    description: 'Text or child content overflows a bounded height container whose vertical overflow is hidden or clipped.',
    why: 'Longer copy, localized text, or zoomed fonts get cut off mid-line with no scroll access.',
    fix: 'Replace fixed height with min-height, remove overflow-y: hidden, or allow vertical expansion as content wraps.',
  },
  overlap: {
    category: 'layout',
    severity: 'major',
    certainty: 'confirmed',
    confidence: 0.78,
    impactWeight: 25,
    title: 'Visible sibling blocks overlap substantially',
    description: 'Sibling-level visible blocks share significant bounding-box area without being an intentional overlay.',
    why: 'Overlapping components can obscure readable text or block clicks on underlying controls.',
    fix: 'Verify positioning, negative margins, grid/flex track sizing, and z-index so adjacent blocks have independent layout space.',
  },
  'fixed-sticky-conflict': {
    category: 'layout',
    severity: 'major',
    certainty: 'confirmed',
    confidence: 0.84,
    impactWeight: 23,
    title: 'Fixed or sticky layer crowds or covers content',
    description: 'A fixed or sticky bar occupies a large slice of viewport height or overlaps underlying interactive elements.',
    why: 'Large sticky bars reduce usable reading area and can intercept clicks intended for scrolled controls.',
    fix: 'Reduce fixed header/banner height, add scroll-padding-top / bottom clearance, or collapse sticky bars on scroll.',
  },
  'container-inconsistency': {
    category: 'layout',
    severity: 'minor',
    certainty: 'heuristic',
    confidence: 0.7,
    impactWeight: 12,
    title: 'Side-by-side sibling containers vary sharply in height',
    description: 'Repeated cards or containers in the same horizontal row exhibit disproportionate height differences.',
    why: 'Uneven row heights break visual grid rhythm and create ragged bottom edges.',
    fix: 'Use CSS Grid with align-items: stretch (or flex-direction: column with mt-auto actions) so sibling cards align consistently.',
  },
  misaligned: {
    category: 'spacing',
    severity: 'minor',
    certainty: 'heuristic',
    confidence: 0.7,
    impactWeight: 12,
    title: 'Repeated sibling elements are misaligned',
    description: 'Vertically stacked sibling elements mostly share one left alignment edge while one or two outliers are offset.',
    why: 'Inconsistent alignment interrupts vertical scanning and makes structured lists feel unpolished.',
    fix: 'Align sibling items using a shared grid track, flex alignment, or consistent padding/margin rules.',
  },
  'inconsistent-gap': {
    category: 'spacing',
    severity: 'minor',
    certainty: 'heuristic',
    confidence: 0.68,
    impactWeight: 11,
    title: 'Inconsistent spacing between repeated elements',
    description: 'Gaps between consecutive sibling elements in the same stack or row vary noticeably.',
    why: 'Uneven spacing obscures grouping hierarchy and weakens layout consistency.',
    fix: 'Replace ad-hoc margins with a uniform container gap token (e.g. gap: 1rem).',
  },
  'excessive-whitespace': {
    category: 'layout',
    severity: 'suggestion',
    certainty: 'heuristic',
    confidence: 0.6,
    impactWeight: 8,
    groupByKind: true,
    title: 'Oversized empty container or excessive whitespace',
    description: 'A large visible section occupies significant screen height with minimal text and no media.',
    why: 'Large blank regions can look like missing content or force unnecessary scrolling.',
    fix: 'Check whether min-height, padding, or empty placeholders can be tightened, or confirm the negative space is intentional.',
  },
  'nested-scroll-conflict': {
    category: 'layout',
    severity: 'minor',
    certainty: 'confirmed',
    confidence: 0.82,
    impactWeight: 15,
    groupByKind: true,
    title: 'Scrollable container nested inside another scrollable container',
    description: 'An element with overflow auto/scroll sits directly within another scrollable ancestor on the same axis.',
    why: 'Nested scroll regions trap mouse wheel and touch gestures, frustrating page navigation.',
    fix: 'Flatten nested scroll containers so primary scrolling happens at the page or single-panel level.',
  },
  'layout-shift-risk': {
    category: 'layout',
    severity: 'minor',
    certainty: 'heuristic',
    confidence: 0.76,
    impactWeight: 14,
    groupByKind: true,
    title: 'Media elements lack intrinsic size reservation',
    description: 'Visible images, iframes, or videos lack explicit HTML width/height attributes and CSS aspect-ratio.',
    why: 'Without reserved box dimensions, content below media can jump abruptly as resources finish loading.',
    fix: 'Provide explicit width and height attributes or CSS aspect-ratio on images, video, and embed containers.',
  },

  // ── Responsive ───────────────────────────────────────────────────────────
  'fixed-width-risk': {
    category: 'responsive',
    severity: 'suggestion',
    certainty: 'heuristic',
    confidence: 0.66,
    impactWeight: 11,
    groupByKind: true,
    title: 'Explicit wide fixed width may break narrow viewports',
    description: 'Elements declare rigid pixel widths >= 480px without fluid constraints.',
    why: 'Rigid widths cannot shrink on phones or split-screen viewports, risking horizontal overflow.',
    fix: 'Replace fixed width with width: 100% paired with max-width, then test narrow widths in DevTools.',
  },
  'viewport-meta-restriction': {
    category: 'responsive',
    severity: 'major',
    certainty: 'confirmed',
    confidence: 0.96,
    impactWeight: 22,
    title: 'Viewport meta tag disables user zoom scaling',
    description: 'The document viewport meta restricts zooming via user-scalable=no or low maximum-scale.',
    why: 'Preventing pinch-to-zoom harms users with low vision and violates mobile accessibility best practices.',
    fix: 'Remove user-scalable=no and maximum-scale=1 so users can zoom freely (use width=device-width, initial-scale=1).',
  },
  'oversized-media': {
    category: 'responsive',
    severity: 'major',
    certainty: 'confirmed',
    confidence: 0.9,
    impactWeight: 21,
    groupByKind: true,
    title: 'Media or table exceeds container or viewport width',
    description: 'Visible media, SVG, iframe, or table renders wider than its parent container or current viewport.',
    why: 'Oversized media breaks responsive containers, clips graphics, or forces sideways page scroll.',
    fix: 'Apply max-width: 100%; height: auto to media, or wrap wide tables in a dedicated overflow-x: auto scroll container.',
  },
  'nav-overflow': {
    category: 'responsive',
    severity: 'major',
    certainty: 'confirmed',
    confidence: 0.88,
    impactWeight: 21,
    title: 'Navigation items overflow or clip at current width',
    description: 'Top-level navigation links extend past the navigation container bounds or overflow horizontally.',
    why: 'Clipped or overflowing nav links prevent users from seeing or reaching key routes.',
    fix: 'Enable responsive wrapping, adjust link spacing/breakpoints, or collapse overflow items into a responsive menu.',
  },
  'button-wrap-clip': {
    category: 'responsive',
    severity: 'minor',
    certainty: 'confirmed',
    confidence: 0.82,
    impactWeight: 15,
    groupByKind: true,
    title: 'Button text clips or wraps awkwardly inside constrained box',
    description: 'A button overflows its horizontal bounds or wraps short labels onto tall multi-line layouts.',
    why: 'Truncated or cramped buttons obscure action labels and look broken across breakpoints.',
    fix: 'Allow buttons to size fluidly with min-width, balanced horizontal padding, and responsive wrapping rules.',
  },
  'fixed-position-risk': {
    category: 'responsive',
    severity: 'minor',
    certainty: 'heuristic',
    confidence: 0.72,
    impactWeight: 14,
    groupByKind: true,
    title: 'Large fixed-position element risks crowding small viewports',
    description: 'A position: fixed component spans wide explicit dimensions or a large fraction of the viewport.',
    why: 'Oversized fixed overlays can trap or obscure content on compact screens.',
    fix: 'Ensure fixed elements adapt with max-width: 100% and responsive sizing or collapsible behavior on narrow viewports.',
  },
  'media-query-gap': {
    category: 'responsive',
    severity: 'minor',
    certainty: 'heuristic',
    confidence: 0.68,
    impactWeight: 13,
    title: 'Wide fixed containers paired with no observed media queries',
    description: 'Explicit wide fixed-width elements exist while accessible stylesheets declare zero width-based media queries.',
    why: 'Without fluid layouts or media queries, desktop-sized blocks remain rigid on smaller screens.',
    fix: 'Adopt fluid CSS Grid/Flex sizing or add responsive breakpoints for smaller screen widths.',
  },

  // ── Accessibility ────────────────────────────────────────────────────────
  'low-contrast': {
    category: 'contrast',
    severity: 'major',
    certainty: 'heuristic',
    confidence: 0.78,
    impactWeight: 22,
    title: 'Estimated text contrast falls below WCAG AA ratio',
    description: 'Computed foreground/background colors yield an estimated contrast ratio below 4.5:1 (or 3:1 for large text).',
    why: 'Low-contrast text strains reading for everyone and can be illegible for users with low vision.',
    fix: 'Darken text or adjust background contrast to meet at least 4.5:1 (3:1 for large/bold headings), verifying gradients/images manually.',
  },
  'missing-alt': {
    category: 'accessibility',
    severity: 'minor',
    certainty: 'confirmed',
    confidence: 0.94,
    impactWeight: 18,
    groupByKind: true,
    title: 'Visible images lack alt attributes',
    description: 'One or more visible <img> elements do not declare an alt attribute.',
    why: 'Screen readers cannot tell whether the image is informative or decorative and may announce raw filenames.',
    fix: 'Add descriptive alt text for meaningful images or alt="" for decorative graphics.',
  },
  'missing-label': {
    category: 'accessibility',
    severity: 'major',
    certainty: 'confirmed',
    confidence: 0.94,
    impactWeight: 24,
    title: 'Form control has no detectable label',
    description: 'A visible input, select, or textarea lacks an associated <label>, aria-label, aria-labelledby, or title.',
    why: 'Assistive technology and voice-control users cannot reliably identify or focus unlabelled form controls.',
    fix: 'Connect a visible <label for="..."> element or supply an explicit aria-label / aria-labelledby.',
  },
  'missing-name': {
    category: 'accessibility',
    severity: 'major',
    certainty: 'confirmed',
    confidence: 0.9,
    impactWeight: 22,
    title: 'Interactive control lacks an accessible name',
    description: 'An interactive element exposes no readable text, aria-label, aria-labelledby, or title.',
    why: 'Controls without accessible names are announced generically (e.g. "button") with no purpose.',
    fix: 'Provide visible label text or a concise aria-label describing the action.',
  },
  'empty-link-button': {
    category: 'accessibility',
    severity: 'major',
    certainty: 'confirmed',
    confidence: 0.92,
    impactWeight: 21,
    groupByKind: true,
    title: 'Empty or placeholder-only buttons and links detected',
    description: 'Buttons or anchors contain no accessible label or use placeholder href="#" / javascript: URLs.',
    why: 'Empty or placeholder controls confuse keyboard and screen-reader users and create dead navigation.',
    fix: 'Give every link/button an accessible name, use <button type="button"> for actions, and point links to real destinations.',
  },
  'missing-lang': {
    category: 'accessibility',
    severity: 'minor',
    certainty: 'confirmed',
    confidence: 0.97,
    impactWeight: 16,
    title: 'Document root is missing a lang attribute',
    description: 'The <html> element does not declare a non-empty lang attribute.',
    why: 'Screen readers and browser translation tools rely on html[lang] to choose pronunciation and dictionaries.',
    fix: 'Set a valid BCP-47 language code on the root element, such as <html lang="en">.',
  },
  'heading-order': {
    category: 'accessibility',
    severity: 'suggestion',
    certainty: 'confirmed',
    confidence: 0.84,
    impactWeight: 11,
    groupByKind: true,
    title: 'Heading hierarchy skips structural levels',
    description: 'A heading jumps down more than one level (e.g., <h1> directly to <h3>).',
    why: 'Screen-reader users navigate pages via heading outlines; skipped levels disrupt document structure.',
    fix: 'Order headings sequentially (h1 → h2 → h3) and use CSS classes for visual sizing.',
  },
  'missing-landmark': {
    category: 'accessibility',
    severity: 'suggestion',
    certainty: 'confirmed',
    confidence: 0.84,
    impactWeight: 10,
    title: 'Page lacks a <main> landmark region',
    description: 'No <main> element or role="main" landmark was found in the rendered document.',
    why: 'Landmarks allow keyboard and screen-reader users to skip repeated headers and jump to primary content.',
    fix: 'Wrap the primary page content in a single <main> element.',
  },
  'nested-interactive': {
    category: 'accessibility',
    severity: 'minor',
    certainty: 'confirmed',
    confidence: 0.82,
    impactWeight: 16,
    title: 'Interactive control contains another interactive control',
    description: 'A button or link nests another interactive control inside its DOM subtree.',
    why: 'Nested interactive elements produce invalid HTML semantics and unpredictable click/focus behavior.',
    fix: 'Separate sibling controls instead of nesting buttons or links inside one another.',
  },
  'aria-hidden-focusable': {
    category: 'accessibility',
    severity: 'major',
    certainty: 'confirmed',
    confidence: 0.92,
    impactWeight: 23,
    title: 'Focusable control sits inside aria-hidden="true"',
    description: 'A keyboard-focusable element is hidden from the accessibility tree by an aria-hidden="true" ancestor.',
    why: 'Keyboard users can tab into an element that screen readers treat as hidden or nonexistent.',
    fix: 'Remove aria-hidden="true" from active regions or add tabindex="-1" / inert to inactive hidden subtrees.',
  },
  'keyboard-inaccessible': {
    category: 'accessibility',
    severity: 'major',
    certainty: 'confirmed',
    confidence: 0.86,
    impactWeight: 22,
    groupByKind: true,
    title: 'Clickable non-semantic elements lack keyboard support',
    description: 'Non-interactive tags (e.g. <div> or <span>) respond to clicks without semantic role or tabindex.',
    why: 'Keyboard-only and switch-device users cannot focus or activate elements that lack native semantics or tabindex.',
    fix: 'Replace clickable divs/spans with native <button> or <a href>, or add role, tabindex="0", and Enter/Space key handlers.',
  },
  'positive-tabindex': {
    category: 'accessibility',
    severity: 'minor',
    certainty: 'confirmed',
    confidence: 0.92,
    impactWeight: 15,
    groupByKind: true,
    title: 'Positive tabindex alters natural keyboard focus order',
    description: 'Elements declare tabindex values greater than 0.',
    why: 'Positive tabindex forces unexpected focus jumps and breaks logical reading order.',
    fix: 'Arrange DOM elements in logical tab order and use tabindex="0" or "-1" instead of positive numbers.',
  },
  'suspicious-aria': {
    category: 'accessibility',
    severity: 'minor',
    certainty: 'confirmed',
    confidence: 0.86,
    impactWeight: 15,
    groupByKind: true,
    title: 'Suspicious or broken ARIA attributes detected',
    description: 'ARIA references point to missing IDs, duplicate native roles, or label roleless generic elements.',
    why: 'Broken or malformed ARIA references silently drop labels/descriptions for assistive technology.',
    fix: 'Ensure aria-labelledby / aria-describedby point to valid IDs and avoid redundant or unsupported ARIA roles.',
  },
  'missing-input-description': {
    category: 'accessibility',
    severity: 'suggestion',
    certainty: 'heuristic',
    confidence: 0.72,
    impactWeight: 11,
    groupByKind: true,
    title: 'Constrained or invalid inputs lack aria-describedby hints',
    description: 'Password, pattern-constrained, or invalid form fields omit aria-describedby / aria-errormessage.',
    why: 'Users relying on assistive technology may miss validation rules or error explanations.',
    fix: 'Link visible helper rules or validation messages to inputs via aria-describedby or aria-errormessage.',
  },
  'tiny-tap-target': {
    category: 'accessibility',
    severity: 'minor',
    certainty: 'confirmed',
    confidence: 0.84,
    impactWeight: 17,
    groupByKind: true,
    title: 'Interactive targets smaller than 24×24px minimum',
    description: 'Non-inline interactive controls render smaller than 24×24 CSS pixels.',
    why: 'Small controls increase mis-taps on touchscreens and require fine motor precision.',
    fix: 'Expand hit areas to at least 24×24px (44×44px recommended for primary touch actions).',
  },

  // ── Visual / Interaction / UX Heuristics ─────────────────────────────────
  'broken-image': {
    category: 'visual',
    severity: 'major',
    certainty: 'confirmed',
    confidence: 0.92,
    impactWeight: 22,
    title: 'Visible image failed to load intrinsic dimensions',
    description: 'A visible <img> finished loading with naturalWidth === 0.',
    why: 'Broken images leave empty boxes or browser fallback icons in the UI.',
    fix: 'Fix the broken image URL, asset path, or CORS permissions, and handle load failures gracefully.',
  },
  'broken-link': {
    category: 'interaction',
    severity: 'minor',
    certainty: 'confirmed',
    confidence: 0.88,
    impactWeight: 16,
    title: 'In-page anchor link points to a missing target ID',
    description: 'An internal #fragment link references an element ID not present in the rendered DOM.',
    why: 'Clicking the link produces no navigation feedback and confuses users.',
    fix: 'Point the href="#..." fragment at an existing element ID or remove the broken anchor.',
  },
  'small-text': {
    category: 'typography',
    severity: 'minor',
    certainty: 'heuristic',
    confidence: 0.76,
    impactWeight: 13,
    groupByKind: true,
    title: 'Text renders below 12px reading comfort threshold',
    description: 'Readable text elements compute to font sizes smaller than 12px.',
    why: 'Sub-12px copy increases eye strain, especially on mobile and high-DPI screens.',
    fix: 'Increase body and control text sizes to at least 12–16px, keeping tiny text strictly for secondary metadata.',
  },
  'inconsistent-buttons': {
    category: 'components',
    severity: 'minor',
    certainty: 'heuristic',
    confidence: 0.72,
    impactWeight: 12,
    title: 'Buttons in the same container have inconsistent dimensions',
    description: 'Sibling buttons inside one container differ significantly in height.',
    why: 'Uneven control sizing breaks visual polish and weakens component consistency.',
    fix: 'Standardize button padding, height, and line-height using shared button variants.',
  },
  'poor-readability': {
    category: 'typography',
    severity: 'suggestion',
    certainty: 'heuristic',
    confidence: 0.7,
    impactWeight: 11,
    groupByKind: true,
    title: 'Paragraph line-height or measure hurts text readability',
    description: 'Prose blocks have tight line-height (< 1.18) or overly wide text lines (> 920px).',
    why: 'Cramped leading or wide paragraphs make multi-line reading fatiguing.',
    fix: 'Set body line-height around 1.45–1.65 and constrain prose blocks around max-width: 65ch–75ch.',
  },
  'nav-complexity': {
    category: 'ux',
    severity: 'suggestion',
    certainty: 'heuristic',
    confidence: 0.68,
    impactWeight: 10,
    title: 'Navigation bar contains a high density of top-level items',
    description: 'A navigation region renders more than 12 top-level links or buttons.',
    why: 'Overcrowded navigation increases cognitive load and makes primary routes harder to spot.',
    fix: 'Group secondary links under concise categories or move utility actions to a secondary menu.',
  },
  'visual-complexity': {
    category: 'visual',
    severity: 'suggestion',
    certainty: 'heuristic',
    confidence: 0.65,
    impactWeight: 9,
    title: 'High proliferation of font families, sizes, or corner radii',
    description: 'Sampled components mix a large number of distinct font families, sizes, or border radii.',
    why: 'Unbounded style variation makes the interface feel fragmented rather than cohesive.',
    fix: 'Consolidate typography scales and corner-radius tokens into a consistent design system.',
  },
  'poor-hierarchy': {
    category: 'typography',
    severity: 'minor',
    certainty: 'heuristic',
    confidence: 0.78,
    impactWeight: 14,
    title: 'Heading hierarchy or visual heading scale is inconsistent',
    description: 'The page misses an <h1>, repeats multiple <h1> headings, or styles an <h2> larger than <h1>.',
    why: 'Unclear heading hierarchy makes it harder to scan the page structure quickly.',
    fix: 'Use a single prominent <h1> for the main page topic and ensure sub-headings step down visually and semantically.',
  },
  'crowded-targets': {
    category: 'ux',
    severity: 'minor',
    certainty: 'heuristic',
    confidence: 0.74,
    impactWeight: 13,
    groupByKind: true,
    title: 'Small interactive targets are crowded closely together',
    description: 'Compact interactive controls sit within 4px of one another.',
    why: 'Tightly packed small controls increase accidental clicks/taps.',
    fix: 'Add at least 8px gap between adjacent small controls or enlarge their hit areas.',
  },

  // ── Observable Frontend Performance Indicators ───────────────────────────
  'oversized-image': {
    category: 'performance',
    severity: 'minor',
    certainty: 'confirmed',
    confidence: 0.88,
    impactWeight: 17,
    groupByKind: true,
    title: 'Images ship substantially higher resolution than rendered size',
    description: 'Intrinsic image dimensions are more than 2.4× wider and taller than the displayed CSS size.',
    why: 'Serving overly large bitmaps wastes bandwidth and slows image decoding without visual benefit.',
    fix: 'Serve appropriately resized assets or responsive srcset/sizes variants matched to display dimensions.',
  },
  'missing-image-dimensions': {
    category: 'performance',
    severity: 'suggestion',
    certainty: 'confirmed',
    confidence: 0.85,
    impactWeight: 12,
    groupByKind: true,
    title: 'Images omit explicit width/height attributes or aspect-ratio',
    description: 'Visible images lack HTML width/height attributes and CSS aspect-ratio declarations.',
    why: 'Browsers cannot reserve layout space prior to image metadata decode, contributing to layout shifts.',
    fix: 'Include intrinsic width and height attributes on <img> tags alongside max-width: 100%; height: auto.',
  },
  'excessive-dom': {
    category: 'performance',
    severity: 'minor',
    certainty: 'confirmed',
    confidence: 0.9,
    impactWeight: 16,
    title: 'High DOM element count or deep element nesting',
    description: 'Total DOM nodes exceed 1,500 or nesting depth exceeds 24 levels.',
    why: 'Large, deeply nested DOM trees increase style recalculation, layout, and memory overhead.',
    fix: 'Flatten redundant wrapper elements, virtualize long lists, or paginate off-screen content.',
  },
  'blocking-script': {
    category: 'performance',
    severity: 'minor',
    certainty: 'confirmed',
    confidence: 0.92,
    impactWeight: 18,
    title: 'Synchronous external scripts found in document <head>',
    description: 'External <script src="..."> tags in <head> do not specify async, defer, or type="module".',
    why: 'Synchronous scripts in <head> block HTML parsing until fetched and executed.',
    fix: 'Add defer (or async / type="module") to non-critical head scripts or move them out of the critical path.',
  },
  'missing-lazy-load': {
    category: 'performance',
    severity: 'suggestion',
    certainty: 'confirmed',
    confidence: 0.86,
    impactWeight: 11,
    groupByKind: true,
    title: 'Below-the-fold images omit loading="lazy"',
    description: 'Visible images positioned well below the initial viewport fold do not declare loading="lazy".',
    why: 'Eagerly downloading off-screen images competes with critical above-the-fold assets.',
    fix: 'Add loading="lazy" to below-the-fold images while keeping hero/above-the-fold images eager.',
  },
  'expensive-effects': {
    category: 'performance',
    severity: 'suggestion',
    certainty: 'heuristic',
    confidence: 0.68,
    impactWeight: 10,
    title: 'High concentration of blur, backdrop-filter, or will-change layers',
    description: 'Many visible elements apply backdrop-filter, blur filters, or explicit will-change hints.',
    why: 'Excessive compositing layers and real-time blurs can raise GPU memory and scroll frame times on lower-end devices.',
    fix: 'Limit backdrop-filter and will-change to key surfaces and profile scroll compositing if frame drops occur.',
  },
};

const MAX_LOCAL_ISSUES = 30;
const SEVERITY_BASE_PENALTY: Record<IssueSeverity, number> = {
  critical: 18,
  major: 10,
  minor: 5,
  suggestion: 2,
  important: 10,
  improvement: 2,
  'potential-cleanup': 2,
};

const CATEGORY_SCORE_BUCKET: Record<IssueCategory, keyof AuditScoreBreakdown['categories']> = {
  layout: 'layout',
  spacing: 'layout',
  responsive: 'responsive',
  accessibility: 'accessibility',
  contrast: 'accessibility',
  typography: 'ux',
  ux: 'ux',
  components: 'ux',
  visual: 'ux',
  color: 'ux',
  content: 'ux',
  interaction: 'ux',
  cleanup: 'ux',
  performance: 'performance',
};

interface PageSlice {
  page: PageEvidence;
  index: number;
}

function pagesOf(analysis: WebsiteAnalysis): PageSlice[] {
  if (analysis.crawledPages?.length) {
    return analysis.crawledPages.map((page, index) => ({ page, index }));
  }
  return [
    {
      page: {
        page: analysis.page,
        elements: analysis.elements,
        layoutSignals: analysis.layoutSignals,
        responsive: analysis.responsive,
        performance: analysis.performance,
        clutter: analysis.clutter,
        telemetry: analysis.telemetry,
      },
      index: 0,
    },
  ];
}

function usableSelector(value: string): string | undefined {
  if (!value || value === 'document' || value === 'head' || value === 'body' || value === 'html' || value.includes(' ↔ ') || value.includes('cta:"')) {
    return undefined;
  }
  return value;
}

function uniqueRoutes(routes: Iterable<string>): string[] {
  return [...new Set([...routes].filter(Boolean))];
}

function routeSummary(routes: string[], total: number): string {
  if (routes.length === 0) return 'the inspected page';
  if (routes.length === 1) return routes[0];
  return `${routes.length} of ${total} inspected routes (${routes.slice(0, 3).join(', ')}${routes.length > 3 ? ', …' : ''})`;
}

function computeSeverity(rule: Rule, signal: LayoutSignal, occurrenceCount: number): IssueSeverity {
  const metricNum = signal.metric ? parseFloat(signal.metric) : NaN;
  if (signal.kind === 'overflow-x' && signal.selector === 'document' && !Number.isNaN(metricNum) && metricNum >= 48) {
    return 'critical';
  }
  if (signal.kind === 'missing-label' && occurrenceCount >= 3) {
    return 'major';
  }
  if (signal.kind === 'aria-hidden-focusable' && occurrenceCount >= 2) {
    return 'major';
  }
  return rule.severity;
}

function computeImpactScore(
  rule: Rule,
  severity: IssueSeverity,
  occurrenceCount: number,
  routeCount: number,
): number {
  const sevBonus = severity === 'critical' ? 24 : severity === 'major' ? 14 : severity === 'minor' ? 6 : 0;
  const certaintyBonus = rule.certainty === 'confirmed' ? 10 : 0;
  const multiElementBonus = Math.min(14, (occurrenceCount - 1) * 3);
  const multiRouteBonus = Math.min(12, (routeCount - 1) * 4);
  return Math.max(1, Math.min(100, rule.impactWeight * 2 + sevBonus + certaintyBonus + multiElementBonus + multiRouteBonus));
}

function computeAuditScore(issues: AuditIssue[]): AuditScoreBreakdown {
  const categories: AuditScoreBreakdown['categories'] = {
    layout: 100,
    responsive: 100,
    accessibility: 100,
    ux: 100,
    performance: 100,
  };
  const categoryDeductionTotal: Record<keyof AuditScoreBreakdown['categories'], number> = {
    layout: 0,
    responsive: 0,
    accessibility: 0,
    ux: 0,
    performance: 0,
  };
  const deductionBuckets = new Map<string, { label: string; points: number; count: number }>();

  let confirmedCount = 0;
  let heuristicCount = 0;

  for (const issue of issues) {
    if (issue.certainty === 'confirmed') confirmedCount += 1;
    else heuristicCount += 1;

    const bucket = CATEGORY_SCORE_BUCKET[issue.category] ?? 'ux';
    const base = SEVERITY_BASE_PENALTY[issue.severity] ?? 3;
    const certaintyScale = issue.certainty === 'confirmed' ? 1 : 0.7;
    const repeatScale = issue.occurrenceCount && issue.occurrenceCount > 1 ? Math.min(1.45, 1 + (issue.occurrenceCount - 1) * 0.12) : 1;
    const rawPenalty = Math.round(base * certaintyScale * repeatScale);

    // Cap single-category penalty so one domain cannot collapse all others, while still reflecting severity.
    const remainingBudget = Math.max(0, 85 - categoryDeductionTotal[bucket]);
    const applied = Math.min(rawPenalty, remainingBudget);
    categoryDeductionTotal[bucket] += applied;
    categories[bucket] = Math.max(0, Math.round(100 - categoryDeductionTotal[bucket]));

    if (applied > 0) {
      const key = `${issue.category}:${issue.severity}`;
      const existing = deductionBuckets.get(key);
      if (existing) {
        existing.points += applied;
        existing.count += 1;
      } else {
        deductionBuckets.set(key, {
          label: `${issue.category} (${issue.severity})`,
          points: applied,
          count: 1,
        });
      }
    }
  }

  const overall = Math.max(
    0,
    Math.min(
      100,
      Math.round(
        categories.accessibility * 0.25 +
        categories.layout * 0.25 +
        categories.responsive * 0.2 +
        categories.ux * 0.15 +
        categories.performance * 0.15,
      ),
    ),
  );

  const grade: AuditScoreBreakdown['grade'] =
    overall >= 90 ? 'A' : overall >= 80 ? 'B' : overall >= 70 ? 'C' : overall >= 60 ? 'D' : 'F';

  const deductions = [...deductionBuckets.values()]
    .sort((a, b) => b.points - a.points)
    .slice(0, 8);

  return {
    overall,
    grade,
    categories,
    confirmedCount,
    heuristicCount,
    deductions,
  };
}

/**
 * Builds an impact-prioritized, scored deterministic report from the scanner
 * evidence. External AI providers are never contacted here.
 */
export function runLocalAudit(analysis: WebsiteAnalysis): AuditResult {
  const pages = pagesOf(analysis);
  const totalRoutes = pages.length;
  const requested = analysis.auditCategories?.length ? new Set(analysis.auditCategories) : null;
  const allows = (category: IssueCategory) => !requested || requested.has(category);
  const issues: AuditIssue[] = [];

  interface Group {
    signal: LayoutSignal;
    routes: Set<string>;
    selectors: Set<string>;
    details: string[];
    pageCount: number;
  }
  const groups = new Map<string, Group>();

  for (const { page } of pages) {
    const route = page.page.url;
    for (const signal of page.layoutSignals) {
      const rule = RULES[signal.kind];
      if (!rule || !allows(rule.category)) continue;
      // Systemic rules group across elements so one page doesn't flood with identical cards.
      const key = rule.groupByKind ? `kind|${signal.kind}` : `${signal.kind}|${signal.selector}`;
      const existing = groups.get(key);
      if (existing) {
        existing.routes.add(route);
        existing.pageCount += 1;
        if (signal.selector) existing.selectors.add(signal.selector);
        if (existing.details.length < 4 && !existing.details.includes(signal.detail)) {
          existing.details.push(signal.detail);
        }
      } else {
        groups.set(key, {
          signal,
          routes: new Set([route]),
          selectors: new Set(signal.selector ? [signal.selector] : []),
          details: [signal.detail],
          pageCount: 1,
        });
      }
    }
  }

  for (const group of groups.values()) {
    const rule = RULES[group.signal.kind];
    if (!rule) continue;
    const routes = uniqueRoutes(group.routes);
    const allSelectors = [...group.selectors];
    const primaryRawSelector = allSelectors[0] ?? group.signal.selector;
    const selector = usableSelector(primaryRawSelector);
    const occurrenceCount = Math.max(group.pageCount, allSelectors.length || 1);
    const severity = computeSeverity(rule, group.signal, occurrenceCount);
    const impactScore = computeImpactScore(rule, severity, occurrenceCount, routes.length || 1);

    const extraSelectors = allSelectors
      .filter((s) => s !== primaryRawSelector && usableSelector(s))
      .slice(0, 4);
    const evidenceParts = [group.details[0]];
    if (occurrenceCount > 1) {
      evidenceParts.push(`Observed ${occurrenceCount}× across ${routes.length || 1} route(s).`);
    }
    if (extraSelectors.length > 0) {
      evidenceParts.push(`Also affects: ${extraSelectors.join(', ')}.`);
    }

    issues.push({
      id: 'LOCAL-000',
      title: rule.title,
      category: rule.category,
      severity,
      confidence: rule.confidence,
      certainty: rule.certainty,
      source: 'local-engine',
      impactScore,
      problem: rule.description,
      evidence: evidenceParts.join(' '),
      whyItMatters: rule.why,
      suggestedFix: rule.fix,
      recommendedFix: rule.fix,
      element: selector ?? primaryRawSelector,
      selector,
      affectedUrls: routes.length ? routes : undefined,
      occurrenceCount,
    });
  }

  if (allows('responsive')) {
    const missingViewport = pages.filter(({ page }) => !page.responsive.hasViewportMeta);
    if (missingViewport.length > 0) {
      const routes = uniqueRoutes(missingViewport.map(({ page }) => page.page.url));
      const fix = 'Add <meta name="viewport" content="width=device-width, initial-scale=1"> to the document head and verify the layout at a narrow viewport.';
      issues.push({
        id: 'LOCAL-000',
        title: 'Viewport meta tag is missing',
        category: 'responsive',
        severity: 'minor',
        confidence: 0.92,
        certainty: 'confirmed',
        source: 'local-engine',
        impactScore: 52,
        problem: 'The document does not declare a viewport meta tag, so mobile browsers may render it at a desktop width and scale it down.',
        evidence: `No meta[name="viewport"] was found on ${routeSummary(routes, totalRoutes)}. Only the measured viewport was actually rendered.`,
        whyItMatters: 'Scaling a desktop layout down to a phone makes text and controls small and can hide responsive-layout defects.',
        suggestedFix: fix,
        recommendedFix: fix,
        element: 'document head',
        affectedUrls: routes.length ? routes : undefined,
        occurrenceCount: Math.max(1, missingViewport.length),
      });
    }

    const fixed: { selector: string; width: string; routes: Set<string> }[] = [];
    for (const { page } of pages) {
      for (const item of page.responsive.fixedWidthElements) {
        const existing = fixed.find((entry) => entry.selector === item.selector && entry.width === item.width);
        if (existing) existing.routes.add(page.page.url);
        else fixed.push({ ...item, routes: new Set([page.page.url]) });
      }
    }
    if (fixed.length > 0) {
      const primary = fixed[0];
      const selector = usableSelector(primary.selector);
      const routes = uniqueRoutes(fixed.flatMap((item) => [...item.routes]));
      const extraFixed = fixed.slice(1, 5).map((item) => `${item.selector} (${item.width})`);
      issues.push({
        id: 'LOCAL-000',
        title: 'Rigid fixed width is a narrow-screen risk',
        category: 'responsive',
        severity: 'suggestion',
        confidence: 0.65,
        certainty: 'heuristic',
        source: 'local-engine',
        impactScore: 28 + Math.min(12, (fixed.length - 1) * 3),
        problem: `Explicit fixed width (${primary.width}) may exceed the available width on smaller screens.`,
        evidence: `Observed explicit width ${primary.width} on ${selector ?? primary.selector} at the measured viewport${extraFixed.length ? ` (also: ${extraFixed.join(', ')})` : ''}. Narrower unmeasured viewports were not rendered.`,
        whyItMatters: 'Rigid widths can force horizontal scrolling or clipped content on phones.',
        suggestedFix: 'Use a fluid width with a sensible max-width, then verify the layout at 390px and 768px in DevTools.',
        recommendedFix: 'Use a fluid width with a sensible max-width, then verify the layout at 390px and 768px in DevTools.',
        element: selector ?? primary.selector,
        selector,
        affectedUrls: routes.length ? routes : undefined,
        occurrenceCount: fixed.length,
      });
    }
  }

  if (allows('performance')) {
    const slow = pages.reduce((sum, { page }) => sum + page.performance.resourcesOverOneSecond, 0);
    const bytes = pages.reduce((sum, { page }) => sum + page.performance.knownTransferBytes, 0);
    if (slow >= 8 || bytes >= 8_000_000) {
      issues.push({
        id: 'LOCAL-000',
        title: 'Sampled resources suggest avoidable loading cost',
        category: 'performance',
        severity: 'suggestion',
        confidence: 0.6,
        certainty: 'heuristic',
        source: 'local-engine',
        impactScore: 30,
        problem: 'The browser performance timeline shows several slow resource responses or a large known transfer size.',
        evidence: `${slow} sampled resources took over 1s; ${(bytes / 1_000_000).toFixed(1)} MB was reported where transfer size was available. This is a sample, not a full Lighthouse or Core Web Vitals measurement.`,
        whyItMatters: 'Heavy or slow resources can delay first render and make interactions feel sluggish, especially on mobile networks.',
        suggestedFix: 'Profile the affected resources in DevTools, compress or defer non-critical assets, and verify whether the measured cost is necessary.',
        recommendedFix: 'Profile the affected resources in DevTools, compress or defer non-critical assets, and verify whether the measured cost is necessary.',
        element: 'network resource timeline',
        affectedUrls: uniqueRoutes(pages.map(({ page }) => page.page.url)),
      });
    }
  }

  const cleanupMap = new Map<string, { element: string; reason: string; routes: Set<string> }>();
  if (allows('cleanup')) {
    for (const { page } of pages) {
      for (const item of page.clutter ?? []) {
        const key = `${item.selector}|${item.reason}`;
        const existing = cleanupMap.get(key);
        if (existing) existing.routes.add(page.page.url);
        else cleanupMap.set(key, { element: item.selector, reason: item.reason, routes: new Set([page.page.url]) });
      }
    }
  }
  const potentialCleanup = [...cleanupMap.values()].slice(0, 10).map((item, index) => ({
    id: `CL-${String(index + 1).padStart(3, '0')}`,
    element: item.element,
    reason: item.reason,
    recommendation: `Verify the business purpose before removing or consolidating it. Observed on ${routeSummary(uniqueRoutes(item.routes), totalRoutes)}.`,
  }));

  const normalized = dedupeIssues(issues)
    .sort((a, b) => (b.impactScore ?? 0) - (a.impactScore ?? 0))
    .slice(0, MAX_LOCAL_ISSUES)
    .map((issue, index) => ({ ...issue, id: `UI-${String(index + 1).padStart(3, '0')}` }));

  const auditScore = computeAuditScore(normalized);
  const counts = normalized.reduce<Record<IssueSeverity, number>>(
    (acc, issue) => ({ ...acc, [issue.severity]: acc[issue.severity] + 1 }),
    { critical: 0, major: 0, minor: 0, suggestion: 0, important: 0, improvement: 0, 'potential-cleanup': 0 },
  );
  const checkedLabel = totalRoutes === 1 ? '1 rendered page' : `${totalRoutes} rendered routes`;
  const summary = normalized.length === 0
    ? `Local rules inspected ${checkedLabel} at ${analysis.page.viewportWidth}×${analysis.page.viewportHeight} and found no blocking structural defects (Score: ${auditScore.overall}/100 · Grade ${auditScore.grade}).`
    : `Local rules inspected ${checkedLabel} at ${analysis.page.viewportWidth}×${analysis.page.viewportHeight} (Score: ${auditScore.overall}/100 · Grade ${auditScore.grade}) and found ${normalized.length} evidence-based findings (${auditScore.confirmedCount} confirmed, ${auditScore.heuristicCount} heuristic): ${counts.critical} critical, ${counts.major} major, ${counts.minor} minor, ${counts.suggestion} suggestion.`;
  const overallAssessment = [
    normalized.length === 0
      ? 'The built-in local rules engine did not detect overflow, clipping, missing labels, or structural layout defects in the evidence collected. Manual keyboard, screen-reader, and multi-viewport review is still recommended.'
      : 'Prioritize confirmed critical and major findings that affect layout integrity, visibility, or accessibility, then evaluate heuristic recommendations in context.',
    'No AI provider was contacted during Standard Analysis. Run optional AI-Powered Analysis if you want contextual root-cause grouping and deeper architectural suggestions.',
  ].join(' ');

  return {
    summary,
    issues: normalized,
    potentialCleanup,
    overallAssessment,
    auditScore,
  };
}

export const LOCAL_AUDIT_PROVIDER = 'Local Engine';
export const LOCAL_AUDIT_MODEL = 'Standard Analysis';
