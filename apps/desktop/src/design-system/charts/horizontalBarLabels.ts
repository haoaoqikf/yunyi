/** Reserve space for what is drawn without changing the category name used
 * by the data table, keyboard controls, tooltip or selection. */
function glyphUnits(glyph: string) {
  if (/^\p{Mark}$/u.test(glyph)) return 0;
  if (/^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\uFF00-\uFFEF\p{Extended_Pictographic}]$/u.test(glyph)) return 1;
  if (/\s/u.test(glyph)) return .34;
  return /[MW@%&]/.test(glyph) ? .94 : .68;
}

export function categoryLabelUnits(label: string) {
  return Array.from(label).reduce((width,glyph)=>width+glyphUnits(glyph),0);
}

export function hasLongBarLabels(categories: readonly string[]) {
  return categories.some(label=>categoryLabelUnits(label)>8);
}

export function horizontalBarLabels(categories: readonly string[], plotWidth: number, fontSize: number) {
  const measure = (label: string) => categoryLabelUnits(label) * fontSize;
  const desired = Math.ceil(Math.max(20,...categories.map(measure)) + 4);
  // On narrow cards the bars still have the majority of the drawing area.
  // On wide previews grow the gutter only as far as the labels require.
  const gutter = Math.max(26, Math.min(228, desired, Math.floor(plotWidth * .44)));
  const contentWidth = gutter - 4;
  const wrapped = new Map(categories.map(label=>{
    const glyphs = Array.from(label);
    let first = "", second = "";
    let index = 0, width = 0;
    for (; index < glyphs.length; index++) {
      const glyph = glyphs[index]!;
      const next = glyphUnits(glyph) * fontSize;
      if (width + next > contentWidth && first) break;
      first += glyph;
      width += next;
    }
    if (index === glyphs.length) return [label,first] as const;
    const remainder = glyphs.slice(index).join("");
    if (measure(remainder) <= contentWidth) return [label,first+"\n"+remainder] as const;
    let remainingWidth = fontSize; // ellipsis
    for (const glyph of glyphs.slice(index)) {
      const next = glyphUnits(glyph) * fontSize;
      if (remainingWidth + next > contentWidth) break;
      second += glyph;
      remainingWidth += next;
    }
    return [label,first+"\n"+second+"…"] as const;
  }));
  return { gutter, formatter:(label: string) => wrapped.get(label) ?? label };
}
