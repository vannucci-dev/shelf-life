import type { IsoDate } from '../domain';
import { tileText, type TileText, type TileTone } from './tileText';

interface Props {
  date: IsoDate | null | undefined;
  today: IsoDate;
  tone?: TileTone;
  /** Overrides the text, e.g. "Past" for a past best-before date. */
  text?: TileText;
}

/** The square day-count tile on item rows. Hidden from screen readers: the row's date line says it. */
export function DaysTile({ date, today, tone = 'neutral', text }: Props) {
  const t = text ?? tileText(date, today);
  return (
    <span className={`days-tile tile-${tone}`} aria-hidden="true">
      {t.big && <span className="tile-big">{t.big}</span>}
      {t.small && <span className="tile-small">{t.small}</span>}
    </span>
  );
}
