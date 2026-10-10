import { sampleSVGPath } from './svgpath.js';
import { resamplePath } from './resample.js';

// Original outlines drawn for this project, in a roughly 200 × 260 viewport.
// The knight faces left: pricked ears, muzzle, bowed neck, mane and turned base.
export const PRESET_PATHS = {
  knight: `M 32 244 L 168 244 Q 175 244 174 236 L 171 224
    Q 170 217 161 216 L 154 216 L 154 204 Q 154 198 146 196
    L 137 193 C 142 177 160 153 159 121 C 158 87 144 62 119 42
    L 113 18 L 101 34 L 87 20 L 85 43 C 70 49 60 60 55 72
    L 29 94 Q 19 103 25 113 L 32 126 Q 36 131 43 126
    L 61 116 Q 68 112 78 114 L 90 118 C 98 133 93 148 81 161
    C 69 174 57 182 57 196 L 49 199 Q 43 201 43 208 L 43 216
    L 36 216 Q 29 217 28 224 L 25 236 Q 24 244 32 244 Z`,
  cat: `M 25 232 Q 17 230 20 218 C 26 204 43 194 48 175
    C 51 161 49 136 63 119 L 60 70 L 82 88 Q 103 81 122 88
    L 147 65 L 142 117 C 157 138 150 156 143 174
    C 138 190 148 205 153 219 L 164 225 Q 169 232 156 233
    L 101 233 C 97 218 100 197 103 184 C 94 197 92 218 87 233
    L 62 233 C 37 252 14 251 6 230 C -4 205 9 171 28 151
    C 34 145 40 151 35 158 C 20 180 15 203 22 216 Q 29 229 43 224 Z`,
  // One continuous ribbon outline around a hand-drawn treble-clef gesture.
  clef: `M 106 224 C 140 211 139 172 120 153 C 95 131 61 144 65 176
    C 69 195 91 199 99 184 C 104 175 99 166 89 169
    C 88 162 102 158 111 167 C 128 187 108 215 84 208
    C 55 201 44 166 61 141 C 75 118 104 107 116 86
    C 130 63 125 40 115 26 C 93 41 91 69 96 99 L 119 220
    C 126 248 102 268 82 253 C 64 239 72 222 84 224
    C 97 225 97 242 88 245 Q 101 254 108 242 Q 112 235 106 224
    L 83 102 C 75 64 86 29 111 12 C 133 30 144 61 129 91
    C 117 117 86 129 74 147 C 60 169 67 191 86 196
    C 100 201 112 189 110 178 Q 105 161 93 179
    C 81 183 77 173 83 168 C 95 155 118 164 120 183
    C 125 212 93 226 72 211 C 39 190 37 156 59 130
    C 74 112 97 101 106 83 C 115 66 116 48 112 42
    C 103 56 101 72 106 96 L 129 219 C 138 257 111 282 82 266
    C 51 249 63 213 86 213 C 110 213 119 237 103 251
    Q 119 242 106 224 Z`
};

export function generatePreset(name, samples = 1024) {
  if (PRESET_PATHS[name]) return sampleSVGPath(PRESET_PATHS[name], samples);
  const points = [];
  if (name === 'square') return resamplePath([{ x: -100, y: -100 }, { x: 100, y: -100 }, { x: 100, y: 100 }, { x: -100, y: 100 }], samples);
  if (name === 'star') {
    for (let i = 0; i < 10; i++) {
      const angle = i * Math.PI / 5 - Math.PI / 2, r = i % 2 ? 42 : 100;
      points.push({ x: r * Math.cos(angle), y: r * Math.sin(angle) });
    }
  } else if (name === 'heart' || name === 'infinity') {
    for (let i = 0; i < samples; i++) {
      const t = i * 2 * Math.PI / samples;
      if (name === 'heart') points.push({ x: 6 * 16 * Math.sin(t) ** 3, y: -6 * (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) });
      else points.push({ x: 120 * Math.cos(t) / (1 + Math.sin(t) ** 2), y: 120 * Math.sin(t) * Math.cos(t) / (1 + Math.sin(t) ** 2) });
    }
  } else throw new Error(`Unknown preset: ${name}`);
  return resamplePath(points, samples);
}
