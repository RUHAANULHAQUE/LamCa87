import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

// Lamca loads only its own local files. This policy is added to production builds only,
// because the Vite dev server needs inline scripts for hot reload.
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' https://apis.google.com https://accounts.google.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://*.googleusercontent.com",
  "font-src 'self' data:",
  "worker-src 'self' blob:",
  "frame-src 'self' https://*.firebaseapp.com https://accounts.google.com",
  "connect-src 'self' data: blob: https://*.googleapis.com https://*.firebaseio.com https://*.firebaseapp.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com",
  "object-src 'none'",
].join('; ');

function contentSecurityPolicy(): Plugin {
  return {
    name: 'lamca-content-security-policy',
    apply: 'build',
    transformIndexHtml(html) {
      return html.replace(
        '<meta charset="UTF-8" />',
        `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${CONTENT_SECURITY_POLICY}" />`
      );
    },
  };
}

export default defineConfig({
  // Relative asset paths, so the built app also loads from file:// inside the desktop app.
  base: './',
  plugins: [react(), tailwindcss(), contentSecurityPolicy()],
  server: {
    port: 3000,
    strictPort: true,
  },
  build: {
    // The 3D engine and the PDF reader are large on their own; that is expected for a desktop app.
    chunkSizeWarningLimit: 2000,
  },
});
