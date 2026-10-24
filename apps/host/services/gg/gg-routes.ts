// Saját GG-kiegészítés: a /api/gg/* útvonalak egy route-csoportban, hogy a dispatch.ts-ben csak egy név álljon.
import { setRequestRoute } from "../../platform/http.ts";
import { NO_ROUTE, type RouteAnswer, type RouteRequest } from "../../routes/route-request.ts";
import { handleGgOverviewRequest } from "./gg-overview.ts";

export function ggRoutes(route: RouteRequest): RouteAnswer | Promise<RouteAnswer> {
  const { request, pathname, ctx, readOnly, bridgeAuthorized } = route;
  const { ggOverview } = ctx.services;
  if (pathname === "/api/gg/overview") { setRequestRoute(pathname); ctx.timeout(request, 60); return handleGgOverviewRequest(request, ggOverview, !readOnly && !bridgeAuthorized); }
  return NO_ROUTE;
}
