# SOLENNE — The First Water

An immersive 3D jewellery exhibition: five diamonds, five rooms, one visit.
React Three Fiber scene with cast ring settings, custom diamond refraction and
a scroll-driven camera.

## Stack

- TanStack Start (React 19), prerendered to static HTML
- three.js / React Three Fiber, postprocessing, GSAP, Lenis
- Tailwind CSS v4, Vite 8, Bun

## Development

```sh
bun install
bun run dev      # http://localhost:8080
bun run build    # static site in dist/client
```

## Deploy

Every push to `main` builds the site with GitHub Actions and publishes
`dist/client` to GitHub Pages (`.github/workflows/deploy.yml`). The build is
served under `/<repo>/`; set `BASE_PATH=/` for a custom domain at the root.
