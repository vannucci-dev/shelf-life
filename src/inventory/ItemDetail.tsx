import { formatShortDate, quantityStep, type IsoDate, type Item } from '../domain';
import type { AddedBy } from '../household/members';
import { DaysTile, MinusIcon, PAST_TILE, PencilIcon, SmallPlusIcon, type TileTone } from '../ui';
import {
  DATE_LABELS,
  SOURCE_WORDS,
  addedWhen,
  dateValue,
  expiryBanner,
  formatQuantity,
  type BannerTone,
} from './itemText';
import { LOCATION_LABELS } from './locations';

const TILE_TONE: Record<BannerTone, TileTone> = {
  fresh: 'neutral',
  soon: 'soon',
  expired: 'expired',
  none: 'neutral',
};

interface Props {
  item: Item;
  today: IsoDate;
  soonDays: number;
  /** Who added it, or null outside a household of two or more (Req 11.13). */
  addedBy: AddedBy | null;
  /** Adds `delta` to the quantity: one step of the − or + buttons. */
  onStep: (delta: number) => void;
  /** Opens the sheet for typing how much was used, or the amount and unit. */
  onQuantity: () => void;
  onToggleOpened: () => void;
  onMove: () => void;
  onEdit: () => void;
  onFinish: (reason: 'consumed' | 'discarded') => void;
}

/**
 * The body of the item detail sheet (board ItemDetail): the expiry card,
 * quantity stepper, where it is, opened, its date, and who added it, over
 * "Thrown away" and "Used up" (Req 1.3–1.6, 11.13). The date row and
 * "Name and notes" open the full form, where "My estimate" overrides an
 * estimated date (Req 4.3).
 */
export function ItemDetail({
  item,
  today,
  soonDays,
  addedBy,
  onStep,
  onQuantity,
  onToggleOpened,
  onMove,
  onEdit,
  onFinish,
}: Props) {
  const banner = expiryBanner(item, today, soonDays);
  const quantity = formatQuantity(item);
  const opened = Boolean(item.opened_at);
  const step = quantityStep(item.quantity, item.unit);
  // "One less Eggs", or "50 g less Red Chillies" when a tap is more than one.
  const stepText =
    item.unit && step !== 1 ? formatQuantity({ quantity: step, unit: item.unit }) : null;
  const lessLabel = stepText ? `${stepText} less ${item.name}` : `One less ${item.name}`;
  const moreLabel = stepText ? `${stepText} more ${item.name}` : `One more ${item.name}`;
  const when = addedWhen(item.created_at, today);
  const addedLine = [
    [addedBy ? addedBy.text : 'Added', when].filter(Boolean).join(', '),
    SOURCE_WORDS[item.source],
  ].join(' · ');
  const initial =
    addedBy && !addedBy.mine ? addedBy.text.replace(/^Added by /, '').charAt(0) : null;

  return (
    <>
      <div className="item-detail-body">
        <section className={`detail-banner banner-${banner.tone}`} aria-label="Expiry">
          <DaysTile
            date={banner.iso}
            today={today}
            tone={TILE_TONE[banner.tone]}
            text={banner.past ? PAST_TILE : undefined}
          />
          <span className="detail-banner-text">
            <span className="detail-banner-title">{banner.title}</span>
            {banner.sub && <span className="detail-banner-sub">{banner.sub}</span>}
          </span>
        </section>

        <div className="card card-rows detail-fields">
          <div className="row detail-row">
            <button type="button" className="detail-field detail-qty-press" onClick={onQuantity}>
              <span className="detail-label" id={`qty-${item.id}`}>
                Quantity
              </span>
              <span className="detail-value">
                <output aria-live="polite">{quantity ?? 'Not set'}</output>
                <span className="detail-edit" aria-hidden="true">
                  <PencilIcon size={14} />
                </span>
              </span>
              <span className="visually-hidden">, used some or change</span>
            </button>
            <div className="detail-stepper" role="group" aria-labelledby={`qty-${item.id}`}>
              <button
                type="button"
                aria-label={lessLabel}
                disabled={(item.quantity ?? 0) <= 0}
                onClick={() => onStep(-step)}
              >
                <MinusIcon />
              </button>
              <button type="button" aria-label={moreLabel} onClick={() => onStep(step)}>
                <SmallPlusIcon />
              </button>
            </div>
          </div>

          <button type="button" className="row detail-row detail-press" onClick={onMove}>
            <span className="detail-field">
              <span className="detail-label">Where</span>
              <span className="detail-value">{LOCATION_LABELS[item.location]}</span>
            </span>
            <span className="detail-edit" aria-hidden="true">
              <PencilIcon size={16} />
            </span>
            <span className="visually-hidden">, move</span>
          </button>

          <div className="row detail-row">
            <span className="detail-field">
              <span className="detail-label">Opened</span>
              <span className="detail-value">
                {opened
                  ? `Yes, on ${formatShortDate(item.opened_at!.slice(0, 10), { reference: today })}`
                  : 'No'}
              </span>
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={opened}
              aria-label="Opened"
              className="switch"
              onClick={onToggleOpened}
            >
              <span className="switch-knob" />
            </button>
          </div>

          <button type="button" className="row detail-row detail-press" onClick={onEdit}>
            <span className="detail-field">
              <span className="detail-label">{DATE_LABELS[item.expiry_kind]}</span>
              <span className="detail-value">{dateValue(item, today)}</span>
            </span>
            <span className="detail-edit" aria-hidden="true">
              <PencilIcon size={16} />
            </span>
            <span className="visually-hidden">, change</span>
          </button>

          <button type="button" className="row detail-row detail-press" onClick={onEdit}>
            <span className="detail-field">
              <span className="detail-label">Name and notes</span>
              <span className="detail-value detail-notes">{item.notes || 'No notes'}</span>
            </span>
            <span className="detail-edit" aria-hidden="true">
              <PencilIcon size={16} />
            </span>
            <span className="visually-hidden">, edit</span>
          </button>
        </div>

        <p className="detail-added">
          {initial && (
            <span className="detail-avatar" aria-hidden="true">
              {initial.toUpperCase()}
            </span>
          )}
          <span>{addedLine}</span>
        </p>
      </div>

      <div className="detail-actions">
        <button type="button" className="button danger" onClick={() => onFinish('discarded')}>
          Thrown away
        </button>
        <button type="button" className="button" onClick={() => onFinish('consumed')}>
          Used up
        </button>
      </div>
    </>
  );
}
