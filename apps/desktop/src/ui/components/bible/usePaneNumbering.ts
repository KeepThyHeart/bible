/**
 * The display numbering every pane uses: the app-wide one (Synodal in a Russian UI, KJV otherwise),
 * whatever Bible the pane shows. See `services/referenceNumbering` and `utils/paneNumbering`.
 */
export { useReferenceNumbering as usePaneNumbering } from '../../services/referenceNumbering';
