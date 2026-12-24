/** Arguments of Chromium for pictures of the turned computer. A graphics processor draws its edges smooth, and without one they have steps. */
export const smooth = process.platform === 'darwin' ? ['--use-angle=metal', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'] : [];
