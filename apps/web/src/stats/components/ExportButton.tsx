import { downloadCsv, type CsvCell } from '../csv';

export function ExportButton({ name, header, rows, label = 'Export CSV' }: {
  /** File name without extension. */
  name: string;
  header: string[];
  rows: CsvCell[][];
  label?: string;
}) {
  return (
    <button type="button" class="linkbtn" data-export={name} onClick={() => downloadCsv(`${name}.csv`, header, rows)}>
      {label}
    </button>
  );
}
