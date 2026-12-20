import { useEffect, useState } from "react";
import { createBrowserRouter, createHashRouter, Navigate, Outlet, RouterProvider, useLocation } from "react-router-dom";
import { setUnauthorizedHandler } from "./lib/api";
import { tokenStore } from "./lib/storage";
import { loadSession, signOut, useStore } from "./lib/store";
import { PRODUCT_NAME } from "./lib/config";
import Login from "./pages/Login";
import Workspaces from "./pages/Workspaces";
import Shell from "./pages/Shell";
import ConversationPage from "./pages/ConversationPage";
import { AskPage, MentionsPage, SearchPage, ThreadsPage } from "./pages/Inboxes";
import Home from "./pages/Home";
import LinkDevice from "./pages/LinkDevice";
import Security from "./pages/Security";

function RequireAuth() {
  const me = useStore((s) => s.me);
  const loc = useLocation();
  const [state, setState] = useState<"loading" | "ok" | "out">(me ? "ok" : tokenStore.get() ? "loading" : "out");
  useEffect(() => {
    if (state !== "loading") return;
    loadSession().then(() => setState("ok")).catch(() => { tokenStore.clear(); setState("out"); });
  }, [state]);
  if (state === "out" || (state === "ok" && !me)) {
    // Remember where they were headed (e.g. a QR code's approval page) and return there after signing in.
    const back = loc.pathname === "/" ? "" : `?next=${encodeURIComponent(loc.pathname + loc.search)}`;
    return <Navigate to={`/login${back}`} replace />;
  }
  if (state === "loading") return <Splash />;
  return <Outlet />;
}

function Splash() {
  return (
    <div className="grid h-full place-items-center font-mono text-xs text-faint">loading {PRODUCT_NAME}…</div>
  );
}

function Crash() {
  return (
    <div className="grid h-full place-items-center p-6 text-center">
      <div>
        <p className="font-display text-xl font-semibold">Something broke on this screen.</p>
        <p className="mt-1 text-muted">Reload to continue. Your messages are saved on the server.</p>
        <button onClick={() => window.location.reload()} className="mt-4 rounded-lg bg-teal px-4 py-2 text-sm font-medium text-white">Reload</button>
      </div>
    </div>
  );
}

// file:// (Electron) can't use history routing; hash routing works everywhere.
const makeRouter = window.location.protocol === "file:" ? createHashRouter : createBrowserRouter;

const router = makeRouter([
  { path: "/login", element: <Login /> },
  {
    element: <RequireAuth />,
    errorElement: <Crash />,
    children: [
      { path: "/", element: <Workspaces /> },
      { path: "/account", element: <Security /> },
      { path: "/link/:id", element: <LinkDevice /> },
      {
        path: "/w/:slug",
        element: <Shell />,
        children: [
          { index: true, element: <Home /> },
          { path: "c/:cid", element: <ConversationPage /> },
          { path: "c/:cid/t/:tid", element: <ConversationPage /> },
          { path: "mentions", element: <MentionsPage /> },
          { path: "threads", element: <ThreadsPage /> },
          { path: "search", element: <SearchPage /> },
          { path: "ask", element: <AskPage /> },
        ],
      },
    ],
  },
  { path: "*", element: <Navigate to="/" replace /> },
]);

setUnauthorizedHandler(() => {
  signOut().finally(() => router.navigate("/login"));
});

export default function App() {
  return <RouterProvider router={router} />;
}
