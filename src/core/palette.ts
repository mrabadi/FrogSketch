export type Mode = 'professional' | 'sketch';

const professional = {
  gray: ['#f0f1f0', '#d6d9d7', '#b6bcb9', '#8b9490', '#222624'],
  brown: ['#f2eae5', '#decac0', '#c6aa9c', '#a68776', '#6f5747'],
  green: ['#e6f0ec', '#cce0d7', '#a5c9b8', '#77a28b', '#2f6b57'],
  blue: ['#e4edf1', '#c8dce5', '#9fbecd', '#6d97ac', '#356078'],
  purple: ['#ece7f0', '#d8cbe0', '#bca9c8', '#9179a3', '#66507a'],
  yellow: ['#faf2dc', '#f2dfad', '#e6c97a', '#d0a84f', '#b38b30'],
  red: ['#f7e9eb', '#edcfd3', '#deadb4', '#be7984', '#994a55'],
  orange: ['#f8ebe2', '#f0d3bf', '#e4ac88', '#c97f52', '#a95f2b'],
} as const;

const sketch = {
  gray: ['#f8f9fa', '#e9ecef', '#ced4da', '#868e96', '#343a40'],
  bronze: ['#f8f1ee', '#eaddd7', '#d2bab0', '#a18072', '#846358'],
  green: ['#ebfbee', '#b2f2bb', '#69db7c', '#40c057', '#2f9e44'],
  blue: ['#e7f5ff', '#a5d8ff', '#4dabf7', '#228be6', '#1971c2'],
  violet: ['#f3f0ff', '#d0bfff', '#9775fa', '#7950f2', '#6741d9'],
  yellow: ['#fff9db', '#ffec99', '#ffd43b', '#fab005', '#f08c00'],
  red: ['#fff5f5', '#ffc9c9', '#ff8787', '#fa5252', '#e03131'],
  orange: ['#fff4e6', '#ffd8a8', '#ffa94d', '#fd7e14', '#e8590c'],
  pink: ['#fff0f6', '#fcc2d7', '#f783ac', '#e64980', '#c2255c'],
  grape: ['#f8f0fc', '#eebefa', '#da77f2', '#be4bdb', '#9c36b5'],
  cyan: ['#e3fafc', '#99e9f2', '#3bc9db', '#15aabf', '#0c8599'],
  teal: ['#e6fcf5', '#96f2d7', '#38d9a9', '#12b886', '#099268'],
} as const;

const pairs = [
  ['gray', 'gray'], ['brown', 'bronze'], ['green', 'green'], ['blue', 'blue'],
  ['purple', 'violet'], ['yellow', 'yellow'], ['red', 'red'], ['orange', 'orange'],
] as const;

const additionalPairs = [
  ['red', 'pink'], ['purple', 'grape'], ['blue', 'cyan'], ['green', 'teal'],
] as const;

const toProfessional = new Map<string, string>();
const toSketch = new Map<string, string>();
const fillsToProfessional = new Map<string, string>();
const fillsToSketch = new Map<string, string>();
// The first Professional and second Sketch tint are the reference Background swatches.
const fillTint = [1, 0, 2, 3, 4];
for (const [proName, sketchName] of pairs) {
  professional[proName].forEach((color, index) => toSketch.set(color, sketch[sketchName][index]));
  professional[proName].forEach((color, index) => fillsToSketch.set(color, sketch[sketchName][fillTint[index]]));
}
for (const [proName, sketchName] of [...pairs, ...additionalPairs]) {
  sketch[sketchName].forEach((color, index) => toProfessional.set(color, professional[proName][index]));
  sketch[sketchName].forEach((color, index) => fillsToProfessional.set(color, professional[proName][fillTint[index]]));
}
toSketch.set('#222624', '#1e1e1e');
toSketch.set('#fafaf7', '#ffffff');
toProfessional.set('#1e1e1e', '#222624');
toProfessional.set('#ffffff', '#fafaf7');
fillsToSketch.set('#222624', '#1e1e1e');
fillsToSketch.set('#fafaf7', '#ffffff');
fillsToProfessional.set('#1e1e1e', '#222624');
fillsToProfessional.set('#ffffff', '#fafaf7');

export function paletteColors(mode: Mode): string[] {
  const prefix = mode === 'professional' ? ['#222624', '#fafaf7'] : ['#1e1e1e', '#ffffff'];
  return [...new Set([...prefix, ...Object.values(mode === 'professional' ? professional : sketch).flat()])];
}

export type ColorFamily = { id: string; label: string; colors: readonly string[] };
export type ColorControlKind = 'stroke' | 'background' | 'canvas';

export function pickerPalette(mode: Mode, control: ColorControlKind): { families: ColorFamily[]; quick: string[]; shade: number } {
  const pro = mode === 'professional';
  const white = pro ? '#fafaf7' : '#ffffff';
  const black = pro ? '#222624' : '#1e1e1e';
  const colors = pro ? professional : sketch;
  const shade = control === 'stroke' ? 4 : pro ? 0 : 1;
  const common: ColorFamily[] = [
    { id: 'transparent', label: 'Transparent', colors: ['transparent'] },
    { id: 'white', label: pro ? 'Warm white' : 'White', colors: [white] },
    { id: 'gray', label: 'Gray', colors: colors.gray },
    { id: 'black', label: pro ? 'Graphite' : 'Black', colors: [black] },
    { id: 'bronze', label: pro ? 'Brown' : 'Bronze', colors: pro ? professional.brown : sketch.bronze },
  ];
  const order = pro ? ['green', 'blue', 'purple', 'yellow', 'red', 'orange'] as const :
    ['cyan', 'blue', 'violet', 'grape', 'pink', 'green', 'teal', 'yellow', 'orange', 'red'] as const;
  const families = [...common, ...order.map(id => ({
    id,
    label: id[0].toUpperCase() + id.slice(1),
    colors: id in colors ? (colors as Record<string, readonly string[]>)[id] : [],
  }))];
  if (control === 'canvas') return {
    families: families.filter(family => family.id !== 'transparent'),
    quick: pro ? [white, professional.gray[0], professional.blue[0], professional.yellow[0], professional.brown[0]] :
      [white, '#f8f9fa', '#f5faff', '#fffce8', '#fdf8f6'],
    shade,
  };
  return {
    families, shade,
    quick: [control === 'stroke' ? black : 'transparent', colors.red[shade], colors.green[shade], colors.blue[shade], colors.yellow[shade]],
  };
}

export function convertColor(color: string, target: Mode): string {
  return (target === 'professional' ? toProfessional : toSketch).get(normalizeColor(color)) ?? color;
}

function normalizeColor(color: string) {
  const value = color.trim().toLowerCase();
  return /^#[0-9a-f]{3}$/.test(value) ? '#' + Array.from(value.slice(1), digit => digit + digit).join('') : value;
}

export function convertFillColor(color: string, target: Mode): string {
  return (target === 'professional' ? fillsToProfessional : fillsToSketch).get(normalizeColor(color)) ?? color;
}

export function matchingFill(outline: string, mode: Mode): string {
  const color = normalizeColor(outline);
  if (['transparent', 'none', '#000000', '#222624', '#1e1e1e', '#ffffff', '#fafaf7'].includes(color)) return 'transparent';
  const palette = pickerPalette(mode, 'background');
  const family = palette.families.find(item => item.colors.length > 1 && item.colors.includes(color));
  if (family) return family.colors[palette.shade];
  if (!/^#[0-9a-f]{6}$/.test(color)) return 'transparent';
  const strength = mode === 'professional' ? 0.16 : 0.24;
  const tint = color.slice(1).match(/../g)!.map(channel =>
    Math.round(255 - (255 - Number.parseInt(channel, 16)) * strength).toString(16).padStart(2, '0'));
  return '#' + tint.join('');
}
