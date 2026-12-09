/**
 * Copyright (C) 2025 eamonxg <eamonxiong@gmail.com>
 * Licensed under the Apache License, Version 2.0.
 */

// Editable input colors per mode. Everything else is derived in spec.js.
// Signal desk: quiet blue-gray surfaces with a calibrated cobalt accent.
export const DEFAULTS = {
  light: {
    bg: "oklch(0.964 0.011 250)",
    surface: "oklch(1 0 0)",
    text: "oklch(0.22 0.032 254)",
    brand: "oklch(0.492 0.169 253)",
    on_brand: "oklch(1 0 0)",
    success: "oklch(0.58 0.15 150)",
    warning: "oklch(0.70 0.13 75)",
    danger: "oklch(0.55 0.20 25)",
    info: "oklch(0.58 0.13 250)",
    overlay_base: "oklch(0 0 0)",
  },
  dark: {
    bg: "oklch(0.186 0.027 253)",
    surface: "oklch(0.224 0.030 253)",
    text: "oklch(0.936 0.012 250)",
    brand: "oklch(0.492 0.169 253)",
    on_brand: "oklch(1 0 0)",
    success: "oklch(0.637 0.175 147)",
    warning: "oklch(0.80 0.12 80)",
    danger: "oklch(0.63 0.16 25)",
    info: "oklch(0.70 0.10 250)",
    overlay_base: "oklch(0 0 0)",
  },
};
