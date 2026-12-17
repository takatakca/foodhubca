// Local storage can outlive a menu edit. Never silently strip a choice from a meal.
import type { PublicItem } from './catalog';

export type Picks = Record<string, Record<string, number>>;
export interface CartLine { key: string; ref: string; qty: number; picks: Picks; notes?: string }
export const CART_LINE_LIMIT = 30;

function row(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validLine(value: unknown, items: Map<string, PublicItem>): value is CartLine {
  if (!row(value) || typeof value.key !== 'string' || !value.key || typeof value.ref !== 'string' ||
      typeof value.qty !== 'number' || !Number.isInteger(value.qty) || value.qty < 1 || value.qty > 20 ||
      (value.notes !== undefined && (typeof value.notes !== 'string' || value.notes.length > 140)) || !row(value.picks)) return false;
  const item = items.get(value.ref);
  if (!item) return false;
  const picks = value.picks;
  if (Object.keys(picks).some((key) => !item.groups.some((g) => g.ref === key))) return false;
  let upgrades = 0;
  let choices = 0;
  for (const group of item.groups) {
    const selected = Object.hasOwn(picks, group.ref) ? picks[group.ref] : {};
    if (!row(selected)) return false;
    const refs = Object.keys(selected);
    // The page offers checkboxes. Each option may appear once per unit.
    if (refs.some((ref) => selected[ref] !== 1 || !group.options.some((o) => o.ref === ref))) return false;
    if (refs.length < group.min || refs.length > group.max) return false;
    if (group.upsell && refs.length) upgrades++;
    choices += refs.length;
  }
  return upgrades <= 1 && choices <= 40;
}

export function restoreCart(saved: unknown, items: Map<string, PublicItem>) {
  const lines: CartLine[] = [];
  const keys = new Set<string>();
  if (!Array.isArray(saved)) return { lines, changed: saved != null };
  for (const line of saved) {
    if (lines.length === CART_LINE_LIMIT) break;
    if (!validLine(line, items) || keys.has(line.key)) continue;
    keys.add(line.key);
    lines.push(line);
  }
  return { lines, changed: lines.length !== saved.length };
}
