/**
 * The in-conversation composer's send glyph (corner-down-left), as in Claude
 * Code Desktop. The official set (Icon System 1.0.0) has no return arrow;
 * this stays here, apart from the generated icons, until the design system
 * adds one. Sized like every composer control (16 × 16 px, 1.75 stroke via
 * the `.cmp` composer rules in styles.css).
 */
export function ReturnArrow() {
  return (
    <svg className="ic" viewBox="0 0 24 24" aria-hidden="true" data-icon="return">
      <path d="M20 5v6a4 4 0 0 1-4 4H5M9 11l-4 4 4 4" />
    </svg>
  );
}
