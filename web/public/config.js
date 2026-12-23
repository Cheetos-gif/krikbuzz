// Runtime settings. Empty here: Vercel and local development use the VITE_* build variables instead.
// In the container image, nginx replaces this file at start-up with the values of API_URL and WS_URL,
// so ONE image can be pointed at any backend without rebuilding.
window.__KRIKBUZZ__ = {};
