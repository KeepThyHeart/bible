export interface AppTagProps {
  /** Already-translated word, e.g. "Beta". */
  text: string;
  className?: string;
}

/** Small softly tinted word on an app ("Beta"). Plain readable text, so it is part of the control's accessible name. */
export function AppTag({ text, className }: AppTagProps) {
  return <span className={className ? `kth-app-tag ${className}` : 'kth-app-tag'}>{text}</span>;
}
