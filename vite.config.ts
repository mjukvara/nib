import { defineConfig } from "vite"
import { vault } from "./server/vault.ts"

export default defineConfig({
  // The vault is a directory of its own, so notes written in the app do
  // not land in the repository root alongside the source.
  plugins: [vault("notes")],
  server: {
    // Bind IPv4 loopback explicitly. Vite's default `localhost` resolves to
    // ::1 on some hosts, which silently breaks `ssh -L …:127.0.0.1:5173`.
    // Use `--host` on the CLI if you want it on the LAN instead.
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
  },
})
