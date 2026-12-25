import { FolderIcon, SlidersIcon } from './icons';
import { fillLabel } from './labels';
import type { PracticeLabels } from './labels';

export interface PracticeTopBarProps {
  /** The practice book's title ("Hebrews", "1-2 Kings"). */
  bookTitle: string;
  /** The selected passages ("1-3, 5:1-7"), or null for the whole book. */
  selection: string | null;
  auto: boolean;
  onBible: () => void;
  onPassages: () => void;
  onTypes: () => void;
  labels: PracticeLabels;
}

/** File-explorer breadcrumb (Bible > Book > All | ranges) on the start side, question types on the end side. */
export function PracticeTopBar({ bookTitle, selection, auto, onBible, onPassages, onTypes, labels }: PracticeTopBarProps) {
  const mode = auto ? labels.auto : labels.manual;
  const typesLabel = fillLabel(labels.changeTypes, { mode });
  const crumbs: Array<{ text: string; go: () => void }> = [
    { text: labels.bible, go: onBible },
    { text: bookTitle, go: onPassages },
    { text: selection ?? labels.all, go: onPassages },
  ];
  return (
    <div className="kth-practice__topbar">
      <nav className="kth-practice__crumbs" aria-label={labels.location}>
        <button type="button" className="kth-practice__crumb-icon" aria-label={labels.changeLocation} title={labels.changeLocation} onClick={onPassages}>
          <FolderIcon />
        </button>
        <ol className="kth-practice__crumb-list">
          {crumbs.map((c, i) => (
            <li key={i} className="kth-practice__crumb">
              {i > 0 && <span className="kth-practice__crumb-sep" aria-hidden="true">›</span>}
              <button type="button" className="kth-practice__crumb-btn" onClick={c.go} aria-current={i === crumbs.length - 1 ? 'location' : undefined}>
                {c.text}
              </button>
            </li>
          ))}
        </ol>
      </nav>
      <button type="button" className="kth-practice__types-btn" aria-label={typesLabel} title={typesLabel} onClick={onTypes}>
        <SlidersIcon />
        <span aria-hidden="true">{mode}</span>
      </button>
    </div>
  );
}
