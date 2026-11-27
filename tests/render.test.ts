import { loadFeature, describeFeature } from '@amiceli/vitest-cucumber';
import { expect } from 'vitest';
import { hexToLinear, linearToHex, packPalette, PALETTE, type Variety } from '../src/render/palette';
import { hiddenMask, isHiddenIn, packPrimitives, type BodyPart } from '../src/render/primitives';
import commonWgsl from '../src/render/shaders/common.wgsl?raw';
import jellyWgsl from '../src/render/shaders/jelly.wgsl?raw';
import blitWgsl from '../src/render/shaders/blit.wgsl?raw';
import { PlaneClock } from '../src/render/planeClock';
import { COMPOSITE_HOOK_DEFAULT, composeCompositeHook, sectionCoords, sectionFrame, composeShaderPrelude, gbufferIds, ORGANELLE_HOOKS, wgslConstants } from '../src/render/wgsl';
import { Prim, PRIM_STRIDE, type Plane, type Primitive, type Vec3 } from '../src/contracts';

const feature = await loadFeature('features/render.feature');

const variety = (): Variety => ({
  id: 'test', name: 'Test', background: '#336699', ink: '#000000', absorb: [0.1, 0.2, 0.3],
  scatter: '#ccbbaa', scatterDensity: 0.4, colors: { 3: '#ff0000' }, membrane: '#111111', membraneStrength: 0.5,
  emissive: 1, refraction: 0.03, gloss: 0.7, swatch: ['#000000', '#ffffff'],
});
const ell = (material: number): Primitive => ({ kind: Prim.Ellipsoid, material, R: 0, r: 0, a: [0, 0, 0], b: [1, 1, 1] });
const close3 = (a: ArrayLike<number>, b: ArrayLike<number>) => { for (let i = 0; i < 3; i++) expect(a[i]).toBeCloseTo(b[i], 6); };

describeFeature(feature, ({ Scenario }) => {
  Scenario('A palette packs to the layout the shaders read', ({ Given, When, Then, And }) => {
    let v: Variety, p: Float32Array;
    Given('a variety with a background, a scatter colour and a colour for material 3', () => { v = variety(); });
    When('it is packed for 24 material slots', () => { p = packPalette(v, 24); });
    Then('the packed palette holds 30 vec4s', () => expect(p.length).toBe(30 * 4));
    And('slot 2 is the background in linear colour', () => close3(p.subarray(4 * PALETTE.background), hexToLinear('#336699')));
    And('material 3 has its own colour and material 5 takes the scatter colour', () => {
      close3(p.subarray(4 * (6 + 3)), hexToLinear('#ff0000'));
      close3(p.subarray(4 * (6 + 5)), hexToLinear('#ccbbaa'));
    });
    And('the optics slot holds refraction, emissive and gloss', () => close3(p.subarray(4 * PALETTE.optics), [0.03, 1, 0.7]));
  });

  Scenario('Colours convert between sRGB hex and linear exactly enough to round-trip', ({ Then }) => {
    Then('every 8-bit grey level survives hex to linear and back', () => {
      for (let g = 0; g < 256; g++) {
        const hex = '#' + g.toString(16).padStart(2, '0').repeat(3);
        expect(linearToHex(hexToLinear(hex))).toBe(hex);
      }
    });
  });

  Scenario('Primitives pack with their op and blend', ({ Given, When, Then, And }) => {
    let body: BodyPart[], org: Primitive[], buf: Float32Array;
    Given('a body of a union part, a subtracted part and one organelle', () => {
      body = [{ prim: ell(0), op: 'union', blend: 0 }, { prim: ell(0), op: 'subtract', blend: 0.25 }];
      org = [ell(2)];
    });
    When('they are packed', () => { buf = packPrimitives(body, org); });
    Then('there are three primitives of 12 floats each', () => expect(buf.length).toBe(3 * PRIM_STRIDE));
    And('the subtracted part carries op 1 and its blend', () => {
      expect(buf[PRIM_STRIDE + 7]).toBe(1);
      expect(buf[PRIM_STRIDE + 11]).toBeCloseTo(0.25, 6);
    });
    And('the organelle carries op 0', () => { expect(buf[2 * PRIM_STRIDE + 7]).toBe(0); expect(buf[2 * PRIM_STRIDE + 1]).toBe(2); });
  });

  Scenario('The hidden-material mask survives the float uniform', ({ Given, Then, And }) => {
    let mats: number[], mask: number;
    Given('the materials 0 to 23', () => { mats = Array.from({ length: 24 }, (_, i) => i); mask = hiddenMask(mats); });
    Then('their mask is exact as a 32-bit float', () => expect(Math.fround(mask)).toBe(mask));
    And('each of them reads back as hidden', () => { for (const m of mats) expect(isHiddenIn(Math.fround(mask), m)).toBe(true); });
    And('a mask asked to hide material 24 is refused', () => expect(() => hiddenMask([24])).toThrow());
  });

  Scenario('Hooks the app leaves out get the engine\'s defaults', ({ When, Then, And }) => {
    let s = '';
    When('the shader prelude is composed without hooks', () => { s = composeShaderPrelude({ materialSlots: 24, wallMaterial: 1, scarMaterial: -1 }); });
    Then('it defines every organelle hook once', () => {
      for (const h of ORGANELLE_HOOKS) expect(s.split(`fn ${h}(`).length - 1).toBe(1);
    });
    And('it defines MATERIAL_SLOTS, WALL_MAT and SCAR_MAT', () => {
      expect(s).toMatch(/const MATERIAL_SLOTS = 24u;/);
      expect(s).toMatch(/const WALL_MAT = 1\.0;/);
      expect(s).toMatch(/const SCAR_MAT = -1\.0;/);
    });
    When('the prelude is composed with an app hook for the organelle surface', () => {
      s = composeShaderPrelude({ materialSlots: 24, wallMaterial: 1, scarMaterial: -1,
        organelleWgsl: 'fn hookOrganelleSurface(base: vec3f, mat: f32, coord: f32, rest: vec3f) -> vec3f { return base * 0.5; }' });
    });
    Then('the app\'s surface hook is used and the other hooks keep their defaults', () => {
      expect(s).toContain('return base * 0.5;');
      for (const h of ORGANELLE_HOOKS) expect(s.split(`fn ${h}(`).length - 1).toBe(1);
    });
  });

  Scenario('Constants are written as WGSL floats', ({ When, Then }) => {
    let s = '';
    When('the constants a = 2 and b = 0.25 are written', () => { s = wgslConstants({ a: 2, b: 0.25 }); });
    Then('the text declares a as 2.0 and b as 0.25', () => {
      expect(s).toContain('const a = 2.0;');
      expect(s).toContain('const b = 0.25;');
    });
  });

  Scenario('The prelude declares the G-buffer ids', ({ When, Then, And }) => {
    let s = '';
    When('the shader prelude is composed for 24 material slots', () => { s = composeShaderPrelude({ materialSlots: 24, wallMaterial: 1, scarMaterial: -1 }); });
    Then('it declares GID_NONE, GID_FLOOR, GID_KNIFE, GID_SKIN, GID_ORGANELLE and GID_SECTION with the values gbufferIds gives', () => {
      const ids = gbufferIds(24);
      expect(ids).toEqual({ NONE: 0, FLOOR: 1, KNIFE: 2, SKIN: 3, ORGANELLE: 4, SECTION: 28 });
      for (const [k, v] of Object.entries(ids)) expect(s).toContain(`const GID_${k} = ${v.toFixed(1)};`);
    });
    And('an organelle id and a section id never collide for any material', () => {
      for (const slots of [8, 24, 32]) {
        const g = gbufferIds(slots), seen = new Set<number>([g.NONE, g.FLOOR, g.KNIFE, g.SKIN]);
        for (let m = 0; m < slots; m++) for (const id of [g.ORGANELLE + m, g.SECTION + m]) { expect(seen.has(id)).toBe(false); seen.add(id); }
        expect(Math.max(...seen)).toBeLessThanOrEqual(2048); // exact in an f16 channel
      }
    });
  });

  Scenario('The composite hook defaults to the identity', ({ When, Then }) => {
    let s = '';
    When('the composite hook is composed without an app hook', () => { s = composeCompositeHook(); });
    Then('it defines hookComposite once and returns its colour unchanged', () => {
      expect(s).toContain(COMPOSITE_HOOK_DEFAULT);
      expect(s.split('fn hookComposite(').length - 1).toBe(1);
      expect(s).toMatch(/fn hookComposite\(c: vec3f, px: vec2i, uv: vec2f\) -> vec3f \{ return c; \}/);
    });
    When('the composite hook is composed with an app hook', () => { s = composeCompositeHook('fn hookComposite(c: vec3f, px: vec2i, uv: vec2f) -> vec3f { return c * 0.5; }'); });
    Then("the app's hook is used and no default is added", () => {
      expect(s).toContain('return c * 0.5;');
      expect(s.split('fn hookComposite(').length - 1).toBe(1);
    });
  });

  Scenario('The composite alpha hook defaults to opaque', ({ When, Then }) => {
    let s = '';
    const colour = 'fn hookComposite(c: vec3f, px: vec2i, uv: vec2f) -> vec3f { return c; }';
    When('the composite hook is composed with only an app colour hook', () => { s = composeCompositeHook(colour); });
    Then('it defines hookCompositeAlpha once and it returns 1', () => {
      expect(s.split('fn hookCompositeAlpha(').length - 1).toBe(1);
      expect(s).toMatch(/fn hookCompositeAlpha\(c: vec3f, px: vec2i, uv: vec2f\) -> f32 \{ return 1\.0; \}/);
    });
    When('the composite hook is composed with an app alpha hook as well', () => {
      s = composeCompositeHook(colour + '\nfn hookCompositeAlpha(c: vec3f, px: vec2i, uv: vec2f) -> f32 { return 0.5; }');
    });
    Then("the app's alpha hook is used and no default alpha is added", () => {
      expect(s).toContain('return 0.5;');
      expect(s.split('fn hookCompositeAlpha(').length - 1).toBe(1);
    });
  });

  Scenario('The renderer remembers when each cut plane first appeared', ({ Given, When, Then, And }) => {
    const A: Plane = { n: [1, 0, 0], d: 0.5 }, B: Plane = { n: [0, 0.6, 0.8], d: -1.25 };
    let clock: PlaneClock, t: number[] = [];
    Given('a plane clock', () => { clock = new PlaneClock(); });
    When('a piece bounded by plane A is stamped at time 1', () => { t = clock.stamp([A], 1); });
    Then("plane A's time is 1", () => expect(t).toEqual([1]));
    When('its two children, bounded by A and by A and a new plane B, are stamped at time 3', () => {
      // a cut copies its planes into new objects, so they match by value
      t = [...clock.stamp([{ n: [...A.n], d: A.d }], 3), ...clock.stamp([{ ...A }, { ...B }], 3)];
    });
    Then('A keeps time 1 and B gets time 3', () => expect(t).toEqual([1, 1, 3]));
    When('no live piece is bounded by B and the frame keeps only A', () => clock.keep([[A]]));
    And('a piece bounded by A and B is stamped at time 9', () => { t = clock.stamp([A, B], 9); });
    Then('A keeps time 1 and B is new, at time 9', () => expect(t).toEqual([1, 9]));
  });

  Scenario('A cut face has its own frame, the same in TypeScript and in WGSL', ({ Given, Then, And }) => {
    const k = 1 / Math.hypot(0.3, 0.5, 0.8);
    const tilted: Plane = { n: [0.3 * k, 0.5 * k, 0.8 * k], d: 0.7 }, level: Plane = { n: [0, 1, 0], d: 2 };
    const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    Given('a tilted plane and a level plane', () => {});
    Then('each section frame is orthonormal and its origin lies on its plane', () => {
      for (const pl of [tilted, level]) {
        const f = sectionFrame(pl);
        for (const [a, b, want] of [[f.u, f.u, 1], [f.v, f.v, 1], [f.n, f.n, 1], [f.u, f.v, 0], [f.u, f.n, 0], [f.v, f.n, 0]] as const) expect(dot(a, b)).toBeCloseTo(want, 9);
        expect(dot(pl.n, f.o)).toBeCloseTo(pl.d, 9);
      }
    });
    And('a point placed at (s, t) in the frame reads back as (s, t)', () => {
      const f = sectionFrame(tilted), [s, t] = [1.25, -0.4];
      const p = [0, 1, 2].map((i) => f.o[i] + f.u[i] * s + f.v[i] * t) as Vec3;
      const [s2, t2] = sectionCoords(tilted, p);
      expect(s2).toBeCloseTo(s, 9); expect(t2).toBeCloseTo(t, 9);
    });
    And('on the level plane v points to −z', () => {
      const v = sectionFrame(level).v;
      expect(v[0]).toBeCloseTo(0, 9); expect(v[1]).toBeCloseTo(0, 9); expect(v[2]).toBeCloseTo(-1, 9);
    });
    And("common.wgsl's sectionCoords uses the same up vectors and the same threshold", () => {
      const w = commonWgsl, at = w.indexOf('fn sectionCoords(');
      const fn = w.slice(at, w.indexOf('\n}', at));
      expect(fn).toContain('abs(n.y) > 0.95');
      expect(fn).toContain('vec3f(0.0, 0.0, -1.0)');
      expect(fn).toContain('vec3f(0.0, 1.0, 0.0)');
      expect(fn).toContain('cross(v, n)');
    });
  });

  Scenario('The composite can read where and how old a cut face is', ({ Then, And }) => {
    const read = (f: string) => ({ 'blit.wgsl': blitWgsl, 'jelly.wgsl': jellyWgsl, 'common.wgsl': commonWgsl })[f]!;
    Then('the composite module defines gSectionAt', () => expect(read('blit.wgsl')).toMatch(/fn gSectionAt\(px: vec2i\) -> vec4f/));
    And("the jelly shader writes a third target, with the face's coordinates and age", () => {
      const j = read('jelly.wgsl');
      expect(j).toMatch(/@location\(2\) s: vec4f/);
      expect(j).toContain('sectionCoords(');
      expect(j).toContain('piece.born');
    });
    And("the piece uniform carries each plane's time after its count", () => {
      expect(read('common.wgsl')).toMatch(/struct PieceU \{ planes: array<vec4f, 8>, info: vec4f, born: array<vec4f, 2> \}/);
    });
  });
});
