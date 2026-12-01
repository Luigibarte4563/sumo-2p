import { defineConfig } from "vite";
import { resolve } from "node:path";

export default defineConfig({
  server: { host: true },
  build: {
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, "index.html"),
        local: resolve(import.meta.dirname, "local.html"),
        play: resolve(import.meta.dirname, "play.html"),
        lobby: resolve(import.meta.dirname, "lobby.html"),
      },
    },
  },
});
