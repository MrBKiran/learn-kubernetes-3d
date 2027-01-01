// Colours. The palette comes from a harbour: sea fog, deep water, the blue of the
// Kubernetes helm and the paints of signal flags.

export const PAINTS = {
  red: '#c93a26',
  yellow: '#f2b01e',
  blue: '#326ce5',
  green: '#1f8a5f',
  orange: '#e0701a',
  teal: '#17828f',
  plum: '#7d3f78',
  white: '#f3f6f7',
  steel: '#9fb0b9',
  slate: '#53697a',
  ink: '#12303f',
  sky: '#6fb1e0',
  sand: '#d9c7a0',
  bad: '#d5281b',
} as const;

export type Paint = keyof typeof PAINTS;

export const paint = (p: Paint | string): string => (PAINTS as Record<string, string>)[p] ?? p;

/** Text colour that stays readable on a given paint. */
export const inkOn = (hex: string): string => {
  const n = parseInt(hex.slice(1), 16);
  const lum = 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
  return lum > 150 ? '#12303f' : '#ffffff';
};

export interface SceneTheme {
  sky: string;
  ground: string;
  keyLight: number;
  envLight: number;
  hemi: number;
  keyColor: string;
}

export const DAY: SceneTheme = { sky: '#d5e3ee', ground: '#86b3cc', keyLight: 2.7, envLight: 0.55, hemi: 0.55, keyColor: '#fff4e2' };
export const NIGHT: SceneTheme = { sky: '#0c1f33', ground: '#0f2c46', keyLight: 1.7, envLight: 0.34, hemi: 0.5, keyColor: '#dcebff' };
