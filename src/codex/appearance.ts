import { pickerPalette, type Mode } from '../core/palette';

export type ColorRole = 'stroke' | 'fill';

export function codexPalette(mode: Mode, role: ColorRole) {
  const { families, shade } = pickerPalette(mode, role === 'fill' ? 'background' : 'stroke');
  return families.map(({ id, label, colors }) => ({
    id, label, default: colors[shade] ?? colors[0], shades: colors,
  }));
}

export function codexColor(value: string, mode: Mode, role: ColorRole): string | undefined {
  if (/^#[0-9a-f]{6}$/i.test(value)) return value;
  const name = value.trim().toLowerCase();
  const family = name === 'brown' ? 'bronze' : name === 'purple' ? 'violet' : name === 'grey' ? 'gray' : name;
  return codexPalette(mode, role).find(color => color.id === family)?.default;
}
