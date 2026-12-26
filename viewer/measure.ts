/** Measuring text as the page draws it, for the parts drawn in SVG, where nothing wraps by itself. */

import type { Measure } from "./text-fit.js";

const textContext = document.createElement("canvas").getContext("2d");
export const FONT_FAMILY = getComputedStyle(document.body).fontFamily || "sans-serif";

/** Measures text in pixels in a font, or estimates it where there's no canvas to measure with. */
export function measurer(font: string, charWidth: number): Measure {
  return (text) => {
    if (!textContext) return text.length * charWidth;
    textContext.font = font;
    return textContext.measureText(text).width;
  };
}

/** Runs `redraw` once the page's own font has loaded: text measured before that was in another one. */
export function onFontReady(redraw: () => void): void {
  // Not in every environment the page runs in, whatever its type says.
  const fonts: FontFaceSet | undefined = document.fonts;
  if (!fonts || fonts.check(`600 14px ${FONT_FAMILY}`)) return;
  void fonts.load(`600 14px ${FONT_FAMILY}`).then(redraw, () => {});
}
