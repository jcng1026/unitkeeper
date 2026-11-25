import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { vi } from "vitest";
import { AppRoutes } from "./App.tsx";

type Handler = (body: unknown) => { status: number; json?: unknown };

/**
 * Stands in for the API: maps "POST /auth/login" to an answer, and records every call so tests can check
 * exactly what the page sent. Unknown routes answer 404, like the real API.
 */
export function fakeApi(routes: Record<string, Handler>) {
  const calls: { route: string; body: unknown; headers: Record<string, string> }[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input).replace(/^\/api\/v1/, "");
    const route = `${init?.method ?? "GET"} ${path}`;
    // A file (US-16 uploads) is kept as it is; anything else was sent as JSON.
    const body =
      init?.body instanceof Blob ? init.body : init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ route, body, headers: (init?.headers ?? {}) as Record<string, string> });
    const handler = routes[route];
    const answer = handler ? handler(body) : { status: 404, json: { error: { code: "NOT_FOUND" } } };
    return new Response(answer.status === 204 ? null : JSON.stringify(answer.json ?? {}), {
      status: answer.status,
      headers: { "content-type": "application/json" },
    });
  });
  vi.stubGlobal("fetch", fetchMock);
  return calls;
}

/** The whole app at a given address, with a fresh cache so tests never share state. */
export function renderAt(path: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
