// Saját GG-kiegészítés: a /api/gg/* útvonalak egy route-csoportban, hogy a dispatch.ts-ben csak egy név álljon.
import { jsonResponse, setRequestRoute } from "../../platform/http.ts";
import { NO_ROUTE, type RouteAnswer, type RouteRequest } from "../../routes/route-request.ts";
import { handleGgOverviewRequest } from "./gg-overview.ts";
import { handleGgDecisionRequest } from "./gg-decision-routes.ts";

export function ggRoutes(route: RouteRequest): RouteAnswer | Promise<RouteAnswer> {
  const { request, pathname, ctx, readOnly, bridgeAuthorized } = route;
  const { ggOverview, ggWork, ggLoads, ggDecisions, ggDiscussion } = ctx.services;
  const { machines } = ctx.services.core;
  if (pathname === "/api/gg/overview") { setRequestRoute(pathname); ctx.timeout(request, 60); return handleGgOverviewRequest(request, ggOverview, !readOnly && !bridgeAuthorized, feed => ggWork.decorate(feed)); }
  if (pathname.startsWith("/api/gg/decisions/")) {
    setRequestRoute("/api/gg/decisions/:id"); ctx.timeout(request, 120);
    return handleGgDecisionRequest(request, !readOnly && !bridgeAuthorized, ggDecisions, ggDiscussion, ggOverview);
  }
  if (pathname === "/api/gg/work") return (async () => {
    setRequestRoute(pathname);
    if (readOnly || bridgeAuthorized) return jsonResponse({ error: { code: "read_only", message: "Interaktív helyi hozzáférés szükséges." } }, 403);
    if (request.method !== "PUT") return jsonResponse({ error: { code: "method_not_allowed", message: "Csak PUT támogatott." } }, 405);
    return ggWork.handle(request, await ggOverview.read(), true);
  })();
  if (pathname === "/api/gg/host-loads") {
    setRequestRoute(pathname);
    if (readOnly || bridgeAuthorized) return jsonResponse({ error: { code: "read_only", message: "Interaktív helyi hozzáférés szükséges." } }, 403);
    if (request.method !== "GET") return jsonResponse({ error: { code: "method_not_allowed", message: "Csak GET támogatott." } }, 405);
    return ggLoads.response(machines?.list() ?? [{ id: "local", state: "connected" }]);
  }
  return NO_ROUTE;
}
