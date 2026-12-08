/** The streak flame. */
export const FLAME = '#ff9100';
/** XP and finished topics. */
export const XP_GOLD = '#ffca28';
/** A mastered topic's ring. */
export const MASTERED = '#66bb6a';

/**
 * The dark surfaces, deepest first: a deep navy, not black. The page sits in the
 * middle; cards are lighter than it, code and animations a little darker.
 * These values are also written by hand in index.css, index.html, the favicon
 * and the components that set a background, so change them together.
 */
export const SURFACE = {
    /** Code blocks and the SQL editor. */
    inset: '#0f1523',
    /** Behind animations and charts. */
    canvas: '#121a2a',
    /** The page itself. */
    page: '#161d2e',
    /** Dialogs, the practice panel and the Lab's cards. */
    panel: '#1a2236',
    /** Cards. */
    paper: '#1f283b',
} as const;
