import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  ClientOnly,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { lazy, Suspense, useEffect, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { Cursor } from "@/components/Cursor";
import { Nav } from "@/components/Nav";
import { Preloader } from "@/components/Preloader";
import { stage } from "@/lib/stage";

const SceneRoot = lazy(() => import("@/components/scene/SceneRoot"));

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center px-6">
      <div className="max-w-md text-center">
        <p className="mono" style={{ color: "var(--fog)" }}>
          ARCHIVE
        </p>
        <h1 className="display mt-4 text-3xl">NOT IN THE COLLECTION</h1>
        <p className="editorial mt-3 italic" style={{ color: "var(--fog)" }}>
          The house keeps five stones.
        </p>
        <Link to="/" className="mono mt-8 inline-block" style={{ color: "var(--beryl)" }}>
          RETURN TO THE COLLECTION →
        </Link>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: { error: Error; reset: () => void }) {
  console.error(error);
  const router = useRouter();
  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  return (
    <div className="flex min-h-screen items-center justify-center px-6">
      <div className="max-w-md text-center">
        <h1 className="display text-2xl">THIS ROOM DIDN'T OPEN</h1>
        <p className="editorial mt-3 italic" style={{ color: "var(--fog)" }}>
          Something went wrong on our end.
        </p>
        <div className="mt-8 flex justify-center gap-6">
          <button
            className="mono"
            style={{ color: "var(--beryl)" }}
            onClick={() => {
              router.invalidate();
              reset();
            }}
          >
            TRY AGAIN
          </button>
          <a href={import.meta.env.BASE_URL} className="mono">
            GO HOME
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "SOLENNE — THE FIRST WATER" },
      {
        name: "description",
        content:
          "Five extraordinary diamonds, five rooms, one visit. An immersive exhibition by the haute joaillerie house SOLENNE.",
      },
      { name: "author", content: "SOLENNE" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { property: "og:title", content: "SOLENNE — THE FIRST WATER" },
      { name: "twitter:title", content: "SOLENNE — THE FIRST WATER" },
      { property: "og:description", content: "Five extraordinary diamonds, five rooms, one visit. An immersive exhibition by the haute joaillerie house SOLENNE." },
      { name: "twitter:description", content: "Five extraordinary diamonds, five rooms, one visit. An immersive exhibition by the haute joaillerie house SOLENNE." },
      { property: "og:image", content: "https://pub-bb2e103a32db4e198524a2e9ed8f35b4.r2.dev/4710d87803a0ab63da70dc291df26ac6/id-preview-29c237ff--9d439a8c-49bd-485b-94d6-462a7f15f4eb.lovable.app-1786194967276.png" },
      { name: "twitter:image", content: "https://pub-bb2e103a32db4e198524a2e9ed8f35b4.r2.dev/4710d87803a0ab63da70dc291df26ac6/id-preview-29c237ff--9d439a8c-49bd-485b-94d6-462a7f15f4eb.lovable.app-1786194967276.png" },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Marcellus&family=Cormorant+Garamond:ital,wght@0,300;0,400;1,300;1,400&family=IBM+Plex+Mono:wght@400&display=swap",
      },
      // ?v=2: browsers cache a favicon by URL, and the old one was the Lovable logo.
      // sizes on the .ico lets Chrome pick the SVG.
      { rel: "icon", href: `${import.meta.env.BASE_URL}favicon.ico?v=2`, sizes: "32x32" },
      { rel: "icon", href: `${import.meta.env.BASE_URL}favicon.svg?v=2`, type: "image/svg+xml" },
      { rel: "apple-touch-icon", href: `${import.meta.env.BASE_URL}apple-touch-icon.png?v=2` },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();

  useEffect(() => {
    stage.reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      {/* ONE persistent 3D world — never unmounts on navigation */}
      <ClientOnly>
        <Suspense fallback={null}>
          <SceneRoot />
        </Suspense>
      </ClientOnly>
      <span className="grain" aria-hidden="true" />
      <Nav />
      <ClientOnly>
        <Cursor />
      </ClientOnly>
      <main className="relative z-10">
        {/* Required: nested routes render here. Removing <Outlet /> breaks all child routes. */}
        <Outlet />
      </main>
      <ClientOnly>
        <Preloader />
      </ClientOnly>
    </QueryClientProvider>
  );
}
