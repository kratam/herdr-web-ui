// Saját GG-kiegészítés: a /api/gg/* útvonalak egy route-csoportban, hogy a dispatch.ts-ben csak egy név álljon.
import { jsonResponse, setRequestRoute } from "../platform/http.ts";
import { NO_ROUTE, type RouteAnswer, type RouteRequest } from "./route-request.ts";
import { handleGgOverviewRequest } from "../services/gg/gg-overview.ts";
import { handleGgDecisionRequest } from "../services/gg/gg-decision-routes.ts";

export function ggRoutes(route: RouteRequest): RouteAnswer | Promise<RouteAnswer> {
  const { request, pathname, ctx, readOnly, bridgeAuthorized } = route;
  const { ggOverview, ggWork, ggDecisions, ggDiscussion } = ctx.services;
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
  return NO_ROUTE;
}
